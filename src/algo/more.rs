//! 更多单车最短路算法（与 single.rs 互补），全部在同一 CSR 图上运行，便于横向对比：
//!
//! | 算法 | 评估 / 机制 | 保证 |
//! |---|---|---|
//! | Bellman-Ford (SPFA) | 反复松弛 d(v) ≤ d(u)+c | 最优；允许负权；O(nm) |
//! | 双向 Dijkstra | 两端同时扩展，μ ≤ top_f + top_b 时停止 | 最优 |
//! | 贪心最佳优先 GBFS | f = h | 无（相当于 w → ∞） |
//! | 束搜索 Beam(k) | 每层只保留 f 最小的 k 个 | 不完备、无最优保证 |
//! | IDA* | 迭代加深 f 阈值，内存 O(深度) | 最优；但代价取值多样时迭代次数爆炸 |
//! | ALT | A* + 地标三角不等式启发式 | 最优（h 可采纳且一致） |
//! | Floyd–Warshall | 全源 DP | 全源最优，O(n³) |
//! | 收缩层次 CH | 预处理加捷径；查询只向“更重要”节点双向搜索 | 最优；查询极快 |
//! | 蚁群 ACO | 信息素 τ^α · (1/c)^β 随机构造 | 无（元启发式） |

use super::single::Trace;
use super::util::{dijkstra_all, OrdF};
use crate::graph::{Graph, GraphView};
use crate::rng::Rng;
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, VecDeque};
use std::time::Instant;

fn rebuild(parent: &[u32], s: u32, t: u32) -> Vec<u32> {
    let mut p = vec![t];
    let mut c = t;
    while c != s {
        c = parent[c as usize];
        p.push(c);
    }
    p.reverse();
    p
}

/// 路径代价（按相邻节点间最便宜的边）
pub fn path_cost(g: &Graph, p: &[u32]) -> f64 {
    p.windows(2)
        .map(|w| {
            let mut best = f64::INFINITY;
            g.for_each_neighbor(w[0], |v, _, c| {
                if v == w[1] {
                    best = best.min(c);
                }
            });
            best
        })
        .sum()
}

fn finish(tr: &mut Trace, t0: Instant) {
    tr.micros = t0.elapsed().as_secs_f64() * 1e6;
}

/* ---------------- Bellman-Ford（队列优化 SPFA） ---------------- */
/// 返回 (单源距离, 松弛次数)
pub fn bellman_ford(g: &Graph, s: u32) -> (Vec<f64>, usize) {
    let n = g.num_nodes();
    let mut d = vec![f64::INFINITY; n];
    let mut inq = vec![false; n];
    d[s as usize] = 0.0;
    let mut q = VecDeque::from([s]);
    let mut relax = 0usize;
    while let Some(u) = q.pop_front() {
        inq[u as usize] = false;
        let du = d[u as usize];
        g.for_each_neighbor(u, |v, _, c| {
            relax += 1;
            if du + c < d[v as usize] - 1e-12 {
                d[v as usize] = du + c;
                if !inq[v as usize] {
                    inq[v as usize] = true;
                    q.push_back(v);
                }
            }
        });
    }
    (d, relax)
}

