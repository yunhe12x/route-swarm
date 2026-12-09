/* concepts.js — 让页面“可读”的三件事：
 *   1. 读图说明：每个实验台“操作 → 看哪里 → 说明什么”，每个滑块实时解释当前取值的含义；
 *   2. 术语直觉：全文术语悬停即得直观解释，#concepts 节给出带小图的术语卡；
 *   3. 两个全局视角：#guarantee（最优 vs 最优 + 证书，可篡改的证书检查器）、
 *      #regime（问题模型 + 约束 + 规模 → 哪类方法还能用，基于 Rust 实测数据）。
 * 依赖 app.js 中的全局工具（$, $$, tx, mathIn, tip, MapView, lineChart, barChart, register, cssv, fmt, G, D, E）。 */
'use strict';

/* ======================================================================
 * 1. 读图说明
 * ==================================================================== */
const HOWTO = {
  'l1#0': ['点地图两次设起点 / 终点（或按“预设”），然后拖 λ 和 ε 两个滑块',
    '左图每个点 = 一条帕累托最优路径（横轴：米；纵轴：转弯次数）；实心大点 = 当前方法选中的那条，地图同步画出',
    'λ 只能让选中点在“下凸包的角点”之间跳；ε 可以停在任何一个点 ⇒ <b>目标函数怎么写，决定了你能找到哪些解</b>'],
  'p1#0': ['选算法 → ▶ 播放 或 拖时间轴；w 只对 Weighted A* 生效；勾选“理论扩展集合”对照定理',
    '浅色填充 = 已扩展（CLOSED）；描边小圈 = 候选（OPEN）；右上条形 = 当前出队节点的 \\(f\\) 拆成 \\(g\\)（已走）+ \\(h\\)（估计剩余）；右下曲线 = 每一步出队的 \\(f\\)',
    '扩展区域越小越省；A* 的出队 \\(f\\) 单调不减 ⇒ 终点第一次出队时就是最优；wA* 的曲线会回落 ⇒ 用最优性换速度'],
  'p2#0': ['▶ 行驶，然后在机器人前方的路线上<b>点击一条通道把它封死</b>（或按“封闭前方第 2 条边”）',
    '实心点 = D* Lite 这次重新计算的节点；空心圈 = 若用 A* 从头搜索需要扩展的节点；右侧柱状图逐次对比',
    '变化只影响局部时，增量算法只修补受影响的部分；越靠近终点的封路，可复用的部分越少，优势越小'],
  'p3#0': ['调机器人数 / 种子 → 求解；切换算法查看各自的解；▶ 播放；点击约束树里的节点',
    '彩色圆点 = 机器人；红圈 = 冲突（同一时刻同一节点，或对穿同一条边）；表格对比代价 SOC、耗时与是否成功',
    'Independent 不顾他人 → 冲突；PP 按顺序让路 → 快但可能更差或失败；CBS 在冲突处二分加约束 → 最优，但约束树随冲突数指数增长。把 N 调到 12 以上试试'],
  'p4#0': ['▶ 播放 或 拖时间轴；开关“车流热力 / 轨迹尾迹”',
    '热力 = 截至当前时刻每条边被走过的次数；右图 = 累计完成任务数（斜率就是吞吐）',
    '车流集中在少数通道（瓶颈），这些通道与 L6 算出的高介数边一致——吞吐上限来自图结构而不是算法'],
  'p5#0': ['调 N / 种子 → 生成并求解；切换显示方法；▶ 播放 SA；把鼠标移到矩阵格子上',
    '矩阵行 = 车、列 = 任务、颜色 = 距离；方框 = 被选中的配对；小点 = “紧”格子 \\(u_i+v_j=c_{ij}\\)；地图上红线 = 与最优不同的配对',
    '匈牙利的选择全部落在紧格子上 ⇒ 对偶证书成立，当场可验证最优；贪心先拿最便宜的，后面被迫接受很贵的'],
  'p6#0': ['点地图选终点；拖轮数 \\(k\\) 或 ▶ 播放；把鼠标移到节点上',
    '颜色 = 第 \\(k\\) 轮时已知的“到终点代价”\\(V_k\\)；空心圈 = 本轮刚被更新的节点；右侧是该节点的 Bellman 备份展开式',
    '第 \\(k\\) 轮后，所有“\\(k\\) 步以内可达终点”的节点都已拿到精确值（这就是 Bellman-Ford）；轮数到达最大跳数时收敛'],
  'p6#1': ['▶ 训练；调学习率 \\(\\alpha\\) 与探索率 \\(\\varepsilon\\)；点地图选一个起点查看当前贪心路径',
    '颜色 = 学到的 \\(V\\)，灰点 = 还没学到；曲线 = 与真实 \\(V^*\\) 的平均误差',
    '不给地图也能学到同一个 \\(V^*\\)，但要成千上万次试错——这就是“模型已知时用规划，未知时才用学习”的原因'],
  'p7#0': ['拖“显示价格最高的 x% 的边”',
    '左 = 学习层给规划失败处提价后得到的拥堵价格；右 = 纯图论的边介数；下方散点：每点一条边',
    '两张图的高亮边大量重合（Spearman ρ≈0.73）：学习层自己“发现”了结构瓶颈；反过来，先算介数可给学习提供好初值'],
  'rlwhen#0': ['拖动打滑概率 \\(p\\)；点击地图上任意节点作为起点',
    '节点上的圆点越大越深 = 从这里出发时“每步重规划 A*”比 MDP 最优策略亏得越多；蓝线 / 绿虚线 = 两种策略的意图路径',
    '亏损集中在危险通道附近、出错后很难绕回来的地方：随机性只有在“滑出去代价不对称”时才改变最优决策'],
  'l6#0': ['拖阈值；把鼠标移到边上',
    '线越粗、颜色越深 = 经过这条边的最短路越多',
    '所有车都要挤过的边决定了吞吐上限（见下方 Little 定律）'],
};

/* 每个滑块：读取它旁边已显示的数值，生成一句“当前取值意味着什么” */
const lg10 = (x) => Math.log10(x);
const lgFact = (n) => { let s = 0; for (let i = 2; i <= n; i++) s += Math.log10(i); return s; };
const sci = (lg) => (lg < 6 ? Math.round(10 ** lg).toLocaleString() : `10^{${Math.floor(lg)}}`);
const SAY = {
  l1Lam: () => `当前 λ = ${$('#l1LamV').textContent} m/次（每少转一次弯，愿意多走这么多米）：选中让 \\(f_1+\\lambda f_2\\) 最小的点。λ→0 只在乎米数，λ 很大只在乎少转弯；连续拖动时选中点是<b>跳着走</b>的，凹进去的非支撑点永远不会被选中。`,
  l1Eps: () => `当前 ε = ${$('#l1EpsV').textContent}：最多允许 ${$('#l1EpsV').textContent} 次转弯，在此约束下求最短米数。逐档降低 ε，可以依次走过前沿上的<b>每一个</b>点。`,
  p1W: () => { const w = +$('#p1W').value / 10; return w === 1 ? 'w = 1：就是 A*，保证最优。' : `w = ${w.toFixed(1)}：把 \\(h\\) 放大 ${w.toFixed(1)} 倍，更贪心地冲向终点；保证代价 ≤ ${w.toFixed(1)} × 最优（只影响 Weighted A*）。`; },
  p1Slider: () => { const s = $('#p1Slider'); return `第 ${Math.round(+s.value)} / ${s.max} 步：每一步从 OPEN 中取出 \\(f\\) 最小的节点，标记为 CLOSED，再把它的邻居放进 OPEN。`; },
  p3N: () => { const n = +$('#p3N').value, l = n * lg10(448); return `${n} 台：联合状态空间 \\(448^{${n}}\\approx ${sci(l)}\\)（每台车各自在哪个节点的所有组合）。Rust 实测：CBS 在 N = 12 时成功率约 60%，N = 16 基本超时；PP 撑到 N ≈ 32；有界次优 ECBS 和完备的 LaCAM 能到 N ≈ 64。`; },
  p3Slider: () => `时间 t = ${(+$('#p3Slider').value).toFixed(1)}：所有机器人同步前进（每步走一条边或原地等待）。红圈 = 此刻发生冲突。`,
  p4Slider: () => `仿真步 t = ${Math.floor(+$('#p4Slider').value)}：RHCR 每 5 步重新规划未来 10 步的窗口。`,
  p5N: () => { const n = +$('#p5N').value; return `${n} × ${n} 代价矩阵：一共有 \\(${n}!\\approx ${sci(lgFact(n))}\\) 种指派方案，枚举不可能；匈牙利算法只需约 \\(${n}^3\\approx ${(n ** 3).toLocaleString()}\\) 次基本运算。`; },
  p6K: () => { const k = +$('#p6K').value; return `k = ${k}：所有“${k} 步以内能到终点”的节点已拿到精确的 \\(V^*\\)，更远的节点仍是 ∞ 或上界。`; },
  p7Top: () => `只显示价格排名前 ${$('#p7Top').value}% 的边；阈值越严格，两张图越像。`,
  rlP: () => { const p = +$('#rlP').value / 100; return p === 0 ? 'p = 0：没有随机性，重规划 A* 就是最优策略（两者完全一致）。' : `p = ${p.toFixed(2)}：在橙色通道上每走一步，有 ${Math.round(p * 100)}% 的概率被送到当前节点的随机出口。重规划 A* 不知道这件事；值迭代按期望代价选路。`; },
  l6Top: () => `只显示介数排名前 ${$('#l6Top').value}% 的边；前 5% 的边几乎全部是连接两个区域的少数主干道。`,
};

