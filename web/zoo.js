/* zoo.js — 新增算法的展示：
 *  1. #gaps：跨方法“结果 vs 最优 / 理论界”随参数变化的全景图（全部来自 Rust 参数扫描 sweeps.rs）
 *  2. #rlwhen：强化学习什么时候值得用（随机转移 / 隐藏拥堵 / 非平稳 / 样本效率 / 决策延迟），含浏览器内实时打滑实验台
 * 依赖 app.js 的全局工具。 */
'use strict';

const LOGF = 1e-3; // 对数轴上把 0 差距画在这里
const gl = (x) => (x == null ? null : Math.max(LOGF, x));
const line = (label, data, color, extra = {}) => ({ label, data, color, line: true, r: 4, ...extra });
const ticksAt = (vals) => (b) => fixTicks(b, vals);

function gapsSingle() {
  const S = D.single2;
  // w 扫描：实测比值 vs 理论界
  const W = S.w_sweep;
  scatterChart('cGw', () => [
    line('理论保证 C ≤ w·C*', W.map((r) => ({ x: r.w, y: r.bound })), '--critical', { dash: true, r: 0 }),
    line('最坏（1000 次查询）', W.map((r) => ({ x: r.w, y: r.ratio_max })), '--series-2'),
    line('95 分位', W.map((r) => ({ x: r.w, y: r.ratio_p95 })), '--series-4'),
    line('平均', W.map((r) => ({ x: r.w, y: r.ratio_mean })), '--series-1'),
  ], { xTitle: '权重 w（对数）', yTitle: '代价 / 最优（对数）', xlog: true, log: true,
    tooltip: (c) => `${c.dataset.label}: w=${c.raw.x} → ${c.raw.y.toFixed(4)}×`,
    tweak: (b) => { ticksAt([1, 1.5, 2, 3, 5, 10])(b); b.scales.y.ticks = { callback: (v) => +(+v).toPrecision(3) }; } });
  scatterChart('cGwExp', () => [
    line('Weighted A* 扩展数', W.map((r) => ({ x: r.w, y: r.expanded })), '--series-1'),
    line('最优率 %', W.map((r) => ({ x: r.w, y: r.optimal_pct })), '--series-3', { style: 'rectRot' }),
  ], { xTitle: '权重 w（对数）', yTitle: '扩展节点数 / 最优率 %', xlog: true, tweak: ticksAt([1, 1.5, 2, 3, 5, 10]) });
  // 束宽
  const B = S.beam;
  scatterChart('cGbeam', () => [
    line('找到解的比例 %', B.map((r) => ({ x: r.k, y: r.success })), '--series-1'),
    line('最坏代价比 ×100', B.map((r) => ({ x: r.k, y: r.ratio_max == null ? null : r.ratio_max * 100 })), '--series-2', { style: 'rectRot' }),
  ], { xTitle: '束宽 k（对数）', yTitle: '%', xlog: true, tweak: ticksAt([1, 2, 4, 8, 16, 32, 64, 128]) });
  // 按距离分组的扩展量
  const cols = ['--series-1', '--series-3', '--neutral-ref', '--series-4', '--series-5', '--series-2'];
  const xs = S.dist_bins;
  lineChart('cGdist', xs, S.dist_rows.map((r, i) => ({ label: r.name, data: r.expanded, color: cols[i], dash: r.name === 'GBFS' })),
    { xTitle: '最优路径跳数', yTitle: '扩展 / 已定节点数（对数）', log: true, tweak: (b) => { b.scales.y.ticks = { callback: logTick }; } });
  // IDA*
  lineChart('cGida', S.ida.map((r) => r.hops), [
    { label: 'IDA*', data: S.ida.map((r) => r.ida_expanded), color: '--series-2' },
    { label: 'A*', data: S.ida.map((r) => r.astar_expanded), color: '--series-1' },
  ], { xTitle: '最优路径跳数', yTitle: '扩展次数（对数）', log: true, tweak: (b) => { b.scales.y.ticks = { callback: logTick }; } });
  // ALT
  scatterChart('cGalt', () => [line('ALT 扩展数', S.alt.map((r) => ({ x: r.k, y: r.expanded })), '--series-4'),
    line('普通 A*（欧氏 h）', [{ x: 1, y: S.exact[1].expanded }, { x: 16, y: S.exact[1].expanded }], '--series-1', { dash: true, r: 0 })],
  { xTitle: '地标数 k（对数）', yTitle: '平均扩展节点', xlog: true, yMin: 0, tweak: ticksAt([1, 2, 4, 8, 16]) });
  // ACO
  const A = S.aco;
  scatterChart('cGaco', () => A.map((c, i) => line(`${c.ants} 只蚂蚁 · β=${c.beta}`, c.gap.map((y, k) => ({ x: k + 1, y })).filter((_, k) => k % 3 === 0 || k < 10), ['--series-4', '--series-2', '--series-5'][i], { r: 0 })),
    { xTitle: '迭代轮数', yTitle: '与最优差距 %', yMin: 0 });
  table($('#tGexact'), ['精确方法', '预处理', '平均扩展 / 已定节点', '平均查询耗时'],
    S.exact.map((r) => [r.name, r.prep_ms ? `${fmt(r.prep_ms, 2)} ms` : '—', fmt(r.expanded, 0), `${fmt(r.us, 1)} µs`]), [1, 2, 3]);
}