/* ---------------- 双向 Dijkstra ---------------- */
pub fn bidir_dijkstra(g: &Graph, s: u32, t: u32) -> Trace {
    let t0 = Instant::now();
    let n = g.num_nodes();
    let mut tr = Trace::default();
    let mut d = [vec![f64::INFINITY; n], vec![f64::INFINITY; n]];
    let mut par = [vec![u32::MAX; n], vec![u32::MAX; n]];
    let mut done = [vec![false; n], vec![false; n]];
    let mut pq = [BinaryHeap::new(), BinaryHeap::new()];
    d[0][s as usize] = 0.0;
    d[1][t as usize] = 0.0;
    pq[0].push(Reverse((OrdF(0.0), s)));
    pq[1].push(Reverse((OrdF(0.0), t)));
    let (mut mu, mut meet) = (f64::INFINITY, u32::MAX);
    if s == t {
        tr.path = Some(vec![s]);
        finish(&mut tr, t0);
        return tr;
    }
    loop {
        let top = |k: usize, pq: &[BinaryHeap<Reverse<(OrdF, u32)>>; 2]| pq[k].peek().map_or(f64::INFINITY, |r| (r.0).0 .0);
        let (a, b) = (top(0, &pq), top(1, &pq));
        if a + b >= mu || (a.is_infinite() && b.is_infinite()) {
            break;
        }
        let k = if a <= b { 0 } else { 1 };
        let Reverse((OrdF(du), u)) = pq[k].pop().unwrap();
        if done[k][u as usize] || du > d[k][u as usize] {
            continue;
        }
        done[k][u as usize] = true;
        tr.expanded += 1;
        let mut relax = |v: u32, _e: u32, c: f64| {
            let nd = du + c;
            if nd < d[k][v as usize] {
                d[k][v as usize] = nd;
                par[k][v as usize] = u;
                pq[k].push(Reverse((OrdF(nd), v)));
            }
            let tot = nd + d[1 - k][v as usize];
            if tot < mu {
                mu = tot;
                meet = v;
            }
        };
        if k == 0 {
            g.for_each_neighbor(u, &mut relax);
        } else {
            g.for_each_pred(u, &mut relax);
        }
    }
    if meet != u32::MAX {
        let mut p = rebuild(&par[0], s, meet);
        let mut c = meet;
        while c != t {
            c = par[1][c as usize];
            p.push(c);
        }
        tr.cost = mu;
        tr.hops = p.len() - 1;
        tr.path = Some(p);
    }
    finish(&mut tr, t0);
    tr
}

/* ---------------- 通用 A*（自定义启发式） ---------------- */
pub fn astar_with<H: Fn(u32) -> f64>(g: &Graph, s: u32, t: u32, h: H) -> Trace {
    let t0 = Instant::now();
    let n = g.num_nodes();
    let mut dist = vec![f64::INFINITY; n];
    let mut par = vec![u32::MAX; n];
    let mut closed = vec![false; n];
    dist[s as usize] = 0.0;
    let mut pq = BinaryHeap::from([Reverse((OrdF(h(s)), Reverse(OrdF(0.0)), s))]);
    let mut tr = Trace::default();
    while let Some(Reverse((_, Reverse(OrdF(gu)), u))) = pq.pop() {
        if closed[u as usize] || gu > dist[u as usize] {
            continue;
        }
        closed[u as usize] = true;
        tr.expanded += 1;
        if u == t {
            let p = rebuild(&par, s, t);
            tr.cost = gu;
            tr.hops = p.len() - 1;
            tr.path = Some(p);
            break;
        }
        g.for_each_neighbor(u, |v, _, c| {
            let nd = gu + c;
            if !closed[v as usize] && nd < dist[v as usize] {
                dist[v as usize] = nd;
                par[v as usize] = u;
                pq.push(Reverse((OrdF(nd + h(v)), Reverse(OrdF(nd)), v)));
            }
        });
    }
    finish(&mut tr, t0);
    tr
}

/// 指定代价数组的 A*（cost[e] ≥ g.cost[e] 时启发式仍可采纳），只返回路径
pub fn astar_cost(g: &Graph, s: u32, t: u32, cost: &[f64]) -> Option<Vec<u32>> {
    let n = g.num_nodes();
    let mut dist = vec![f64::INFINITY; n];
    let mut par = vec![u32::MAX; n];
    let mut closed = vec![false; n];
    dist[s as usize] = 0.0;
    let mut pq = BinaryHeap::from([Reverse((OrdF(g.heuristic(s, t)), s))]);
    while let Some(Reverse((_, u))) = pq.pop() {
        if closed[u as usize] {
            continue;
        }
        closed[u as usize] = true;
        if u == t {
            return Some(rebuild(&par, s, t));
        }
        let gu = dist[u as usize];
        g.for_each_neighbor(u, |v, e, _| {
            let nd = gu + cost[e as usize];
            if !closed[v as usize] && nd < dist[v as usize] {
                dist[v as usize] = nd;
                par[v as usize] = u;
                pq.push(Reverse((OrdF(nd + g.heuristic(v, t)), v)));
            }
        });
    }
    None
}

