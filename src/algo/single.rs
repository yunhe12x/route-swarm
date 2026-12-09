//! 单机器人静态最短路：BFS / Dijkstra / A* / Weighted A*。
//! 这里的实现会记录节点扩展顺序（用于网页可视化），追求速度请用 `astar::Searcher`。
//!
//! 统一写成 best-first：f(v) = g(v) + w · h(v)
//!   w = 0      → Dijkstra（最优）
//!   w = 1      → A*（h 一致 ⇒ 最优）
//!   w > 1      → Weighted A*（代价 ≤ w · OPT）

use super::util::OrdF;
use crate::graph::{Graph, GraphView};
use std::cmp::Reverse;
use std::collections::{BinaryHeap, VecDeque};
use std::time::Instant;

#[derive(Debug, Clone, Default)]
pub struct Trace {
    pub path: Option<Vec<u32>>,
    pub cost: f64,
    pub hops: usize,
    pub expanded: usize,
    /// 节点扩展顺序（仅 record=true 时填充）
    pub order: Vec<u32>,
    pub micros: f64,
}

fn build(parent: &[u32], s: u32, t: u32) -> Vec<u32> {
    let mut p = vec![t];
    let mut c = t;
    while c != s {
        c = parent[c as usize];
        p.push(c);
    }
    p.reverse();
    p
}

fn path_cost(g: &Graph, parent_edge: &[u32], path: &[u32]) -> f64 {
    path[1..].iter().map(|&v| g.cost[parent_edge[v as usize] as usize]).sum()
}

/// BFS：最少跳数路径（忽略边长），对应"单位时间"模型
pub fn bfs(g: &Graph, s: u32, t: u32, record: bool) -> Trace {
    let t0 = Instant::now();
    let n = g.num_nodes();
    let mut parent = vec![u32::MAX; n];
    let mut pe = vec![u32::MAX; n];
    let mut seen = vec![false; n];
    let mut q = VecDeque::from([s]);
    seen[s as usize] = true;
    let mut tr = Trace::default();
    while let Some(u) = q.pop_front() {
        tr.expanded += 1;
        if record {
            tr.order.push(u);
        }
        if u == t {
            let p = build(&parent, s, t);
            tr.cost = path_cost(g, &pe, &p);
            tr.hops = p.len() - 1;
            tr.path = Some(p);
            break;
        }
        g.for_each_neighbor(u, |v, e, _| {
            if !seen[v as usize] {
                seen[v as usize] = true;
                parent[v as usize] = u;
                pe[v as usize] = e;
                q.push_back(v);
            }
        });
    }
    tr.micros = t0.elapsed().as_secs_f64() * 1e6;
    tr
}

/// Best-first：w=0 Dijkstra，w=1 A*，w>1 Weighted A*
pub fn best_first(g: &Graph, s: u32, t: u32, w: f64, record: bool) -> Trace {
    let t0 = Instant::now();
    let n = g.num_nodes();
    let mut dist = vec![f64::INFINITY; n];
    let mut parent = vec![u32::MAX; n];
    let mut pe = vec![u32::MAX; n];
    let mut closed = vec![false; n];
    dist[s as usize] = 0.0;
    let h = |v: u32| if w == 0.0 { 0.0 } else { w * g.heuristic(v, t) };
    let mut pq = BinaryHeap::from([Reverse((OrdF(h(s)), Reverse(OrdF(0.0)), s))]);
    let mut tr = Trace::default();
    while let Some(Reverse((_, Reverse(OrdF(gu)), u))) = pq.pop() {
        if closed[u as usize] || gu > dist[u as usize] {
            continue;
        }
        closed[u as usize] = true;
        tr.expanded += 1;
        if record {
            tr.order.push(u);
        }
        if u == t {
            let p = build(&parent, s, t);
            tr.cost = path_cost(g, &pe, &p);
            tr.hops = p.len() - 1;
            tr.path = Some(p);
            break;
        }
        g.for_each_neighbor(u, |v, e, c| {
            let nd = gu + c;
            if !closed[v as usize] && nd < dist[v as usize] {
                dist[v as usize] = nd;
                parent[v as usize] = u;
                pe[v as usize] = e;
                pq.push(Reverse((OrdF(nd + h(v)), Reverse(OrdF(nd)), v)));
            }
        });
    }
    tr.micros = t0.elapsed().as_secs_f64() * 1e6;
    tr
}
