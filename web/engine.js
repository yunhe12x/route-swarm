/* engine.js — route_core 算法的浏览器端移植（与 src/ 中 Rust 实现同构），用于页面上的实时交互。
 * 批量实验数字来自 Rust（web/data/*.json）；交互实验在这里即时计算。 */
'use strict';
(function (root) {
  const INF = Infinity;

  /* ---------------- 基础结构 ---------------- */
  class Heap {
    constructor(less) { this.a = []; this.less = less; }
    get size() { return this.a.length; }
    push(x) {
      const a = this.a; a.push(x); let i = a.length - 1;
      while (i > 0) { const p = (i - 1) >> 1; if (!this.less(a[i], a[p])) break; [a[i], a[p]] = [a[p], a[i]]; i = p; }
    }
    pop() {
      const a = this.a, top = a[0], last = a.pop();
      if (a.length) {
        a[0] = last; let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1; let m = i;
          if (l < a.length && this.less(a[l], a[m])) m = l;
          if (r < a.length && this.less(a[r], a[m])) m = r;
          if (m === i) break; [a[i], a[m]] = [a[m], a[i]]; i = m;
        }
      }
      return top;
    }
    peek() { return this.a[0]; }
  }

  function rng(seed) { // mulberry32
    let s = seed >>> 0;
    const f = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    f.int = (n) => Math.floor(f() * n);
    f.shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = f.int(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    f.sample = (pool, k) => f.shuffle(pool.slice()).slice(0, k);
    return f;
  }

  /* ---------------- 图（CSR 正向 + 反向） ---------------- */
  class Graph {
    constructor(d) {
      this.n = d.x.length; this.m = d.src.length;
      this.x = d.x; this.y = d.y; this.src = d.src; this.dst = d.dst; this.len = d.len; this.w = d.w;
      this.labels = d.labels; this.comp = d.comp; this.hscale = d.h_scale ?? 1;
      this.base = Float64Array.from(d.len.map((l, i) => l * d.w[i]));
      this.cost = Float64Array.from(this.base);
      const n = this.n, m = this.m;
      const csr = (from) => {
        const off = new Int32Array(n + 1);
        for (let e = 0; e < m; e++) off[from[e] + 1]++;
        for (let i = 0; i < n; i++) off[i + 1] += off[i];
        const cur = off.slice(), adj = new Int32Array(m);
        for (let e = 0; e < m; e++) adj[cur[from[e]]++] = e;
        return [off, adj];
      };
      [this.off, this.adj] = csr(d.src);
      [this.roff, this.radj] = csr(d.dst);
      const cnt = {}; d.comp.forEach((c) => (cnt[c] = (cnt[c] || 0) + 1));
      this.bigComp = +Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
      this.bigNodes = []; for (let i = 0; i < n; i++) if (d.comp[i] === this.bigComp) this.bigNodes.push(i);
      this.edgeIdx = new Map(); for (let e = 0; e < m; e++) this.edgeIdx.set(d.src[e] * 4096 + d.dst[e], e);
    }
    out(u, f) { for (let i = this.off[u]; i < this.off[u + 1]; i++) { const e = this.adj[i]; f(this.dst[e], e); } }
    inn(v, f) { for (let i = this.roff[v]; i < this.roff[v + 1]; i++) { const e = this.radj[i]; f(this.src[e], e); } }
    euclid(a, b) { return Math.hypot(this.x[a] - this.x[b], this.y[a] - this.y[b]); }
    h(a, b) { return this.hscale * this.euclid(a, b); }
    edge(u, v) { return this.edgeIdx.get(u * 4096 + v); }
    isTurn(e1, e2) { // 相邻两边夹角 > 30°
      const ax = this.x[this.dst[e1]] - this.x[this.src[e1]], ay = this.y[this.dst[e1]] - this.y[this.src[e1]];
      const bx = this.x[this.dst[e2]] - this.x[this.src[e2]], by = this.y[this.dst[e2]] - this.y[this.src[e2]];
      const na = Math.hypot(ax, ay), nb = Math.hypot(bx, by);
      if (na < 1e-9 || nb < 1e-9) return false;
      return (ax * bx + ay * by) / (na * nb) < Math.cos(Math.PI / 6);
    }
  }

  /* ---------------- L2：单源最短路工具 ---------------- */
  function dijkstraAll(G, s, reverse = false, cost = G.cost) {
    const d = new Float64Array(G.n).fill(INF); d[s] = 0;
    const H = new Heap((a, b) => a[0] < b[0]); H.push([0, s]);
    while (H.size) {
      const [du, u] = H.pop(); if (du > d[u]) continue;
      const f = (v, e) => { const c = cost[e]; if (c === INF) return; if (du + c < d[v]) { d[v] = du + c; H.push([d[v], v]); } };
      reverse ? G.inn(u, f) : G.out(u, f);
    }
    return d;
  }
  function bfsHops(G, s, reverse = false) {
    const d = new Int32Array(G.n).fill(-1); d[s] = 0; const q = [s];
    for (let k = 0; k < q.length; k++) {
      const u = q[k];
      const f = (v) => { if (d[v] < 0) { d[v] = d[u] + 1; q.push(v); } };
      reverse ? G.inn(u, f) : G.out(u, f);
    }
    return d;
  }

  /**
   * 统一的 best-first 搜索，逐步记录过程。
   * mode: 'bfs' | 'best'；best 下 f = g + w·h（w=0 Dijkstra，w=1 A*，w>1 Weighted A*）
   */
  function traceSearch(G, s, t, mode, w = 1, cost = G.cost) {
    const n = G.n, T0 = performance.now();
    const g = new Float64Array(n).fill(INF), par = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n), expAt = new Int32Array(n).fill(-1), openAt = new Int32Array(n).fill(-1);
    const gUpd = new Map(); // v -> [[step, g], ...]
    const steps = [];
    const hv = (v) => (mode === 'bfs' ? 0 : w * G.h(v, t));
    const note = (v, k, val) => { if (!gUpd.has(v)) gUpd.set(v, []); gUpd.get(v).push([k, val]); };
    g[s] = 0; openAt[s] = 0; note(s, 0, 0);
    let found = false;
    if (mode === 'bfs') {
      const q = [s];
      for (let qi = 0; qi < q.length; qi++) {
        const u = q[qi]; const k = steps.length;
        closed[u] = 1; expAt[u] = k;
        steps.push({ v: u, g: g[u], h: 0, f: g[u], open: q.length - qi - 1, top: q.slice(qi + 1, qi + 6).map((x) => ({ v: x, g: g[x], h: 0, f: g[x] })) });
        if (u === t) { found = true; break; }
        G.out(u, (v, e) => { if (cost[e] === INF || g[v] !== INF) return; g[v] = g[u] + 1; par[v] = u; openAt[v] = k + 1; note(v, k + 1, g[v]); q.push(v); });
        steps[k].open = q.length - qi - 1; steps[k].top = q.slice(qi + 1, qi + 6).map((x) => ({ v: x, g: g[x], h: 0, f: g[x] }));
      }
    } else {
      const H = new Heap((a, b) => (a[0] < b[0] - 1e-12) || (Math.abs(a[0] - b[0]) <= 1e-12 && a[1] > b[1]));
      H.push([hv(s), 0, s]);
      while (H.size) {
        const [f, gg, u] = H.pop();
        if (closed[u] || gg > g[u]) continue;
        const k = steps.length; closed[u] = 1; expAt[u] = k;
        if (u === t) { steps.push({ v: u, g: gg, h: hv(u), f, open: 0, top: [] }); found = true; break; }
        G.out(u, (v, e) => {
          const c = cost[e]; if (c === INF || closed[v]) return;
          const ng = gg + c;
          if (ng < g[v] - 1e-12) { g[v] = ng; par[v] = u; if (openAt[v] < 0) openAt[v] = k + 1; note(v, k + 1, ng); H.push([ng + hv(v), ng, v]); }
        });
        // OPEN 快照（去掉过期条目）
        const live = H.a.filter((x) => !closed[x[2]] && x[1] <= g[x[2]]);
        live.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
        steps.push({ v: u, g: gg, h: hv(u), f, open: live.length, top: live.slice(0, 5).map((x) => ({ v: x[2], g: x[1], h: x[0] - x[1], f: x[0] })) });
      }
    }
    const path = [];
    if (found) { for (let v = t; v >= 0; v = par[v]) path.push(v); path.reverse(); }
    let pc = 0; for (let i = 1; i < path.length; i++) pc += cost[G.edge(path[i - 1], path[i])];
    const parAt = (v) => par[v];
    return { mode, w, s, t, steps, expAt, openAt, gUpd, par, parAt, path, cost: found ? pc : INF, hops: path.length - 1,
      expanded: steps.length, ms: performance.now() - T0 };
  }
  function pathTo(tr, v, k) { // 第 k 步时已关闭节点 v 的回溯路径
    const p = []; let x = v, guard = 0;
    while (x >= 0 && guard++ < 5000) { p.push(x); if (tr.expAt[x] < 0 || tr.expAt[x] > k) break; x = tr.par[x]; }
    return p.reverse();
  }
  function gAt(tr, v, k) { const u = tr.gUpd.get(v); if (!u) return INF; let r = INF; for (const [s, g] of u) if (s <= k) r = g; return r; }

  /* ---------------- L2：D* Lite ---------------- */
  class DStarLite {
    constructor(G, start, goal, cost) {
      this.G = G; this.s = start; this.goal = goal; this.last = start; this.km = 0; this.cost = cost;
      const n = G.n;
      this.g = new Float64Array(n).fill(INF); this.rhs = new Float64Array(n).fill(INF);
      this.ver = new Int32Array(n); this.inU = new Uint8Array(n);
      this.U = new Heap((a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]));
      this.rhs[goal] = 0; this.insert(goal);
    }
    key(u) { const m = Math.min(this.g[u], this.rhs[u]); return [m + this.G.h(this.s, u) + this.km, m]; }
    insert(u) { this.ver[u]++; this.inU[u] = 1; const k = this.key(u); this.U.push([k[0], k[1], u, this.ver[u]]); }
    update(u) {
      if (u !== this.goal) {
        let r = INF; this.G.out(u, (v, e) => { const c = this.cost[e]; if (c + this.g[v] < r) r = c + this.g[v]; });
        this.rhs[u] = r;
      }
      this.inU[u] = 0; this.ver[u]++;
      if (this.g[u] !== this.rhs[u]) this.insert(u);
    }
    topValid() { const U = this.U; while (U.size) { const t = U.peek(); if (this.inU[t[2]] && t[3] === this.ver[t[2]]) return t; U.pop(); } return null; }
    compute() {
      const exp = []; const s = this.s;
      const lt = (a, b) => a[0] < b[0] - 1e-9 || (Math.abs(a[0] - b[0]) <= 1e-9 && a[1] < b[1] - 1e-9);
      for (let guard = 0; guard < 200000; guard++) {
        const top = this.topValid();
        const ks = this.key(s);
        if (!top || (!lt([top[0], top[1]], ks) && this.rhs[s] === this.g[s])) break;
        const u = top[2]; const kold = [top[0], top[1]]; const knew = this.key(u);
        this.U.pop();
        if (lt(kold, knew)) { this.insert(u); continue; }
        this.inU[u] = 0; this.ver[u]++; exp.push(u);
        if (this.g[u] > this.rhs[u]) { this.g[u] = this.rhs[u]; this.G.inn(u, (p) => this.update(p)); }
        else { this.g[u] = INF; this.update(u); this.G.inn(u, (p) => this.update(p)); }
      }
      return exp;
    }
    move(to) { this.km += this.G.h(this.last, to); this.last = to; this.s = to; }
    changed(edges) { for (const e of edges) this.update(this.G.src[e]); }
    path(limit = 2000) {
      const p = [this.s]; let u = this.s;
      while (u !== this.goal && p.length < limit) {
        let best = -1, bv = INF; this.G.out(u, (v, e) => { const c = this.cost[e] + this.g[v]; if (c < bv) { bv = c; best = v; } });
        if (best < 0 || bv === INF) return null; u = best; p.push(u);
      }
      return u === this.goal ? p : null;
    }
  }

  /* ---------------- L1：双目标（里程, 转向次数）标签设定 ---------------- */
  function paretoFront(G, s, t, maxLabels = 400000) {
    const T0 = performance.now();
    // 状态 = 进入边 e；字典序出队 ⇒ 每个状态只需记录已出队标签的最小 f2
    const minF2 = new Float64Array(G.m).fill(INF);
    const L = []; // [f1, f2, e, parentLabel]
    const H = new Heap((a, b) => a[0] < b[0] - 1e-9 || (Math.abs(a[0] - b[0]) <= 1e-9 && a[1] < b[1]));
    G.out(s, (v, e) => { if (G.cost[e] === INF) return; L.push([G.len[e], 0, e, -1]); H.push([G.len[e], 0, L.length - 1]); });
    let goalMin = INF, popped = 0; const front = [];
    while (H.size && popped < maxLabels) {
      const [f1, f2, li] = H.pop(); const e = L[li][2];
      if (f2 >= minF2[e] || f2 >= goalMin) continue;
      minF2[e] = f2; popped++;
      const v = G.dst[e];
      if (v === t) {
        goalMin = f2;
        const path = []; for (let k = li; k >= 0; k = L[k][3]) path.push(G.dst[L[k][2]]); path.push(s); path.reverse();
        const turns = []; for (let k = li; L[k][3] >= 0; k = L[k][3]) if (G.isTurn(L[L[k][3]][2], L[k][2])) turns.push(G.src[L[k][2]]);
        front.push({ f1, f2, path, turns });
        continue;
      }
      G.out(v, (w, e2) => {
        if (G.cost[e2] === INF) return;
        const n1 = f1 + G.len[e2], n2 = f2 + (G.isTurn(e, e2) ? 1 : 0);
        if (n2 >= minF2[e2] || n2 >= goalMin) return;
        L.push([n1, n2, e2, li]); H.push([n1, n2, L.length - 1]);
      });
    }
    markSupported(front);
    return { front, popped, labels: L.length, ms: performance.now() - T0 };
  }
  function markSupported(front) { // 下凸包上的点 = 支撑点
    const P = front.map((p, i) => [p.f1, p.f2, i]).sort((a, b) => a[0] - b[0]);
    const hull = [];
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    for (const p of P) { while (hull.length >= 2 && cross(hull[hull.length - 2], hull[hull.length - 1], p) <= 1e-9) hull.pop(); hull.push(p); }
    front.forEach((p) => (p.supported = false));
    for (const h of hull) front[h[2]].supported = true;
  }

  /* ---------------- L3：MAPF（单位时间、到达后停在终点） ---------------- */
  const KV = (v, t) => v * 8192 + t;
  const KE = (u, v, t) => (u * 1024 + v) * 8192 + t;
  let stampArr = null, stampCur = 0;
  /**
   * 时空 A*。R 提供 vb(v,t) 顶点是否被占、eb(u,v,t) 移动 u→v（t→t+1）是否被禁止、goalFree 最早可停靠时刻。
   */
  function stAstar(G, s, goal, h, R, tmax = 256) {
    const N = G.n * (tmax + 1);
    if (!stampArr || stampArr.length < N) stampArr = new Int32Array(N);
    if (++stampCur > 2e9) { stampArr.fill(0); stampCur = 1; }
    const st = stampCur;
    if (h[s] < 0 || R.vb(s, 0)) return { path: null, exp: 0 };
    const gf = R.goalFree;
    if (gf === INF) return { path: null, exp: 0 };
    const nodes = [[s, 0, -1, 0]]; // [v, t, parent, 与他车的软冲突数]
    const cat = R.cat; // 冲突避免表（CAT）：f 相同时优先少与他车重叠的路径
    const H = new Heap((a, b) => a[0] < b[0] || (a[0] === b[0] && (a[3] < b[3] || (a[3] === b[3] && a[1] > b[1]))));
    H.push([h[s], 0, 0, 0]); stampArr[s * (tmax + 1)] = st;
    let exp = 0;
    while (H.size) {
      const [, t, ni] = H.pop(); const v = nodes[ni][0]; exp++;
      if (v === goal && t >= gf) {
        const p = []; for (let k = ni; k >= 0; k = nodes[k][2]) p.push(nodes[k][0]);
        return { path: p.reverse(), exp };
      }
      if (t >= tmax) continue;
      const tryMove = (w) => {
        if (h[w] < 0) return;
        const idx = w * (tmax + 1) + t + 1;
        if (stampArr[idx] === st) return;
        if (R.vb(w, t + 1) || (w !== v && R.eb(v, w, t))) return;
        const c = nodes[ni][3] + (cat ? (cat.get(KV(w, t + 1)) || 0) : 0);
        stampArr[idx] = st; nodes.push([w, t + 1, ni, c]); H.push([t + 1 + h[w], t + 1, nodes.length - 1, c]);
      };
      tryMove(v); G.out(v, (w) => tryMove(w));
    }
    return { path: null, exp };
  }
  const posAt = (p, t) => p[Math.min(t, p.length - 1)];
  function socOf(paths) { return paths.reduce((s, p) => s + (p ? p.length - 1 : 0), 0); }
  function findConflicts(paths, firstOnly = false) {
    const T = Math.max(...paths.map((p) => p.length)); const out = [];
    for (let t = 0; t < T; t++) {
      const seen = new Map();
      for (let i = 0; i < paths.length; i++) {
        const v = posAt(paths[i], t);
        if (seen.has(v)) { out.push({ type: 'v', a: seen.get(v), b: i, v, t }); if (firstOnly) return out; } else seen.set(v, i);
      }
      if (t + 1 < T) for (let i = 0; i < paths.length; i++) for (let j = i + 1; j < paths.length; j++) {
        const a0 = posAt(paths[i], t), a1 = posAt(paths[i], t + 1), b0 = posAt(paths[j], t), b1 = posAt(paths[j], t + 1);
        if (a0 !== a1 && a0 === b1 && a1 === b0) { out.push({ type: 'e', a: i, b: j, u: a0, v: a1, t }); if (firstOnly) return out; }
      }
    }
    return out;
  }
  const hopCache = new Map();
  function hopTo(G, goal) { if (!hopCache.has(goal)) hopCache.set(goal, bfsHops(G, goal, true)); return hopCache.get(goal); }

  function randomInstance(G, n, seed) {
    const r = rng(seed); const pick = r.sample(G.bigNodes, 2 * n);
    return { starts: pick.slice(0, n), goals: pick.slice(n) };
  }
  function lowerBound(G, inst) { return inst.starts.reduce((s, v, i) => s + hopTo(G, inst.goals[i])[v], 0); }

  function independent(G, inst, tmax) {
    const T0 = performance.now(); let ll = 0;
    const R = { vb: () => false, eb: () => false, goalFree: 0 };
    const paths = inst.starts.map((s, i) => { const r = stAstar(G, s, inst.goals[i], hopTo(G, inst.goals[i]), R, tmax); ll += r.exp; return r.path; });
    const conf = findConflicts(paths);
    return { name: 'independent', paths, success: conf.length === 0, conflicts: conf, soc: socOf(paths), makespan: Math.max(...paths.map((p) => p.length - 1)), ms: performance.now() - T0, ll, hl: 0 };
  }

  function prioritized(G, inst, order, tmax = 256) {
    const T0 = performance.now();
    const vset = new Set(), eset = new Set(), park = new Map(), lastOcc = new Map();
    const paths = new Array(inst.starts.length).fill(null); let ll = 0; const log = []; let fail = -1;
    for (const i of order) {
      const goal = inst.goals[i];
      const R = {
        vb: (v, t) => vset.has(KV(v, t)) || (park.has(v) && t >= park.get(v)),
        eb: (u, v, t) => eset.has(KE(v, u, t)),
        goalFree: park.has(goal) ? INF : (lastOcc.has(goal) ? lastOcc.get(goal) + 1 : 0),
      };
      const r = stAstar(G, inst.starts[i], goal, hopTo(G, goal), R, tmax); ll += r.exp;
      log.push({ agent: i, ok: !!r.path, exp: r.exp, len: r.path ? r.path.length - 1 : null });
      if (!r.path) { fail = i; break; }
      paths[i] = r.path;
      r.path.forEach((v, t) => { vset.add(KV(v, t)); lastOcc.set(v, Math.max(lastOcc.get(v) ?? -1, t)); if (t + 1 < r.path.length) eset.add(KE(v, r.path[t + 1], t)); });
      park.set(goal, r.path.length - 1);
    }
    const ok = fail < 0;
    return { name: 'pp', paths, success: ok, soc: ok ? socOf(paths) : null, makespan: ok ? Math.max(...paths.map((p) => p.length - 1)) : null,
      ms: performance.now() - T0, ll, hl: 0, log, failAgent: fail, order };
  }

  function cbs(G, inst, tmax = 256, limitMs = 2500, maxNodes = 20000) {
    const T0 = performance.now(); const n = inst.starts.length; let ll = 0;
    const mkCat = (paths, i) => { const m = new Map(); paths.forEach((p, j) => { if (j === i || !p) return; p.forEach((v, t) => m.set(KV(v, t), (m.get(KV(v, t)) || 0) + 1)); }); return m; };
    const plan = (i, cons, paths) => {
      const goal = inst.goals[i];
      let gf = 0; for (const c of cons) if (c.a === i && c.type === 'v' && c.v === goal) gf = Math.max(gf, c.t + 1);
      const vs = new Set(), es = new Set();
      for (const c of cons) if (c.a === i) { if (c.type === 'v') vs.add(KV(c.v, c.t)); else es.add(KE(c.u, c.v, c.t)); }
      const R = { vb: (v, t) => vs.has(KV(v, t)), eb: (u, v, t) => es.has(KE(u, v, t)), goalFree: gf, cat: paths ? mkCat(paths, i) : null };
      const r = stAstar(G, inst.starts[i], goal, hopTo(G, goal), R, tmax); ll += r.exp; return r.path;
    };
    const tree = [];
    const rootPaths = []; for (let i = 0; i < n; i++) { const p = plan(i, []); if (!p) return { name: 'cbs', success: false, note: '无解', paths: [], tree, ms: performance.now() - T0, ll, hl: 0 }; rootPaths.push(p); }
    const mk = (paths, cons, parent, added) => {
      const conf = findConflicts(paths); const node = { id: tree.length, parent, cons, paths, cost: socOf(paths), nconf: conf.length, conflict: conf[0] || null, added, expanded: false, depth: parent < 0 ? 0 : tree[parent].depth + 1 };
      tree.push(node); return node;
    };
    const H = new Heap((a, b) => a.cost < b.cost || (a.cost === b.cost && (a.nconf < b.nconf || (a.nconf === b.nconf && a.id < b.id))));
    H.push(mk(rootPaths, [], -1, null));
    let sol = null, note = '';
    while (H.size) {
      if (performance.now() - T0 > limitMs) { note = '超时'; break; }
      if (tree.length > maxNodes) { note = '节点上限'; break; }
      const N = H.pop(); N.expanded = true;
      if (!N.conflict) { sol = N; break; }
      const c = N.conflict;
      const branches = c.type === 'v'
        ? [{ type: 'v', a: c.a, v: c.v, t: c.t }, { type: 'v', a: c.b, v: c.v, t: c.t }]
        : [{ type: 'e', a: c.a, u: c.u, v: c.v, t: c.t }, { type: 'e', a: c.b, u: c.v, v: c.u, t: c.t }];
      for (const con of branches) {
        const cons = N.cons.concat([con]);
        const p = plan(con.a, cons, N.paths);
        if (!p) { tree.push({ id: tree.length, parent: N.id, cons, paths: null, cost: INF, nconf: 0, conflict: null, added: con, expanded: false, dead: true, depth: N.depth + 1 }); continue; }
        const paths = N.paths.slice(); paths[con.a] = p;
        H.push(mk(paths, cons, N.id, con));
      }
    }
    if (sol) sol.solution = true;
    return { name: 'cbs', success: !!sol, note, paths: sol ? sol.paths : [], soc: sol ? sol.cost : null,
      makespan: sol ? Math.max(...sol.paths.map((p) => p.length - 1)) : null, ms: performance.now() - T0, ll, hl: tree.filter((x) => x.expanded).length, tree, solId: sol ? sol.id : -1 };
  }

  /* ---------------- L4：指派 ---------------- */
  function hungarian(a) { // a: n×n，返回 {assign, cost, u, v}
    const n = a.length, u = new Float64Array(n + 1), v = new Float64Array(n + 1), p = new Int32Array(n + 1), way = new Int32Array(n + 1);
    for (let i = 1; i <= n; i++) {
      p[0] = i; let j0 = 0; const minv = new Float64Array(n + 1).fill(INF), used = new Uint8Array(n + 1);
      do {
        used[j0] = 1; const i0 = p[j0]; let delta = INF, j1 = 0;
        for (let j = 1; j <= n; j++) if (!used[j]) {
          const cur = a[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
          if (minv[j] < delta) { delta = minv[j]; j1 = j; }
        }
        for (let j = 0; j <= n; j++) if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
        j0 = j1;
      } while (p[j0] !== 0);
      do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
    }
    const assign = new Array(n); for (let j = 1; j <= n; j++) assign[p[j] - 1] = j - 1;
    let cost = 0; for (let i = 0; i < n; i++) cost += a[i][assign[i]];
    return { assign, cost, u: Array.from(u.slice(1)), v: Array.from(v.slice(1)) };
  }
  function greedyAssign(a) {
    const n = a.length, cells = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) cells.push([a[i][j], i, j]);
    cells.sort((x, y) => x[0] - y[0]);
    const ri = new Uint8Array(n), cj = new Uint8Array(n), assign = new Array(n); let cost = 0, k = 0;
    for (const [c, i, j] of cells) { if (ri[i] || cj[j]) continue; ri[i] = cj[j] = 1; assign[i] = j; cost += c; if (++k === n) break; }
    return { assign, cost };
  }
  function anneal(a, iters, seed = 1, t0f = 0.3, t1f = 0.002, init = null) {
    const n = a.length, r = rng(seed);
    let mean = 0; for (const row of a) for (const c of row) mean += c; mean /= n * n;
    const T0 = t0f * mean, T1 = t1f * mean, alpha = Math.pow(T1 / T0, 1 / Math.max(1, iters));
    const x = init ? init.slice() : r.shuffle([...Array(n).keys()]);
    let cur = x.reduce((s, j, i) => s + a[i][j], 0), best = cur, bestX = x.slice(), T = T0, acc = 0;
    const curve = []; const every = Math.max(1, Math.floor(iters / 200));
    for (let k = 0; k < iters; k++) {
      const i = r.int(n); let j = r.int(n - 1); if (j >= i) j++;
      const d = a[i][x[j]] + a[j][x[i]] - a[i][x[i]] - a[j][x[j]];
      if (d <= 0 || r() < Math.exp(-d / T)) { const tmp = x[i]; x[i] = x[j]; x[j] = tmp; cur += d; acc++; if (cur < best - 1e-9) { best = cur; bestX = x.slice(); } }
      T *= alpha;
      if (k % every === 0) curve.push([k, cur, best, T]);
    }
    curve.push([iters, cur, best, T]);
    return { assign: bestX, cost: best, curve, acceptRate: acc / iters };
  }

  /* ---------------- L5：值迭代 / Q-learning ---------------- */
  function valueIteration(G, goal, cost = G.cost, maxSweeps = 400) {
    let V = new Float64Array(G.n).fill(INF); V[goal] = 0; const hist = [V.slice()];
    for (let k = 0; k < maxSweeps; k++) {
      const N = V.slice(); let ch = false;
      for (let s = 0; s < G.n; s++) {
        if (s === goal) continue;
        let b = INF; G.out(s, (v, e) => { const c = cost[e] + V[v]; if (c < b) b = c; });
        if (b !== V[s] && !(Math.abs(b - V[s]) <= 1e-9)) ch = true;
        N[s] = b;
      }
      V = N; hist.push(V.slice());
      if (!ch) break;
    }
    return hist; // hist[k] = V_k
  }
  class QLearner {
    constructor(G, goal, { alpha = 0.5, eps = 0.2, seed = 7 } = {}) {
      this.G = G; this.goal = goal; this.alpha = alpha; this.eps = eps; this.r = rng(seed);
      this.Q = new Float64Array(G.m); // Q(s,e) = 估计的到终点代价（乐观初始化 0 ⇒ 鼓励探索）
      const hop = bfsHops(G, goal, true); this.pool = []; for (let i = 0; i < G.n; i++) if (hop[i] > 0) this.pool.push(i);
      this.reach = hop; this.episodes = 0; this.steps = 0; this.vis = new Uint8Array(G.m);
    }
    V(s) { if (s === this.goal) return 0; let b = INF; this.G.out(s, (v, e) => { if (this.reach[v] >= 0 && this.Q[e] < b) b = this.Q[e]; }); return b; }
    greedy(s) { let be = -1, b = INF; this.G.out(s, (v, e) => { if (this.reach[v] >= 0 && this.Q[e] < b) { b = this.Q[e]; be = e; } }); return be; }
    episode(maxSteps = 600) {
      const G = this.G; let s = this.pool[this.r.int(this.pool.length)];
      for (let k = 0; k < maxSteps && s !== this.goal; k++) {
        const opts = []; G.out(s, (v, e) => { if (this.reach[v] >= 0) opts.push(e); });
        if (!opts.length) break;
        const e = this.r() < this.eps ? opts[this.r.int(opts.length)] : this.greedy(s);
        const s2 = G.dst[e];
        const target = G.cost[e] + this.V(s2);
        this.Q[e] += this.alpha * (target - this.Q[e]); this.vis[e] = 1;
        s = s2; this.steps++;
      }
      this.episodes++;
    }
    greedyPath(s, limit = 400) { const p = [s]; const seen = new Set([s]); while (s !== this.goal && p.length < limit) { const e = this.greedy(s); if (e < 0) return { path: p, ok: false }; s = this.G.dst[e]; if (seen.has(s)) { p.push(s); return { path: p, ok: false }; } seen.add(s); p.push(s); } return { path: p, ok: s === this.goal }; }
  }

  root.E = { INF, Heap, rng, Graph, dijkstraAll, bfsHops, traceSearch, pathTo, gAt, DStarLite, paretoFront, markSupported,
    stAstar, findConflicts, posAt, socOf, hopTo, randomInstance, lowerBound, independent, prioritized, cbs,
    hungarian, greedyAssign, anneal, valueIteration, QLearner };
})(typeof window !== 'undefined' ? window : globalThis);