function gapsMoo() {
  const M = D.moo;
  scatterChart('cGhv', () => [line('NSGA-II 平均', M.hv.map((y, i) => ({ x: i + 1, y })), '--series-1', { r: 0 }),
    line('8 个查询中最差', M.hv_min.map((y, i) => ({ x: i + 1, y })), '--series-2', { r: 0, dash: true }),
    line('精确标签法 = 100%', [{ x: 1, y: 100 }, { x: M.gens, y: 100 }], '--critical', { r: 0, dash: true })],
  { xTitle: '代数', yTitle: '超体积 / 精确前沿超体积 %', tweak: (b) => { b.scales.y.suggestedMin = 90; b.scales.y.max = 100.5; } });
  const ex = M.example;
  scatterChart('cGfront', () => [
    { label: '精确前沿（支撑点）', data: ex.exact.filter((p) => p.supported).map((p) => ({ x: p.f1, y: p.f2 })), color: '--series-3', r: 7 },
    { label: '精确前沿（非支撑点）', data: ex.exact.filter((p) => !p.supported).map((p) => ({ x: p.f1, y: p.f2 })), color: '--series-3', r: 7, hollow: true },
    { label: 'NSGA-II 第 60 代', data: ex.nsga.map((p) => ({ x: p.f1, y: p.f2 })), color: '--series-1', r: 3, style: 'crossRot', bw: 2 },
  ], { xTitle: 'f₁ 里程 (m)', yTitle: 'f₂ 转向次数', tooltip: (c) => `${c.dataset.label}: ${c.raw.x.toFixed(2)} m, ${c.raw.y} 次` });
  barChart('cGcover', ['加权和（扫 λ）', 'ε-约束 / 标签法', 'NSGA-II（60 代）'], [{ label: '找回的前沿点 %', data: [M.ws_pct, M.eps_pct, M.cover_pct], color: '--series-5' }],
    { yTitle: '找回的帕累托点 %', yMax: 100, legend: false });
}

