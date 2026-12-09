//! 面向大规模的 MAPF 方法：
//! - PIBT（Okumura et al. 2019）：每个时间步只决定“下一步去哪”，按优先级逐车选最接近终点的空邻居；
//!   被挡住的低优先级车通过“优先级继承”被递归推开，推不开则回溯。每步 O(N·Δ)，无最优保证，一次性 MAPF 中不完备。
//! - LaCAM（Okumura 2023）：在“全体车辆的配置”空间做深度优先搜索，用 PIBT 作为后继配置生成器，
//!   并用逐车追加的低层约束惰性枚举其余后继 ⇒ 完备（有解必找到），但不保证最优。
//! - 联合状态 A*：状态 = 全体车辆位置，同步移动；h = Σ 跳数距离 ⇒ 最优（每步代价 = 未到达车辆数），
//!   但分支因子 (Δ+1)^N，用于直观展示“联合状态空间指数爆炸”。

use super::{Instance, MPath, Solution};
use crate::algo::util::INF_U;
use crate::graph::{Graph, GraphView};
use crate::rng::Rng;
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, VecDeque};
use std::time::{Duration, Instant};

const NONE: u32 = u32::MAX;

/// 一步 PIBT 的工作区
struct Step<'a> {
    g: &'a Graph,
    h: &'a [Vec<u32>],
    cur: &'a [u32],
    next: Vec<u32>,
    occ_now: HashMap<u32, usize>,
    occ_next: HashMap<u32, usize>,
    rng: Rng,
}

impl<'a> Step<'a> {
    fn new(g: &'a Graph, h: &'a [Vec<u32>], cur: &'a [u32], seed: u64) -> Self {
        let occ_now = cur.iter().enumerate().map(|(i, &v)| (v, i)).collect();
        Step { g, h, cur, next: vec![NONE; cur.len()], occ_now, occ_next: HashMap::new(), rng: Rng::new(seed) }
    }
    /// 固定某车的下一步（LaCAM 低层约束）。返回是否合法
    fn fix(&mut self, i: usize, v: u32) -> bool {
        if self.occ_next.contains_key(&v) {
            return false;
        }
        // 与已固定车辆对穿
        if let Some(&j) = self.occ_now.get(&v) {
            if j != i && self.next[j] == self.cur[i] {
                return false;
            }
        }
        self.next[i] = v;
        self.occ_next.insert(v, i);
        true
    }
    fn pibt(&mut self, i: usize, parent: Option<usize>) -> bool {
        let vi = self.cur[i];
        let mut cand: Vec<u32> = vec![vi];
        self.g.for_each_neighbor(vi, |u, _, _| {
            if self.h[i][u as usize] != INF_U {
                cand.push(u)
            }
        });
        self.rng.shuffle(&mut cand);
        let hi = &self.h[i];
        cand.sort_by_key(|&u| hi[u as usize]);
        for v in cand {
            if self.occ_next.contains_key(&v) {
                continue;
            }
            if let Some(p) = parent {
                if v == self.cur[p] {
                    continue;
                }
            }
            // 与已决定的车对穿
            if let Some(&k) = self.occ_now.get(&v) {
                if k != i && self.next[k] == vi {
                    continue;
                }
            }
            self.next[i] = v;
            self.occ_next.insert(v, i);
            if let Some(&k) = self.occ_now.get(&v) {
                if k != i && self.next[k] == NONE && !self.pibt(k, Some(i)) {
                    self.occ_next.remove(&v);
                    self.next[i] = NONE;
                    continue;
                }
            }
            return true;
        }
        // 原地等待（可能与他人冲突 ⇒ 无效）
        if self.occ_next.contains_key(&vi) {
            return false;
        }
        self.next[i] = vi;
        self.occ_next.insert(vi, i);
        false
    }
    fn run(mut self, order: &[usize]) -> Option<Vec<u32>> {
        for &i in order {
            if self.next[i] == NONE {
                self.pibt(i, None);
            }
        }
        if self.next.iter().any(|&x| x == NONE) {
            return None;
        }
        // 最终合法性检查
        let mut seen: HashMap<u32, usize> = HashMap::new();
        for (i, &v) in self.next.iter().enumerate() {
            if seen.insert(v, i).is_some() {
                return None;
            }
            if let Some(&k) = self.occ_now.get(&v) {
                if k != i && self.next[k] == self.cur[i] {
                    return None;
                }
            }
        }
        Some(self.next)
    }
}

