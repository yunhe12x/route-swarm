//! route_core
//! - graph:  通用数据接口层（CSR 图 + GraphView trait）
//! - loader: 地图 JSON -> Graph
//! - astar:  高性能 A*（可复用工作区）
//! - algo:   单车算法（BFS/Dijkstra/A*/wA*/D* Lite）与图工具
//! - mapf:   多车算法（预约基线 / PP / CBS / 混合 / 持续 RHCR）
//! - opt:    数学优化（任务指派：匈牙利算法 + 对偶证书）
//! - rl:     强化学习（Q-learning / 值迭代）
//! - py:     Python 绑定（feature = "python"）

pub mod algo;
pub mod astar;
pub mod graph;
pub mod loader;
pub mod mapf;
pub mod opt;
pub mod rl;
pub mod rng;
#[cfg(feature = "python")]
mod py;

pub use astar::{Path, Searcher};
pub use graph::{EdgeAttr, Graph, GraphView, NodeAttr};
pub use loader::{load_map_bytes, load_map_json};

#[cfg(test)]
mod tests {
    use super::*;

    /// 与朴素 Dijkstra 对拍
    fn dijkstra(g: &Graph, s: u32, t: u32) -> Option<f64> {
        let n = g.num_nodes();
        let mut d = vec![f64::INFINITY; n];
        let mut done = vec![false; n];
        d[s as usize] = 0.0;
        for _ in 0..n {
            let u = (0..n).filter(|&i| !done[i]).min_by(|&a, &b| d[a].total_cmp(&d[b]))?;
            if d[u].is_infinite() { break; }
            done[u] = true;
            g.for_each_neighbor(u as u32, |v, _, c| {
                if d[u] + c < d[v as usize] { d[v as usize] = d[u] + c; }
            });
        }
        d[t as usize].is_finite().then(|| d[t as usize])
    }

    #[test]
    fn astar_matches_dijkstra_on_map() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/data/map_HFPD_1_3qc.json");
        let g = load_map_json(path, 0).unwrap();
        let mut s = Searcher::new(g.num_nodes());
        let n = g.num_nodes() as u32;
        for k in 0..60u32 {
            let (a, b) = ((k * 131) % n, (k * 977 + 7) % n);
            let ra = s.search(&g, a, b, |_| false).map(|p| p.cost);
            let rd = dijkstra(&g, a, b);
            match (ra, rd) {
                (Some(x), Some(y)) => assert!((x - y).abs() < 1e-6, "{a}->{b}: {x} vs {y}"),
                (None, None) => {}
                other => panic!("{a}->{b}: {other:?}"),
            }
        }
    }
}