/* ---------------- 贪心最佳优先：f = h ---------------- */
pub fn gbfs(g: &Graph, s: u32, t: u32) -> Trace {
    let t0 = Instant::now();
    let n = g.num_nodes();
    let mut par = vec![u32::MAX; n];
    let mut seen = vec![false; n];
    seen[s as usize] = true;
    let mut pq = BinaryHeap::from([Reverse((OrdF(g.heuristic(s, t)), s))]);
    let mut tr = Trace::default();
    while let Some(Reverse((_, u))) = pq.pop() {
        tr.expanded += 1;
        if u == t {
            let p = rebuild(&par, s, t);
            tr.cost = path_cost(g, &p);
            tr.hops = p.len() - 1;
            tr.path = Some(p);
            break;
        }
        g.for_each_neighbor(u, |v, _, _| {
            if !seen[v as usize] {
                seen[v as usize] = true;
                par[v as usize] = u;
                pq.push(Reverse((OrdF(g.heuristic(v, t)), v)));
            }
        });
    }
    finish(&mut tr, t0);
    tr
}

/* ---------------- 束搜索 Beam(k) ---------------- */
pub fn beam(g: &Graph, s: u32, t: u32, width: usize) -> Trace {
    let t0 = Instant::now();
    let n = g.num_nodes();
    let mut dist = vec![f64::INFINITY; n];
    let mut par = vec![u32::MAX; n];
    dist[s as usize] = 0.0;
    let mut layer = vec![s];
    let mut tr = Trace::default();
    let mut visited = vec![false; n];
    visited[s as usize] = true;
    for _ in 0..4 * n {
        let mut next: Vec<(f64, u32)> = Vec::new();
        for &u in &layer {
            tr.expanded += 1;
            if u == t {
                let p = rebuild(&par, s, t);
                tr.cost = dist[t as usize];
                tr.hops = p.len() - 1;
                tr.path = Some(p);
                finish(&mut tr, t0);
                return tr;
            }
            let du = dist[u as usize];
            g.for_each_neighbor(u, |v, _, c| {
                if du + c < dist[v as usize] {
                    dist[v as usize] = du + c;
                    par[v as usize] = u;
                    next.push((du + c + g.heuristic(v, t), v));
                }
            });
        }
        next.sort_by(|a, b| a.0.total_cmp(&b.0));
        next.dedup_by_key(|x| x.1);
        layer = next.into_iter().filter(|&(_, v)| !std::mem::replace(&mut visited[v as usize], true)).take(width).map(|x| x.1).collect();
        if layer.is_empty() {
            break;
        }
    }
    finish(&mut tr, t0);
    tr
}

/* ---------------- IDA* ---------------- */
/// budget：最多扩展次数（超出返回 path = None）
pub fn ida_star(g: &Graph, s: u32, t: u32, budget: usize) -> (Trace, usize) {
    let t0 = Instant::now();
    let mut tr = Trace::default();
    let mut bound = g.heuristic(s, t);
    let mut path = vec![s];
    let mut on = vec![false; g.num_nodes()];
    on[s as usize] = true;
    let mut iters = 0;
    // 迭代式 DFS：栈元素 (节点, g, 邻居游标)
    loop {
        iters += 1;
        let mut next_bound = f64::INFINITY;
        let mut st: Vec<(u32, f64, usize)> = vec![(s, 0.0, g.offsets[s as usize] as usize)];
        path.truncate(1);
        on.iter_mut().for_each(|x| *x = false);
        on[s as usize] = true;
        let mut found = None;
        while let Some(&mut (u, gu, ref mut cur)) = st.last_mut() {
            if u == t {
                found = Some(gu);
                break;
            }
            let end = g.offsets[u as usize + 1] as usize;
            if *cur >= end {
                st.pop();
                on[u as usize] = false;
                path.pop();
                continue;
            }
            let v = g.adj_dst[*cur];
            let c = g.cost[g.adj_edge[*cur] as usize];
            *cur += 1;
            if on[v as usize] {
                continue;
            }
            let f = gu + c + g.heuristic(v, t);
            if f > bound + 1e-9 {
                next_bound = next_bound.min(f);
                continue;
            }
            tr.expanded += 1;
            if tr.expanded > budget {
                finish(&mut tr, t0);
                return (tr, iters);
            }
            on[v as usize] = true;
            path.push(v);
            st.push((v, gu + c, g.offsets[v as usize] as usize));
        }
        if let Some(c) = found {
            tr.cost = c;
            tr.hops = path.len() - 1;
            tr.path = Some(path);
            finish(&mut tr, t0);
            return (tr, iters);
        }
        if next_bound.is_infinite() {
            finish(&mut tr, t0);
            return (tr, iters);
        }
        bound = next_bound;
    }
}

