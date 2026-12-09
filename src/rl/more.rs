//! 什么时候值得用强化学习？——在同一张图上构造三类“规划器的模型不对”的环境：
//!
//! 1. 随机转移（打滑 / 被挤到旁边通道）：沿边 e 行驶时以概率 p_e 被随机送到 s 的另一个出边终点。
//!    确定性规划器（每步重新 A*）看不见这种风险；MDP 最优策略会主动避开“滑了就很亏”的区域。
//! 2. 隐藏拥堵：真实代价 = 名义代价 × m（只在部分边上，地图里没有）。规划器按地图走；
//!    无模型学习直接从经验中得到真实代价。
//! 3. 非平稳：拥堵区域中途改变，常数学习率的 TD 方法会重新适应。
//!
//! 方法：值迭代（有真实模型，理论最优）、策略迭代、Q-learning、SARSA、Expected SARSA、Dyna-Q（学模型再规划）。
//! 评价：对每个策略做精确策略评估，得到期望代价 V^π(s)，与 V*(s) 比较。

use crate::algo::util::{dijkstra_all, OrdF};
use crate::graph::{Graph, GraphView};
use crate::rng::Rng;
use std::cmp::Reverse;
use std::collections::BinaryHeap;

pub struct Env<'a> {
    pub g: &'a Graph,
    pub goal: u32,
    /// 真实代价
    pub cost: Vec<f64>,
    /// 每条边的打滑概率
    pub slip: Vec<f64>,
    /// 能到达终点的节点
    pub ok: Vec<bool>,
    /// 每个节点的可用出边（终点可达）
    pub outs: Vec<Vec<(u32, u32)>>,
}

impl<'a> Env<'a> {
    pub fn new(g: &'a Graph, goal: u32, cost: Vec<f64>, slip: Vec<f64>) -> Self {
        let d = dijkstra_all(g, goal, true);
        let ok: Vec<bool> = d.iter().map(|x| x.is_finite()).collect();
        let outs = (0..g.num_nodes() as u32)
            .map(|s| {
                let mut v = Vec::new();
                g.for_each_neighbor(s, |w, e, _| {
                    if ok[w as usize] {
                        v.push((e, w))
                    }
                });
                v
            })
            .collect();
        Env { g, goal, cost, slip, ok, outs }
    }
    pub fn states(&self) -> Vec<u32> {
        (0..self.g.num_nodes() as u32).filter(|&s| s != self.goal && self.ok[s as usize]).collect()
    }
    /// 期望代价 Q(s,e) = (1-p)(c_e + V(d_e)) + p · mean_{e'}(c_e' + V(d_e'))
    #[inline]
    pub fn q(&self, v: &[f64], s: u32, e: u32, w: u32) -> f64 {
        let p = self.slip[e as usize];
        let direct = self.cost[e as usize] + v[w as usize];
        if p <= 0.0 {
            return direct;
        }
        let o = &self.outs[s as usize];
        let avg = o.iter().map(|&(e2, w2)| self.cost[e2 as usize] + v[w2 as usize]).sum::<f64>() / o.len() as f64;
        (1.0 - p) * direct + p * avg
    }
    pub fn step(&self, s: u32, e: u32, w: u32, rng: &mut Rng) -> (u32, f64) {
        if rng.f64() < self.slip[e as usize] {
            let o = &self.outs[s as usize];
            let (e2, w2) = o[rng.below(o.len())];
            (w2, self.cost[e2 as usize])
        } else {
            (w, self.cost[e as usize])
        }
    }
}

/// 值迭代（Gauss–Seidel），返回 (V*, 扫描轮数)
pub fn value_iteration(env: &Env) -> (Vec<f64>, usize) {
    let n = env.g.num_nodes();
    // 用确定性最短路初始化（上界附近），加速收敛
    let mut v: Vec<f64> = dijkstra_all(env.g, env.goal, true);
    v[env.goal as usize] = 0.0;
    let states = env.states();
    let mut sweeps = 0;
    loop {
        sweeps += 1;
        let mut delta: f64 = 0.0;
        for &s in &states {
            let best = env.outs[s as usize].iter().map(|&(e, w)| env.q(&v, s, e, w)).fold(f64::INFINITY, f64::min);
            delta = delta.max((best - v[s as usize]).abs());
            v[s as usize] = best;
        }
        if delta < 1e-9 || sweeps > 100_000 {
            break;
        }
    }
    let _ = n;
    (v, sweeps)
}

