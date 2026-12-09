//! 多目标进化算法 NSGA-II（Deb et al. 2002）求解双目标路径（f1 = 里程，f2 = 转向次数）。
//! 与 pareto.rs 的精确标签法对照：用超体积（hypervolume）比度量近似前沿的质量。
//!
//! 编码：节点序列路径。
//! - 初始化：随机扰动边代价 c_e·(1+σ·U) 后的最短路，外加随机途经点；
//! - 交叉：两条路径的公共节点处拼接（前缀 A + 后缀 B），去环；
//! - 变异：随机截取路径段 [i, j]，用扰动代价的最短路替换；
//! - 选择：非支配排序 + 拥挤距离。

use super::pareto::is_turn;
use super::more::astar_cost;
use crate::graph::{Graph, GraphView};
use crate::rng::Rng;
use std::collections::HashMap;

#[derive(Clone)]
pub struct Ind {
    pub path: Vec<u32>,
    pub f1: f64,
    pub f2: f64,
}

fn edge_of(g: &Graph, u: u32, v: u32) -> Option<u32> {
    let mut best: Option<(u32, f64)> = None;
    g.for_each_neighbor(u, |w, e, _| {
        if w == v && best.map_or(true, |b| g.edges[e as usize].length < b.1) {
            best = Some((e, g.edges[e as usize].length));
        }
    });
    best.map(|b| b.0)
}

pub fn eval(g: &Graph, path: &[u32]) -> Option<(f64, f64)> {
    let (mut f1, mut f2, mut prev) = (0.0, 0.0, u32::MAX);
    for w in path.windows(2) {
        let e = edge_of(g, w[0], w[1])?;
        f1 += g.edges[e as usize].length;
        if prev != u32::MAX && is_turn(g, prev, e) {
            f2 += 1.0;
        }
        prev = e;
    }
    Some((f1, f2))
}

fn remove_loops(p: Vec<u32>) -> Vec<u32> {
    let mut out: Vec<u32> = Vec::with_capacity(p.len());
    let mut pos: HashMap<u32, usize> = HashMap::new();
    for v in p {
        if let Some(&i) = pos.get(&v) {
            for x in out.drain(i + 1..) {
                pos.remove(&x);
            }
        } else {
            pos.insert(v, out.len());
            out.push(v);
        }
    }
    out
}

/// 在扰动代价下的最短路
fn noisy_sp(g: &Graph, a: u32, b: u32, sigma: f64, rng: &mut Rng) -> Option<Vec<u32>> {
    // 乘性噪声 ≥ 1 ⇒ 原启发式仍可采纳
    let cost: Vec<f64> = g.cost.iter().map(|c| c * (1.0 + sigma * rng.f64())).collect();
    astar_cost(g, a, b, &cost)
}

fn dominates(a: &Ind, b: &Ind) -> bool {
    a.f1 <= b.f1 && a.f2 <= b.f2 && (a.f1 < b.f1 || a.f2 < b.f2)
}

/// 非支配排序，返回各前沿（下标）
fn fronts(pop: &[Ind]) -> Vec<Vec<usize>> {
    let n = pop.len();
    let mut dom_cnt = vec![0usize; n];
    let mut dominated: Vec<Vec<usize>> = vec![Vec::new(); n];
    for i in 0..n {
        for j in 0..n {
            if i != j && dominates(&pop[i], &pop[j]) {
                dominated[i].push(j);
            } else if i != j && dominates(&pop[j], &pop[i]) {
                dom_cnt[i] += 1;
            }
        }
    }
    let mut fs = vec![(0..n).filter(|&i| dom_cnt[i] == 0).collect::<Vec<_>>()];
    loop {
        let mut next = Vec::new();
        for &i in fs.last().unwrap() {
            for &j in &dominated[i] {
                dom_cnt[j] -= 1;
                if dom_cnt[j] == 0 {
                    next.push(j);
                }
            }
        }
        if next.is_empty() {
            break;
        }
        fs.push(next);
    }
    fs
}

fn crowding(pop: &[Ind], f: &[usize]) -> Vec<f64> {
    let mut d = vec![0.0; f.len()];
    for k in 0..2 {
        let key = |i: usize| if k == 0 { pop[f[i]].f1 } else { pop[f[i]].f2 };
        let mut idx: Vec<usize> = (0..f.len()).collect();
        idx.sort_by(|&a, &b| key(a).total_cmp(&key(b)));
        let (lo, hi) = (key(idx[0]), key(*idx.last().unwrap()));
        d[idx[0]] = f64::INFINITY;
        d[*idx.last().unwrap()] = f64::INFINITY;
        if hi - lo < 1e-12 {
            continue;
        }
        for w in 1..idx.len().saturating_sub(1) {
            d[idx[w]] += (key(idx[w + 1]) - key(idx[w - 1])) / (hi - lo);
        }
    }
    d
}

