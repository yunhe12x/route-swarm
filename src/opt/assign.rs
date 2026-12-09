//! 线性指派问题（LAP）：
//!   min Σ_ij c_ij x_ij   s.t. Σ_j x_ij = 1, Σ_i x_ij = 1, x_ij ∈ {0,1}
//! 约束矩阵是二部图关联矩阵 ⇒ 全单模（TU）⇒ LP 松弛的顶点都是整数 ⇒ 可用 LP 对偶精确求解。
//! 匈牙利算法（Kuhn–Munkres，O(n³)）维护对偶可行势 u_i + v_j ≤ c_ij，
//! 结束时满足互补松弛 ⇒ 原始解最优，且 Σu + Σv = 最优值（对偶证书）。

pub struct Assignment {
    /// row i → column assign[i]
    pub assign: Vec<usize>,
    pub cost: f64,
    /// 对偶目标 Σu+Σv（应与 cost 相等）
    pub dual: f64,
}

pub fn hungarian(a: &[Vec<f64>]) -> Assignment {
    let n = a.len();
    let m = a[0].len();
    assert!(n <= m);
    const INF: f64 = f64::INFINITY;
    let mut u = vec![0.0; n + 1];
    let mut v = vec![0.0; m + 1];
    let mut p = vec![0usize; m + 1];
    let mut way = vec![0usize; m + 1];
    for i in 1..=n {
        p[0] = i;
        let mut j0 = 0usize;
        let mut minv = vec![INF; m + 1];
        let mut used = vec![false; m + 1];
        loop {
            used[j0] = true;
            let i0 = p[j0];
            let mut delta = INF;
            let mut j1 = 0usize;
            for j in 1..=m {
                if !used[j] {
                    let cur = a[i0 - 1][j - 1] - u[i0] - v[j];
                    if cur < minv[j] {
                        minv[j] = cur;
                        way[j] = j0;
                    }
                    if minv[j] < delta {
                        delta = minv[j];
                        j1 = j;
                    }
                }
            }
            for j in 0..=m {
                if used[j] {
                    u[p[j]] += delta;
                    v[j] -= delta;
                } else {
                    minv[j] -= delta;
                }
            }
            j0 = j1;
            if p[j0] == 0 {
                break;
            }
        }
        loop {
            let j1 = way[j0];
            p[j0] = p[j1];
            j0 = j1;
            if j0 == 0 {
                break;
            }
        }
    }
    let mut assign = vec![0usize; n];
    for j in 1..=m {
        if p[j] != 0 {
            assign[p[j] - 1] = j - 1;
        }
    }
    let cost = (0..n).map(|i| a[i][assign[i]]).sum();
    let dual = u[1..].iter().sum::<f64>() + v[1..].iter().filter(|x| x.is_finite()).sum::<f64>();
    Assignment { assign, cost, dual }
}

/// 贪心：每次选全局最便宜的 (机器人, 任务) 对
pub fn greedy(a: &[Vec<f64>]) -> Assignment {
    let n = a.len();
    let mut pairs: Vec<(f64, usize, usize)> =
        (0..n).flat_map(|i| (0..a[i].len()).map(move |j| (a[i][j], i, j))).collect();
    pairs.sort_by(|x, y| x.0.total_cmp(&y.0));
    let mut ri = vec![false; n];
    let mut cj = vec![false; a[0].len()];
    let mut assign = vec![0; n];
    let mut cost = 0.0;
    for (c, i, j) in pairs {
        if !ri[i] && !cj[j] {
            ri[i] = true;
            cj[j] = true;
            assign[i] = j;
            cost += c;
        }
    }
    Assignment { assign, cost, dual: f64::NAN }
}
