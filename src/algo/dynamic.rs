//! D* Lite（Koenig & Likhachev 2002）：从目标反向搜索的增量 A*。
//! 边代价变化后只修复"局部不一致"的节点，而不是从头搜索。
//!
//! 不变量：rhs(u) = min_{u→v} c(u,v) + g(v)（u ≠ goal），rhs(goal) = 0。
//! 当 g(u) = rhs(u) 称 u 局部一致；算法只扩展不一致节点。

use super::util::{edge_between, OrdF};
use crate::astar::Searcher;
use crate::graph::{Graph, GraphView};
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashSet};
use std::time::Instant;

type Key = (f64, f64);
const INF: f64 = f64::INFINITY;

fn key_lt(a: Key, b: Key) -> bool {
    a.0 < b.0 || (a.0 == b.0 && a.1 < b.1)
}

pub struct DStarLite<'a> {
    g: &'a Graph,
    /// D* Lite 自己维护的边代价副本（可被 change_edges 修改）
    pub cost: Vec<f64>,
    gv: Vec<f64>,
    rhs: Vec<f64>,
    key: Vec<Key>,
    in_open: Vec<bool>,
    heap: BinaryHeap<Reverse<(OrdF, OrdF, u32)>>,
    km: f64,
    pub start: u32,
    last: u32,
    goal: u32,
    /// 累计扩展次数
    pub expanded: usize,
}

impl<'a> DStarLite<'a> {
    pub fn new(g: &'a Graph, start: u32, goal: u32) -> Self {
        let n = g.num_nodes();
        let mut d = DStarLite {
            g,
            cost: g.cost.clone(),
            gv: vec![INF; n],
            rhs: vec![INF; n],
            key: vec![(INF, INF); n],
            in_open: vec![false; n],
            heap: BinaryHeap::new(),
            km: 0.0,
            start,
            last: start,
            goal,
            expanded: 0,
        };
        d.rhs[goal as usize] = 0.0;
        d.push(goal);
        d
    }

    #[inline]
    fn h(&self, a: u32, b: u32) -> f64 {
        self.g.euclid(a, b) * self.g.h_scale
    }

    fn calc_key(&self, u: u32) -> Key {
        let m = self.gv[u as usize].min(self.rhs[u as usize]);
        (m + self.h(self.start, u) + self.km, m)
    }

    fn push(&mut self, u: u32) {
        let k = self.calc_key(u);
        self.key[u as usize] = k;
        self.in_open[u as usize] = true;
        self.heap.push(Reverse((OrdF(k.0), OrdF(k.1), u)));
    }

    fn update_vertex(&mut self, u: u32) {
        let ui = u as usize;
        if u != self.goal {
            let mut best = INF;
            self.g.for_each_neighbor(u, |v, e, _| {
                best = best.min(self.cost[e as usize] + self.gv[v as usize]);
            });
            self.rhs[ui] = best;
        }
        if self.gv[ui] != self.rhs[ui] {
            self.push(u);
        } else {
            self.in_open[ui] = false;
        }
    }

    /// 惰性删除：丢弃过期堆项
    fn top(&mut self) -> Option<(Key, u32)> {
        while let Some(&Reverse((a, b, u))) = self.heap.peek() {
            if !self.in_open[u as usize] || self.key[u as usize] != (a.0, b.0) {
                self.heap.pop();
                continue;
            }
            return Some(((a.0, b.0), u));
        }
        None
    }

    pub fn compute(&mut self) {
        let g = self.g;
        loop {
            let ks = self.calc_key(self.start);
            let Some((k_old, u)) = self.top() else { break };
            let s = self.start as usize;
            if !(key_lt(k_old, ks) || self.rhs[s] != self.gv[s]) {
                break;
            }
            self.heap.pop();
            self.in_open[u as usize] = false;
            self.expanded += 1;
            let k_new = self.calc_key(u);
            let ui = u as usize;
            if key_lt(k_old, k_new) {
                self.push(u);
            } else if self.gv[ui] > self.rhs[ui] {
                self.gv[ui] = self.rhs[ui];
                g.for_each_pred(u, |p, _, _| self.update_vertex(p));
            } else {
                self.gv[ui] = INF;
                self.update_vertex(u);
                g.for_each_pred(u, |p, _, _| self.update_vertex(p));
            }
        }
    }