function gapsMapf() {
  const M = D.mapf2, NS = M.ns;
  const sty = { CBS: ['--series-3', 'circle'], 'ECBS (w=1.2)': ['--series-1', 'circle'], 'ECBS (w=1.5)': ['--series-1', 'rect'], 'ECBS (w=2)': ['--series-1', 'triangle'],
    PP: ['--series-4', 'circle'], PIBT: ['--series-2', 'circle'], LaCAM: ['--series-5', 'rectRot'] };
  const get = (algo, k) => M.sweep.map((s) => ({ x: s.n, y: s.rows.find((r) => r.algo === algo)[k] }));
  const series = (k) => M.algos.map((a) => line(a, get(a, k), sty[a][0], { style: sty[a][1], dash: a.startsWith('ECBS') && a !== 'ECBS (w=1.5)' }));
  const TK = [4, 8, 16, 32, 64, 96].filter((x) => x <= NS.at(-1));
  scatterChart('cGmRatio', () => [...series('ratio'),
    line('ECBS 理论界 w=1.2', [{ x: 4, y: 1.2 }, { x: NS.at(-1), y: 1.2 }], '--neutral-ref', { r: 0, dash: true }),
    line('ECBS 理论界 w=1.5', [{ x: 4, y: 1.5 }, { x: NS.at(-1), y: 1.5 }], '--neutral-ref', { r: 0, dash: true })],
  { xTitle: '机器人数 N（对数）', yTitle: 'SOC / 下界 Σ 独立最短路', xlog: true, tooltip: (c) => `${c.dataset.label}: N=${c.raw.x}, ${c.raw.y?.toFixed(3)}`, tweak: ticksAt(TK) });
  scatterChart('cGmSucc', () => M.algos.map((a) => line(a, M.sweep.map((sw) => ({ x: sw.n, y: sw.rows.find((r) => r.algo === a).success * 100 })), sty[a][0], { style: sty[a][1], dash: a.startsWith('ECBS') && a !== 'ECBS (w=1.5)' })),
    { xTitle: '机器人数 N（对数）', yTitle: `成功率 %（${M.limit_ms} ms 时限）`, xlog: true, yMin: 0, yMax: 105, tweak: ticksAt(TK) });
  scatterChart('cGmMs', () => series('ms').map((s) => ({ ...s, data: s.data.map((p) => ({ x: p.x, y: Math.max(0.01, p.y) })) })),
    { xTitle: '机器人数 N（对数）', yTitle: '平均耗时 ms（失败按时限计，对数）', xlog: true, log: true, tweak: (b) => { ticksAt(TK)(b); b.scales.y.ticks = { callback: logTick }; } });
  const J = M.joint;
  scatterChart('cGjoint', () => [line('联合状态 A*', J.map((r) => ({ x: r.n, y: Math.max(0.001, r.joint_ms) })), '--series-2'),
    line('CBS', J.map((r) => ({ x: r.n, y: Math.max(0.001, r.cbs_ms) })), '--series-3')],
  { xTitle: '机器人数 N（同一 5 跳邻域内，强交互）', yTitle: '耗时 ms（对数）', log: true, tweak: (b) => { b.scales.y.ticks = { callback: logTick }; b.scales.x.ticks = { stepSize: 1 }; } });
}