function howto() {
  const count = {};
  $$('section .lab').forEach((lab) => {
    const sid = lab.closest('section').id; const k = `${sid}#${count[sid] = (count[sid] ?? -1) + 1}`;
    const h = HOWTO[k]; if (!h) return;
    const box = document.createElement('div'); box.className = 'howto';
    box.innerHTML = ['怎么操作', '看哪里', '说明什么'].map((t, i) => `<div><span class="hn">${i + 1}</span><b>${t}</b><p>${h[i]}</p></div>`).join('');
    lab.querySelector('.lab-head').after(box); mathIn(box);
  });
  for (const id in SAY) {
    const s = document.getElementById(id); if (!s) continue;
    const host = s.closest('.sliders') || s.closest('.controls');
    let say = host.nextElementSibling;
    if (!say || !say.classList.contains('say-group')) { say = document.createElement('div'); say.className = 'say-group'; host.after(say); }
    const line = document.createElement('div'); line.className = 'say'; say.appendChild(line);
    const upd = () => { line.innerHTML = SAY[id](); mathIn(line); };
    s.addEventListener('input', upd);
    // 播放器会直接改 value 而不触发事件：轻量轮询同步
    let last = s.value; setInterval(() => { if (s.value !== last) { last = s.value; upd(); } }, 250);
    upd();
  }
}

/* ======================================================================
 * 2. 术语直觉
 * ==================================================================== */
