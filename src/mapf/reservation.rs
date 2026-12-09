//! 工业基线："独立最短路 + 交通资源（节点）预约"。
//! 每车独立规划最少跳数路径；执行时只有下一节点空闲才前进（锁定下一节点）。
//! 永远不碰撞，但可能出现循环等待 ⇒ 死锁。

use super::{find_conflicts, Instance, MPath, Solution};
use crate::algo::util::INF_U;
use crate::graph::{Graph, GraphView};
use std::collections::HashSet;
use std::time::Instant;

/// 沿反向 BFS 距离下降方向提取最少跳数路径
pub fn hop_path(g: &Graph, s: u32, h: &[u32]) -> Option<MPath> {
    if h[s as usize] == INF_U {
        return None;
    }
    let mut p = vec![s];
    let mut v = s;
    while h[v as usize] > 0 {
        let mut nx = u32::MAX;
        g.for_each_neighbor(v, |u, _, _| {
            if nx == u32::MAX && h[u as usize] + 1 == h[v as usize] {
                nx = u;
            }
        });
        v = nx;
        p.push(v);
    }
    Some(p)
}

/// 绕行：避开 avoid 中的节点，求 s→goal 的最少跳数路径（正向 BFS）
pub fn hop_path_avoiding(g: &Graph, s: u32, goal: u32, avoid: &HashSet<u32>) -> Option<MPath> {
    let n = g.num_nodes();
    let mut par = vec![u32::MAX; n];
    let mut seen = vec![false; n];
    seen[s as usize] = true;
    let mut q = std::collections::VecDeque::from([s]);
    while let Some(u) = q.pop_front() {
        if u == goal {
            let mut p = vec![goal];
            let mut c = goal;
            while c != s {
                c = par[c as usize];
                p.push(c);
            }
            p.reverse();
            return Some(p);
        }
        g.for_each_neighbor(u, |v, _, _| {
            if !seen[v as usize] && !avoid.contains(&v) {
                seen[v as usize] = true;
                par[v as usize] = u;
                q.push_back(v);
            }
        });
    }
    None
}

/// 独立规划（忽略其他车）：SOC 下界，冲突数衡量耦合强度
pub fn independent(g: &Graph, inst: &Instance, h: &[Vec<u32>]) -> Solution {
    let t0 = Instant::now();
    let paths: Vec<MPath> =
        (0..inst.starts.len()).map(|i| hop_path(g, inst.starts[i], &h[i]).unwrap_or(vec![inst.starts[i]])).collect();
    let nc = find_conflicts(&paths, false).len();
    Solution {
        paths,
        success: nc == 0,
        runtime_ms: t0.elapsed().as_secs_f64() * 1e3,
        note: format!("{nc} conflicts"),
        hl_nodes: nc,
        ..Default::default()
    }
    .finalize()
}

/// 带节点预约的执行仿真。
/// patience = Some(k)：连续等待 k 步后，把当前被占节点视为障碍重新规划绕行路线（工业常用的死锁缓解）。
pub fn execute(g: &Graph, inst: &Instance, h: &[Vec<u32>], max_steps: usize) -> Solution {
    execute_with(g, inst, h, max_steps, None)
}

pub fn execute_with(g: &Graph, inst: &Instance, h: &[Vec<u32>], max_steps: usize, patience: Option<usize>) -> Solution {
    let t0 = Instant::now();
    let n = inst.starts.len();
    let mut plans: Vec<MPath> =
        (0..n).map(|i| hop_path(g, inst.starts[i], &h[i]).unwrap_or(vec![inst.starts[i]])).collect();
    let mut idx = vec![0usize; n];
    let mut waited = vec![0usize; n];
    let mut still = 0usize;
    let mut exec: Vec<MPath> = inst.starts.iter().map(|&s| vec![s]).collect();
    let mut note = String::new();
    let mut ok = true;
    for step in 0..max_steps {
        if (0..n).all(|i| idx[i] + 1 == plans[i].len()) {
            break;
        }
        let occ: HashSet<u32> = (0..n).map(|i| plans[i][idx[i]]).collect();
        let mut claimed = HashSet::new();
        let mut moved = false;
        for i in 0..n {
            if idx[i] + 1 < plans[i].len() {
                let nx = plans[i][idx[i] + 1];
                if !occ.contains(&nx) && claimed.insert(nx) {
                    idx[i] += 1;
                    waited[i] = 0;
                    moved = true;
                } else {
                    waited[i] += 1;
                    if let Some(k) = patience {
                        if waited[i] >= k {
                            let cur = plans[i][idx[i]];
                            let avoid: HashSet<u32> = occ.iter().copied().filter(|&v| v != cur).collect();
                            if let Some(p) = hop_path_avoiding(g, cur, inst.goals[i], &avoid) {
                                plans[i] = p;
                                idx[i] = 0;
                            }
                            waited[i] = 0;
                        }
                    }
                }
            }
        }
        for i in 0..n {
            exec[i].push(plans[i][idx[i]]);
        }
        still = if moved { 0 } else { still + 1 };
        if still > 2 * patience.unwrap_or(0) {
            ok = false;
            note = format!("deadlock at t={step}");
            break;
        }
    }
    let _ = &mut plans;
    if ok && !(0..n).all(|i| idx[i] + 1 == plans[i].len()) {
        ok = false;
        note = "step limit".into();
    }
    Solution { paths: exec, success: ok, runtime_ms: t0.elapsed().as_secs_f64() * 1e3, note, ..Default::default() }
        .finalize()
}
