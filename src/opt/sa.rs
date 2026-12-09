//! 元启发式：模拟退火（Simulated Annealing）求解线性指派问题。
//! 邻域：交换两个机器人的任务；Metropolis 准则以 exp(−Δ/T) 接受劣解；几何降温。
//! 与匈牙利算法（精确最优）对比，可直接度量元启发式的最优性差距与收敛速度。
//! 理论：对数降温 T_k = c / log k 时以概率 1 收敛到全局最优（Hajek 1988），
//! 实用的几何降温只给出"高质量"而无保证。

use crate::rng::Rng;

pub struct SaResult {
    pub assign: Vec<usize>,
    pub cost: f64,
    /// (迭代, 当前最优代价)
    pub curve: Vec<(usize, f64)>,
}

pub fn anneal(a: &[Vec<f64>], iters: usize, t0: f64, t1: f64, seed: u64) -> SaResult {
    let n = a.len();
    let mut rng = Rng::new(seed);
    let mut x: Vec<usize> = (0..n).collect();
    rng.shuffle(&mut x);
    let mut cost: f64 = (0..n).map(|i| a[i][x[i]]).sum();
    let mut best = (x.clone(), cost);
    let mut curve = vec![(0, cost)];
    let alpha = (t1 / t0).powf(1.0 / iters as f64);
    let mut t = t0;
    for k in 1..=iters {
        let i = rng.below(n);
        let j = rng.below(n);
        if i != j {
            let d = a[i][x[j]] + a[j][x[i]] - a[i][x[i]] - a[j][x[j]];
            if d <= 0.0 || rng.f64() < (-d / t).exp() {
                x.swap(i, j);
                cost += d;
                if cost < best.1 - 1e-12 {
                    best = (x.clone(), cost);
                }
            }
        }
        t *= alpha;
        if k % (iters / 200).max(1) == 0 {
            curve.push((k, best.1));
        }
    }
    SaResult { assign: best.0, cost: best.1, curve }
}