/// 精确策略评估：pi[s] = 选择的边（u32::MAX 表示无）。
/// 先在“策略支撑图”上判定哪些状态以概率 1 到达终点（正常策略），其余记为 ∞；再对正常状态迭代求解。
pub fn evaluate(env: &Env, pi: &[u32]) -> Vec<f64> {
    let n = env.g.num_nodes();
    let succ = |s: u32| -> Vec<u32> {
        let e = pi[s as usize];
        if e == u32::MAX {
            return Vec::new();
        }
        let mut v = vec![env.g.edges[e as usize].dst];
        if env.slip[e as usize] > 0.0 {
            v.extend(env.outs[s as usize].iter().map(|x| x.1));
        }
        v
    };
    let states = env.states();
    let mut pred: Vec<Vec<u32>> = vec![Vec::new(); n];
    let mut sx: Vec<Vec<u32>> = vec![Vec::new(); n];
    for &s in &states {
        sx[s as usize] = succ(s);
        for &w in &sx[s as usize] {
            pred[w as usize].push(s);
        }
    }
    // R：能以正概率到达终点
    let mut can = vec![false; n];
    can[env.goal as usize] = true;
    let mut st = vec![env.goal];
    while let Some(u) = st.pop() {
        for &p in &pred[u as usize] {
            if !can[p as usize] {
                can[p as usize] = true;
                st.push(p);
            }
        }
    }
    // 能到达 R 之外的状态 ⇒ 不正常
    let mut bad = vec![false; n];
    let mut st: Vec<u32> = states.iter().copied().filter(|&s| !can[s as usize] || sx[s as usize].is_empty()).collect();
    for &s in &st {
        bad[s as usize] = true;
    }
    while let Some(u) = st.pop() {
        for &p in &pred[u as usize] {
            if !bad[p as usize] {
                bad[p as usize] = true;
                st.push(p);
            }
        }
    }
    let good: Vec<u32> = states.iter().copied().filter(|&s| !bad[s as usize]).collect();
    let mut v = vec![0.0f64; n];
    for _ in 0..200_000 {
        let mut delta: f64 = 0.0;
        for &s in &good {
            let e = pi[s as usize];
            let nv = env.q(&v, s, e, env.g.edges[e as usize].dst);
            delta = delta.max((nv - v[s as usize]).abs());
            v[s as usize] = nv;
        }
        if delta < 1e-9 {
            break;
        }
    }
    for s in 0..n {
        if bad[s] {
            v[s] = f64::INFINITY;
        }
    }
    v
}

pub fn greedy_from_v(env: &Env, v: &[f64]) -> Vec<u32> {
    (0..env.g.num_nodes() as u32)
        .map(|s| {
            env.outs[s as usize].iter().min_by(|a, b| env.q(v, s, a.0, a.1).total_cmp(&env.q(v, s, b.0, b.1))).map_or(u32::MAX, |x| x.0)
        })
        .collect()
}

/// 确定性“每步重规划”策略：在给定代价 cost 的图上走最短路的第一条边（= 每步跑一次 A* 的 MPC）
pub fn replanning_policy(env: &Env, cost: &[f64]) -> Vec<u32> {
    let n = env.g.num_nodes();
    let mut d = vec![f64::INFINITY; n];
    d[env.goal as usize] = 0.0;
    let mut pq = BinaryHeap::from([Reverse((OrdF(0.0), env.goal))]);
    while let Some(Reverse((OrdF(du), u))) = pq.pop() {
        if du > d[u as usize] {
            continue;
        }
        env.g.for_each_pred(u, |p, e, _| {
            let nd = du + cost[e as usize];
            if nd < d[p as usize] {
                d[p as usize] = nd;
                pq.push(Reverse((OrdF(nd), p)));
            }
        });
    }
    (0..n as u32)
        .map(|s| env.outs[s as usize].iter().min_by(|a, b| (cost[a.0 as usize] + d[a.1 as usize]).total_cmp(&(cost[b.0 as usize] + d[b.1 as usize]))).map_or(u32::MAX, |x| x.0))
        .collect()
}

/// 策略迭代：返回 (策略, 迭代次数)
pub fn policy_iteration(env: &Env, init: Vec<u32>) -> (Vec<u32>, usize) {
    let mut pi = init;
    for it in 1..200 {
        let v = evaluate(env, &pi);
        let mut changed = false;
        for s in env.states() {
            let cur = env.q(&v, s, pi[s as usize], env.g.edges[pi[s as usize] as usize].dst);
            let (be, bq) = env.outs[s as usize].iter().map(|&(e, w)| (e, env.q(&v, s, e, w))).min_by(|a, b| a.1.total_cmp(&b.1)).unwrap();
            if bq < cur - 1e-9 {
                pi[s as usize] = be;
                changed = true;
            }
        }
        if !changed {
            return (pi, it);
        }
    }
    (pi, 200)
}

#[derive(Clone, Copy, Debug)]
pub enum Method {
    Q,
    Sarsa,
    ExpSarsa,
    /// Dyna-Q：每步真实交互后再做 k 次基于已学模型的模拟更新
    Dyna(usize),
}