fn to_paths(configs: &[Vec<u32>], goals: &[u32]) -> Vec<MPath> {
    let n = goals.len();
    (0..n)
        .map(|i| {
            let mut p: Vec<u32> = configs.iter().map(|c| c[i]).collect();
            // 截到最后一次到达终点
            while p.len() > 1 && p[p.len() - 1] == goals[i] && p[p.len() - 2] == goals[i] {
                p.pop();
            }
            p
        })
        .collect()
}

pub fn pibt(g: &Graph, inst: &Instance, h: &[Vec<u32>], max_steps: usize, seed: u64) -> Solution {
    let t0 = Instant::now();
    let n = inst.starts.len();
    let mut cur = inst.starts.clone();
    let mut configs = vec![cur.clone()];
    let mut rng = Rng::new(seed);
    // 优先级：未到达的车逐步累加，到达后重置；随机小数打破平局
    let mut pr: Vec<f64> = (0..n).map(|_| rng.f64() * 0.1).collect();
    let mut ok = false;
    for step in 0..max_steps {
        if cur.iter().zip(&inst.goals).all(|(a, b)| a == b) {
            ok = true;
            break;
        }
        for i in 0..n {
            if cur[i] == inst.goals[i] {
                pr[i] = pr[i].fract();
            } else {
                pr[i] += 1.0;
            }
        }
        let mut order: Vec<usize> = (0..n).collect();
        order.sort_by(|&a, &b| pr[b].total_cmp(&pr[a]));
        let Some(nx) = Step::new(g, h, &cur, seed ^ step as u64).run(&order) else { break };
        cur = nx;
        configs.push(cur.clone());
    }
    let paths = to_paths(&configs, &inst.goals);
    Solution { paths, success: ok, runtime_ms: t0.elapsed().as_secs_f64() * 1e3, hl_nodes: configs.len(), note: if ok { String::new() } else { "step limit".into() }, ..Default::default() }.finalize()
}

/* ---------------- LaCAM ---------------- */
struct Low {
    parent: u32,
    who: u32,
    at: u32,
    depth: u32,
}

struct High {
    q: Vec<u32>,
    parent: u32,
    order: Vec<usize>,
    tree: VecDeque<u32>, // 低层节点下标
}

pub fn lacam(g: &Graph, inst: &Instance, h: &[Vec<u32>], limit: Duration, seed: u64) -> Solution {
    let t0 = Instant::now();
    let n = inst.starts.len();
    let mut rng = Rng::new(seed);
    let mut lows: Vec<Low> = vec![Low { parent: NONE, who: 0, at: 0, depth: 0 }];
    let mk_order = |q: &[u32]| {
        let mut o: Vec<usize> = (0..n).collect();
        o.sort_by_key(|&i| Reverse((q[i] != inst.goals[i], h[i][q[i] as usize])));
        o
    };
    let mut highs: Vec<High> = vec![High { q: inst.starts.clone(), parent: NONE, order: mk_order(&inst.starts), tree: VecDeque::from([0]) }];
    let mut explored: HashMap<Vec<u32>, u32> = HashMap::from([(inst.starts.clone(), 0)]);
    let mut open: Vec<u32> = vec![0];
    let mut gen = 0u64;
    while let Some(&top) = open.last() {
        if t0.elapsed() > limit {
            return Solution { runtime_ms: t0.elapsed().as_secs_f64() * 1e3, hl_nodes: highs.len(), note: "timeout".into(), ..Default::default() };
        }
        let hn = top as usize;
        if highs[hn].q == inst.goals {
            let mut configs = Vec::new();
            let mut k = top;
            while k != NONE {
                configs.push(highs[k as usize].q.clone());
                k = highs[k as usize].parent;
            }
            configs.reverse();
            let paths = to_paths(&configs, &inst.goals);
            return Solution { paths, success: true, runtime_ms: t0.elapsed().as_secs_f64() * 1e3, hl_nodes: highs.len(), ..Default::default() }.finalize();
        }
        let Some(li) = highs[hn].tree.pop_front() else {
            open.pop();
            continue;
        };
        // 展开低层节点：为下一辆车添加所有可能位置的约束
        let depth = lows[li as usize].depth as usize;
        if depth < n {
            let i = highs[hn].order[depth];
            let vi = highs[hn].q[i];
            let mut cand = vec![vi];
            g.for_each_neighbor(vi, |u, _, _| {
                if h[i][u as usize] != INF_U {
                    cand.push(u)
                }
            });
            rng.shuffle(&mut cand);
            for v in cand {
                lows.push(Low { parent: li, who: i as u32, at: v, depth: depth as u32 + 1 });
                highs[hn].tree.push_back(lows.len() as u32 - 1);
            }
        }
        // 收集约束
        let mut cons = Vec::new();
        let mut k = li;
        while lows[k as usize].parent != NONE {
            cons.push((lows[k as usize].who as usize, lows[k as usize].at));
            k = lows[k as usize].parent;
        }
        gen += 1;
        let q = highs[hn].q.clone();
        let order = highs[hn].order.clone();
        let mut st = Step::new(g, h, &q, seed ^ gen.wrapping_mul(0x9E37));
        if !cons.iter().rev().all(|&(i, v)| st.fix(i, v)) {
            continue;
        }
        let Some(qn) = st.run(&order) else { continue };
        if let Some(&id) = explored.get(&qn) {
            open.push(id);
            continue;
        }
        let id = highs.len() as u32;
        explored.insert(qn.clone(), id);
        let order = mk_order(&qn);
        highs.push(High { q: qn, parent: top, order, tree: VecDeque::from([0]) });
        open.push(id);
    }
    Solution { note: "no solution".into(), runtime_ms: t0.elapsed().as_secs_f64() * 1e3, ..Default::default() }
}

