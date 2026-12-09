//! ECBS（Barer et al. 2014）：有界次优的 CBS。
//! 两层都用 focal search：
//! - 低层：在 f ≤ w·f_min 的 FOCAL 集合里优先选“与其他车冲突最少”的时空状态；
//!   返回路径与该车的下界 lb_i = 搜索结束时 OPEN 中的最小 f（≤ 受约束最优代价）；
//! - 高层：在 cost ≤ w·LB 的约束树节点中优先选冲突数最少的节点，LB = min_节点 Σ lb_i。
//! 定理：返回解 SOC ≤ w · Σ lb_i ≤ w · OPT。Σ lb_i 随解一起返回 ⇒ 自带次优间隙证书。

use super::cbs::Cons;
use super::st_astar::Reserv;
use super::{find_conflicts, soc, Conflict, Instance, MPath, Solution};
use crate::algo::util::{OrdF, INF_U};
use crate::graph::{Graph, GraphView};
use std::cmp::Reverse;
use std::collections::{BTreeSet, BinaryHeap, HashMap, HashSet};
use std::time::{Duration, Instant};

/// 冲突回避表：其他车在 (v,t) 的占用与 (u,v,t) 的移动
struct Cat {
    v: HashMap<(u32, u32), u32>,
    m: HashSet<(u32, u32, u32)>,
    park: HashMap<u32, u32>,
}

impl Cat {
    fn new(paths: &[MPath], skip: usize) -> Self {
        let mut c = Cat { v: HashMap::new(), m: HashSet::new(), park: HashMap::new() };
        for (i, p) in paths.iter().enumerate() {
            if i == skip || p.is_empty() {
                continue;
            }
            for (t, &v) in p.iter().enumerate() {
                *c.v.entry((v, t as u32)).or_insert(0) += 1;
                if t + 1 < p.len() && p[t] != p[t + 1] {
                    c.m.insert((p[t], p[t + 1], t as u32));
                }
            }
            c.park.insert(*p.last().unwrap(), p.len() as u32 - 1);
        }
        c
    }
    fn cost(&self, u: u32, v: u32, t: u32) -> u32 {
        let mut k = *self.v.get(&(v, t + 1)).unwrap_or(&0);
        if self.park.get(&v).map_or(false, |&p| t + 1 > p) {
            k += 1;
        }
        if u != v && self.m.contains(&(v, u, t)) {
            k += 1;
        }
        k
    }
}

/// 低层 focal 时空搜索。返回 (路径, 下界 lb, 扩展数)
fn plan_focal(g: &Graph, s: u32, goal: u32, h: &[u32], cons: &Cons, cat: &Cat, w: f64, tmax: u32) -> (Option<MPath>, f64, usize) {
    if h[s as usize] == INF_U {
        return (None, f64::INFINITY, 0);
    }
    let free_after = cons.goal_free_after(goal);
    // arena: (v, t, g, conf, parent)
    let mut ar: Vec<(u32, u32, u32, u32, u32)> = vec![(s, 0, 0, 0, u32::MAX)];
    let mut best: HashMap<(u32, u32), (u32, u32)> = HashMap::new(); // (v,t) -> (g, conf)
    best.insert((s, 0), (0, 0));
    let f_of = |a: &(u32, u32, u32, u32, u32)| (a.2 + h[a.0 as usize]) as f64;
    let mut open: BTreeSet<(OrdF, u32)> = BTreeSet::new();
    let mut focal: BinaryHeap<Reverse<(u32, OrdF, Reverse<u32>, u32)>> = BinaryHeap::new();
    let mut dead = vec![false];
    open.insert((OrdF(f_of(&ar[0])), 0));
    focal.push(Reverse((0, OrdF(f_of(&ar[0])), Reverse(0), 0)));
    let mut fmin = f_of(&ar[0]);
    let mut expanded = 0;
    loop {
        // 清理 OPEN 首部的失效节点，并在 f_min 上升时把新满足条件的节点移入 FOCAL
        while let Some(&(_, i)) = open.iter().next() {
            if dead[i as usize] {
                open.remove(&open.iter().next().copied().unwrap());
            } else {
                break;
            }
        }
        let Some(&(OrdF(nf), _)) = open.iter().next() else { return (None, f64::INFINITY, expanded) };
        if nf > fmin {
            let (lo, hi) = (w * fmin, w * nf);
            for &(OrdF(f), i) in open.range((OrdF(lo), u32::MAX)..) {
                if f > hi + 1e-9 {
                    break;
                }
                if f > lo + 1e-9 && !dead[i as usize] {
                    let a = &ar[i as usize];
                    focal.push(Reverse((a.3, OrdF(f), Reverse(a.2), i)));
                }
            }
            fmin = nf;
        }
        let Some(Reverse((_, OrdF(f), _, idx))) = focal.pop() else { return (None, f64::INFINITY, expanded) };
        if dead[idx as usize] {
            continue;
        }
        dead[idx as usize] = true;
        open.remove(&(OrdF(f), idx));
        let (v, t, gc, conf, _) = ar[idx as usize];
        expanded += 1;
        if v == goal && t >= free_after {
            let mut path = Vec::new();
            let mut i = idx;
            while i != u32::MAX {
                path.push(ar[i as usize].0);
                i = ar[i as usize].4;
            }
            path.reverse();
            return (Some(path), fmin.min(f), expanded);
        }
        if t >= tmax || expanded > 400_000 {
            if expanded > 400_000 {
                return (None, f64::INFINITY, expanded);
            }
            continue;
        }
        let nt = t + 1;
        let mut succ: Vec<u32> = vec![v];
        g.for_each_neighbor(v, |u, _, _| {
            if h[u as usize] != INF_U {
                succ.push(u)
            }
        });
        for u in succ {
            if cons.v_blocked(u, nt) || (u != v && cons.e_blocked(v, u, t)) {
                continue;
            }
            let ng = gc + 1;
            let nc = conf + cat.cost(v, u, t);
            let key = (u, nt);
            if let Some(&(bg, bc)) = best.get(&key) {
                if bg < ng || (bg == ng && bc <= nc) {
                    continue;
                }
            }
            best.insert(key, (ng, nc));
            ar.push((u, nt, ng, nc, idx));
            dead.push(false);
            let id = ar.len() as u32 - 1;
            let nf = (ng + h[u as usize]) as f64;
            open.insert((OrdF(nf), id));
            if nf <= w * fmin + 1e-9 {
                focal.push(Reverse((nc, OrdF(nf), Reverse(ng), id)));
            }
        }
    }
}

