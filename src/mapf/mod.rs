//! 多机器人路径规划（MAPF）——拓扑图上的离散时间模型：
//! - 每个时间步机器人沿一条有向边移动一跳，或原地等待；
//! - 顶点冲突：两车同一时刻在同一节点；
//! - 边冲突（对穿）：两车同一时刻沿同一通道反向互换位置；
//! - 到达终点后停在终点（占用该节点）。
//!
//! 子模块：
//! - st_astar:    时空 A*（低层规划器，被 PP / CBS / RHCR 复用）
//! - reservation: 独立最短路 + 节点预约执行（工业基线）
//! - pp:          优先级规划
//! - cbs:         冲突搜索（最优）
//! - ecbs:        有界次优 CBS（focal search，自带下界）
//! - pibt:        PIBT / LaCAM / 联合状态 A*
//! - hybrid:      拥堵权重学习 + PP（混合方法）
//! - lifelong:    持续 MAPF（滚动时域 RHCR vs 预约基线）

pub mod cbs;
pub mod ecbs;
pub mod pibt;
pub mod hybrid;
pub mod lifelong;
pub mod pp;
pub mod reservation;
pub mod st_astar;

use std::collections::HashMap;

pub type MPath = Vec<u32>;

#[derive(Clone, Debug)]
pub struct Instance {
    pub starts: Vec<u32>,
    pub goals: Vec<u32>,
}

#[derive(Clone, Debug, Default)]
pub struct Solution {
    pub paths: Vec<MPath>,
    pub success: bool,
    /// Sum of Costs：Σ_i T_i（T_i 为最后一次到达终点的时间）
    pub soc: usize,
    /// Makespan：max_i T_i
    pub makespan: usize,
    pub runtime_ms: f64,
    pub ll_expanded: usize,
    pub hl_nodes: usize,
    pub note: String,
}

/// 路径在时刻 t 的位置（越界即停在终点）
#[inline]
pub fn at(p: &[u32], t: usize) -> u32 {
    p[t.min(p.len() - 1)]
}

/// 去掉终点处多余的尾部等待
pub fn trim(p: &mut MPath) {
    while p.len() > 1 && p[p.len() - 1] == p[p.len() - 2] {
        p.pop();
    }
}

pub fn soc(paths: &[MPath]) -> usize {
    paths.iter().map(|p| p.len() - 1).sum()
}

impl Solution {
    pub fn finalize(mut self) -> Self {
        for p in &mut self.paths {
            trim(p);
        }
        self.soc = soc(&self.paths);
        self.makespan = self.paths.iter().map(|p| p.len() - 1).max().unwrap_or(0);
        self
    }
}

#[derive(Clone, Copy, Debug)]
pub enum Conflict {
    /// 两车 a、b 在 t 时刻同在 v
    Vertex { a: usize, b: usize, v: u32, t: u32 },
    /// a 在 t→t+1 走 u→v，同时 b 走 v→u
    Edge { a: usize, b: usize, u: u32, v: u32, t: u32 },
}

/// 按时间顺序检测冲突
pub fn find_conflicts(paths: &[MPath], first_only: bool) -> Vec<Conflict> {
    let tm = paths.iter().map(|p| p.len()).max().unwrap_or(0);
    let mut out = Vec::new();
    let mut occ: HashMap<u32, usize> = HashMap::new();
    let mut mv: HashMap<(u32, u32), usize> = HashMap::new();
    for t in 0..tm {
        occ.clear();
        for (i, p) in paths.iter().enumerate() {
            let v = at(p, t);
            if let Some(&j) = occ.get(&v) {
                out.push(Conflict::Vertex { a: j, b: i, v, t: t as u32 });
                if first_only {
                    return out;
                }
            } else {
                occ.insert(v, i);
            }
        }
        if t + 1 < tm {
            mv.clear();
            for (i, p) in paths.iter().enumerate() {
                let (u, v) = (at(p, t), at(p, t + 1));
                if u == v {
                    continue;
                }
                if let Some(&j) = mv.get(&(v, u)) {
                    out.push(Conflict::Edge { a: j, b: i, u: v, v: u, t: t as u32 });
                    if first_only {
                        return out;
                    }
                }
                mv.insert((u, v), i);
            }
        }
    }
    out
}
