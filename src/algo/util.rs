//! 图工具：强连通分量、单源/单汇最短路。

use crate::graph::{Graph, GraphView};
use std::cmp::{Ordering, Reverse};
use std::collections::{BinaryHeap, VecDeque};

pub const INF_U: u32 = u32::MAX;

/// 可全序比较的 f64（用于堆）
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct OrdF(pub f64);
impl Eq for OrdF {}
impl Ord for OrdF {
    fn cmp(&self, o: &Self) -> Ordering {
        self.0.total_cmp(&o.0)
    }
}
impl PartialOrd for OrdF {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

/// Kosaraju 强连通分量（迭代实现）。
/// 返回 (每个节点的分量 id, 分量成员列表)；分量按大小降序编号，0 为最大分量。
pub fn scc(g: &Graph) -> (Vec<u32>, Vec<Vec<u32>>) {
    let n = g.num_nodes();
    let mut visited = vec![false; n];
    let mut order = Vec::with_capacity(n);
    for s in 0..n {
        if visited[s] {
            continue;
        }
        visited[s] = true;
        let mut st: Vec<(u32, usize)> = vec![(s as u32, g.offsets[s] as usize)];
        loop {
            let Some(top) = st.last_mut() else { break };
            let u = top.0;
            if top.1 < g.offsets[u as usize + 1] as usize {
                let v = g.adj_dst[top.1];
                top.1 += 1;
                if !visited[v as usize] {
                    visited[v as usize] = true;
                    st.push((v, g.offsets[v as usize] as usize));
                }
            } else {
                order.push(u);
                st.pop();
            }
        }
    }
    let mut comp = vec![INF_U; n];
    let mut comps: Vec<Vec<u32>> = Vec::new();
    for &s in order.iter().rev() {
        if comp[s as usize] != INF_U {
            continue;
        }
        let cid = comps.len() as u32;
        let mut members = Vec::new();
        let mut st = vec![s];
        comp[s as usize] = cid;
        while let Some(u) = st.pop() {
            members.push(u);
            g.for_each_pred(u, |p, _, _| {
                if comp[p as usize] == INF_U {
                    comp[p as usize] = cid;
                    st.push(p);
                }
            });
        }
        comps.push(members);
    }
    // 按大小降序重编号
    let mut idx: Vec<usize> = (0..comps.len()).collect();
    idx.sort_by_key(|&i| Reverse(comps[i].len()));
    let mut remap = vec![0u32; comps.len()];
    for (new, &old) in idx.iter().enumerate() {
        remap[old] = new as u32;
    }
    for c in comp.iter_mut() {
        *c = remap[*c as usize];
    }
    let mut sorted: Vec<Vec<u32>> = idx.into_iter().map(|i| std::mem::take(&mut comps[i])).collect();
    for m in sorted.iter_mut() {
        m.sort_unstable();
    }
    (comp, sorted)
}

/// 反向 BFS：每个节点到 goal 的最少跳数（时间步）。MAPF 的低层启发式。
pub fn bfs_hops_to(g: &Graph, goal: u32) -> Vec<u32> {
    let mut d = vec![INF_U; g.num_nodes()];
    d[goal as usize] = 0;
    let mut q = VecDeque::from([goal]);
    while let Some(u) = q.pop_front() {
        let du = d[u as usize];
        g.for_each_pred(u, |p, _, _| {
            if d[p as usize] == INF_U {
                d[p as usize] = du + 1;
                q.push_back(p);
            }
        });
    }
    d
}

/// Dijkstra。reverse=false：从 src 出发的距离；reverse=true：到 src 的距离。
pub fn dijkstra_all(g: &Graph, src: u32, reverse: bool) -> Vec<f64> {
    let mut d = vec![f64::INFINITY; g.num_nodes()];
    d[src as usize] = 0.0;
    let mut pq = BinaryHeap::from([Reverse((OrdF(0.0), src))]);
    while let Some(Reverse((OrdF(du), u))) = pq.pop() {
        if du > d[u as usize] {
            continue;
        }
        let mut relax = |v: u32, _e: u32, c: f64| {
            let nd = du + c;
            if nd < d[v as usize] {
                d[v as usize] = nd;
                pq.push(Reverse((OrdF(nd), v)));
            }
        };
        if reverse {
            g.for_each_pred(u, &mut relax);
        } else {
            g.for_each_neighbor(u, &mut relax);
        }
    }
    d
}

/// 从 u 到 v 的最小代价边 id
pub fn edge_between(g: &Graph, cost: &[f64], u: u32, v: u32) -> Option<u32> {
    let mut best: Option<(u32, f64)> = None;
    g.for_each_neighbor(u, |w, e, _| {
        if w == v && best.map_or(true, |(_, c)| cost[e as usize] < c) {
            best = Some((e, cost[e as usize]));
        }
    });
    best.map(|b| b.0)
}
