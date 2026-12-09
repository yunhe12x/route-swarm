//! 多目标最短路：双目标标签设定算法（Martins 1984）。
//! 目标 f1 = 行驶里程 Σ length（米），f2 = 转向次数（相邻两边夹角 > 30°，AMR 需原地旋转）。
//! 转向依赖"从哪条边进入"，所以状态是 (节点, 进入边)；每个状态保存一组互不支配的标签，
//! 按字典序出队，被支配的标签剪枝。输出终点的完整帕累托前沿，
//! 并标出哪些点能被加权和 min f1 + λ f2 找到（支撑点），哪些不能（非支撑点）。

use super::util::OrdF;
use crate::graph::{Graph, GraphView};
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};

#[derive(Debug, Clone)]
pub struct ParetoPoint {
    pub f1: f64,
    pub f2: f64,
    pub path: Vec<u32>,
    pub supported: bool,
}

const TURN_DEG: f64 = 30.0;

/// 从边 a 接到边 b 是否算一次转向
pub fn is_turn(g: &Graph, a: u32, b: u32) -> bool {
    let (ea, eb) = (&g.edges[a as usize], &g.edges[b as usize]);
    let (p, q, r) = (g.nodes[ea.src as usize], g.nodes[ea.dst as usize], g.nodes[eb.dst as usize]);
    let (ux, uy, vx, vy) = (q.x - p.x, q.y - p.y, r.x - q.x, r.y - q.y);
    let (nu, nv) = (ux.hypot(uy), vx.hypot(vy));
    if nu < 1e-9 || nv < 1e-9 {
        return false;
    }
    let cos = ((ux * vx + uy * vy) / (nu * nv)).clamp(-1.0, 1.0);
    cos.acos().to_degrees() > TURN_DEG
}

pub fn pareto_front(g: &Graph, s: u32, t: u32, max_labels: usize) -> (Vec<ParetoPoint>, usize) {
    // label: (f1, f2, node, in_edge, parent)
    let mut labels: Vec<(f64, f64, u32, u32, u32)> = vec![(0.0, 0.0, s, u32::MAX, u32::MAX)];
    let mut perm: HashMap<(u32, u32), Vec<(f64, f64)>> = HashMap::new();
    let mut at_goal: Vec<(f64, f64)> = Vec::new();
    let mut heap = BinaryHeap::from([Reverse((OrdF(0.0), OrdF(0.0), 0u32))]);
    let mut out_idx = Vec::new();
    let mut popped = 0usize;
    let dom = |set: &[(f64, f64)], a: f64, b: f64| set.iter().any(|&(x, y)| x <= a + 1e-9 && y <= b + 1e-9);
    while let Some(Reverse((OrdF(a), OrdF(b), id))) = heap.pop() {
        let (_, _, v, ein, _) = labels[id as usize];
        if v == t {
            if dom(&at_goal, a, b) {
                continue;
            }
            at_goal.push((a, b));
            out_idx.push(id);
            continue;
        }
        let set = perm.entry((v, ein)).or_default();
        if dom(set, a, b) || dom(&at_goal, a, b) {
            continue;
        }
        set.push((a, b));
        popped += 1;
        if popped > max_labels {
            break;
        }
        g.for_each_neighbor(v, |w, e, _| {
            let na = a + g.edges[e as usize].length;
            let nb = b + if ein != u32::MAX && is_turn(g, ein, e) { 1.0 } else { 0.0 };
            if !dom(&at_goal, na, nb) {
                labels.push((na, nb, w, e, id));
                heap.push(Reverse((OrdF(na), OrdF(nb), labels.len() as u32 - 1)));
            }
        });
    }
    let mut pts: Vec<ParetoPoint> = out_idx
        .iter()
        .map(|&id| {
            let mut p = Vec::new();
            let mut i = id;
            while i != u32::MAX {
                p.push(labels[i as usize].2);
                i = labels[i as usize].4;
            }
            p.reverse();
            ParetoPoint { f1: labels[id as usize].0, f2: labels[id as usize].1, path: p, supported: false }
        })
        .collect();
    pts.sort_by(|x, y| x.f1.total_cmp(&y.f1));
    // 下凸包上的点 = 支撑点（可被某个 λ ≥ 0 的加权和找到）
    let mut hull: Vec<usize> = Vec::new();
    for i in 0..pts.len() {
        while hull.len() >= 2 {
            let (a, b) = (&pts[hull[hull.len() - 2]], &pts[hull[hull.len() - 1]]);
            let c = &pts[i];
            let cross = (b.f1 - a.f1) * (c.f2 - a.f2) - (b.f2 - a.f2) * (c.f1 - a.f1);
            if cross <= 1e-9 {
                hull.pop();
            } else {
                break;
            }
        }
        hull.push(i);
    }
    for i in hull {
        pts[i].supported = true;
    }
    (pts, popped)
}
