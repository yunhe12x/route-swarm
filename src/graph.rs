//! 通用数据接口层：与文件格式无关的 CSR 有向图。
//! 任何算法（Rust 或 Python）只依赖这里的结构/trait。

use std::collections::HashMap;

/// 算法层面向的最小图抽象。自定义图（栅格、动态图等）实现它即可复用 A*。
pub trait GraphView {
    fn num_nodes(&self) -> usize;
    /// 遍历 u 的出边：(目标节点, 边序号, 代价)
    fn for_each_neighbor<F: FnMut(u32, u32, f64)>(&self, u: u32, f: F);
    /// 可采纳（不高估）的启发式
    fn heuristic(&self, u: u32, goal: u32) -> f64;
}

#[derive(Debug, Clone, Copy)]
pub struct NodeAttr {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct EdgeAttr {
    pub src: u32,
    pub dst: u32,
    pub length: f64,
    pub weight: f64,
    pub max_velocity: f64,
}

/// 紧凑 CSR 图。节点用 0..n 的稠密 id，label 通过映射表转换。
#[derive(Debug, Clone)]
pub struct Graph {
    pub labels: Vec<String>,
    pub label_to_id: HashMap<String, u32>,
    pub nodes: Vec<NodeAttr>,
    /// 原始边属性（按输入顺序），edge id 即其下标
    pub edges: Vec<EdgeAttr>,
    /// CSR：offsets[u]..offsets[u+1] 为 u 的出边
    pub offsets: Vec<u32>,
    pub adj_dst: Vec<u32>,
    pub adj_edge: Vec<u32>,
    /// 反向 CSR：rev_offsets[v]..rev_offsets[v+1] 为进入 v 的边
    pub rev_offsets: Vec<u32>,
    pub rev_src: Vec<u32>,
    pub rev_edge: Vec<u32>,
    /// 当前代价（可被外部覆盖，如拥堵/封路）
    pub cost: Vec<f64>,
    /// 启发式缩放系数，保证 h <= 真实代价
    pub h_scale: f64,
}

impl Graph {
    /// 从原始数组构造（Python 侧也可以直接用这个接口建图）。
    pub fn from_parts(labels: Vec<String>, nodes: Vec<NodeAttr>, edges: Vec<EdgeAttr>) -> Self {
        let n = nodes.len();
        let mut deg = vec![0u32; n + 1];
        for e in &edges {
            deg[e.src as usize + 1] += 1;
        }
        for i in 0..n {
            deg[i + 1] += deg[i];
        }
        let offsets = deg.clone();
        let mut cursor = deg;
        let mut adj_dst = vec![0u32; edges.len()];
        let mut adj_edge = vec![0u32; edges.len()];
        for (i, e) in edges.iter().enumerate() {
            let p = cursor[e.src as usize] as usize;
            adj_dst[p] = e.dst;
            adj_edge[p] = i as u32;
            cursor[e.src as usize] += 1;
        }
        // 反向 CSR（前驱），供反向搜索 / D* Lite / SCC 使用
        let mut rdeg = vec![0u32; n + 1];
        for e in &edges {
            rdeg[e.dst as usize + 1] += 1;
        }
        for i in 0..n {
            rdeg[i + 1] += rdeg[i];
        }
        let rev_offsets = rdeg.clone();
        let mut rc = rdeg;
        let mut rev_src = vec![0u32; edges.len()];
        let mut rev_edge = vec![0u32; edges.len()];
        for (i, e) in edges.iter().enumerate() {
            let p = rc[e.dst as usize] as usize;
            rev_src[p] = e.src;
            rev_edge[p] = i as u32;
            rc[e.dst as usize] += 1;
        }
        let cost: Vec<f64> = edges.iter().map(|e| e.length * e.weight).collect();
        let label_to_id = labels.iter().enumerate().map(|(i, l)| (l.clone(), i as u32)).collect();
        let mut g = Graph {
            labels, label_to_id, nodes, edges, offsets, adj_dst, adj_edge,
            rev_offsets, rev_src, rev_edge, cost, h_scale: 1.0,
        };
        g.recompute_h_scale();
        g
    }

    /// 修改代价后调用，保持启发式可采纳。
    pub fn recompute_h_scale(&mut self) {
        let mut s = 1.0f64;
        for (e, &c) in self.edges.iter().zip(&self.cost) {
            let d = self.euclid(e.src, e.dst);
            if d > 1e-9 {
                s = s.min(c / d);
            }
        }
        self.h_scale = s.max(0.0);
    }

    pub fn set_costs(&mut self, cost: Vec<f64>) {
        assert_eq!(cost.len(), self.edges.len());
        self.cost = cost;
        self.recompute_h_scale();
    }

    #[inline]
    pub fn euclid(&self, a: u32, b: u32) -> f64 {
        let (p, q) = (self.nodes[a as usize], self.nodes[b as usize]);
        (p.x - q.x).hypot(p.y - q.y)
    }

    /// 遍历进入 v 的边：(前驱节点, 边序号, 代价)
    #[inline]
    pub fn for_each_pred<F: FnMut(u32, u32, f64)>(&self, v: u32, mut f: F) {
        let (s, e) = (self.rev_offsets[v as usize] as usize, self.rev_offsets[v as usize + 1] as usize);
        for i in s..e {
            let eid = self.rev_edge[i];
            f(self.rev_src[i], eid, self.cost[eid as usize]);
        }
    }

    pub fn id(&self, label: &str) -> Option<u32> {
        self.label_to_id.get(label).copied()
    }
}

impl GraphView for Graph {
    #[inline]
    fn num_nodes(&self) -> usize {
        self.nodes.len()
    }
    #[inline]
    fn for_each_neighbor<F: FnMut(u32, u32, f64)>(&self, u: u32, mut f: F) {
        let (s, e) = (self.offsets[u as usize] as usize, self.offsets[u as usize + 1] as usize);
        for i in s..e {
            let eid = self.adj_edge[i];
            f(self.adj_dst[i], eid, self.cost[eid as usize]);
        }
    }
    #[inline]
    fn heuristic(&self, u: u32, goal: u32) -> f64 {
        self.euclid(u, goal) * self.h_scale
    }
}