/* ---------------- ALT：地标启发式 ---------------- */
pub struct Alt {
    /// from[k][v] = d(L_k, v)，to[k][v] = d(v, L_k)
    pub from: Vec<Vec<f64>>,
    pub to: Vec<Vec<f64>>,
    pub landmarks: Vec<u32>,
}

impl Alt {
    /// 最远点贪心选地标（只在 pool 内）
    pub fn new(g: &Graph, pool: &[u32], k: usize) -> Self {
        let mut lm = vec![pool[0]];
        let mut from = vec![dijkstra_all(g, pool[0], false)];
        let mut to = vec![dijkstra_all(g, pool[0], true)];
        // 第一个地标换成离 pool[0] 最远的点
        let far = |ds: &[Vec<f64>], dt: &[Vec<f64>]| {
            *pool.iter().max_by(|&&a, &&b| {
                let ma = ds.iter().zip(dt).map(|(x, y)| (x[a as usize] + y[a as usize]).min(1e18)).fold(f64::INFINITY, f64::min);
                let mb = ds.iter().zip(dt).map(|(x, y)| (x[b as usize] + y[b as usize]).min(1e18)).fold(f64::INFINITY, f64::min);
                ma.total_cmp(&mb)
            }).unwrap()
        };
        lm[0] = far(&from, &to);
        from[0] = dijkstra_all(g, lm[0], false);
        to[0] = dijkstra_all(g, lm[0], true);
        while lm.len() < k {
            let v = far(&from, &to);
            lm.push(v);
            from.push(dijkstra_all(g, v, false));
            to.push(dijkstra_all(g, v, true));
        }
        Alt { from, to, landmarks: lm }
    }
    /// h(v) = max_k max( d(L,t) − d(L,v),  d(v,L) − d(t,L) )（三角不等式 ⇒ 可采纳、一致）
    #[inline]
    pub fn h(&self, v: u32, t: u32) -> f64 {
        let mut b: f64 = 0.0;
        for k in 0..self.landmarks.len() {
            let (f, o) = (&self.from[k], &self.to[k]);
            let a = f[t as usize] - f[v as usize];
            let c = o[v as usize] - o[t as usize];
            if a.is_finite() {
                b = b.max(a);
            }
            if c.is_finite() {
                b = b.max(c);
            }
        }
        b
    }
}

/* ---------------- Floyd–Warshall ---------------- */
pub fn floyd_warshall(g: &Graph) -> Vec<f64> {
    let n = g.num_nodes();
    let mut d = vec![f64::INFINITY; n * n];
    for i in 0..n {
        d[i * n + i] = 0.0;
        g.for_each_neighbor(i as u32, |v, _, c| {
            let x = &mut d[i * n + v as usize];
            *x = x.min(c);
        });
    }
    for k in 0..n {
        let rowk: Vec<f64> = d[k * n..(k + 1) * n].to_vec();
        for i in 0..n {
            let dik = d[i * n + k];
            if dik.is_infinite() {
                continue;
            }
            let row = &mut d[i * n..(i + 1) * n];
            for j in 0..n {
                let c = dik + rowk[j];
                if c < row[j] {
                    row[j] = c;
                }
            }
        }
    }
    d
}

/* ---------------- 收缩层次 Contraction Hierarchies ---------------- */
pub struct Ch {
    /// up[u]：u → 更高等级节点的边（含捷径）
    up: Vec<Vec<(u32, f64)>>,
    /// down[v]：反向图中 v → 更高等级节点的边（即原图中 高 → v）
    down: Vec<Vec<(u32, f64)>>,
    pub rank: Vec<u32>,
    pub shortcuts: usize,
    pub prep_ms: f64,
}