struct Node {
    cons: Vec<Cons>,
    paths: Vec<MPath>,
    lbs: Vec<f64>,
    cost: usize,
    lb: f64,
    nconf: usize,
}

pub struct EcbsResult {
    pub sol: Solution,
    /// 自带下界 Σ lb_i（证书）
    pub lb: f64,
}

pub fn ecbs(g: &Graph, inst: &Instance, h: &[Vec<u32>], w: f64, tmax: u32, limit: Duration) -> EcbsResult {
    let t0 = Instant::now();
    let n = inst.starts.len();
    let mut ll = 0usize;
    let mut paths: Vec<MPath> = vec![Vec::new(); n];
    let mut lbs = vec![0.0; n];
    let cons: Vec<Cons> = vec![Cons::default(); n];
    for i in 0..n {
        let cat = Cat::new(&paths, i);
        let (p, lb, e) = plan_focal(g, inst.starts[i], inst.goals[i], &h[i], &cons[i], &cat, w, tmax);
        ll += e;
        match p {
            Some(p) => {
                paths[i] = p;
                lbs[i] = lb;
            }
            None => return EcbsResult { sol: Solution { note: "unreachable".into(), ..Default::default() }, lb: f64::NAN },
        }
    }
    let nconf = find_conflicts(&paths, false).len();
    let root = Node { cost: soc(&paths), lb: lbs.iter().sum(), cons, paths, lbs, nconf };
    let mut nodes: Vec<Node> = vec![root];
    let mut open: Vec<usize> = vec![0];
    let mut hl = 0;
    while !open.is_empty() {
        if t0.elapsed() > limit {
            return EcbsResult { sol: Solution { runtime_ms: t0.elapsed().as_secs_f64() * 1e3, ll_expanded: ll, hl_nodes: hl, note: "timeout".into(), ..Default::default() }, lb: f64::NAN };
        }
        let lbmin = open.iter().map(|&i| nodes[i].lb).fold(f64::INFINITY, f64::min);
        // FOCAL：cost ≤ w·LB 中冲突最少
        let (k, _) = open.iter().enumerate().filter(|(_, &i)| nodes[i].cost as f64 <= w * lbmin + 1e-9)
            .min_by_key(|(_, &i)| (nodes[i].nconf, nodes[i].cost)).unwrap_or_else(|| {
                open.iter().enumerate().min_by(|a, b| nodes[*a.1].lb.total_cmp(&nodes[*b.1].lb)).unwrap()
            });
        let id = open.swap_remove(k);
        hl += 1;
        let Some(c) = find_conflicts(&nodes[id].paths, true).into_iter().next() else {
            let sol = Solution { paths: nodes[id].paths.clone(), success: true, runtime_ms: t0.elapsed().as_secs_f64() * 1e3, ll_expanded: ll, hl_nodes: hl, ..Default::default() }.finalize();
            return EcbsResult { sol, lb: lbmin };
        };
        let br: [(usize, bool, u32, u32, u32); 2] = match c {
            Conflict::Vertex { a, b, v, t } => [(a, true, v, 0, t), (b, true, v, 0, t)],
            Conflict::Edge { a, b, u, v, t } => [(a, false, u, v, t), (b, false, v, u, t)],
        };
        for (ag, is_v, x, y, t) in br {
            let mut c2 = nodes[id].cons[ag].clone();
            if is_v {
                c2.add_v(x, t);
            } else {
                c2.add_e(x, y, t);
            }
            let cat = Cat::new(&nodes[id].paths, ag);
            let (p, lb, e) = plan_focal(g, inst.starts[ag], inst.goals[ag], &h[ag], &c2, &cat, w, tmax);
            ll += e;
            if let Some(p) = p {
                let mut cons = nodes[id].cons.clone();
                cons[ag] = c2;
                let mut paths = nodes[id].paths.clone();
                paths[ag] = p;
                let mut lbs = nodes[id].lbs.clone();
                lbs[ag] = lb;
                let nconf = find_conflicts(&paths, false).len();
                nodes.push(Node { cost: soc(&paths), lb: lbs.iter().sum(), cons, paths, lbs, nconf });
                open.push(nodes.len() - 1);
            }
        }
    }
    EcbsResult { sol: Solution { note: "no solution".into(), ..Default::default() }, lb: f64::NAN }
}

