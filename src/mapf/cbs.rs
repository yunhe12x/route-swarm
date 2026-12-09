//! 冲突搜索 CBS（Sharon et al. 2015）
//! 高层：约束树上的 best-first 搜索（按 SOC），每个节点存每车的约束集与路径。
//! 低层：带约束的时空 A*（对单车最优）。
//! 发现冲突 (a,b,v,t) → 两个子节点：a 禁止 (v,t) 或 b 禁止 (v,t)。
//! 定理：任何无冲突解必满足两个子节点之一的约束 ⇒ 分裂不丢解；
//!       子节点代价单调不减 ⇒ 第一个无冲突节点即 SOC 最优。

use super::st_astar::{plan, Params, Reserv};
use super::{find_conflicts, soc, Conflict, Instance, MPath, Solution};
use crate::graph::Graph;
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, HashSet};
use std::rc::Rc;
use std::time::{Duration, Instant};

#[derive(Default, Clone)]
pub struct Cons {
    v: HashSet<(u32, u32)>,
    e: HashSet<(u32, u32, u32)>,
    last: HashMap<u32, u32>,
}

impl Cons {
    pub fn add_v(&mut self, v: u32, t: u32) {
        self.v.insert((v, t));
        let l = self.last.entry(v).or_insert(0);
        *l = (*l).max(t);
    }
    pub fn add_e(&mut self, u: u32, v: u32, t: u32) {
        self.e.insert((u, v, t));
    }
}

impl Reserv for Cons {
    fn v_blocked(&self, v: u32, t: u32) -> bool {
        self.v.contains(&(v, t))
    }
    fn e_blocked(&self, u: u32, v: u32, t: u32) -> bool {
        self.e.contains(&(u, v, t))
    }
    fn goal_free_after(&self, v: u32) -> u32 {
        self.last.get(&v).map_or(0, |&l| l + 1)
    }
}

struct Node {
    cons: Vec<Rc<Cons>>,
    paths: Vec<MPath>,
}

pub fn cbs(g: &Graph, inst: &Instance, h: &[Vec<u32>], tmax: u32, limit: Duration) -> Solution {
    let t0 = Instant::now();
    let n = inst.starts.len();
    let params = Params { tmax, ..Default::default() };
    let mut ll = 0usize;
    let empty = Rc::new(Cons::default());
    let mut paths = Vec::with_capacity(n);
    for i in 0..n {
        let (p, e) = plan(g, inst.starts[i], inst.goals[i], &h[i], &*empty, &params);
        ll += e;
        match p {
            Some(p) => paths.push(p),
            None => return Solution { note: "unreachable".into(), ..Default::default() },
        }
    }
    let root_cost = soc(&paths);
    let mut nodes = vec![Node { cons: vec![empty; n], paths }];
    let mut open = BinaryHeap::from([Reverse((root_cost, 0usize, 0usize))]);
    let mut hl = 0usize;
    while let Some(Reverse((_, _, id))) = open.pop() {
        if t0.elapsed() > limit {
            return Solution {
                success: false,
                runtime_ms: t0.elapsed().as_secs_f64() * 1e3,
                ll_expanded: ll,
                hl_nodes: hl,
                note: "timeout".into(),
                ..Default::default()
            };
        }
        hl += 1;
        let Some(c) = find_conflicts(&nodes[id].paths, true).into_iter().next() else {
            return Solution {
                paths: nodes[id].paths.clone(),
                success: true,
                runtime_ms: t0.elapsed().as_secs_f64() * 1e3,
                ll_expanded: ll,
                hl_nodes: hl,
                ..Default::default()
            }
            .finalize();
        };
        let branches: [(usize, bool, u32, u32, u32); 2] = match c {
            Conflict::Vertex { a, b, v, t } => [(a, true, v, 0, t), (b, true, v, 0, t)],
            Conflict::Edge { a, b, u, v, t } => [(a, false, u, v, t), (b, false, v, u, t)],
        };
        for (ag, is_v, x, y, t) in branches {
            let mut c2 = (*nodes[id].cons[ag]).clone();
            if is_v {
                c2.add_v(x, t);
            } else {
                c2.add_e(x, y, t);
            }
            let (p, e) = plan(g, inst.starts[ag], inst.goals[ag], &h[ag], &c2, &params);
            ll += e;
            if let Some(p) = p {
                let mut cons = nodes[id].cons.clone();
                cons[ag] = Rc::new(c2);
                let mut paths = nodes[id].paths.clone();
                paths[ag] = p;
                let cost = soc(&paths);
                let nc = find_conflicts(&paths, false).len();
                nodes.push(Node { cons, paths });
                open.push(Reverse((cost, nc, nodes.len() - 1)));
            }
        }
    }
    Solution { note: "no solution".into(), runtime_ms: t0.elapsed().as_secs_f64() * 1e3, ll_expanded: ll, hl_nodes: hl, ..Default::default() }
}
