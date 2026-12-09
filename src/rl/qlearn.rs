//! MDP：状态 s = 节点，动作 a = 出边 e=(s,s')，转移确定，奖励 r = −c_e，终点吸收。
//! 最优值 V*(s) = −d*(s)（d* 为到终点最短距离），Bellman 方程
//!   V*(s) = max_e [ −c_e + V*(s') ]  ⇔  d*(s) = min_e [ c_e + d*(s') ]
//! 正是 Dijkstra / Bellman-Ford 求解的方程。

use crate::algo::util::dijkstra_all;
use crate::graph::{Graph, GraphView};
use crate::rng::Rng;

#[derive(Debug, Clone, Default)]
pub struct Curve {
    pub episodes: Vec<usize>,
    /// 贪心策略到达终点的比例
    pub success: Vec<f64>,
    /// 成功样本的平均最优性差距 (cost/d* − 1)
    pub gap: Vec<f64>,
    /// 值函数平均相对误差 |V(s) + d*(s)| / d*(s)
    pub v_err: Vec<f64>,
}

const DEAD_END: f64 = -1000.0;

fn greedy_edge(g: &Graph, q: &[f64], s: u32) -> Option<(u32, u32)> {
    let mut best: Option<(f64, u32, u32)> = None;
    g.for_each_neighbor(s, |v, e, _| {
        if best.map_or(true, |b| q[e as usize] > b.0) {
            best = Some((q[e as usize], e, v));
        }
    });
    best.map(|b| (b.1, b.2))
}

fn v_of(g: &Graph, q: &[f64], s: u32, goal: u32) -> f64 {
    if s == goal {
        return 0.0;
    }
    let mut m = f64::NEG_INFINITY;
    g.for_each_neighbor(s, |_, e, _| m = m.max(q[e as usize]));
    if m.is_finite() {
        m
    } else {
        DEAD_END
    }
}

/// 表格型 Q-learning（ε-greedy，Q 初始化为 0 ⇒ 乐观初始化促进探索）
pub fn q_learning(g: &Graph, goal: u32, episodes: usize, alpha: f64, eps: f64, eval_every: usize, seed: u64) -> (Curve, Vec<f64>) {
    let n = g.num_nodes();
    let dstar = dijkstra_all(g, goal, true);
    let reach: Vec<u32> = (0..n as u32).filter(|&v| v != goal && dstar[v as usize].is_finite()).collect();
    let mut rng = Rng::new(seed);
    let eval_set = rng.sample(&reach, reach.len().min(200));
    let mut q = vec![0.0f64; g.edges.len()];
    let mut curve = Curve::default();
    let max_steps = 3 * n;
    let mut outs: Vec<(u32, u32)> = Vec::with_capacity(8);
    for ep in 0..=episodes {
        if ep % eval_every == 0 {
            let (mut succ, mut gap) = (0usize, 0.0);
            for &s in &eval_set {
                let (mut v, mut c, mut k) = (s, 0.0, 0);
                while v != goal && k < 2 * n {
                    let Some((e, nv)) = greedy_edge(g, &q, v) else { break };
                    c += g.cost[e as usize];
                    v = nv;
                    k += 1;
                }
                if v == goal {
                    succ += 1;
                    gap += c / dstar[s as usize] - 1.0;
                }
            }
            let ve: f64 = reach.iter().map(|&s| ((v_of(g, &q, s, goal) + dstar[s as usize]) / dstar[s as usize]).abs().min(1.0)).sum::<f64>()
                / reach.len() as f64;
            curve.episodes.push(ep);
            curve.success.push(succ as f64 / eval_set.len() as f64);
            curve.gap.push(if succ > 0 { gap / succ as f64 } else { f64::NAN });
            curve.v_err.push(ve);
        }
        if ep == episodes {
            break;
        }
        let mut s = reach[rng.below(reach.len())];
        for _ in 0..max_steps {
            outs.clear();
            g.for_each_neighbor(s, |v, e, _| outs.push((e, v)));
            if outs.is_empty() {
                break;
            }
            let (e, s2) = if rng.f64() < eps {
                outs[rng.below(outs.len())]
            } else {
                greedy_edge(g, &q, s).unwrap()
            };
            let target = -g.cost[e as usize] + v_of(g, &q, s2, goal);
            q[e as usize] += alpha * (target - q[e as usize]);
            s = s2;
            if s == goal {
                break;
            }
        }
    }
    let v: Vec<f64> = (0..n as u32).map(|s| -v_of(g, &q, s, goal)).collect();
    (curve, v)
}

/// 同步值迭代（Bellman 最优算子，等价 Bellman-Ford）：
/// 返回每轮扫描后 "值已精确等于 d*" 的状态比例。至多 (最长最短路跳数) 轮收敛。
pub fn value_iteration(g: &Graph, goal: u32, max_sweeps: usize) -> Vec<f64> {
    let n = g.num_nodes();
    let dstar = dijkstra_all(g, goal, true);
    let reach: Vec<usize> = (0..n).filter(|&v| dstar[v].is_finite()).collect();
    let mut d = vec![f64::INFINITY; n];
    d[goal as usize] = 0.0;
    let mut out = Vec::new();
    for _ in 0..max_sweeps {
        let mut nd = d.clone();
        for s in 0..n as u32 {
            if s == goal {
                continue;
            }
            let mut m = f64::INFINITY;
            g.for_each_neighbor(s, |v, _, c| m = m.min(c + d[v as usize]));
            nd[s as usize] = m;
        }
        d = nd;
        let solved = reach.iter().filter(|&&s| (d[s] - dstar[s]).abs() < 1e-9).count();
        out.push(solved as f64 / reach.len() as f64);
        if solved == reach.len() {
            break;
        }
    }
    out
}