function gapsAssign() {
  const A = D.assign2, NS = A.ns;
  const show = [['拍卖 ε=1', '--series-1', 'circle'], ['贪心', '--neutral-ref', 'circle'], ['2-opt 局部搜索', '--series-4', 'circle'],
    ['模拟退火', '--series-2', 'circle'], ['禁忌搜索', '--series-5', 'rectRot'], ['遗传算法', '--series-3', 'triangle']];
  const get = (algo, k) => A.sweep.map((s) => ({ x: s.n, y: s.rows.find((r) => r.algo === algo)[k] }));
  scatterChart('cGaGap', () => show.map(([a, c, st]) => line(a, get(a, 'gap').map((p) => ({ x: p.x, y: gl(p.y) })), c, { style: st })),
    { xTitle: '规模 N（对数）', yTitle: '与最优差距 %（对数；0 画在 0.001）', xlog: true, log: true,
      tooltip: (c) => `${c.dataset.label}: N=${c.raw.x}, ${c.raw.y <= LOGF ? '0（最优）' : c.raw.y.toFixed(3) + '%'}`,
      tweak: (b) => { ticksAt(NS)(b); b.scales.y.ticks = { callback: logTick }; } });
  const all = [['匈牙利', '--series-3'], ['最小费用流', '--series-3'], ['拍卖 ε=0.01', '--series-1'], ['拍卖 ε=1', '--series-1'], ['贪心', '--neutral-ref'], ['模拟退火', '--series-2'], ['禁忌搜索', '--series-5'], ['遗传算法', '--series-4']];
  scatterChart('cGaMs', () => all.map(([a, c], i) => line(a, get(a, 'ms').map((p) => ({ x: p.x, y: Math.max(0.0005, p.y) })), c, { dash: i % 2 === 1, style: i === 1 ? 'rectRot' : 'circle' })),
    { xTitle: '规模 N（对数）', yTitle: '耗时 ms（对数）', xlog: true, log: true, tweak: (b) => { ticksAt(NS)(b); b.scales.y.ticks = { callback: logTick }; } });
  const E = A.auction_eps;
  scatterChart('cGaEps', () => [line('理论界 n·ε / OPT', E.map((r) => ({ x: r.eps, y: r.bound })), '--critical', { dash: true, r: 0 }),
    line('实测差距', E.map((r) => ({ x: r.eps, y: gl(r.gap) })), '--series-1'),
    line('出价轮数 / 10⁵', E.map((r) => ({ x: r.eps, y: r.bids / 1e5 })), '--series-4', { style: 'rectRot', dash: true })],
  { xTitle: '拍卖增量 ε（对数）', yTitle: '% · 轮数/10⁵（对数）', xlog: true, log: true, tooltip: (c) => `${c.dataset.label}: ε=${c.raw.x}, ${c.raw.y.toFixed(4)}`,
    tweak: (b) => { ticksAt([0.001, 0.01, 0.1, 1, 10])(b); b.scales.y.ticks = { callback: logTick }; } });
  scatterChart('cGaBud', () => A.budget.map((c, i) => line(c.algo, c.x.map((x, k) => ({ x: Math.max(1, x), y: gl(c.gap[k]) })), ['--series-2', '--series-5', '--series-3'][i], { r: 0 })),
    { xTitle: '评估过的解数（对数）', yTitle: '与最优差距 %（对数）', xlog: true, log: true, tweak: (b) => { b.scales.x.ticks = { callback: logTick }; b.scales.y.ticks = { callback: logTick }; } });
  const last = A.sweep.at(-1);
  table($('#tGassign'), ['方法', `N=${last.n} 差距`, '最坏差距', '耗时', '理论界'], last.rows.map((r) => [r.algo, r.gap <= 1e-6 ? '0' : `${fmt(r.gap, 3)}%`, r.gap_max <= 1e-6 ? '0' : `${fmt(r.gap_max, 2)}%`, `${fmt(r.ms, r.ms < 1 ? 3 : 1)} ms`,
    r.bound != null ? `≤ ${fmt(r.bound, 3)}%` : r.algo === '匈牙利' || r.algo === '最小费用流' ? '= 0（证书）' : '无']), [1, 2, 3]);
}