/* ---------------- 联合状态 A*（小 N，精确） ---------------- */
/// 返回 (解, 扩展的联合状态数)。budget：最多扩展状态数
pub fn joint_astar(g: &Graph, inst: &Instance, h: &[Vec<u32>], budget: usize) -> (Solution, usize) {
    let t0 = Instant::now();
    let n = inst.starts.len();
    let hsum = |q: &[u32]| -> u32 { (0..n).map(|i| h[i][q[i] as usize]).sum() };
    let mut arena: Vec<(Vec<u32>, u32)> = vec![(inst.starts.clone(), NONE)];
    let mut best: HashMap<Vec<u32>, u32> = HashMap::from([(inst.starts.clone(), 0)]);
    let mut pq = BinaryHeap::from([Reverse((hsum(&inst.starts), 0u32, 0u32))]);
    let mut expanded = 0;
    while let Some(Reverse((_, gc, id))) = pq.pop() {
        let q = arena[id as usize].0.clone();
        if best.get(&q).map_or(false, |&b| gc > b) {
            continue;
        }
        expanded += 1;
        if q == inst.goals {
            let mut configs = Vec::new();
            let mut k = id;
            while k != NONE {
                configs.push(arena[k as usize].0.clone());
                k = arena[k as usize].1;
            }
            configs.reverse();
            let paths = to_paths(&configs, &inst.goals);
            return (Solution { paths, success: true, runtime_ms: t0.elapsed().as_secs_f64() * 1e3, hl_nodes: expanded, ..Default::default() }.finalize(), expanded);
        }
        if expanded >= budget {
            break;
        }
        // 每步代价 = 不在终点的车辆数
        let step = (0..n).filter(|&i| q[i] != inst.goals[i]).count() as u32;
        let opts: Vec<Vec<u32>> = (0..n)
            .map(|i| {
                let mut c = vec![q[i]];
                g.for_each_neighbor(q[i], |u, _, _| {
                    if h[i][u as usize] != INF_U {
                        c.push(u)
                    }
                });
                c
            })
            .collect();
        // 枚举笛卡尔积（逐车回溯，剪掉顶点 / 对穿冲突）
        let mut succ: Vec<Vec<u32>> = Vec::new();
        let mut nq = vec![0u32; n];
        product(0, &mut nq, &opts, &q, &mut succ);
        for nq in succ {
            let ng = gc + step.max(1);
            if best.get(&nq).map_or(true, |&b| ng < b) {
                best.insert(nq.clone(), ng);
                let f = ng + hsum(&nq);
                arena.push((nq, id));
                pq.push(Reverse((f, ng, arena.len() as u32 - 1)));
            }
        }
    }
    (Solution { note: "budget".into(), runtime_ms: t0.elapsed().as_secs_f64() * 1e3, hl_nodes: expanded, ..Default::default() }, expanded)
}

fn product(k: usize, nq: &mut Vec<u32>, opts: &[Vec<u32>], q: &[u32], out: &mut Vec<Vec<u32>>) {
    if k == opts.len() {
        out.push(nq.clone());
        return;
    }
    for &v in &opts[k] {
        if (0..k).any(|j| nq[j] == v || (nq[j] == q[k] && v == q[j] && v != q[k])) {
            continue;
        }
        nq[k] = v;
        product(k + 1, nq, opts, q, out);
    }
}
