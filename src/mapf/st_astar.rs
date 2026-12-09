//! 时空 A*（Space-Time A*）：状态为 (节点, 时刻)，动作为"沿出边移动一跳"或"等待"。
//! 通过 `Reserv` trait 接入不同的约束来源：
//! - PP / RHCR：预约表（高优先级车辆已占用的时空资源）
//! - CBS：     每个智能体自己的约束集合
//!
//! 启发式 h(v) = 到终点的最少跳数（反向 BFS），一致 ⇒ 第一次弹出合法终点状态即最优。

use super::MPath;
use crate::algo::util::INF_U;
use crate::graph::{Graph, GraphView};
use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap};

pub trait Reserv {
    /// 时刻 t 节点 v 不可占用
    fn v_blocked(&self, v: u32, t: u32) -> bool;
    /// 在 t→t+1 沿 u→v 移动被禁止
    fn e_blocked(&self, u: u32, v: u32, t: u32) -> bool;
    /// 只有在 t ≥ 该值时，才允许在 v 结束（之后永远停在 v）
    fn goal_free_after(&self, v: u32) -> u32;
}

/// 无约束
pub struct NoReserv;
impl Reserv for NoReserv {
    fn v_blocked(&self, _: u32, _: u32) -> bool {
        false
    }
    fn e_blocked(&self, _: u32, _: u32, _: u32) -> bool {
        false
    }
    fn goal_free_after(&self, _: u32) -> u32 {
        0
    }
}

#[derive(Clone, Copy)]
pub struct Params<'a> {
    /// 最大规划时域
    pub tmax: u32,
    /// 只在 t < window 内检查约束（RHCR 滚动窗口；u32::MAX 表示全时域）
    pub window: u32,
    /// 可选边惩罚：代价 = 1 + λ·pen[e]（混合方法使用）
    pub penalty: Option<(&'a [f64], f64)>,
}

impl Default for Params<'_> {
    fn default() -> Self {
        Params { tmax: 512, window: u32::MAX, penalty: None }
    }
}

#[derive(Clone, Copy, PartialEq)]
struct Open {
    f: f64,
    g: f64,
    idx: u32,
}
impl Eq for Open {}
impl Ord for Open {
    fn cmp(&self, o: &Self) -> Ordering {
        o.f.total_cmp(&self.f).then(self.g.total_cmp(&o.g))
    }
}
impl PartialOrd for Open {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

/// 返回 (路径, 扩展次数)。路径 p[t] 为 t 时刻所在节点，以终点结束。
pub fn plan<R: Reserv>(g: &Graph, s: u32, goal: u32, h: &[u32], r: &R, p: &Params) -> (Option<MPath>, usize) {
    if h[s as usize] == INF_U {
        return (None, 0);
    }
    let free_after = r.goal_free_after(goal).min(p.window);
    // arena: (节点, 时刻, 父索引)
    let mut arena: Vec<(u32, u32, u32)> = vec![(s, 0, u32::MAX)];
    let mut best: HashMap<(u32, u32), f64> = HashMap::new();
    best.insert((s, 0), 0.0);
    let mut open = BinaryHeap::new();
    open.push(Open { f: h[s as usize] as f64, g: 0.0, idx: 0 });
    let mut expanded = 0usize;

    while let Some(Open { g: gc, idx, .. }) = open.pop() {
        let (v, t, _) = arena[idx as usize];
        if best.get(&(v, t)).map_or(false, |&b| gc > b) {
            continue;
        }
        expanded += 1;
        if v == goal && t >= free_after {
            let mut path = Vec::with_capacity(t as usize + 1);
            let mut i = idx;
            while i != u32::MAX {
                path.push(arena[i as usize].0);
                i = arena[i as usize].2;
            }
            path.reverse();
            return (Some(path), expanded);
        }
        if t >= p.tmax {
            continue;
        }
        let nt = t + 1;
        let constrained = nt < p.window;
        let mut relax = |u: u32, step_cost: f64, arena: &mut Vec<(u32, u32, u32)>| {
            let ng = gc + step_cost;
            let e = best.entry((u, nt)).or_insert(f64::INFINITY);
            if ng < *e {
                *e = ng;
                arena.push((u, nt, idx));
                open.push(Open { f: ng + h[u as usize] as f64, g: ng, idx: arena.len() as u32 - 1 });
            }
        };
        // 等待（窗口外等待无意义）
        if t < p.window && !(constrained && r.v_blocked(v, nt)) {
            relax(v, 1.0, &mut arena);
        }
        // 移动
        let mut moves: [(u32, f64); 8] = [(0, 0.0); 8];
        let mut k = 0;
        let mut extra: Vec<(u32, f64)> = Vec::new();
        g.for_each_neighbor(v, |u, e, _| {
            if h[u as usize] == INF_U {
                return;
            }
            if constrained && (r.v_blocked(u, nt) || r.e_blocked(v, u, t)) {
                return;
            }
            let c = 1.0 + p.penalty.map_or(0.0, |(pen, l)| l * pen[e as usize]);
            if k < 8 {
                moves[k] = (u, c);
                k += 1;
            } else {
                extra.push((u, c));
            }
        });
        for &(u, c) in moves[..k].iter().chain(extra.iter()) {
            relax(u, c, &mut arena);
        }
    }
    (None, expanded)
}