/* 差距总览表：理论保证 vs 本图实测最坏 */
function gapsSummary() {
  const S = D.single2, M = D.mapf2, A = D.assign2, R = D.rl2;
  const mr = (a) => M.sweep.map((s) => s.rows.find((r) => r.algo === a)).filter((r) => r.success > 0);
  const worst = (a) => Math.max(...mr(a).map((r) => r.ratio_max ?? r.ratio));
  const breakN = (a) => { let n = 0; for (const s of M.sweep) { const r = s.rows.find((x) => x.algo === a); if (r.success >= 0.75) n = s.n; } return n; };
  const rows = [
    ['单车', 'A* / Dijkstra / ALT / CH', '= 最优', '1.000×', '—'],
    ['单车', 'Weighted A*（w=2）', '≤ 2×', `${fmt(S.w_sweep[4].ratio_max, 3)}×`, 'w ≥ 5 时最坏开始明显变差'],
    ['单车', 'GBFS（w → ∞）', '无', `${fmt(S.gbfs.ratio_max, 3)}×`, '—'],
    ['单车', '束搜索 k=1', '无（可能无解）', `${fmt(S.beam[0].ratio_max, 3)}×，${fmt(100 - S.beam[0].success, 0)}% 无解`, 'k ≥ 8 才稳定'],
    ['单车', 'ACO（120 轮）', '无', `平均差 ${fmt(S.aco[2].gap.at(-1), 1)}%`, '—'],
    ['多目标', 'NSGA-II（60 代）', '无', `找回 ${fmt(D.moo.cover_pct, 0)}% 前沿点`, '—'],
    ['多目标', '加权和', '只能找到支撑点', `找回 ${fmt(D.moo.ws_pct, 0)}% 前沿点`, '非支撑点永远找不到'],
    ['多车', 'CBS', '= 最优', `≤ ${fmt(worst('CBS'), 3)}× 下界`, `N > ${breakN('CBS')} 超时`],
    ['多车', 'ECBS w=1.5', '≤ 1.5× OPT', `≤ ${fmt(worst('ECBS (w=1.5)'), 3)}× 下界`, `N ≤ ${breakN('ECBS (w=1.5)')} 均可解`],
    ['多车', 'PP', '无（不完备）', `≤ ${fmt(worst('PP'), 3)}× 下界`, `N > ${breakN('PP')} 失败增多`],
    ['多车', 'PIBT', '无（不完备）', `≤ ${fmt(worst('PIBT'), 3)}× 下界`, '单向通道处活锁'],
    ['多车', 'LaCAM', '完备、非最优', `≤ ${fmt(worst('LaCAM'), 3)}× 下界`, `N ≤ ${breakN('LaCAM')} 可解`],
    ['指派', '匈牙利 / 最小费用流', '= 最优（证书）', '0', '—'],
    ['指派', '拍卖 ε=1', `≤ OPT + nε`, `${fmt(A.sweep.at(-1).rows[4].gap, 3)}%（N=160）`, 'ε 越小越慢'],
    ['指派', '贪心', '无', `${fmt(Math.max(...A.sweep.map((s) => s.rows[5].gap_max)), 1)}%`, '—'],
    ['指派', '模拟退火（300N 步）', '无', `${fmt(A.sweep.at(-1).rows[8].gap, 2)}%（N=160）`, '预算固定时随 N 变差'],
    ['指派', '遗传算法（400 代）', '无', `${fmt(A.sweep.at(-1).rows[10].gap, 0)}%（N=160）`, 'N ≥ 80 崩溃'],
    ['RL', '每步重规划（打滑 p=0.5）', '无（模型不符）', `${fmt(R.slip.at(-1).replan, 3)}×`, '随 p 线性变差'],
    ['RL', 'Q-learning（打滑 p=0.5）', '渐近最优', `${fmt(R.slip.at(-1).q, 3)}×`, '样本量不足时可能不可达'],
    ['RL', '按地图规划（隐藏拥堵 ×8）', '无（模型不符）', `${fmt(R.mismatch.at(-1).nominal, 3)}×`, '随拥堵倍数变差'],
  ];
  table($('#tGsum'), ['问题', '方法', '理论保证', '本图实测最坏', '何时失效'], rows);
}