    /// 通知一批边代价变化（机器人发现封路等）
    pub fn change_edges(&mut self, changes: &[(u32, f64)]) {
        self.km += self.h(self.last, self.start);
        self.last = self.start;
        for &(e, c) in changes {
            self.cost[e as usize] = c;
            let u = self.g.edges[e as usize].src;
            self.update_vertex(u);
        }
    }

    pub fn dist(&self) -> f64 {
        self.gv[self.start as usize]
    }

    /// 从 start 贪心沿 argmin c(u,v)+g(v) 提取路径
    pub fn path(&self) -> Option<Vec<u32>> {
        if !self.dist().is_finite() {
            return None;
        }
        let mut p = vec![self.start];
        let mut u = self.start;
        while u != self.goal {
            let mut best = (INF, u32::MAX);
            self.g.for_each_neighbor(u, |v, e, _| {
                let c = self.cost[e as usize] + self.gv[v as usize];
                if c < best.0 {
                    best = (c, v);
                }
            });
            if !best.0.is_finite() || p.len() > self.g.num_nodes() {
                return None;
            }
            u = best.1;
            p.push(u);
        }
        Some(p)
    }
}

#[derive(Debug, Clone)]
pub struct ReplanEvent {
    pub at: u32,
    pub blocked_edge: u32,
    pub dstar_expanded: usize,
    pub astar_expanded: usize,
    pub dstar_us: f64,
    pub astar_us: f64,
    pub new_cost: f64,
    pub path: Vec<u32>,
}

#[derive(Debug, Clone)]
pub struct Scenario {
    pub start: u32,
    pub goal: u32,
    pub initial_path: Vec<u32>,
    pub dstar_initial: usize,
    pub astar_initial: usize,
    pub events: Vec<ReplanEvent>,
    pub traveled: Vec<u32>,
}

/// 机器人沿路径行驶，每走 `step` 步就在前方路径上发现一条封闭通道，
/// 分别用 D* Lite（增量）与 A*（从头）重规划，比较扩展次数。
pub fn run_scenario(g: &Graph, s: u32, t: u32, n_events: usize, step: usize) -> Option<Scenario> {
    let mut ds = DStarLite::new(g, s, t);
    ds.compute();
    let dstar_initial = ds.expanded;
    let mut path = ds.path()?;
    let initial_path = path.clone();
    let mut searcher = Searcher::new(g.num_nodes());
    let astar_initial = searcher.search(g, s, t, |_| false)?.expanded;
    let mut blocked: HashSet<u32> = HashSet::new();
    let mut traveled = vec![s];
    let mut events = Vec::new();
    for _ in 0..n_events {
        for _ in 0..step {
            if path.len() < 2 {
                break;
            }
            path.remove(0);
            traveled.push(path[0]);
            ds.start = path[0];
        }
        if path.len() < 2 {
            break;
        }
        let pos = path[0];
        // 选择前方第一条"封闭后仍可达"的边
        let mut chosen = None;
        for k in 0..path.len() - 1 {
            let Some(e) = edge_between(g, &ds.cost, path[k], path[k + 1]) else { continue };
            blocked.insert(e);
            if searcher.search(g, pos, t, |x| blocked.contains(&x)).is_some() {
                chosen = Some(e);
                break;
            }
            blocked.remove(&e);
        }
        let Some(e) = chosen else { break };

        let before = ds.expanded;
        let t1 = Instant::now();
        ds.change_edges(&[(e, INF)]);
        ds.compute();
        let dstar_us = t1.elapsed().as_secs_f64() * 1e6;
        let t2 = Instant::now();
        let r = searcher.search(g, pos, t, |x| blocked.contains(&x))?;
        let astar_us = t2.elapsed().as_secs_f64() * 1e6;
        path = ds.path()?;
        debug_assert!((ds.dist() - r.cost).abs() < 1e-6);
        events.push(ReplanEvent {
            at: pos,
            blocked_edge: e,
            dstar_expanded: ds.expanded - before,
            astar_expanded: r.expanded,
            dstar_us,
            astar_us,
            new_cost: ds.dist(),
            path: path.clone(),
        });
    }
    traveled.extend_from_slice(&path[1..]);
    Some(Scenario { start: s, goal: t, initial_path, dstar_initial, astar_initial, events, traveled })
}