const SV = (inner) => `<svg viewBox="0 0 160 84" class="fig">${inner}</svg>`;
const FIG = {
  admissible: SV(`<path d="M18 66 L18 24 L70 24 L70 52 L140 52" class="f-path"/><line x1="18" y1="66" x2="140" y2="52" class="f-dash"/>
    <circle cx="18" cy="66" r="4" class="f-s"/><circle cx="140" cy="52" r="4" class="f-g"/>
    <text x="72" y="72" class="f-t">h：直线距离</text><text x="76" y="18" class="f-t">真实代价：沿通道走</text>`),
  consistent: SV(`<line x1="24" y1="64" x2="74" y2="20" class="f-path"/><line x1="74" y1="20" x2="140" y2="58" class="f-dash"/><line x1="24" y1="64" x2="140" y2="58" class="f-dash"/>
    <circle cx="24" cy="64" r="4" class="f-s"/><circle cx="74" cy="20" r="4" class="f-n"/><circle cx="140" cy="58" r="4" class="f-g"/>
    <text x="30" y="36" class="f-t">c(u,v)</text><text x="112" y="34" class="f-t">h(v)</text><text x="70" y="76" class="f-t">h(u) ≤ c+h(v)</text>
    <text x="14" y="78" class="f-t">u</text><text x="70" y="12" class="f-t">v</text><text x="146" y="62" class="f-t">t</text>`),
  openclosed: SV(Array.from({ length: 5 }, (_, r) => Array.from({ length: 9 }, (_, c) => {
    const d = Math.abs(r - 2) + Math.abs(c - 2); const x = 16 + c * 16, y = 10 + r * 16;
    return d <= 2 ? `<circle cx="${x}" cy="${y}" r="5" class="f-closed"/>` : d === 3 ? `<circle cx="${x}" cy="${y}" r="5" class="f-open"/>` : `<circle cx="${x}" cy="${y}" r="2" class="f-n0"/>`;
  }).join('')).join('') + '<text x="154" y="82" text-anchor="end" class="f-t">实心 CLOSED · 圈 OPEN</text>'),
  dominance: SV(`<line x1="20" y1="72" x2="150" y2="72" class="f-ax"/><line x1="20" y1="72" x2="20" y2="6" class="f-ax"/>
    <rect x="62" y="6" width="88" height="34" class="f-dom"/>
    <polyline points="30,14 48,24 62,40 96,52 138,62" class="f-front"/>
    ${[[30, 14], [48, 24], [62, 40], [96, 52], [138, 62]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" class="f-g"/>`).join('')}
    <circle cx="104" cy="22" r="4" class="f-n"/><text x="110" y="20" class="f-t">被支配</text>
    <text x="118" y="82" class="f-t">f₁ 米</text><text x="24" y="10" class="f-t">f₂</text>`),
  supported: SV(`<line x1="20" y1="72" x2="150" y2="72" class="f-ax"/><line x1="20" y1="72" x2="20" y2="6" class="f-ax"/>
    <polyline points="30,14 70,46 140,62" class="f-hull"/>
    <circle cx="30" cy="14" r="4" class="f-g"/><circle cx="70" cy="46" r="4" class="f-g"/><circle cx="140" cy="62" r="4" class="f-g"/>
    <circle cx="104" cy="58" r="4" class="f-n"/><text x="80" y="38" class="f-t">支撑点</text>
    <line x1="104" y1="58" x2="104" y2="72" class="f-dash"/>
    <text x="96" y="82" class="f-t">非支撑点：在凸包外侧凹陷处</text>`),
  conflict: SV(`<circle cx="40" cy="42" r="6" class="f-n0b"/><line x1="10" y1="42" x2="30" y2="42" class="f-a1"/><line x1="40" y1="12" x2="40" y2="32" class="f-a2"/>
    <circle cx="40" cy="42" r="11" class="f-ring"/><text x="10" y="76" class="f-t">顶点冲突：同时到 v</text>
    <line x1="96" y1="36" x2="146" y2="36" class="f-a1"/><line x1="146" y1="48" x2="96" y2="48" class="f-a2"/>
    <circle cx="94" cy="42" r="5" class="f-n0b"/><circle cx="148" cy="42" r="5" class="f-n0b"/><text x="90" y="76" class="f-t">交换冲突：对穿</text>`),
  ct: SV(`<rect x="58" y="4" width="44" height="18" rx="4" class="f-box"/><text x="80" y="17" class="f-tc">根</text>
    <line x1="72" y1="22" x2="36" y2="46" class="f-ax"/><line x1="88" y1="22" x2="124" y2="46" class="f-ax"/>
    <rect x="4" y="46" width="70" height="20" rx="4" class="f-box"/><text x="39" y="60" class="f-tc">A 不能 t=5 在 v</text>
    <rect x="86" y="46" width="70" height="20" rx="4" class="f-box"/><text x="121" y="60" class="f-tc">B 不能 t=5 在 v</text>
    <text x="34" y="80" class="f-t">每遇到一个冲突，分两路</text>`),
  certificate: SV(`<line x1="10" y1="44" x2="150" y2="44" class="f-ax"/>
    <rect x="44" y="36" width="70" height="16" rx="3" class="f-gap"/>
    <line x1="44" y1="28" x2="44" y2="60" class="f-lb"/><line x1="114" y1="28" x2="114" y2="60" class="f-ub"/>
    <text x="28" y="22" class="f-t">下界 LB</text><text x="100" y="22" class="f-t">解 UB</text><text x="60" y="74" class="f-t">OPT 一定在这里</text>`),
  bellman: SV(`<circle cx="30" cy="42" r="6" class="f-s"/><text x="14" y="66" class="f-t">V(u)=?</text>
    ${[[110, 14, '3+40'], [120, 42, '2+46'], [110, 70, '4+35']].map(([x, y, t]) => `<line x1="36" y1="42" x2="${x - 6}" y2="${y}" class="f-ax"/><circle cx="${x}" cy="${y}" r="5" class="f-g"/><text x="${x + 9}" y="${y + 4}" class="f-t">${t}</text>`).join('')}
    <text x="40" y="82" class="f-t">取 min：c(u,v)+V(v)</text>`),
  deadlock: SV(`<rect x="10" y="32" width="140" height="20" rx="3" class="f-lane"/>
    <circle cx="66" cy="42" r="7" class="f-s"/><circle cx="94" cy="42" r="7" class="f-n"/>
    <line x1="48" y1="42" x2="58" y2="42" class="f-a1"/><line x1="112" y1="42" x2="102" y2="42" class="f-a2"/>
    <text x="22" y="74" class="f-t">单车道里迎面相遇：谁也不让</text>`),
  betweenness: SV(`${[[20, 20], [40, 50], [24, 70], [52, 24]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" class="f-n0b"/>`).join('')}
    ${[[110, 20], [136, 46], [114, 70], [140, 16]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" class="f-n0b"/>`).join('')}
    <line x1="52" y1="40" x2="108" y2="44" class="f-bridge"/><circle cx="52" cy="40" r="5" class="f-g"/><circle cx="108" cy="44" r="5" class="f-g"/>
    <text x="44" y="82" class="f-t">所有跨区最短路都走这条边</text>`),
  anneal: SV(`<path d="M8 30 C 24 70, 40 70, 50 44 S 70 10, 84 40 S 110 84, 128 60 S 146 20, 154 24" class="f-path"/>
    <circle cx="40" cy="62" r="5" class="f-n"/><path d="M42 54 Q 66 0 92 50" class="f-dash"/><circle cx="110" cy="72" r="5" class="f-g"/>
    <text x="50" y="12" class="f-t">高温：允许先变差再翻山</text>`),
  joint: SV(`${[0, 1, 2].map((i) => `<rect x="${10 + i * 50}" y="16" width="40" height="40" rx="4" class="f-box"/><text x="${30 + i * 50}" y="40" class="f-tc">448</text>`).join('')}
    <text x="52" y="40" class="f-tc">×</text><text x="102" y="40" class="f-tc">×</text><text x="28" y="76" class="f-t">3 台车 ≈ 9 千万种组合</text>`),
  tu: SV(`<polygon points="20,70 20,20 80,10 140,40 120,70" class="f-poly"/>${[[20, 70], [20, 20], [80, 10], [140, 40], [120, 70]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" class="f-g"/>`).join('')}
    <text x="44" y="50" class="f-t">LP 可行域的顶点</text><text x="40" y="82" class="f-t">全是整数点 ⇒ LP 解即整数解</text>`),
};

/* 术语表：k=主名, a=页面中的别名, g=分组, i=直觉, d=形式定义(TeX), e=本图例子, f=小图, s=相关节 */
const GLOSS = [
  { k: '启发式', en: 'heuristic h(n)', g: '搜索', a: ['启发式'], i: '对“从这里到终点还要多少代价”的猜测，用来决定先探索哪里。', d: String.raw`h(n)\approx \text{dist}(n,t)`, e: '本图用直线距离，算一次只要几纳秒。', f: 'admissible', s: 'p1' },
  { k: '可采纳', en: 'admissible', g: '搜索', a: ['可采纳'], i: '猜测从不高估：像量直线距离，永远不会比沿通道走的实际距离更长。', d: String.raw`h(n)\le h^*(n)`, e: '直线距离 ≤ 沿边走的距离，且 edgeWeight ≥ 1 ⇒ 可采纳。', f: 'admissible', s: 'p1' },
  { k: '一致性', en: 'consistent / monotone', g: '搜索', a: ['一致的', '一致性', '一致启发式'], i: '每走一步，猜测的减少量不超过这一步的实际花费（三角不等式）。比可采纳更强，保证每个节点只需扩展一次。', d: String.raw`h(u)\le c(u,v)+h(v)`, e: '欧氏距离满足三角不等式 ⇒ 一致（定理 3）。', f: 'consistent', s: 'p1' },
  { k: 'OPEN / CLOSED', en: 'frontier / expanded set', g: '搜索', a: ['OPEN', 'CLOSED'], i: 'OPEN = 待办清单（已发现、未处理），按 f 排队；CLOSED = 已处理完、代价已确定的节点。', d: String.raw`\text{pop } \arg\min_{n\in\text{OPEN}} f(n)`, e: 'A* 实验台中描边 = OPEN，填充 = CLOSED。', f: 'openclosed', s: 'p1' },
  { k: '评估函数', en: 'evaluation function f(n)', g: '搜索', a: ['评估函数'], i: '排队的依据。四种搜索算法只差在 f 的写法：BFS 用深度，Dijkstra 用 g，A* 用 g+h，wA* 用 g+w·h。', d: String.raw`f(n)=g(n)+w\,h(n)`, e: 'f 的写法决定了能保证什么（最优 / 有界 / 无）。', s: 'p1' },
  { k: '增量搜索', en: 'incremental search', g: '搜索', a: ['增量'], i: '环境只变了一点时，复用上一次的搜索结果，只修补受影响的部分。', d: String.raw`\text{rhs}(u)=\min_{v}\big(c(u,v)+g(v)\big)`, e: 'D* Lite 封路后通常只重算几十个节点。', s: 'p2' },

  { k: '最优', en: 'optimal', g: '保证', a: ['最优'], i: '在所有可行解里目标值最小。注意：“最优”是对算法的承诺——你相信算法的证明和代码。', d: String.raw`\text{cost}(x)=\min_{x'\in\mathcal F}\text{cost}(x')`, e: 'A* 在 h 一致时最优（定理 4）。', f: 'certificate', s: 'guarantee' },
  { k: '证书', en: 'certificate', g: '保证', a: ['证书', '对偶证书'], i: '随答案一起交出的“凭据”，任何人用一个简单得多的程序就能检查答案确实最优，不必信任求解器。', d: String.raw`\text{LB}=\text{UB}\ \Rightarrow\ \text{最优}`, e: '匈牙利的对偶变量 u, v；最短路的距离势 d(·)。', f: 'certificate', s: 'guarantee' },
  { k: '下界', en: 'lower bound', g: '保证', a: ['下界'], i: '一个“任何解都不可能比它更好”的数。有了下界，就能量化当前解离最优还有多远。', d: String.raw`\text{LB}\le \text{OPT}\le \text{UB}`, e: 'MAPF：各车独立最短路之和是 SOC 的下界。', f: 'certificate', s: 'guarantee' },
  { k: '间隙', en: 'optimality gap', g: '保证', a: ['间隙'], i: '解与下界之间的距离，是对“离最优最多差多少”的可验证上限。', d: String.raw`\text{gap}=\frac{\text{UB}-\text{LB}}{\text{LB}}`, e: 'PP 示例：SOC 240，下界 221 ⇒ 间隙 ≤ 8.6%。', f: 'certificate', s: 'guarantee' },
  { k: '对偶', en: 'LP duality', g: '保证', a: ['对偶'], i: '每个最小化问题都有一个“出价最大化”的镜像问题，镜像的任一可行解都是原问题的下界。', d: String.raw`\sum_i u_i+\sum_j v_j\le \sum c_{ij}x_{ij}`, e: '匈牙利 primal = dual，差 \(10^{-12}\)。', s: 'p5' },
  { k: '完备', en: 'complete', g: '保证', a: ['完备'], i: '只要有解就一定能找到；无解时能如实报告无解。不完备的算法可能“明明有解却说找不到”。', d: String.raw`\exists\,x\in\mathcal F\Rightarrow \text{返回某个 }x`, e: 'PP 不完备（命题 8）；CBS 完备。', s: 'p3' },
  { k: '有界次优', en: 'bounded suboptimal', g: '保证', a: ['有界次优', '有界'], i: '不保证最优，但保证最多比最优差 w 倍。用一点质量换大量速度。', d: String.raw`C\le w\cdot C^*`, e: 'wA*（w=2）扩展更少，代价仍 ≤ 2×最优。', s: 'p1' },

  { k: '帕累托最优', en: 'Pareto optimal', g: '多目标', a: ['帕累托'], i: '没有任何别的解能在所有目标上都不差、且至少一项更好。前沿上的点彼此“各有所长”。', d: String.raw`\nexists P':\ f_k(P')\le f_k(P)\ \forall k,\ \text{某项严格}`, e: '多走 0.1 m 可以少转 4 次弯。', f: 'dominance', s: 'l1' },
  { k: '支配', en: 'dominance', g: '多目标', a: ['支配'], i: 'A 在每个目标上都不比 B 差、至少一项更好 ⇒ A 支配 B，B 可以直接丢掉。', d: String.raw`A\preceq B`, f: 'dominance', s: 'l1' },
  { k: '支撑点', en: 'supported point', g: '多目标', a: ['非支撑点', '支撑点'], i: '支撑点 = 某个加权和能选中的点（在下凸包上）；非支撑点凹在凸包里，任何权重都选不中。', d: String.raw`\exists\lambda:\ P=\arg\min f_1+\lambda f_2`, e: '本图存在非支撑点（定理 1）。', f: 'supported', s: 'l1' },
  { k: 'ε-约束', en: 'ε-constraint', g: '多目标', a: ['ε-约束'], i: '把一个目标变成约束：“转弯不超过 ε 次的前提下最短”。扫 ε 能取到每个前沿点。', d: String.raw`\min f_1\ \text{s.t.}\ f_2\le\varepsilon`, s: 'l1' },

  { k: '冲突', en: 'conflict', g: '多车', a: ['冲突'], i: '两台车同一时刻占同一节点（顶点冲突），或在同一条边上对穿（交换冲突）。', d: String.raw`\pi_i(t)=\pi_j(t)\ \lor\ (\pi_i(t),\pi_i(t{+}1))=(\pi_j(t{+}1),\pi_j(t))`, f: 'conflict', s: 'p3' },
  { k: '约束树', en: 'constraint tree (CBS)', g: '多车', a: ['约束树'], i: 'CBS 的高层搜索树：每遇到一个冲突就分两支，“A 让”或“B 让”，按总代价从小到大展开。', d: String.raw`\text{CT 节点}=(\text{约束集},\ \{\pi_i\},\ \text{SOC})`, e: '默认实例约束树 75 个节点。', f: 'ct', s: 'p3' },
  { k: 'SOC / makespan', en: 'sum of costs / makespan', g: '多车', a: ['SOC', 'makespan'], i: 'SOC = 所有车到达时间之和（总工作量）；makespan = 最后一辆车到达的时间（整批完工时间）。', d: String.raw`\text{SOC}=\sum_i T_i,\quad \text{makespan}=\max_i T_i`, s: 'p3' },
  { k: '时空 A*', en: 'space-time A*', g: '多车', a: ['时空 A*', '时空'], i: '状态从“在哪个节点”变成“在哪个节点、第几秒”，原地等待也是一种动作。', d: String.raw`(v,t)\to(v',t{+}1),\ v'\in N(v)\cup\{v\}`, s: 'p3' },
  { k: '预约表', en: 'reservation table', g: '多车', a: ['预约表', '预约'], i: '时空格子的占用登记簿：前面的车把自己要走的 (节点, 时刻) 先登记，后面的车绕开。', d: String.raw`R\subseteq V\times\mathbb N`, s: 'p3' },
  { k: '死锁', en: 'deadlock', g: '多车', a: ['死锁'], i: '几台车互相等对方让路，谁都走不动。只看局部规则的方法很容易陷入。', d: String.raw`\text{等待图有环}`, e: '预约基线在双向窄道中死锁。', f: 'deadlock', s: 'p3' },
  { k: '联合状态空间', en: 'joint state space', g: '多车', a: ['联合状态空间'], i: '把 N 台车看成一个整体，状态是“每台车各在哪”的组合，数量随 N 指数增长。', d: String.raw`|V|^N`, e: '448 个节点、10 台车 ≈ 10^26 种状态。', f: 'joint', s: 'regime' },
  { k: '滚动时域', en: 'rolling horizon', g: '多车', a: ['滚动时域', '滚动'], i: '只精细规划未来 w 步，每执行 h 步就重来一次，用“短视但频繁”换可扩展性。', d: String.raw`\text{窗口 } w,\ \text{重规划周期 } h`, s: 'p4' },

  { k: 'NP-hard', en: 'NP-hard', g: '复杂性', a: ['NP-hard', 'NP 难'], i: '目前没有已知的多项式时间精确算法：规模稍大，精确求解的时间就会爆炸。', d: String.raw`\text{所有 NP 问题}\le_p \Pi`, e: 'MAPF（SOC 最优）是 NP-hard。', s: 'regime' },
  { k: '多项式时间', en: 'polynomial time', g: '复杂性', a: ['多项式', '伪多项式'], i: '运行时间是规模的多项式（如 n³）：规模翻倍，时间只翻常数倍，而不是平方倍地爆炸。伪多项式则还依赖数值大小。', d: String.raw`O(n^k)`, e: '指派 O(n³)：N=80 只要 0.36 ms。', s: 'regime' },
  { k: '全单模', en: 'totally unimodular', g: '复杂性', a: ['全单模'], i: '约束矩阵的特殊结构让线性规划的顶点天然都是整数——“整数问题”可以当成“连续问题”精确求解。', d: String.raw`\det(\text{任意方子阵})\in\{0,\pm1\}`, e: '指派问题全单模 ⇒ 多项式可解。', f: 'tu', s: 'p5' },
  { k: '元启发式', en: 'metaheuristic', g: '复杂性', a: ['元启发式'], i: '不依赖问题结构的通用“随机改进”框架（退火、遗传、蚁群）。什么都能套，但没有最优保证。', d: String.raw`x_{k+1}=\text{Accept}(x_k,\ \text{Neighbor}(x_k))`, s: 'p5' },
  { k: '模拟退火', en: 'simulated annealing', g: '复杂性', a: ['模拟退火', '退火'], i: '高温时以一定概率接受变差的解以跳出局部最优，逐渐降温后只接受改进。', d: String.raw`P(\text{accept})=e^{-\Delta/T}`, f: 'anneal', s: 'p5' },

  { k: 'MDP', en: 'Markov decision process', g: '学习与动态', a: ['MDP', '马尔可夫决策'], i: '“在状态 s 做动作 a，付出代价并（可能随机地）到达下一个状态”。路径规划是它的确定性特例。', d: String.raw`(S,A,P,c)`, s: 'p6' },
  { k: 'Bellman 方程', en: 'Bellman equation', g: '学习与动态', a: ['Bellman'], i: '一个点的最优代价 = 走一步的代价 + 下一个点的最优代价，取最小。所有最短路算法都在解它。', d: String.raw`V^*(u)=\min_v\big(c(u,v)+V^*(v)\big)`, f: 'bellman', s: 'p6' },
  { k: '值函数 / Q 值', en: 'value / Q-value', g: '学习与动态', a: ['值函数', 'Q 值', 'Q值'], i: 'V(s)：从 s 出发到终点的最优代价；Q(s,a)：先做动作 a 再按最优走的代价。', d: String.raw`V(s)=\min_a Q(s,a)`, s: 'p6' },
  { k: 'ε-贪心', en: 'ε-greedy', g: '学习与动态', a: ['ε-贪心'], i: '大部分时候选当前看起来最好的动作（利用），偶尔随机试一下（探索），否则永远学不到没走过的路。', d: String.raw`a=\begin{cases}\text{随机}&p=\varepsilon\\ \arg\min_a Q&\text{否则}\end{cases}`, s: 'p6' },

  { k: '强连通分量', en: 'SCC', g: '图论', a: ['强连通分量'], i: '一组彼此都能到达的节点。分量之间如果只有单向边，过去了就回不来。', d: String.raw`u\leadsto v\ \land\ v\leadsto u`, e: '本图 5 个分量，最大 448 个节点。', s: 'overview' },
  { k: '介数', en: 'betweenness', g: '图论', a: ['介数'], i: '有多少条最短路经过这条边。介数高 = 交通要道 = 潜在瓶颈。', d: String.raw`B(e)=\sum_{s\ne t}\sigma_{st}(e)/\sigma_{st}`, f: 'betweenness', s: 'l6' },
  { k: '吞吐 / Little 定律', en: "throughput / Little's law", g: '图论', a: ['吞吐', 'Little'], i: '系统里平均车辆数 = 到达率 × 平均停留时间。车再多，吞吐也被最窄的通道封顶。', d: String.raw`L=\lambda W`, s: 'l6' },
];
const GL = Object.fromEntries(GLOSS.map((t) => [t.k, t]));

function termTip(t) {
  return `<div class="tt"><b>${t.k}</b> <span class="muted">${t.en}</span><p>${t.i}</p>${t.d ? `<div class="tt-d">${tx(t.d)}</div>` : ''}${t.e ? `<p class="muted">本图：${t.e}</p>` : ''}<p class="muted">点击查看术语卡</p></div>`;
}

/* 在正文中给术语加悬停解释：每节每个术语只标第一次出现 */
function autolink() {
  const alias = []; GLOSS.forEach((t) => t.a.forEach((a) => alias.push([a, t.k])));
  alias.sort((x, y) => y[0].length - x[0].length);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(alias.map(([a]) => esc(a)).join('|'), 'g');
  const map = Object.fromEntries(alias);
  const SKIP = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE', 'BUTTON', 'A', 'H1', 'H2', 'H3', 'H4', 'SELECT', 'OPTION', 'LABEL', 'TEXTAREA', 'INPUT', 'CANVAS', 'svg', 'SUMMARY']);
  const skipCls = ['katex', 'term', 'lab-tag', 'tip', 'fig', 'howto', 'say', 'ladder', 'gl-card', 'kicker', 'sec-head', 'controls'];
  $$('main section').forEach((sec) => {
    if (sec.id === 'concepts' || sec.id === 'hero') return;
    const seen = new Set();
    const walker = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        for (let p = n.parentNode; p && p !== sec; p = p.parentNode) {
          if (SKIP.has(p.nodeName) || (p.classList && skipCls.some((c) => p.classList.contains(c)))) return NodeFilter.FILTER_REJECT;
        }
        return re.test(n.nodeValue) ? (re.lastIndex = 0, NodeFilter.FILTER_ACCEPT) : NodeFilter.FILTER_REJECT;
      },
    });
    const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      const s = n.nodeValue; let last = 0, out = null; re.lastIndex = 0; let m;
      while ((m = re.exec(s))) {
        const key = map[m[0]]; if (seen.has(key)) continue; seen.add(key);
        out = out || document.createDocumentFragment();
        out.append(s.slice(last, m.index));
        const sp = document.createElement('span'); sp.className = 'term'; sp.dataset.t = key; sp.textContent = m[0]; out.append(sp);
        last = m.index + m[0].length;
      }
      if (out) { out.append(s.slice(last)); n.replaceWith(out); }
    }
  });
  document.addEventListener('mouseover', (e) => { const t = e.target.closest?.('.term'); if (t) { const r = t.getBoundingClientRect(); tip.show(termTip(GL[t.dataset.t]), r.left, r.bottom); } });
  document.addEventListener('mouseout', (e) => { if (e.target.closest?.('.term')) tip.hide(); });
  document.addEventListener('click', (e) => {
    const t = e.target.closest?.('.term'); if (!t) return;
    tip.hide(); const card = document.getElementById('gl-' + GLOSS.indexOf(GL[t.dataset.t]));
    if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash'); }
  });
}

function glossarySec() {
  const groups = ['全部', ...new Set(GLOSS.map((t) => t.g))];
  const grid = $('#glGrid'), q = $('#glSearch');
  grid.innerHTML = GLOSS.map((t, i) => `<div class="gl-card" id="gl-${i}" data-g="${t.g}">
    <div class="gl-top"><b>${t.k}</b><span class="pill">${t.g}</span></div><div class="gl-en">${t.en}</div>
    <p class="gl-i">${t.i}</p>${t.f ? FIG[t.f] : ''}
    ${t.d ? `<div class="gl-d">${tx(t.d)}</div>` : ''}${t.e ? `<p class="muted">本图：${t.e}</p>` : ''}
    ${t.s ? `<a class="gl-go" href="#${t.s}">在页面中看 →</a>` : ''}</div>`).join('');
  mathIn(grid);
  let g = '全部';
  const apply = () => { const s = q.value.trim().toLowerCase(); $$('.gl-card', grid).forEach((c, i) => { const t = GLOSS[i]; const ok = (g === '全部' || t.g === g) && (!s || (t.k + t.en + t.i + t.a.join('')).toLowerCase().includes(s)); c.style.display = ok ? '' : 'none'; }); };
  buttons($('#glFilter'), groups, (i) => { g = groups[i]; apply(); });
  q.addEventListener('input', apply);
}

/* ======================================================================
 * 3. 保证阶梯 + 证书检查器
 * ==================================================================== */
const RUNGS = [
  { lv: 0, name: '无保证', know: '只知道“这是一个可行解，代价是 UB”。离最优多远，不知道。', check: '可以检查可行性；无法检查质量。', ex: '模拟退火、贪心指派', who: '没人担保' },
  { lv: 1, name: '仅安全', know: '只知道执行过程不会碰撞；甚至不保证每台车都能到达（可能死锁）。', check: '回放轨迹即可检查无碰撞。', ex: '预约基线、RHCR 执行层', who: '规则担保安全' },
  { lv: 2, name: '可行 / 有界', know: '保证找到可行解，且（有界时）\\(\\text{UB}\\le w\\cdot\\text{OPT}\\) ⇒ 隐含下界 \\(\\text{UB}/w\\)。', check: '可行性可检查；“有界”依赖算法证明。', ex: 'Weighted A*、PP、Q-learning', who: '定理担保一个范围' },
  { lv: 3, name: '最优', know: '定理保证 \\(\\text{UB}=\\text{OPT}\\)。但输出只是一条路径——它本身<b>不能证明</b>自己最优。', check: '要相信：前提成立（如 h 一致）且代码无 bug。独立核验 = 再算一遍。', ex: 'Dijkstra、A*、CBS、D* Lite', who: '算法的证明担保' },
  { lv: 4, name: '最优 + 证书', know: '输出附带一份凭据（对偶变量 / 距离势），给出 \\(\\text{LB}\\)，且 \\(\\text{LB}=\\text{UB}\\)。', check: '任何人用一个几行的检查程序即可验证，不必信任求解器（指派：检查 \\(O(n^2)\\)，求解 \\(O(n^3)\\)）。', ex: '匈牙利（对偶 u,v）、最短路 + 距离势、MIP 求解器的 bound', who: '输出自己证明自己' },
];

function guarantee() {
  /* --- 3a. 阶梯 + 区间图 --- */
  const lad = $('#gLadder'), side = $('#gSide');
  const sa = D.sa.rows.at(-1);
  const ex = D.mapf.example; const lb12 = (() => { try { return E.lowerBound(G, { starts: ex.goals ? ex.cbs.paths.map((p) => p[0]) : [], goals: ex.goals }); } catch (e) { return null; } })();
  const DATA = [
    { ub: 1 + sa.gap_short / 100, lb: null, opt: 1, cap: `模拟退火，指派 N=${sa.n}、短预算：实际比最优差 ${fmt(sa.gap_short, 1)}%——但算法自己<b>不知道</b>这个数，下面的 OPT 是我们另外用匈牙利算出来的。` },
    { ub: null, lb: null, opt: 1, cap: '预约基线：12 台示例中执行到 t=29 就死锁，没有车相撞，但也没有全部到达。安全 ≠ 完成任务 ≠ 好。' },
    { ub: null, lb: null, opt: 1, cap: '' },
    { ub: 1, lb: null, opt: 1, cap: 'A*：定理保证这条路径就是最优。但如果 h 写错成不一致、或代码有 bug，结果可能悄悄变差——光看输出发现不了。' },
    { ub: 1, lb: 1, opt: 1, cap: '最短路 + 距离势 / 匈牙利 + 对偶：下界与解重合，“最优”被当场验证。下方检查器可以亲手篡改试试。' },
  ];
  let cur = 3;
  const wr = D.single.summary.find((r) => r.w === 1.5);
  const draw = (i) => {
    const r = RUNGS[i], d = { ...DATA[i] };
    if (i === 2) { d.ub = wr.ratio_max; d.lb = wr.ratio_max / 1.5; d.cap = `Weighted A*（w=1.5），Rust 2000 个随机查询中最差的一个：代价是最优的 ${fmt(wr.ratio_max, 3)} 倍（只有 ${fmt(wr.optimal_pct, 0)}% 的查询恰好最优）。但算法自己只能声称“≤ 1.5 × OPT”，也就是只知道 OPT ≥ UB / 1.5，图中绿色区间就是它的全部知识。另一种来源：PP 的 SOC ${ex.pp.soc} 对比独立最短路下界${lb12 ? ` ${lb12}` : ''} ⇒ 事后间隙 ≤ ${lb12 ? fmt((ex.pp.soc - lb12) / lb12 * 100, 1) : '–'}%。` }
    $$('.rung', lad).forEach((x, k) => x.classList.toggle('on', k === i));
    const W = 460, X = (v) => 30 + (v - 0.4) / (1.2 - 0.4) * (W - 60);
    let svg = `<svg viewBox="0 0 ${W} 120" class="ivl"><line x1="20" y1="64" x2="${W - 20}" y2="64" class="i-ax"/>
      <text x="${W - 20}" y="96" text-anchor="end" class="i-t">目标值（越低越好）→</text>
      <line x1="${X(1)}" y1="36" x2="${X(1)}" y2="84" class="i-opt"/><text x="${X(1)}" y="30" text-anchor="middle" class="i-t">真实最优 OPT</text>`;
    if (d.lb != null && d.ub != null) svg += `<rect x="${X(d.lb)}" y="56" width="${Math.max(2, X(d.ub) - X(d.lb))}" height="16" rx="3" class="i-gap"/>`;
    if (d.lb == null && d.ub != null) svg += `<rect x="24" y="56" width="${X(d.ub) - 24}" height="16" rx="3" class="i-unk"/><text x="30" y="52" class="i-t">下界未知 ← OPT 可能在左边任何位置</text>`;
    if (d.lb != null) svg += `<line x1="${X(d.lb)}" y1="46" x2="${X(d.lb)}" y2="82" class="i-lb"/><text x="${X(d.lb)}" y="${d.lb === d.ub ? 112 : 112}" text-anchor="${d.lb === d.ub ? 'end' : 'middle'}" class="i-t i-lbt">下界 LB${d.lb === d.ub ? ' = ' : ''}</text>`;
    if (d.ub != null) svg += `<line x1="${X(d.ub)}" y1="46" x2="${X(d.ub)}" y2="82" class="i-ub"/><text x="${X(d.ub)}" y="112" text-anchor="${d.lb === d.ub ? 'start' : 'middle'}" class="i-t i-ubt">${d.lb === d.ub ? ' ' : ''}找到的解 UB</text>`;
    if (i === 3) svg += `<text x="${X(1) + 8}" y="50" class="i-t">✓ 定理担保（输出中无凭据）</text>`;
    if (i === 4) svg += `<text x="${X(1) + 8}" y="50" class="i-t">✓ 已验证：gap = 0</text>`;
    if (i === 1) svg += `<text x="${W / 2}" y="54" text-anchor="middle" class="i-t">对目标值不做任何陈述</text>`;
    svg += '</svg>';
    side.innerHTML = `<div class="label">${glev(i)}等级 ${i} · ${r.name}</div>${svg}<p>${d.cap}</p>`;
    mathIn(side);
  };
  lad.innerHTML = RUNGS.slice().reverse().map((r) => `<div class="rung" data-i="${r.lv}"><div class="rung-n">${glev(r.lv)}<b>${r.lv} · ${r.name}</b><span class="muted">${r.who}</span></div>
    <div class="rung-b"><div><span class="k">你知道什么</span>${r.know}</div><div><span class="k">怎么核验</span>${r.check}</div><div><span class="k">本页例子</span>${r.ex}</div></div></div>`).join('');
  mathIn(lad);
  $$('.rung', lad).forEach((x) => (x.onclick = () => { cur = +x.dataset.i; draw(cur); }));

  /* --- 3b. 证书检查器：最短路的距离势 --- */
  const m = new MapView($('#mapCert'), { interactive: true, hoverEdges: true, onHover: (v, e) => (v >= 0 && st ? `节点 ${G.labels[v]}<br>势 d = ${fmt(st.pot[v], 2)}` : e >= 0 && st ? edgeTip(e) : null) });
  let st = null, s = 0, t = 0, mode = 0;
  const edgeTip = (e) => { const u = G.src[e], v = G.dst[e]; const sl = st.pot[u] + G.cost[e] - st.pot[v]; return `边 ${G.labels[u]}→${G.labels[v]}<br>c = ${fmt(G.cost[e], 2)}，约束 d(v) ≤ d(u)+c：松弛 ${fmt(sl, 2)} ${sl < -1e-9 ? '<b style="color:var(--critical)">✗ 违反</b>' : '✓'}`; };
  const query = (seed) => {
    const r = E.rng(seed); const ns = G.bigNodes;
    for (let k = 0; k < 200; k++) { s = ns[Math.floor(r() * ns.length)]; t = ns[Math.floor(r() * ns.length)]; const h = E.bfsHops(G, s); if (h[t] >= 35 && h[t] <= 70) break; }
  };
  const solve = () => {
    let d; const T0 = performance.now(); for (let r = 0; r < 20; r++) d = E.dijkstraAll(G, s); const tSolve = (performance.now() - T0) / 20;
    const tr = E.traceSearch(G, s, t, 'astar', 1); const opt = tr.path;
    // 次优路径：封住最优路径中段的一条边重新求解
    const mid = opt[Math.floor(opt.length / 2)], nxt = opt[Math.floor(opt.length / 2) + 1];
    const c2 = Float64Array.from(G.cost); c2[G.edge(mid, nxt)] = Infinity;
    const alt = E.traceSearch(G, s, t, 'astar', 1, c2).path;
    st = { d, opt, alt, tSolve, optCost: tr.cost };
    run();
  };
  const run = () => {
    const pot = Float64Array.from(st.d);
    const path = mode === 1 ? st.alt : st.opt;
    if (mode === 2) { const v = st.opt[Math.floor(st.opt.length * 0.6)]; pot[v] += 6; st.bump = v; } else st.bump = -1;
    st.pot = pot;
    const check = () => { const out = []; for (let e = 0; e < G.m; e++) { const u = G.src[e], v = G.dst[e]; if (!Number.isFinite(pot[u])) continue; if (pot[v] > pot[u] + G.cost[e] + 1e-9) out.push(e); } return out; };
    const T0 = performance.now(); let viol; for (let r = 0; r < 20; r++) viol = check();
    let cost = 0, slack = 0; const loose = [];
    for (let k = 0; k + 1 < path.length; k++) { const e = G.edge(path[k], path[k + 1]); cost += G.cost[e]; const sl = pot[path[k]] + G.cost[e] - pot[path[k + 1]]; if (sl > 1e-6) { slack += sl; loose.push(e); } }
    const tCheck = (performance.now() - T0) / 20;
    const lb = pot[t] - pot[s];
    // 地图
    const L = m.layer('c');
    m.line(L, path, `stroke:var(--series-1);stroke-width:1.1;opacity:.85`);
    for (const e of loose) m.seg(L, e, 'stroke:var(--series-4);stroke-width:1.5');
    for (const e of viol) m.seg(L, e, 'stroke:var(--critical);stroke-width:1.8');
    if (st.bump >= 0) m.dot(L, st.bump, 2.2, 'fill:none;stroke:var(--critical);stroke-width:.5');
    m.marker(L, s, 's', 'S'); m.marker(L, t, 'g', 'T');
    if (!run.fitted) { m.fit([...st.opt, ...st.alt]); run.fitted = true; }
    const ok1 = viol.length === 0, ok2 = loose.length === 0;
    const verdict = !ok1 ? `<div class="verdict bad">✗ 证书被拒绝：${viol.length} 条边违反 \\(d(v)\\le d(u)+c_{uv}\\)。这份“下界”是假的，不能用来证明任何东西。</div>`
      : ok2 ? `<div class="verdict good">✓ 最优已验证：\\(\\text{cost}(P)=${fmt(cost, 2)}=d(T)-d(S)=\\text{LB}\\)</div>`
        : `<div class="verdict warn">证书有效（LB = ${fmt(lb, 2)}），但这条路径有 ${loose.length} 条边不紧：\\(\\text{cost}(P)-\\text{LB}=${fmt(slack, 2)}\\) m ⇒ 已证明它<b>不是</b>最优，且精确知道差多少。</div>`;
    $('#certOut').innerHTML = `<div class="chk ${ok1 ? 'ok' : 'no'}"><span>${ok1 ? '✓' : '✗'}</span><div><b>检查 1 · 势可行</b>：对全部 ${G.m} 条边验证 \\(d(v)\\le d(u)+c_{uv}\\)<br><span class="muted">违反 ${viol.length} 条</span></div></div>
      <div class="chk ${ok2 ? 'ok' : 'no'}"><span>${ok2 ? '✓' : '✗'}</span><div><b>检查 2 · 路径紧</b>：路径上每条边取等号<br><span class="muted">${path.length - 1} 条边中 ${loose.length} 条有松弛，合计 ${fmt(slack, 2)}</span></div></div>
      ${verdict}
      <div class="kv">${[['求解：Dijkstra（堆 + 全图）', fmt(st.tSolve * 1000, 0) + ' µs'], ['检查：一次边表扫描（5 行代码）', fmt(tCheck * 1000, 0) + ' µs'], ['路径代价', fmt(cost, 2)], ['证书给出的下界', Number.isFinite(lb) ? fmt(lb, 2) : '–']].map(([a, b]) => `<span>${a}</span><span>${b}</span>`).join('')}</div>`;
    mathIn($('#certOut'));
  };
  let seed = 7; query(seed);
  buttons($('#certMode'), ['最优路径 + 距离势', '篡改：换一条次优路径', '篡改：把一个势调大 6'], (i) => { mode = i; if (st) run(); });
  $('#certNew').onclick = () => { query(++seed); run.fitted = false; solve(); };
  solve();
  draw(cur);
}

/* ======================================================================
 * 4. 建模演化：模型 + 约束 + 规模 → 方法
 * ==================================================================== */
function regime() {
  const NV = 448, mf = D.pareto.max_front || 6;
  const STAGES = [
    { name: '单车 · 静态', add: '起点、终点、边代价', model: String.raw`\min_P \sum_{e\in P} c_e`, cls: 'P', space: () => lg10(805), spaceTx: () => String.raw`|V|=805`,
      exact: 'Dijkstra / A*：最优，单次 8 µs', heur: '不需要——精确算法已经足够快', verdict: 'exact', note: '多项式问题：规模再大十倍、百倍，精确算法依然是首选。' },
    { name: '+ 转弯代价', add: '代价依赖“从哪条边来”', model: String.raw`\min_P \sum c_e+\lambda\cdot\#\text{turn}`, cls: 'P', space: () => lg10(2101), spaceTx: () => String.raw`|E|=2101\ \text{（状态 = 来向边）}`,
      exact: '状态扩展后仍用 A*', heur: '不需要', verdict: 'exact', note: '约束改变了<b>状态</b>而不是难度：把“来向”编进状态，问题仍是最短路。' },
    { name: '+ 第二目标', add: '既要短，又要少转弯，不愿事先定权重', model: String.raw`\min_P\ (f_1,f_2)\ \text{帕累托}`, cls: '前沿最坏指数级', space: () => lg10(2101 * mf), spaceTx: () => String.raw`|E|\times|\text{前沿}|\approx 2101\times ${mf}`,
      exact: 'Martins 标签法：完整前沿', heur: 'NSGA-II 等（前沿很大时）', verdict: 'exact', note: '本图前沿很小，精确标签法毫秒级完成；前沿规模才是难度来源。' },
    { name: '+ 多车不相撞', add: 'N 台车同时走，任意时刻不能共点 / 对穿', model: String.raw`\min \sum_i T_i\ \text{s.t. 无冲突}`, cls: 'NP-hard', space: (N) => N * lg10(NV), spaceTx: (N) => String.raw`|V|^N=448^{${N}}`,
      exact: 'CBS：N ≤ 8 可靠，N = 16 基本超时；有界次优 ECBS（w=1.5）到 N = 64', heur: 'PP：N ≈ 32；LaCAM（完备）到 N ≈ 64；N = 96 全部失效', verdict: 'mixed', note: '<b>第一次质变</b>：难度从“图有多大”变成“车有多少”，状态数随 N 指数增长。' },
    { name: '+ 任务分配', add: '哪台车去哪个任务也要决策', model: String.raw`\min_{x,\pi}\ \sum_{ij}c_{ij}x_{ij}+\text{路径代价}`, cls: '指派 P；联合 NP-hard', space: (N) => N * lg10(NV) + lgFact(N), spaceTx: (N) => String.raw`448^{${N}}\cdot ${N}!`,
      exact: '单独指派：匈牙利 O(N³)，N=80 0.36 ms', heur: '联合问题：先指派再 PP（分层分解）', verdict: 'mixed', note: '分解的价值：把联合问题拆成“多项式的指派 + 启发式的路径”，各取所长。' },
    { name: '+ 持续到达 / 不确定', add: '任务不断到来，拥堵随时间变化，看不到未来', model: String.raw`\max\ \Theta=\lim_{T\to\infty}\tfrac{\#\text{完成}}{T}`, cls: '在线 / 随机，无离线最优', space: (N) => 2 * N * lg10(NV), spaceTx: (N) => String.raw`(448\times448)^{${N}}\ \text{（位置×目标）}`,
      exact: '无：未来未知，离线最优没有意义', heur: 'RHCR 滚动时域 + 学习拥堵价格', verdict: 'learn', note: '<b>第二次质变</b>：目标从“一次最优”变成“长期吞吐”，需要在线、滚动、学习。' },
  ];
  let si = 3, N = 10;
  const stepper = $('#rgSteps'), card = $('#rgCard');
  stepper.innerHTML = STAGES.map((s, i) => `<button class="rg-step" data-i="${i}"><span class="rg-k">${i + 1}</span><b>${s.name}</b><small>${s.add}</small></button>`).join('');
  const VCOL = { exact: '--series-3', mixed: '--series-4', learn: '--series-2' };
  const VTXT = { exact: '精确算法即可', mixed: '精确 → 启发式 的分界随 N 移动', learn: '在线规划 + 学习' };
  const showStage = () => {
    $$('.rg-step', stepper).forEach((b, i) => { b.classList.toggle('on', i === si); b.classList.toggle('past', i < si); });
    const s = STAGES[si], lg = s.space(N);
    card.innerHTML = `<div class="rg-grid">
      <div><div class="label">问题模型</div><div class="rg-model">${tx(s.model, true)}</div><div class="label">新增约束</div><p>${s.add}</p>
        <div class="label">复杂度</div><p><span class="pill">${s.cls}</span></p></div>
      <div><div class="label">状态空间（N = ${N}）</div><p>${tx(s.spaceTx(N))}</p><div class="rg-big">${tx('\\approx ' + sci(lg))}</div>
        <p class="muted">${lg > 80 ? '已超过可观测宇宙的原子数 \\(10^{80}\\)' : lg > 9 ? '超过每秒可枚举的数量（约 \\(10^{9}\\)）' : '可以直接枚举'}</p></div>
      <div><div class="label">还能用什么</div><p><b>精确：</b>${s.exact}</p><p><b>启发式：</b>${s.heur}</p>
        <div class="rg-verdict" style="--vc:var(${VCOL[s.verdict]})">${VTXT[s.verdict]}</div><p class="muted">${s.note}</p></div></div>`;
    mathIn(card);
    const c = C('cRgSpace'); if (c) { c.data.datasets[0].data = STAGES.map((x) => x.space(N)); c.data.datasets[0].backgroundColor = STAGES.map((_, i) => cssv(i === si ? '--series-1' : '--neutral-ref')); c.update(); }
  };
  $$('.rg-step', stepper).forEach((b) => (b.onclick = () => { si = +b.dataset.i; showStage(); }));
  const nS = $('#rgN');
  nS.oninput = () => { N = +nS.value; $('#rgNV').textContent = N; showStage(); };
  barChart('cRgSpace', STAGES.map((s, i) => `${i + 1} ${s.name}`), () => [{ label: 'log₁₀ 状态数', data: STAGES.map((x) => x.space(N)), color: '--series-1' }], {
    yTitle: '状态数（10 的幂）', legend: false,
    tweak: (b) => {
      b.scales.y.ticks = { callback: (v) => (v === 0 ? '1' : `10^${v}`) }; b.scales.y.suggestedMax = 90;
      b.plugins.tooltip.callbacks = { label: (ctx) => `≈ 10^${ctx.raw.toFixed(1)} 个状态` };
      b.scales.x.ticks = { maxRotation: 0, autoSkip: false, callback: function (v) { return this.getLabelForValue(v); } };
    },
  });
  // 参考线：在柱状图上画 10^9 与 10^80
  const ch = C('cRgSpace');
  if (!regime.reg) regime.reg = Chart.register({ id: 'rgref', afterDatasetsDraw(chart) { if (chart.canvas.id !== 'cRgSpace') return; const y = chart.scales.y, a = chart.chartArea, ctx = chart.ctx;
    [[9, '≈ 每秒可枚举 10⁹'], [80, '宇宙原子数 10⁸⁰']].forEach(([v, t]) => { const py = y.getPixelForValue(v); if (py < a.top) return; ctx.save(); ctx.strokeStyle = cssv('--critical'); ctx.globalAlpha = .6; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(a.left, py); ctx.lineTo(a.right, py); ctx.stroke(); ctx.globalAlpha = 1; ctx.fillStyle = cssv('--text-secondary'); ctx.font = `12px ${Chart.defaults.font.family}`; ctx.fillText(t, a.left + 6, py - 5); ctx.restore(); }); } }) || 1;
  ch.update();
  nS.value = N; $('#rgNV').textContent = N; showStage();
  themeHooks.push(showStage);

  /* --- 4b. 方法相图：Rust 实测成功率 × 时间预算 --- */
  const NS = [4, 8, 12, 16, 24, 32, 48, 64, 80, 96];
  const rowsDef = [
    { name: 'CBS', fam: 'exact', g: '最优', src: 'mapf', algo: 'CBS' },
    { name: 'PP', fam: 'heur', g: '可行', src: 'mapf', algo: 'PP', alt: 'PP (fixed order)' },
    { name: '预约 + 绕行', fam: 'rule', g: '仅安全', src: 'mapf', algo: 'Reservation+Detour' },
    { name: '预约（纯规则）', fam: 'rule', g: '仅安全', src: 'mapf', algo: 'Reservation' },
    { name: 'PP + 随机重启', fam: 'heur', g: '可行', src: 'hybrid', algo: 'PP + random restarts' },
    { name: '学习拥堵 + PP', fam: 'learn', g: '可行', src: 'hybrid', algo: 'Learned congestion + PP' },
    { name: 'ECBS w=1.5', fam: 'bound', g: '有界次优', src: 'mapf2', algo: 'ECBS (w=1.5)' },
    { name: 'LaCAM', fam: 'heur', g: '完备', src: 'mapf2', algo: 'LaCAM' },
    { name: 'PIBT', fam: 'heur', g: '可行', src: 'mapf2', algo: 'PIBT' },
  ];
  const cell = (r, n) => {
    let s = (r.src === 'mapf' ? D.mapf.sweep : r.src === 'mapf2' ? D.mapf2.sweep : D.hybrid.sweep).find((x) => x.n === n); let row = s?.rows.find((x) => x.algo === r.algo);
    if (!row && r.alt) { s = D.hybrid.sweep.find((x) => x.n === n); row = s?.rows.find((x) => x.algo === r.alt); }
    return row ? { ok: row.success, ms: row.ms } : null;
  };
  const BUD = [1, 10, 100, 1000, 3000];
  const bS = $('#rgBud');
  const FAMC = { exact: '--series-3', bound: '--series-5', heur: '--series-1', rule: '--neutral-ref', learn: '--series-2' };
  const drawPhase = () => {
    const B = BUD[+bS.value]; $('#rgBudV').textContent = B >= 1000 ? `${B / 1000} s` : `${B} ms`;
    const usable = (r, n) => { const c = cell(r, n); return c && c.ok >= 0.7 && c.ms <= B; };
    const regimeOf = (n) => usable(rowsDef[0], n) ? 'exact' : usable(rowsDef[6], n) ? 'bound' : [1, 2, 4, 7, 8].some((i) => usable(rowsDef[i], n)) ? 'heur' : usable(rowsDef[5], n) ? 'learn' : 'none';
    const RN = { exact: ['精确可解', '--series-3'], bound: ['有界次优可解', '--series-5'], heur: ['只剩启发式', '--series-1'], learn: ['需要学习层', '--series-2'], none: ['现有方法全部失效', '--critical'] };
    let h = `<table class="phase"><thead><tr><th>N（台）</th>${NS.map((n) => `<th>${n}</th>`).join('')}</tr>
      <tr class="band"><th>区域</th>${NS.map((n) => { const [t, c] = RN[regimeOf(n)]; return `<td style="--bc:var(${c})" title="${t}"><i></i></td>`; }).join('')}</tr></thead><tbody>`;
    for (const r of rowsDef) {
      h += `<tr><th><span class="fam" style="--fc:var(${FAMC[r.fam]})"></span>${r.name}<small>${r.g}</small></th>`;
      for (const n of NS) {
        const c = cell(r, n);
        if (!c) { h += '<td class="na">·</td>'; continue; }
        const over = c.ms > B;
        h += `<td class="${over ? 'over' : ''}" style="--a:${Math.round(c.ok * 100)}%" data-tip="${r.name} · N=${n}<br>成功率 ${Math.round(c.ok * 100)}%<br>平均耗时 ${fmt(c.ms, c.ms < 10 ? 2 : 0)} ms${over ? `<br><b>超出预算 ${$('#rgBudV').textContent}</b>` : ''}"><span>${Math.round(c.ok * 100)}</span></td>`;
      }
      h += '</tr>';
    }
    h += '</tbody></table>';
    $('#rgPhase').innerHTML = h;
    $$('#rgPhase td[data-tip]').forEach((td) => { td.onmouseenter = (e) => tip.show(td.dataset.tip, e.clientX, e.clientY); td.onmouseleave = () => tip.hide(); });
    // 文字结论
    const seg = []; let prev = null, from = NS[0];
    NS.forEach((n, k) => { const r = regimeOf(n); if (r !== prev && prev) { seg.push([prev, from, NS[k - 1]]); from = n; } prev = r; });
    seg.push([prev, from, NS.at(-1)]);
    $('#rgSummary').innerHTML = `预算 <b>${$('#rgBudV').textContent}</b> 时：` + seg.map(([r, a, b]) => `<span class="rg-chip" style="--bc:var(${RN[r][1]})">N ${a === b ? '= ' + a : a + '–' + b}：${RN[r][0]}</span>`).join(' → ') + '<span class="muted">（每个规模 8–10 个随机实例；相邻规模间的跳动来自统计噪声）</span>';
  };
  bS.oninput = drawPhase; drawPhase();

  /* --- 4c. 增长曲线：耗时 vs 规模（实测） --- */
  const pts = (src, algo) => (src === 'mapf' ? D.mapf.sweep : D.hybrid.sweep).map((s) => { const r = s.rows.find((x) => x.algo === algo); return r && r.success > 0 ? { x: s.n, y: Math.max(r.ms, 0.01) } : null; }).filter(Boolean);
  const hung = D.assign.rows.map((r) => ({ x: r.n, y: Math.max(r.ms, 0.001) }));
  const budLine = () => { const B = BUD[+bS.value]; return [{ x: 3, y: B }, { x: 110, y: B }]; };
  scatterChart('cRgGrow', () => [
    { label: 'CBS（MAPF，精确）', data: pts('mapf', 'CBS'), color: '--series-3', line: true },
    { label: 'PP（MAPF，启发式）', data: pts('mapf', 'PP'), color: '--series-1', line: true },
    { label: '学习 + PP', data: pts('hybrid', 'Learned congestion + PP'), color: '--series-2', line: true },
    { label: '匈牙利（指派，精确 O(N³)）', data: hung, color: '--series-4', line: true, style: 'rectRot' },
    { label: '时间预算', data: budLine(), color: '--critical', line: true, r: 0, dash: true },
  ], { xTitle: '规模 N（台车 / 任务数）', yTitle: '平均耗时 ms（对数）', log: true, xlog: true,
    tooltip: (ctx) => `${ctx.dataset.label}: N=${ctx.raw.x}, ${fmt(ctx.raw.y, ctx.raw.y < 1 ? 3 : 1)} ms`,
    tweak: (b) => { b.scales.x.min = 3; b.scales.x.max = 110; fixTicks(b, [4, 8, 16, 32, 64, 100]); b.scales.y.ticks = { callback: logTick }; } });
  bS.addEventListener('input', () => { const c = C('cRgGrow'); c.data.datasets[4].data = budLine(); c.update('none'); });
}

/* 导出给 app.js 的 main 调用 */
window.CONCEPTS = { howto, glossarySec, guarantee, regime, autolink };