/* ================= RL 什么时候值得用 ================= */
function rlwhen() {
  const R = D.rl2;
  // 实测图表
  scatterChart('cRslip', () => [
    line('值迭代（知道打滑概率）= 最优', R.slip.map((r) => ({ x: r.p, y: 1 })), '--critical', { dash: true, r: 0 }),
    line('每步重规划 A*（不知道打滑）', R.slip.map((r) => ({ x: r.p, y: r.replan })), '--series-1'),
    line('A* + 风险修正代价 c/(1−p)', R.slip.map((r) => ({ x: r.p, y: r.adjusted })), '--series-4', { style: 'rectRot' }),
    line('Q-learning（2 万回合，无模型）', R.slip.map((r) => ({ x: r.p, y: r.q })), '--series-2', { style: 'triangle' }),
    line('Dyna-Q（1500 回合 + 模拟）', R.slip.map((r) => ({ x: r.p, y: r.dyna })), '--series-5'),
  ], { xTitle: '危险通道的打滑概率 p', yTitle: '期望代价 / 最优', tooltip: (c) => `${c.dataset.label}: p=${c.raw.x}, ${c.raw.y.toFixed(4)}×`, tweak: (b) => { b.scales.y.suggestedMin = 0.99; } });
  scatterChart('cRmis', () => [
    line('知道真实代价 = 最优', R.mismatch.map((r) => ({ x: r.m, y: 1 })), '--critical', { dash: true, r: 0 }),
    line('按地图规划（看不到拥堵）', R.mismatch.map((r) => ({ x: r.m, y: r.nominal })), '--series-1'),
    line('Q-learning（从经验学到真实代价）', R.mismatch.map((r) => ({ x: r.m, y: r.q })), '--series-2', { style: 'triangle' }),
  ], { xTitle: '隐藏拥堵倍数 m（介数前 10% 的边）', yTitle: '真实代价 / 最优', tooltip: (c) => `${c.dataset.label}: m=${c.raw.x}, ${c.raw.y.toFixed(4)}×` });
  const lc = ['--series-2', '--series-4', '--series-5', '--series-1', '--series-3'];
  scatterChart('cRlearn', () => R.learn.map((l, i) => line(l.algo, l.steps.map((x, k) => ({ x: Math.max(1, x), y: l.success[k] })), lc[i], { r: 0 })),
    { xTitle: '与真实环境交互的步数（对数）', yTitle: '策略能到达终点的状态 %', xlog: true, yMin: 0, yMax: 100, tweak: (b) => { b.scales.x.min = 2e4; b.scales.x.ticks = { callback: logTick }; } });
  const N = R.nonstat;
  scatterChart('cRns', () => [
    line('Q-learning（α = 0.3，持续学习）', N.episodes.map((x, k) => ({ x, y: N.ratio[k] })).filter((p) => p.y != null), '--series-2', { r: 0 }),
    line('按地图规划', [{ x: 0, y: N.nominalA }, { x: N.switch, y: N.nominalA }, { x: N.switch, y: N.nominalB }, { x: 2 * N.switch, y: N.nominalB }], '--series-1', { r: 0 }),
    line('用阶段 A 的拥堵模型规划（过时模型）', [{ x: N.switch, y: N.staleB }, { x: 2 * N.switch, y: N.staleB }], '--series-4', { r: 0, dash: true }),
  ], { xTitle: '回合（第 2000 回合拥堵区域突然改变）', yTitle: '真实代价 / 最优', log: true, tweak: (b) => { b.plugins.cursor = { x: N.switch }; b.scales.y.ticks = { callback: (v) => +(+v).toPrecision(3) }; } });
  const L = R.latency;
  $('#rlTiles').innerHTML = [
    [`${fmt(L.astar_us, 2)} µs`, '每步重规划一次 A*'],
    [`${L.lookup_us < 0.01 ? '< 0.01' : fmt(L.lookup_us, 3)} µs`, '学好的策略：查表'],
    [`${fmt(R.vi_pi.vi_ms, 2)} ms`, `值迭代 ${R.vi_pi.vi_sweeps} 轮（随机 MDP）`],
    [`${fmt(R.vi_pi.pi_ms, 2)} ms`, `策略迭代 ${R.vi_pi.pi_iters} 轮`],
  ].map(([v, l]) => `<div class="tile"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');

  /* ---------- 实时打滑实验台 ---------- */
  const goal = R.goal, risky = new Uint8Array(G.m); R.risky_edges.forEach((e) => (risky[e] = 1));
  const dGoal = E.dijkstraAll(G, goal, true);
  const ok = Array.from(dGoal, (x) => Number.isFinite(x));
  const outs = Array.from({ length: G.n }, (_, s) => { const o = []; G.out(s, (v, e) => { if (ok[v]) o.push([e, v]); }); return o; });
  const states = [...Array(G.n).keys()].filter((s) => s !== goal && ok[s]);
  let p = 0.4, sel = -1, res = null;
  const qv = (V, s, e, w, sl) => { const pe = sl[e]; const d = G.cost[e] + V[w]; if (!pe) return d; const o = outs[s]; let a = 0; for (const [e2, w2] of o) a += G.cost[e2] + V[w2]; return (1 - pe) * d + pe * a / o.length; };
  const solve = () => {
    const sl = new Float64Array(G.m); for (let e = 0; e < G.m; e++) sl[e] = risky[e] ? p : 0;
    const V = Float64Array.from(dGoal, (x) => (Number.isFinite(x) ? x : 0));
    let sweeps = 0;
    for (; sweeps < 3000; sweeps++) { let dl = 0; for (const s of states) { let b = Infinity; for (const [e, w] of outs[s]) b = Math.min(b, qv(V, s, e, w, sl)); dl = Math.max(dl, Math.abs(b - V[s])); V[s] = b; } if (dl < 1e-7) break; }
    const piOpt = new Int32Array(G.n).fill(-1), piRep = new Int32Array(G.n).fill(-1);
    for (const s of states) {
      let bo = Infinity, br = Infinity;
      for (const [e, w] of outs[s]) { const q = qv(V, s, e, w, sl); if (q < bo) { bo = q; piOpt[s] = e; } const r = G.cost[e] + dGoal[w]; if (r < br) { br = r; piRep[s] = e; } }
    }
    const Vr = new Float64Array(G.n);
    for (let it = 0; it < 5000; it++) { let dl = 0; for (const s of states) { const e = piRep[s]; const nv = qv(Vr, s, e, G.dst[e], sl); dl = Math.max(dl, Math.abs(nv - Vr[s])); Vr[s] = nv; } if (dl < 1e-7) break; }
    const gap = new Float64Array(G.n); let sum = 0, mx = 0, diff = 0;
    for (const s of states) { gap[s] = V[s] > 0 ? Vr[s] / V[s] : 1; sum += gap[s]; mx = Math.max(mx, gap[s]); if (piOpt[s] !== piRep[s]) diff++; }
    res = { V, Vr, gap, piOpt, piRep, mean: sum / states.length, max: mx, diff, sweeps };
  };
  const m = new MapView($('#mapRL'), { pool: states, onClick: (v) => { if (v >= 0 && ok[v] && v !== goal) { sel = v; draw(); } },
    onHover: (v) => (v >= 0 && res && ok[v] && v !== goal ? `节点 ${G.labels[v]}<br>最优期望代价 V* = ${fmt(res.V[v], 1)}<br>重规划策略 = ${fmt(res.Vr[v], 1)}（${fmt((res.gap[v] - 1) * 100, 1)}% 更差）<br>两种策略${res.piOpt[v] === res.piRep[v] ? '此处选择相同' : '<b>此处选择不同</b>'}` : null) });
  const walk = (pi, s) => { const path = [s]; const seen = new Set([s]); while (s !== goal && path.length < 400) { const e = pi[s]; if (e < 0) break; s = G.dst[e]; path.push(s); if (seen.has(s)) break; seen.add(s); } return path; };
  const draw = () => {
    const Lr = m.layer('risk'); for (let e = 0; e < G.m; e++) if (risky[e]) m.seg(Lr, e, `stroke:var(--series-4);stroke-width:${0.25 + p * 1.2};opacity:.55`);
    const Ln = m.layer('gap'); const gmax = Math.max(1.0001, res.max);
    for (const s of states) { const t = (res.gap[s] - 1) / (gmax - 1); if (t > 0.02) m.dot(Ln, s, 0.6 + 1.4 * t, `fill:${seq(0.15 + 0.85 * t)};opacity:.9`); }
    const Lp = m.layer('pth');
    if (sel >= 0) {
      m.line(Lp, walk(res.piRep, sel), 'stroke:var(--series-1);stroke-width:1.1;opacity:.9');
      m.line(Lp, walk(res.piOpt, sel), 'stroke:var(--series-3);stroke-width:1.1;stroke-dasharray:1.6 1;opacity:.95');
      m.marker(Lp, sel, 's', 'S');
    }
    m.marker(Lp, goal, 'g', '终点');
    kv($('#rlKV'), [['打滑概率 p', fmt(p, 2)], ['值迭代收敛', `${res.sweeps} 轮`], ['重规划平均更差', `${fmt((res.mean - 1) * 100, 2)}%`], ['最坏状态更差', `${fmt((res.max - 1) * 100, 1)}%`], ['两策略选择不同的状态', `${res.diff} / ${states.length}`],
      ...(sel >= 0 ? [['所选起点：V*', fmt(res.V[sel], 1)], ['所选起点：重规划', `${fmt(res.Vr[sel], 1)}（+${fmt((res.gap[sel] - 1) * 100, 1)}%）`]] : [])]);
  };
  const sl = $('#rlP');
  const upd = () => { p = +sl.value / 100; $('#rlPV').textContent = p.toFixed(2); solve(); draw(); };
  sl.oninput = upd;
  // 默认选一个绝对损失最大的起点（路径更长，两种策略的差别更明显）
  p = +sl.value / 100; solve();
  sel = states.reduce((a, s) => (res.Vr[s] - res.V[s] > res.Vr[a] - res.V[a] ? s : a), states[0]);
  $('#rlPV').textContent = p.toFixed(2); draw();
}

function zooSpecs() {
  // 新增算法的规格卡放进各自章节
  const put = (afterSel, ids, title) => {
    const host = document.querySelector(afterSel); if (!host) return;
    const box = document.createElement('div');
    box.innerHTML = `<h3>${title}</h3><div class="spec" data-specs="${ids}"></div>`;
    host.append(...box.childNodes);
  };
  put('#p1 .zoo-slot', 'bellman,bidir,gbfs,beam,ida,alt,ch,floyd,aco', '同一问题的更多算法：九种单车最短路（全部已实现）');
  put('#l1 .zoo-slot', 'nsga2', '近似方法：NSGA-II 多目标进化（已实现）');
  put('#p3 .zoo-slot', 'ecbs,pibt,lacam,joint', '更多 MAPF 算法：有界次优 / 反应式 / 配置空间搜索 / 朴素精确（全部已实现）');
  put('#p5 .zoo-slot', 'auction,mcf,ls2opt,tabu,ga', '同一指派问题的更多解法（全部已实现）');
  put('#rlwhen .zoo-slot', 'pi,sarsa,dyna', '新增的 MDP / RL 方法');
}

function gapsFill() {
  const a = D.single2.apsp;
  $('#gApsp').textContent = `${fmt(a.floyd_ms, 0)} ms，n 次 Dijkstra ${fmt(a.dijkstra_ms, 0)} ms，n 次 Bellman-Ford ${fmt(a.bf_ms, 0)} ms（共 ${a.bf_relax.toLocaleString()} 次松弛）`;
  $('#gMlim').textContent = D.mapf2.limit_ms;
  $('#gAbn').textContent = D.assign2.budget_n;
}
window.ZOO = { zooSpecs, gaps: () => { gapsFill(); gapsSingle(); gapsMoo(); gapsMapf(); gapsAssign(); gapsSummary(); }, rlwhen };
