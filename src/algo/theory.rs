//! 理论分析工具：
//! - 边介数中心性（Brandes 2001，无权有向）：识别拓扑瓶颈。
//!   边 e 的介数 = 经过 e 的最短路比例之和；高介数边是 MAPF 冲突与拥堵的结构性来源。
//! - 平均跳距 E[d]：用于 Little 定律给出持续 MAPF 吞吐上界。

use super::util::{bfs_hops_to, INF_U};
use crate::graph::{Graph, GraphView};
use std::collections::VecDeque;

/// 只在 `nodes` 诱导子图内计算的边介数（未归一化）
pub fn edge_betweenness(g: &Graph, nodes: &[u32]) -> Vec<f64> {
    let n = g.num_nodes();
    let mut inside = vec![false; n];
    for &v in nodes {
        inside[v as usize] = true;
    }
    let mut eb = vec![0.0f64; g.edges.len()];
    let mut dist = vec![INF_U; n];
    let mut sigma = vec![0.0f64; n];
    let mut delta = vec![0.0f64; n];
    let mut preds: Vec<Vec<(u32, u32)>> = vec![Vec::new(); n];
    for &s in nodes {
        let mut order = Vec::with_capacity(nodes.len());
        for &v in nodes {
            dist[v as usize] = INF_U;
            sigma[v as usize] = 0.0;
            delta[v as usize] = 0.0;
            preds[v as usize].clear();
        }
        dist[s as usize] = 0;
        sigma[s as usize] = 1.0;
        let mut q = VecDeque::from([s]);
        while let Some(u) = q.pop_front() {
            order.push(u);
            let du = dist[u as usize];
            let su = sigma[u as usize];
            g.for_each_neighbor(u, |v, e, _| {
                if !inside[v as usize] {
                    return;
                }
                if dist[v as usize] == INF_U {
                    dist[v as usize] = du + 1;
                    q.push_back(v);
                }
                if dist[v as usize] == du + 1 {
                    sigma[v as usize] += su;
                    preds[v as usize].push((u, e));
                }
            });
        }
        for &w in order.iter().rev() {
            for &(u, e) in &preds[w as usize] {
                let c = sigma[u as usize] / sigma[w as usize] * (1.0 + delta[w as usize]);
                eb[e as usize] += c;
                delta[u as usize] += c;
            }
        }
    }
    eb
}

/// 分量内随机两点的平均最少跳数 E[d]
pub fn mean_hop_distance(g: &Graph, nodes: &[u32]) -> f64 {
    let mut s = 0.0;
    let mut c = 0usize;
    for &t in nodes {
        let h = bfs_hops_to(g, t);
        for &v in nodes {
            if v != t && h[v as usize] != INF_U {
                s += h[v as usize] as f64;
                c += 1;
            }
        }
    }
    s / c as f64
}