/// 二维超体积（最小化，参考点 r）
pub fn hypervolume(pts: &[(f64, f64)], r: (f64, f64)) -> f64 {
    let mut p: Vec<(f64, f64)> = pts.iter().copied().filter(|&(a, b)| a < r.0 && b < r.1).collect();
    p.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.total_cmp(&b.1)));
    let (mut hv, mut best2) = (0.0, r.1);
    for (a, b) in p {
        if b < best2 {
            hv += (r.0 - a) * (best2 - b);
            best2 = b;
        }
    }
    hv
}

pub struct NsgaResult {
    pub front: Vec<(f64, f64)>,
    /// 每代第一前沿
    pub history: Vec<Vec<(f64, f64)>>,
    pub evals: usize,
}

pub fn nsga2(g: &Graph, pool: &[u32], s: u32, t: u32, pop_size: usize, gens: usize, seed: u64) -> NsgaResult {
    let mut rng = Rng::new(seed);
    let mut evals = 0usize;
    let mk = |p: Vec<u32>, evals: &mut usize| -> Option<Ind> {
        let p = remove_loops(p);
        *evals += 1;
        eval(g, &p).map(|(f1, f2)| Ind { path: p, f1, f2 })
    };
    let mut pop: Vec<Ind> = Vec::new();
    let mut guard = 0;
    while pop.len() < pop_size && guard < pop_size * 10 {
        guard += 1;
        let p = if rng.f64() < 0.5 {
            noisy_sp(g, s, t, 1.0, &mut rng)
        } else {
            let w = pool[rng.below(pool.len())];
            match (noisy_sp(g, s, w, 0.5, &mut rng), noisy_sp(g, w, t, 0.5, &mut rng)) {
                (Some(mut a), Some(b)) => {
                    a.extend_from_slice(&b[1..]);
                    Some(a)
                }
                _ => None,
            }
        };
        if let Some(i) = p.and_then(|p| mk(p, &mut evals)) {
            pop.push(i);
        }
    }
    let mut history = Vec::new();
    for _ in 0..gens {
        // 生成子代
        let mut kids = Vec::with_capacity(pop_size);
        let tour = |rng: &mut Rng, pop: &[Ind]| {
            let (a, b) = (rng.below(pop.len()), rng.below(pop.len()));
            if dominates(&pop[b], &pop[a]) { b } else { a }
        };
        while kids.len() < pop_size {
            let (a, b) = (tour(&mut rng, &pop), tour(&mut rng, &pop));
            let mut child = pop[a].path.clone();
            // 交叉：公共内部节点处拼接
            let pb: HashMap<u32, usize> = pop[b].path.iter().enumerate().map(|(i, &v)| (v, i)).collect();
            let common: Vec<(usize, usize)> = pop[a].path.iter().enumerate().skip(1)
                .filter_map(|(i, v)| pb.get(v).map(|&j| (i, j))).filter(|&(i, _)| i + 1 < pop[a].path.len()).collect();
            if !common.is_empty() && rng.f64() < 0.9 {
                let (i, j) = common[rng.below(common.len())];
                child.truncate(i);
                child.extend_from_slice(&pop[b].path[j..]);
            }
            // 变异：替换一段
            if rng.f64() < 0.5 && child.len() > 3 {
                let i = rng.below(child.len() - 2);
                let j = (i + 2 + rng.below(child.len() - i - 2)).min(child.len() - 1);
                if let Some(seg) = noisy_sp(g, child[i], child[j], 2.0, &mut rng) {
                    let mut c2 = child[..i].to_vec();
                    c2.extend_from_slice(&seg);
                    c2.extend_from_slice(&child[j + 1..]);
                    child = c2;
                }
            }
            if let Some(ind) = mk(child, &mut evals) {
                kids.push(ind);
            }
        }
        pop.extend(kids);
        // 去重（同目标值只留一个）
        pop.sort_by(|a, b| a.f1.total_cmp(&b.f1).then(a.f2.total_cmp(&b.f2)));
        pop.dedup_by(|a, b| (a.f1 - b.f1).abs() < 1e-9 && a.f2 == b.f2);
        // 环境选择
        let fs = fronts(&pop);
        let mut next: Vec<Ind> = Vec::with_capacity(pop_size);
        for f in &fs {
            if next.len() + f.len() <= pop_size {
                next.extend(f.iter().map(|&i| pop[i].clone()));
            } else {
                let cd = crowding(&pop, f);
                let mut idx: Vec<usize> = (0..f.len()).collect();
                idx.sort_by(|&a, &b| cd[b].total_cmp(&cd[a]));
                for &k in idx.iter().take(pop_size - next.len()) {
                    next.push(pop[f[k]].clone());
                }
                break;
            }
        }
        pop = next;
        let f0 = &fronts(&pop)[0];
        history.push(f0.iter().map(|&i| (pop[i].f1, pop[i].f2)).collect());
    }
    let front = history.last().cloned().unwrap_or_default();
    NsgaResult { front, history, evals }
}