impl Ch {
    pub fn new(g: &Graph) -> Self {
        let t0 = Instant::now();
        let n = g.num_nodes();
        let mut out: Vec<HashMap<u32, f64>> = vec![HashMap::new(); n];
        let mut inn: Vec<HashMap<u32, f64>> = vec![HashMap::new(); n];
        for u in 0..n as u32 {
            g.for_each_neighbor(u, |v, _, c| {
                if v != u {
                    let e = out[u as usize].entry(v).or_insert(f64::INFINITY);
                    *e = e.min(c);
                    let e = inn[v as usize].entry(u).or_insert(f64::INFINITY);
                    *e = e.min(c);
                }
            });
        }
        let mut contracted = vec![false; n];
        let mut level = vec![0u32; n];
        let mut rank = vec![0u32; n];
        let mut shortcuts = 0usize;
        // 见证搜索：u 出发、不经过 x，限制 hop / 代价
        let witness = |out: &Vec<HashMap<u32, f64>>, contracted: &[bool], u: u32, x: u32, limit: f64| -> HashMap<u32, f64> {
            let mut d: HashMap<u32, f64> = HashMap::new();
            d.insert(u, 0.0);
            let mut pq = BinaryHeap::from([Reverse((OrdF(0.0), u, 0u32))]);
            let mut settled = 0;
            while let Some(Reverse((OrdF(du), a, hops))) = pq.pop() {
                if du > *d.get(&a).unwrap_or(&f64::INFINITY) || du > limit {
                    continue;
                }
                settled += 1;
                if settled > 200 || hops > 6 {
                    continue;
                }
                for (&b, &c) in &out[a as usize] {
                    if b == x || contracted[b as usize] {
                        continue;
                    }
                    let nd = du + c;
                    if nd < *d.get(&b).unwrap_or(&f64::INFINITY) {
                        d.insert(b, nd);
                        pq.push(Reverse((OrdF(nd), b, hops + 1)));
                    }
                }
            }
            d
        };
        // 模拟收缩 x：返回需要添加的捷径
        let sim = |out: &Vec<HashMap<u32, f64>>, inn: &Vec<HashMap<u32, f64>>, contracted: &[bool], x: u32| -> Vec<(u32, u32, f64)> {
            let mut res = Vec::new();
            let outs: Vec<(u32, f64)> = out[x as usize].iter().filter(|(v, _)| !contracted[**v as usize]).map(|(a, b)| (*a, *b)).collect();
            if outs.is_empty() {
                return res;
            }
            let maxout = outs.iter().map(|x| x.1).fold(0.0, f64::max);
            for (&u, &cu) in &inn[x as usize] {
                if contracted[u as usize] {
                    continue;
                }
                let d = witness(out, contracted, u, x, cu + maxout);
                for &(w, cw) in &outs {
                    if w == u {
                        continue;
                    }
                    let via = cu + cw;
                    if d.get(&w).map_or(true, |&dw| dw > via + 1e-9) {
                        res.push((u, w, via));
                    }
                }
            }
            res
        };
        let prio = |out: &Vec<HashMap<u32, f64>>, inn: &Vec<HashMap<u32, f64>>, contracted: &[bool], level: &[u32], x: u32| -> i64 {
            let sc = sim(out, inn, contracted, x).len() as i64;
            let deg = out[x as usize].keys().filter(|v| !contracted[**v as usize]).count() as i64
                + inn[x as usize].keys().filter(|v| !contracted[**v as usize]).count() as i64;
            2 * (sc - deg) + level[x as usize] as i64
        };
        let mut pq: BinaryHeap<Reverse<(i64, u32)>> = (0..n as u32).map(|x| Reverse((prio(&out, &inn, &contracted, &level, x), x))).collect();
        let mut r = 0u32;
        while let Some(Reverse((p, x))) = pq.pop() {
            if contracted[x as usize] {
                continue;
            }
            // 惰性更新：重新计算优先级，若变差则放回
            let np = prio(&out, &inn, &contracted, &level, x);
            if np > p {
                pq.push(Reverse((np, x)));
                continue;
            }
            for (u, w, c) in sim(&out, &inn, &contracted, x) {
                let e = out[u as usize].entry(w).or_insert(f64::INFINITY);
                if c < *e {
                    *e = c;
                    inn[w as usize].insert(u, c);
                    shortcuts += 1;
                }
            }
            contracted[x as usize] = true;
            rank[x as usize] = r;
            r += 1;
            let nb: Vec<u32> = out[x as usize].keys().chain(inn[x as usize].keys()).copied().collect();
            for v in nb {
                level[v as usize] = level[v as usize].max(level[x as usize] + 1);
            }
        }
        let mut up = vec![Vec::new(); n];
        let mut down = vec![Vec::new(); n];
        for u in 0..n {
            for (&v, &c) in &out[u] {
                if rank[v as usize] > rank[u] {
                    up[u].push((v, c));
                } else {
                    down[v as usize].push((u as u32, c));
                }
            }
        }
        Ch { up, down, rank, shortcuts, prep_ms: t0.elapsed().as_secs_f64() * 1e3 }
    }

