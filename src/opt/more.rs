//! 线性指派问题的更多解法（与匈牙利算法同一问题、同一实例，直接比较最优性差距）：
//!
//! | 方法 | 类型 | 保证 |
//! |---|---|---|
//! | 拍卖算法 Auction(ε)（Bertsekas 1979） | 对偶上升 / 竞价 | cost ≤ OPT + n·ε；整数代价且 ε < 1/n ⇒ 精确 |
//! | 最小费用流 SSP（逐次最短增广路 + 势） | LP / 网络流 | 精确最优（全单模） |
//! | 随机指派 | 基线 | 无 |
//! | 2-opt 局部搜索（从贪心出发） | 局部搜索 | 只保证局部最优（任意两车交换都不再改进） |
//! | 禁忌搜索 Tabu | 元启发式 | 无 |
//! | 遗传算法 GA（顺序交叉 OX + 交换变异） | 元启发式 | 无 |

use super::assign::Assignment;
use crate::rng::Rng;
use std::cmp::Reverse;
use std::collections::BinaryHeap;

fn cost_of(a: &[Vec<f64>], x: &[usize]) -> f64 {
    x.iter().enumerate().map(|(i, &j)| a[i][j]).sum()
}

/* ---------------- 拍卖算法 ---------------- */
/// 返回 (指派, 出价轮数)
pub fn auction(a: &[Vec<f64>], eps: f64) -> (Assignment, usize) {
    let n = a.len();
    // 最大化收益 b_ij = −c_ij
    let mut price = vec![0.0f64; n];
    let mut owner = vec![usize::MAX; n];
    let mut assign = vec![usize::MAX; n];
    let mut free: Vec<usize> = (0..n).rev().collect();
    let mut bids = 0usize;
    while let Some(i) = free.pop() {
        bids += 1;
        let (mut j1, mut v1, mut v2) = (0usize, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for j in 0..n {
            let v = -a[i][j] - price[j];
            if v > v1 {
                v2 = v1;
                v1 = v;
                j1 = j;
            } else if v > v2 {
                v2 = v;
            }
        }
        if v2 == f64::NEG_INFINITY {
            v2 = v1;
        }
        price[j1] += v1 - v2 + eps;
        if owner[j1] != usize::MAX {
            assign[owner[j1]] = usize::MAX;
            free.push(owner[j1]);
        }
        owner[j1] = i;
        assign[i] = j1;
    }
    let cost = cost_of(a, &assign);
    (Assignment { assign, cost, dual: f64::NAN }, bids)
}

/* ---------------- 最小费用流（SSP + Johnson 势 + Dijkstra） ---------------- */
pub fn min_cost_flow(a: &[Vec<f64>]) -> Assignment {
    let n = a.len();
    // 节点：0 = 源，1..=n 车，n+1..=2n 任务，2n+1 = 汇
    let (src, sink, nv) = (0usize, 2 * n + 1, 2 * n + 2);
    // 边表：(to, cap, cost, rev)
    let mut adj: Vec<Vec<(usize, i32, f64, usize)>> = vec![Vec::new(); nv];
    let add = |adj: &mut Vec<Vec<(usize, i32, f64, usize)>>, u: usize, v: usize, c: f64| {
        let (ru, rv) = (adj[v].len(), adj[u].len());
        adj[u].push((v, 1, c, ru));
        adj[v].push((u, 0, -c, rv));
    };
    for i in 0..n {
        add(&mut adj, src, 1 + i, 0.0);
        add(&mut adj, n + 1 + i, sink, 0.0);
        for j in 0..n {
            add(&mut adj, 1 + i, n + 1 + j, a[i][j]);
        }
    }
    let mut pot = vec![0.0f64; nv];
    // 初始势：源 0、车 0、任务 = min_i c_ij、汇 = min_j 任务势（保证约化代价非负）
    for j in 0..n {
        pot[n + 1 + j] = (0..n).map(|i| a[i][j]).fold(f64::INFINITY, f64::min);
    }
    pot[sink] = (0..n).map(|j| pot[n + 1 + j]).fold(f64::INFINITY, f64::min);
    for _ in 0..n {
        let mut d = vec![f64::INFINITY; nv];
        let mut pe: Vec<(usize, usize)> = vec![(usize::MAX, 0); nv];
        d[src] = 0.0;
        let mut pq = BinaryHeap::from([Reverse((crate::algo::util::OrdF(0.0), src))]);
        while let Some(Reverse((crate::algo::util::OrdF(du), u))) = pq.pop() {
            if du > d[u] + 1e-12 {
                continue;
            }
            for (k, &(v, cap, c, _)) in adj[u].iter().enumerate() {
                if cap > 0 {
                    let nd = du + c + pot[u] - pot[v];
                    if nd < d[v] - 1e-12 {
                        d[v] = nd;
                        pe[v] = (u, k);
                        pq.push(Reverse((crate::algo::util::OrdF(nd), v)));
                    }
                }
            }
        }
        for v in 0..nv {
            if d[v].is_finite() {
                pot[v] += d[v];
            }
        }
        let mut v = sink;
        while v != src {
            let (u, k) = pe[v];
            adj[u][k].1 -= 1;
            let r = adj[u][k].3;
            adj[v][r].1 += 1;
            v = u;
        }
    }
    let mut assign = vec![0usize; n];
    for i in 0..n {
        for &(v, cap, _, _) in &adj[1 + i] {
            if (n + 1..=2 * n).contains(&v) && cap == 0 {
                assign[i] = v - n - 1;
            }
        }
    }
    let cost = cost_of(a, &assign);
    Assignment { assign, cost, dual: pot[sink] - pot[src] }
}

/* ---------------- 随机 / 局部搜索 ---------------- */
pub fn random_assign(a: &[Vec<f64>], seed: u64) -> Assignment {
    let mut x: Vec<usize> = (0..a.len()).collect();
    Rng::new(seed).shuffle(&mut x);
    let cost = cost_of(a, &x);
    Assignment { assign: x, cost, dual: f64::NAN }
}

/// 最优改进 2-交换局部搜索。返回 (解, 改进步数)
pub fn local_search(a: &[Vec<f64>], start: Vec<usize>) -> (Assignment, usize) {
    let n = a.len();
    let mut x = start;
    let mut steps = 0;
    loop {
        let mut best = (-1e-12, 0, 0);
        for i in 0..n {
            for j in i + 1..n {
                let d = a[i][x[j]] + a[j][x[i]] - a[i][x[i]] - a[j][x[j]];
                if d < best.0 {
                    best = (d, i, j);
                }
            }
        }
        if best.0 >= -1e-12 {
            break;
        }
        x.swap(best.1, best.2);
        steps += 1;
    }
    let cost = cost_of(a, &x);
    (Assignment { assign: x, cost, dual: f64::NAN }, steps)
}

/* ---------------- 禁忌搜索 ---------------- */
pub fn tabu(a: &[Vec<f64>], iters: usize, tenure: usize, seed: u64) -> (Assignment, Vec<(usize, f64)>) {
    let n = a.len();
    let mut x: Vec<usize> = (0..n).collect();
    Rng::new(seed).shuffle(&mut x);
    let mut cost = cost_of(a, &x);
    let mut best = (x.clone(), cost);
    // tabu[i][j]：车 i 重新拿回任务 j 的禁忌截止迭代
    let mut tl = vec![vec![0usize; n]; n];
    let mut curve = vec![(0, cost)];
    for k in 1..=iters {
        let mut mv: Option<(f64, usize, usize)> = None;
        for i in 0..n {
            for j in i + 1..n {
                let d = a[i][x[j]] + a[j][x[i]] - a[i][x[i]] - a[j][x[j]];
                let is_tabu = tl[i][x[j]] > k || tl[j][x[i]] > k;
                // 特赦：能刷新全局最优则无视禁忌
                if is_tabu && cost + d >= best.1 - 1e-9 {
                    continue;
                }
                if mv.map_or(true, |m| d < m.0) {
                    mv = Some((d, i, j));
                }
            }
        }
        let Some((d, i, j)) = mv else { break };
        tl[i][x[i]] = k + tenure;
        tl[j][x[j]] = k + tenure;
        x.swap(i, j);
        cost += d;
        if cost < best.1 - 1e-9 {
            best = (x.clone(), cost);
        }
        if k % (iters / 100).max(1) == 0 {
            curve.push((k, best.1));
        }
    }
    (Assignment { assign: best.0, cost: best.1, dual: f64::NAN }, curve)
}

/* ---------------- 遗传算法 ---------------- */
pub fn genetic(a: &[Vec<f64>], pop: usize, gens: usize, pm: f64, seed: u64) -> (Assignment, Vec<(usize, f64)>) {
    let n = a.len();
    let mut rng = Rng::new(seed);
    let mut p: Vec<(Vec<usize>, f64)> = (0..pop)
        .map(|_| {
            let mut x: Vec<usize> = (0..n).collect();
            rng.shuffle(&mut x);
            let c = cost_of(a, &x);
            (x, c)
        })
        .collect();
    let mut curve = Vec::new();
    for gen in 0..gens {
        p.sort_by(|x, y| x.1.total_cmp(&y.1));
        if gen % (gens / 100).max(1) == 0 {
            curve.push((gen * pop, p[0].1));
        }
        let elite = (pop / 10).max(1);
        let mut next: Vec<(Vec<usize>, f64)> = p[..elite].to_vec();
        while next.len() < pop {
            let pick = |rng: &mut Rng| {
                let (i, j) = (rng.below(pop), rng.below(pop));
                if p[i].1 < p[j].1 { i } else { j }
            };
            let (pa, pb) = (pick(&mut rng), pick(&mut rng));
            // 顺序交叉 OX
            let (l, r) = {
                let (x, y) = (rng.below(n), rng.below(n));
                (x.min(y), x.max(y))
            };
            let mut child = vec![usize::MAX; n];
            let mut used = vec![false; n];
            for k in l..=r {
                child[k] = p[pa].0[k];
                used[child[k]] = true;
            }
            let mut it = p[pb].0.iter().filter(|&&v| !used[v]);
            for k in (0..n).filter(|k| *k < l || *k > r) {
                child[k] = *it.next().unwrap();
            }
            if rng.f64() < pm {
                let (i, j) = (rng.below(n), rng.below(n));
                child.swap(i, j);
            }
            let c = cost_of(a, &child);
            next.push((child, c));
        }
        p = next;
    }
    p.sort_by(|x, y| x.1.total_cmp(&y.1));
    curve.push((gens * pop, p[0].1));
    let (x, c) = p.swap_remove(0);
    (Assignment { assign: x, cost: c, dual: f64::NAN }, curve)
}
