//! 优先级规划（Prioritized Planning, Erdmann & Lozano-Pérez 1987）
//! 按顺序逐车用时空 A* 规划，规划完的路径写入预约表，后续车辆避让。
//! 复杂度：O(N · 单次时空 A*)；不完备、不保证最优（结果依赖优先级顺序）。

use super::st_astar::{plan, Params, Reserv};
use super::{Instance, MPath, Solution};
use crate::graph::Graph;
use std::collections::{HashMap, HashSet};
use std::time::Instant;

/// 时空预约表
#[derive(Default, Clone)]
pub struct Table {
    v: HashSet<(u32, u32)>,
    moves: HashSet<(u32, u32, u32)>,
    last: HashMap<u32, u32>,
    park: HashMap<u32, u32>,
}

impl Table {
    /// 写入路径。park=true：车辆到达后永久停在终点。limit：只预约 t < limit 部分（滚动窗口）
    pub fn add(&mut self, p: &[u32], park: bool, limit: u32) {
        for (t, &v) in p.iter().enumerate() {
            let t = t as u32;
            if t >= limit {
                break;
            }
            self.v.insert((v, t));
            let e = self.last.entry(v).or_insert(0);
            *e = (*e).max(t);
        }
        for t in 0..p.len().saturating_sub(1) {
            if t as u32 + 1 >= limit {
                break;
            }
            if p[t] != p[t + 1] {
                self.moves.insert((p[t], p[t + 1], t as u32));
            }
        }
        if park {
            self.park.insert(*p.last().unwrap(), p.len() as u32 - 1);
        }
    }
}

impl Reserv for Table {
    fn v_blocked(&self, v: u32, t: u32) -> bool {
        self.v.contains(&(v, t)) || self.park.get(&v).map_or(false, |&p| t >= p)
    }
    fn e_blocked(&self, u: u32, v: u32, t: u32) -> bool {
        self.moves.contains(&(v, u, t))
    }
    fn goal_free_after(&self, v: u32) -> u32 {
        if self.park.contains_key(&v) {
            return u32::MAX;
        }
        self.last.get(&v).map_or(0, |&l| l + 1)
    }
}

/// 按给定顺序进行优先级规划
pub fn prioritized(g: &Graph, inst: &Instance, order: &[usize], h: &[Vec<u32>], params: &Params) -> Solution {
    let t0 = Instant::now();
    let n = inst.starts.len();
    let mut table = Table::default();
    let mut paths: Vec<MPath> = vec![Vec::new(); n];
    let mut ll = 0;
    let mut planned = 0;
    for &i in order {
        let (p, e) = plan(g, inst.starts[i], inst.goals[i], &h[i], &table, params);
        ll += e;
        match p {
            Some(p) => {
                table.add(&p, true, u32::MAX);
                paths[i] = p;
                planned += 1;
            }
            None => {
                return Solution {
                    paths: paths.into_iter().enumerate().map(|(k, p)| if p.is_empty() { vec![inst.starts[k]] } else { p }).collect(),
                    success: false,
                    runtime_ms: t0.elapsed().as_secs_f64() * 1e3,
                    ll_expanded: ll,
                    hl_nodes: planned,
                    note: format!("agent {i} failed after {planned} planned"),
                    ..Default::default()
                }
                .finalize()
                .with_fail();
            }
        }
    }
    Solution { paths, success: true, runtime_ms: t0.elapsed().as_secs_f64() * 1e3, ll_expanded: ll, hl_nodes: planned, ..Default::default() }
        .finalize()
}

impl Solution {
    fn with_fail(mut self) -> Self {
        self.success = false;
        self
    }
}