    /// 双向向上搜索，返回 (代价, 已定节点数)
    pub fn query(&self, s: u32, t: u32) -> (f64, usize) {
        let mut d: [HashMap<u32, f64>; 2] = [HashMap::new(), HashMap::new()];
        d[0].insert(s, 0.0);
        d[1].insert(t, 0.0);
        let mut pq = [BinaryHeap::from([Reverse((OrdF(0.0), s))]), BinaryHeap::from([Reverse((OrdF(0.0), t))])];
        let mut mu = if s == t { 0.0 } else { f64::INFINITY };
        let mut settled = 0;
        for k in [0usize, 1].iter().cycle() {
            let k = *k;
            if pq[0].is_empty() && pq[1].is_empty() {
                break;
            }
            let Some(Reverse((OrdF(du), u))) = pq[k].pop() else { continue };
            if du > *d[k].get(&u).unwrap() {
                continue;
            }
            if du >= mu {
                pq[k].clear();
                continue;
            }
            settled += 1;
            if let Some(&o) = d[1 - k].get(&u) {
                mu = mu.min(du + o);
            }
            let adj = if k == 0 { &self.up[u as usize] } else { &self.down[u as usize] };
            for &(v, c) in adj {
                let nd = du + c;
                if nd < *d[k].get(&v).unwrap_or(&f64::INFINITY) {
                    d[k].insert(v, nd);
                    pq[k].push(Reverse((OrdF(nd), v)));
                }
            }
        }
        (mu, settled)
    }
}

/* ---------------- 蚁群算法 ACO ---------------- */
pub struct AcoResult {
    pub cost: f64,
    pub path: Option<Vec<u32>>,
    /// 每轮之后的当前最优代价
    pub curve: Vec<f64>,
}

pub fn aco(g: &Graph, s: u32, t: u32, ants: usize, iters: usize, alpha: f64, beta: f64, rho: f64, seed: u64) -> AcoResult {
    let mut rng = Rng::new(seed);
    let m = g.edges.len();
    let mut tau = vec![1.0f64; m];
    let mut best: (f64, Option<Vec<u32>>) = (f64::INFINITY, None);
    let mut curve = Vec::with_capacity(iters);
    let n = g.num_nodes();
    let mut seen = vec![0u32; n];
    let mut stamp = 0u32;
    let mut cand: Vec<(u32, u32, f64)> = Vec::new();
    for _ in 0..iters {
        let mut iter_best: (f64, Vec<u32>) = (f64::INFINITY, Vec::new());
        for _ in 0..ants {
            stamp += 1;
            let mut u = s;
            let mut edges: Vec<u32> = Vec::new();
            seen[s as usize] = stamp;
            let mut ok = false;
            // 走进死胡同时回退一步（该节点本只蚂蚁不再访问）
            for _ in 0..4 * n {
                if u == t {
                    ok = true;
                    break;
                }
                cand.clear();
                g.for_each_neighbor(u, |v, e, c| {
                    if seen[v as usize] != stamp {
                        // 启发信息：边代价 + 剩余直线距离
                        let eta = 1.0 / (c + g.heuristic(v, t) + 1e-6);
                        cand.push((v, e, tau[e as usize].powf(alpha) * eta.powf(beta)));
                    }
                });
                if cand.is_empty() {
                    let Some(e) = edges.pop() else { break };
                    u = g.edges[e as usize].src;
                    continue;
                }
                let tot: f64 = cand.iter().map(|x| x.2).sum();
                let mut r = rng.f64() * tot;
                let mut pick = cand[cand.len() - 1];
                for &c in &cand {
                    r -= c.2;
                    if r <= 0.0 {
                        pick = c;
                        break;
                    }
                }
                edges.push(pick.1);
                seen[pick.0 as usize] = stamp;
                u = pick.0;
            }
            let cost: f64 = edges.iter().map(|&e| g.cost[e as usize]).sum();
            if ok && cost < iter_best.0 {
                iter_best = (cost, edges);
            }
        }
        for x in tau.iter_mut() {
            *x = (*x * (1.0 - rho)).max(1e-3);
        }
        if iter_best.0.is_finite() {
            for &e in &iter_best.1 {
                tau[e as usize] += 1.0;
            }
            if iter_best.0 < best.0 {
                let mut p = vec![s];
                p.extend(iter_best.1.iter().map(|&e| g.edges[e as usize].dst));
                best = (iter_best.0, Some(p));
            }
        }
        curve.push(best.0);
    }
    AcoResult { cost: best.0, path: best.1, curve }
}
