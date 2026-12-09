//! 极简高性能 A*：可复用工作区（代际标记，免每次清零）、二叉堆、惰性删除。

use crate::graph::GraphView;
use std::cmp::Ordering;
use std::collections::BinaryHeap;

#[derive(Clone, Copy, PartialEq)]
struct Item {
    f: f64,
    g: f64,
    u: u32,
}
impl Eq for Item {}
impl Ord for Item {
    fn cmp(&self, o: &Self) -> Ordering {
        // 小顶堆；f 相同时偏好 g 大（更靠近终点）
        o.f.total_cmp(&self.f).then(self.g.total_cmp(&o.g))
    }
}
impl PartialOrd for Item {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

#[derive(Debug, Clone)]
pub struct Path {
    pub nodes: Vec<u32>,
    pub edges: Vec<u32>,
    pub cost: f64,
    pub expanded: usize,
}

/// 单车规划器。一个 Searcher 复用于多次查询，零重复分配。
pub struct Searcher {
    g: Vec<f64>,
    parent: Vec<u32>,
    parent_edge: Vec<u32>,
    stamp: Vec<u32>,
    closed: Vec<u32>,
    gen: u32,
    heap: BinaryHeap<Item>,
}

const NONE: u32 = u32::MAX;

impl Searcher {
    pub fn new(n: usize) -> Self {
        Searcher {
            g: vec![0.0; n],
            parent: vec![NONE; n],
            parent_edge: vec![NONE; n],
            stamp: vec![0; n],
            closed: vec![0; n],
            gen: 0,
            heap: BinaryHeap::new(),
        }
    }

    /// `blocked(edge_id)` 返回 true 的边不可通行（可用于临时封路/避障）。
    pub fn search<G: GraphView>(
        &mut self,
        graph: &G,
        start: u32,
        goal: u32,
        mut blocked: impl FnMut(u32) -> bool,
    ) -> Option<Path> {
        let n = graph.num_nodes();
        if self.g.len() < n {
            *self = Searcher::new(n);
        }
        self.gen = self.gen.wrapping_add(1);
        if self.gen == 0 {
            self.stamp.fill(0);
            self.closed.fill(0);
            self.gen = 1;
        }
        let gen = self.gen;
        self.heap.clear();

        let s = start as usize;
        self.g[s] = 0.0;
        self.parent[s] = NONE;
        self.stamp[s] = gen;
        self.heap.push(Item { f: graph.heuristic(start, goal), g: 0.0, u: start });
        let mut expanded = 0usize;

        while let Some(Item { g: gu, u, .. }) = self.heap.pop() {
            let ui = u as usize;
            if self.closed[ui] == gen || gu > self.g[ui] {
                continue;
            }
            self.closed[ui] = gen;
            expanded += 1;
            if u == goal {
                return Some(self.build(start, goal, expanded));
            }
            let (gs, st, pa, pe, heap) =
                (&mut self.g, &mut self.stamp, &mut self.parent, &mut self.parent_edge, &mut self.heap);
            graph.for_each_neighbor(u, |v, eid, c| {
                if !c.is_finite() || blocked(eid) {
                    return;
                }
                let vi = v as usize;
                let ng = gu + c;
                if st[vi] != gen || ng < gs[vi] {
                    st[vi] = gen;
                    gs[vi] = ng;
                    pa[vi] = u;
                    pe[vi] = eid;
                    heap.push(Item { f: ng + graph.heuristic(v, goal), g: ng, u: v });
                }
            });
        }
        None
    }

    fn build(&self, start: u32, goal: u32, expanded: usize) -> Path {
        let mut nodes = vec![goal];
        let mut edges = Vec::new();
        let mut c = goal;
        while c != start {
            edges.push(self.parent_edge[c as usize]);
            c = self.parent[c as usize];
            nodes.push(c);
        }
        nodes.reverse();
        edges.reverse();
        Path { nodes, edges, cost: self.g[goal as usize], expanded }
    }
}
