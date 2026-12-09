//! 混合方法：学习层（拥堵权重学习）+ 规划层（PP，保证可行性）。
//!
//! 每轮：随机优先级 → PP（低层代价 = 1 + λ·pen[e]）→ 统计边使用量 →
//!       pen ← (1-β)·pen + β·usage（指数平滑，在线学习"拥堵价格"）。
//! 关键性质：无论学到的 pen 是什么，PP 输出的解都无冲突（安全性由规划层保证），
//! 学习只影响效率（成功率 / SOC）。

use super::pp::prioritized;
use super::st_astar::Params;
use super::{Instance, Solution};
use crate::graph::{Graph, GraphView};
use crate::rng::Rng;
use std::collections::HashMap;

#[derive(Debug, Clone)]
pub struct RoundLog {
    pub round: usize,
    pub success: bool,
    pub planned: usize,
    pub soc: usize,
    pub best_soc: Option<usize>,
}

fn better(a: &Solution, b: &Solution) -> bool {
    match (a.success, b.success) {
        (true, false) => true,
        (false, true) => false,
        (true, true) => a.soc < b.soc,
        (false, false) => a.hl_nodes > b.hl_nodes,
    }
}

/// learn=false 时即"随机重启 PP"对照组（相同随机序列，不学习）
pub fn learned_pp(
    g: &Graph,
    inst: &Instance,
    h: &[Vec<u32>],
    rounds: usize,
    lambda: f64,
    beta: f64,
    learn: bool,
    tmax: u32,
    seed: u64,
) -> (Solution, Vec<RoundLog>, Vec<f64>) {
    let n = inst.starts.len();
    let mut rng = Rng::new(seed);
    let mut pen = vec![0.0f64; g.edges.len()];
    let mut emap: HashMap<(u32, u32), u32> = HashMap::new();
    for u in 0..g.num_nodes() as u32 {
        g.for_each_neighbor(u, |v, e, _| {
            emap.entry((u, v)).or_insert(e);
        });
    }
    let mut best: Option<Solution> = None;
    let mut logs = Vec::new();
    let mut total_ms = 0.0;
    let mut order: Vec<usize> = (0..n).collect();
    for r in 0..rounds {
        if r > 0 {
            rng.shuffle(&mut order);
        }
        let params = Params { tmax, penalty: if learn { Some((&pen, lambda)) } else { None }, ..Default::default() };
        let sol = prioritized(g, inst, &order, h, &params);
        total_ms += sol.runtime_ms;
        if learn {
            let mut usage = vec![0.0f64; pen.len()];
            for p in &sol.paths {
                for w in p.windows(2) {
                    if w[0] != w[1] {
                        if let Some(&e) = emap.get(&(w[0], w[1])) {
                            usage[e as usize] += 1.0;
                        }
                    }
                }
            }
            for (pe, u) in pen.iter_mut().zip(&usage) {
                *pe = (1.0 - beta) * *pe + beta * u;
            }
        }
        if best.as_ref().map_or(true, |b| better(&sol, b)) {
            best = Some(sol.clone());
        }
        let b = best.as_ref().unwrap();
        logs.push(RoundLog {
            round: r,
            success: sol.success,
            planned: sol.hl_nodes,
            soc: sol.soc,
            best_soc: b.success.then_some(b.soc),
        });
    }
    let mut b = best.unwrap();
    b.runtime_ms = total_ms;
    (b, logs, pen)
}