#[derive(Default, Debug, Clone)]
pub struct Curve {
    pub episodes: Vec<usize>,
    pub steps: Vec<usize>,
    /// 平均 V^π / V*（只对到达的状态）
    pub ratio: Vec<f64>,
    /// 策略能到达终点的状态比例
    pub success: Vec<f64>,
}

/// 多阶段 TD 控制：phases[k] 依次作为真实环境，各训练 eps_per_phase 回合（Q 表跨阶段保留）
pub fn td_learn(phases: &[&Env], eps_per_phase: usize, method: Method, alpha: f64, eps: f64, eval_every: usize, seed: u64) -> (Curve, Vec<u32>) {
    let env0 = phases[0];
    let g = env0.g;
    let n = g.num_nodes();
    let m = g.edges.len();
    let mut q = vec![0.0f64; m];
    let mut rng = Rng::new(seed);
    let states = env0.states();
    let eval_set: Vec<u32> = rng.sample(&states, states.len().min(150));
    let mut model: Vec<Vec<(u32, f64)>> = vec![Vec::new(); m];
    let mut seen_sa: Vec<(u32, u32)> = Vec::new();
    let mut curve = Curve::default();
    let mut steps = 0usize;
    let vmin = |q: &[f64], env: &Env, s: u32| -> f64 {
        if s == env.goal {
            0.0
        } else {
            env.outs[s as usize].iter().map(|&(e, _)| q[e as usize]).fold(f64::INFINITY, f64::min)
        }
    };
    let pick = |q: &[f64], env: &Env, s: u32, rng: &mut Rng| -> (u32, u32) {
        let o = &env.outs[s as usize];
        if rng.f64() < eps {
            o[rng.below(o.len())]
        } else {
            *o.iter().min_by(|a, b| q[a.0 as usize].total_cmp(&q[b.0 as usize])).unwrap()
        }
    };
    let greedy = |q: &[f64], env: &Env| -> Vec<u32> {
        (0..n as u32).map(|s| env.outs[s as usize].iter().min_by(|a, b| q[a.0 as usize].total_cmp(&q[b.0 as usize])).map_or(u32::MAX, |x| x.0)).collect()
    };
    let mut ep_total = 0usize;
    for env in phases {
        let (vstar, _) = value_iteration(env);
        for ep in 0..=eps_per_phase {
            if ep % eval_every == 0 {
                let pi = greedy(&q, env);
                let v = evaluate(env, &pi);
                let ok: Vec<f64> = eval_set.iter().filter(|&&s| v[s as usize].is_finite()).map(|&s| v[s as usize] / vstar[s as usize]).collect();
                curve.episodes.push(ep_total + ep);
                curve.steps.push(steps);
                curve.ratio.push(if ok.is_empty() { f64::NAN } else { ok.iter().sum::<f64>() / ok.len() as f64 });
                curve.success.push(ok.len() as f64 / eval_set.len() as f64);
            }
            if ep == eps_per_phase {
                break;
            }
            let mut s = states[rng.below(states.len())];
            let mut a = pick(&q, env, s, &mut rng);
            for _ in 0..3 * n {
                let (s2, c) = env.step(s, a.0, a.1, &mut rng);
                steps += 1;
                let a2 = if s2 == env.goal { (u32::MAX, s2) } else { pick(&q, env, s2, &mut rng) };
                let next = if s2 == env.goal {
                    0.0
                } else {
                    match method {
                        Method::Sarsa => q[a2.0 as usize],
                        Method::ExpSarsa => {
                            let o = &env.outs[s2 as usize];
                            let mn = vmin(&q, env, s2);
                            let mean = o.iter().map(|&(e, _)| q[e as usize]).sum::<f64>() / o.len() as f64;
                            (1.0 - eps) * mn + eps * mean
                        }
                        _ => vmin(&q, env, s2),
                    }
                };
                let e = a.0 as usize;
                q[e] += alpha * (c + next - q[e]);
                if let Method::Dyna(k) = method {
                    if model[e].is_empty() {
                        seen_sa.push((s, a.0));
                    }
                    if model[e].len() < 32 {
                        model[e].push((s2, c));
                    } else {
                        let r = rng.below(32);
                        model[e][r] = (s2, c);
                    }
                    for _ in 0..k {
                        let (_, me) = seen_sa[rng.below(seen_sa.len())];
                        let obs = &model[me as usize];
                        let (ms2, mc) = obs[rng.below(obs.len())];
                        let nx = vmin(&q, env, ms2);
                        q[me as usize] += alpha * (mc + nx - q[me as usize]);
                    }
                }
                if s2 == env.goal {
                    break;
                }
                s = s2;
                a = a2;
            }
        }
        ep_total += eps_per_phase;
    }
    let pi = greedy(&q, phases[phases.len() - 1]);
    (curve, pi)
}
