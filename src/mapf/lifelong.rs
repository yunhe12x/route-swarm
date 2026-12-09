//! 持续 MAPF（Lifelong MAPF）：车辆到达目标后立即领取新任务，评价指标为吞吐量。
//! - Reservation：独立最短路 + 节点预约（可能永久死锁）
//! - RHCR（Li et al. 2021）：每 h 步用窗口 w 的 PP 重规划，只解决窗口内冲突

use super::pp::Table;
use super::reservation::{hop_path, hop_path_avoiding};
use super::st_astar::{plan, Params};
use super::{at, MPath};
use crate::algo::util::bfs_hops_to;
use crate::graph::Graph;
use crate::rng::Rng;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

#[derive(Clone, Copy, Debug)]
pub enum Policy {
    /// detour=Some(k)：连续等待 k 步后绕行
    Reservation { detour: Option<usize> },
    Rhcr { window: u32, horizon: u32 },
}

#[derive(Debug, Clone, Default)]
pub struct LifelongResult {
    pub throughput: f64,
    pub completed: usize,
    /// 每步累计完成任务数
    pub cumulative: Vec<usize>,
    pub deadlocked_at: Option<usize>,
    /// 校验：执行中检测到的碰撞（应为 0）
    pub collisions: usize,
    /// 记录前若干步的位置，用于动画
    pub frames: Vec<Vec<u32>>,
}

struct World<'a> {
    g: &'a Graph,
    nodes: &'a [u32],
    hc: HashMap<u32, Rc<Vec<u32>>>,
    rng: Rng,
}

impl World<'_> {
    fn h(&mut self, goal: u32) -> Rc<Vec<u32>> {
        let g = self.g;
        self.hc.entry(goal).or_insert_with(|| Rc::new(bfs_hops_to(g, goal))).clone()
    }
    fn new_goal(&mut self, pos: u32, goals: &[u32]) -> u32 {
        loop {
            let c = self.nodes[self.rng.below(self.nodes.len())];
            if c != pos && !goals.contains(&c) {
                return c;
            }
        }
    }
}

pub fn simulate(g: &Graph, nodes: &[u32], n: usize, steps: usize, policy: Policy, seed: u64, keep_frames: usize) -> LifelongResult {
    let mut w = World { g, nodes, hc: HashMap::new(), rng: Rng::new(seed) };
    let mut pos = w.rng.sample(nodes, n);
    let mut goals: Vec<u32> = Vec::with_capacity(n);
    for i in 0..n {
        let gl = w.new_goal(pos[i], &goals);
        goals.push(gl);
    }
    let mut res = LifelongResult::default();
    let record = |res: &mut LifelongResult, pos: &[u32]| {
        if res.frames.len() < keep_frames {
            res.frames.push(pos.to_vec());
        }
        let s: HashSet<u32> = pos.iter().copied().collect();
        if s.len() != pos.len() {
            res.collisions += 1;
        }
    };
    record(&mut res, &pos);

    match policy {
        Policy::Reservation { detour } => {
            let mut plans: Vec<MPath> = (0..n).map(|i| hop_path(g, pos[i], &w.h(goals[i])).unwrap()).collect();
            let mut idx = vec![0usize; n];
            let mut waited = vec![0usize; n];
            let mut still = 0usize;
            for step in 0..steps {
                let occ: HashSet<u32> = pos.iter().copied().collect();
                let mut claimed = HashSet::new();
                let mut moved = false;
                for k in 0..n {
                    let i = (k + step) % n; // 轮转优先级，保证公平
                    let nx = plans[i][idx[i] + 1];
                    if !occ.contains(&nx) && claimed.insert(nx) {
                        idx[i] += 1;
                        pos[i] = nx;
                        waited[i] = 0;
                        moved = true;
                    } else if let Some(k) = detour {
                        waited[i] += 1;
                        if waited[i] >= k {
                            let cur = plans[i][idx[i]];
                            let avoid: HashSet<u32> = occ.iter().copied().filter(|&v| v != cur).collect();
                            if let Some(p) = hop_path_avoiding(g, cur, goals[i], &avoid) {
                                plans[i] = p;
                                idx[i] = 0;
                            }
                            waited[i] = 0;
                        }
                    }
                }
                for i in 0..n {
                    if pos[i] == goals[i] {
                        res.completed += 1;
                        goals[i] = u32::MAX;
                        let ng = w.new_goal(pos[i], &goals);
                        goals[i] = ng;
                        plans[i] = hop_path(g, pos[i], &w.h(ng)).unwrap();
                        idx[i] = 0;
                    }
                }
                record(&mut res, &pos);
                res.cumulative.push(res.completed);
                still = if moved { 0 } else { still + 1 };
                if still > 2 * detour.unwrap_or(0) {
                    res.deadlocked_at = Some(step);
                    res.cumulative.resize(steps, res.completed);
                    break;
                }
            }
        }
        Policy::Rhcr { window, horizon } => {
            let mut step = 0;
            let mut order: Vec<usize> = (0..n).collect();
            while step < steps {
                w.rng.shuffle(&mut order);
                let hs: Vec<Rc<Vec<u32>>> = goals.iter().map(|&gl| w.h(gl)).collect();
                let params = Params { tmax: window + 256, window, penalty: None };
                let mut paths: Option<Vec<MPath>> = None;
                // 失败的车提到最高优先级后重试（简化版 PBS 思想）
                for _attempt in 0..4 {
                    let mut table = Table::default();
                    let mut ps: Vec<MPath> = vec![Vec::new(); n];
                    let mut failed = None;
                    for &i in &order {
                        match plan(g, pos[i], goals[i], &hs[i], &table, &params).0 {
                            Some(mut p) => {
                                while (p.len() as u32) < window {
                                    p.push(*p.last().unwrap()); // 窗口内到达后在终点保持
                                }
                                table.add(&p, false, window);
                                ps[i] = p;
                            }
                            None => {
                                failed = Some(i);
                                break;
                            }
                        }
                    }
                    match failed {
                        None => {
                            paths = Some(ps);
                            break;
                        }
                        Some(f) => {
                            let k = order.iter().position(|&x| x == f).unwrap();
                            order.remove(k);
                            order.insert(0, f);
                        }
                    }
                }
                // 兜底：所有车原地等待（总是无冲突）
                let paths = paths.unwrap_or_else(|| pos.iter().map(|&p| vec![p]).collect());
                let mut done = vec![false; n];
                for k in 1..=horizon as usize {
                    if step >= steps {
                        break;
                    }
                    for i in 0..n {
                        pos[i] = at(&paths[i], k);
                        if !done[i] && pos[i] == goals[i] {
                            done[i] = true;
                            res.completed += 1;
                        }
                    }
                    record(&mut res, &pos);
                    res.cumulative.push(res.completed);
                    step += 1;
                }
                for i in 0..n {
                    if done[i] {
                        goals[i] = u32::MAX;
                        let ng = w.new_goal(pos[i], &goals);
                        goals[i] = ng;
                    }
                }
            }
        }
    }
    res.throughput = res.completed as f64 / steps as f64;
    res
}
