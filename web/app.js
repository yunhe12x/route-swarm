/* route_core 可视化：批量数据来自 web/data/*.json（Rust experiments），交互实验由 engine.js 实时计算。 */
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const NS = 'http://www.w3.org/2000/svg';
const cssv = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const fmt = (x, d = 1) => (x == null || Number.isNaN(x) ? '–' : x === Infinity ? '∞' : Number(x).toFixed(d));
const D = {};
let G = null;
const seq = (t) => `color-mix(in srgb, var(--seq-1) ${Math.round(Math.max(0, Math.min(1, t)) * 100)}%, var(--seq-0))`;
const tx = (s, display = false) => { try { return katex.renderToString(s, { throwOnError: false, displayMode: display }); } catch (e) { return s; } };
const mathIn = (node) => renderMathInElement(node, { delimiters: [{ left: '$$', right: '$$', display: true }, { left: '\\(', right: '\\)', display: false }], throwOnError: false });
const lab = (v) => G.labels[v];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const themeHooks = [];

/* ================= SVG / 地图 ================= */
function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}
const tip = {
  show(html, x, y) { const t = $('#tip'); t.innerHTML = html; t.classList.add('on'); const w = t.offsetWidth, h = t.offsetHeight;
    t.style.left = Math.min(innerWidth - w - 8, x + 14) + 'px'; t.style.top = Math.min(innerHeight - h - 8, y + 14) + 'px'; },
  hide() { $('#tip').classList.remove('on'); },
};

class MapView {
  constructor(svg, opt = {}) {
    this.svg = svg; this.opt = opt;
    const pad = 3;
    this.minX = Math.min(...G.x) - pad; this.maxX = Math.max(...G.x) + pad;
    this.minY = Math.min(...G.y) - pad; this.maxY = Math.max(...G.y) + pad;
    this.full = { x: 0, y: 0, w: this.maxX - this.minX, h: this.maxY - this.minY };
    svg.innerHTML = '';
    this.root = el('g', {}, svg);
    this.base = el('g', {}, this.root);
    this.layers = {};
    this.drawBase(opt);
    this.setVB(this.full); this.home = this.full;
    if (opt.interactive !== false) this.interact();
  }
  X(i) { return +(G.x[i] - this.minX).toFixed(2); }
  Y(i) { return +(this.maxY - G.y[i]).toFixed(2); }
  setVB(v) { this.vb = { ...v }; this.svg.setAttribute('viewBox', `${v.x.toFixed(2)} ${v.y.toFixed(2)} ${v.w.toFixed(2)} ${v.h.toFixed(2)}`); }
  fit(nodes, pad = 6) {
    const xs = nodes.map((i) => this.X(i)), ys = nodes.map((i) => this.Y(i));
    let x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, w = Math.max(...xs) - x0 + pad, h = Math.max(...ys) - y0 + pad;
    const minW = 60; // 视口最小 60 m，避免近距离查询时过度放大
    if (w < minW && h < minW / (this.full.w / this.full.h)) { x0 -= (minW - w) / 2; w = minW; }
    const ar = this.full.w / this.full.h;
    if (w / h < ar) { const nw = h * ar; x0 -= (nw - w) / 2; w = nw; } else { const nh = w / ar; y0 -= (nh - h) / 2; h = nh; }
    this.home = { x: x0, y: y0, w, h }; this.setVB(this.home);
  }
  pathD(nodes) { return nodes.map((v, k) => `${k ? 'L' : 'M'}${this.X(v)} ${this.Y(v)}`).join(''); }
  drawBase({ edgeOpacity = 1, nodes = true, edgeWidth = .16 } = {}) {
    let d = '';
    for (let e = 0; e < G.m; e++) d += `M${this.X(G.src[e])} ${this.Y(G.src[e])}L${this.X(G.dst[e])} ${this.Y(G.dst[e])}`;
    this.edgePath = el('path', { d, style: `stroke:var(--edge);stroke-width:${edgeWidth};fill:none;opacity:${edgeOpacity};stroke-linecap:round` }, this.base);
    if (!nodes) return;
    let nd = '';
    for (let i = 0; i < G.n; i++) nd += `M${this.X(i)} ${this.Y(i)}m-.3 0a.3 .3 0 1 0 .6 0a.3 .3 0 1 0 -.6 0`;
    el('path', { d: nd, style: 'fill:var(--node);opacity:.7' }, this.base);
  }
  layer(name, keep = false) {
    if (!this.layers[name]) this.layers[name] = el('g', {}, this.root);
    if (!keep) this.layers[name].innerHTML = '';
    return this.layers[name];
  }
  line(parent, nodes, style) { return el('path', { d: this.pathD(nodes), style: `fill:none;stroke-linecap:round;stroke-linejoin:round;${style}` }, parent); }
  seg(parent, e, style) { return el('line', { x1: this.X(G.src[e]), y1: this.Y(G.src[e]), x2: this.X(G.dst[e]), y2: this.Y(G.dst[e]), style: `stroke-linecap:round;${style}` }, parent); }
  dot(parent, i, r, style) { return el('circle', { cx: this.X(i), cy: this.Y(i), r, style }, parent); }
  marker(parent, i, kind, text) { // 起点 / 终点 标记
    const g = el('g', {}, parent);
    const c = kind === 's' ? 'var(--text-primary)' : 'var(--series-3)';
    el('circle', { cx: this.X(i), cy: this.Y(i), r: 2.4, class: 'pulse', style: `fill:none;stroke:${c};stroke-width:.35` }, g);
    el('circle', { cx: this.X(i), cy: this.Y(i), r: 1.25, style: `fill:${c};stroke:var(--surface-1);stroke-width:.35` }, g);
    if (text) el('text', { x: this.X(i), y: this.Y(i) - 2.2, 'text-anchor': 'middle', style: `fill:${c};font-size:2.6px;font-weight:700;paint-order:stroke;stroke:var(--surface-1);stroke-width:.6` }, g).textContent = text;
    return g;
  }
  toSvg(cx, cy) { const pt = this.svg.createSVGPoint(); pt.x = cx; pt.y = cy; const p = pt.matrixTransform(this.svg.getScreenCTM().inverse()); return [p.x, p.y]; }
  unit() { return this.vb.w / Math.max(1, this.svg.clientWidth); }
  nearestNode(px, py, maxD, pool) {
    let best = -1, bd = maxD * maxD;
    const it = pool || { length: G.n };
    for (let k = 0; k < it.length; k++) { const i = pool ? pool[k] : k; const dx = this.X(i) - px, dy = this.Y(i) - py, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = i; } }
    return best;
  }
  nearestEdge(px, py, maxD) {
    let best = -1, bd = maxD;
    for (let e = 0; e < G.m; e++) {
      const ax = this.X(G.src[e]), ay = this.Y(G.src[e]), bx = this.X(G.dst[e]), by = this.Y(G.dst[e]);
      const vx = bx - ax, vy = by - ay, L = vx * vx + vy * vy || 1;
      const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / L));
      const d = Math.hypot(ax + t * vx - px, ay + t * vy - py);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  zoom(f, cx, cy) {
    const v = this.vb; if (cx == null) { cx = v.x + v.w / 2; cy = v.y + v.h / 2; }
    const w = Math.max(8, Math.min(this.full.w * 1.5, v.w * f)), h = w * v.h / v.w;
    this.setVB({ x: cx - (cx - v.x) * (w / v.w), y: cy - (cy - v.y) * (h / v.h), w, h });
  }
  interact() {
    const svg = this.svg, o = this.opt;
    if (o.onClick) svg.classList.add('clickable');
    const box = svg.parentElement;
    if (box && box.classList.contains('mapbox') && !box.querySelector('.zoomctl')) {
      const z = document.createElement('div'); z.className = 'zoomctl';
      z.innerHTML = '<button title="放大">+</button><button title="缩小">−</button><button title="复位">⟲</button>';
      const [bi, bo, br] = z.children;
      bi.onclick = () => this.zoom(0.7); bo.onclick = () => this.zoom(1 / 0.7); br.onclick = () => this.setVB(this.home);
      box.appendChild(z);
    }
    let down = null, moved = false;
    svg.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; down = { x: e.clientX, y: e.clientY, vb: { ...this.vb } }; moved = false; });
    window.addEventListener('pointerup', (e) => {
      if (!down) return;
      const wasMoved = moved; down = null; svg.classList.remove('panning');
      if (!wasMoved && e.target.closest && e.target.closest('svg') === svg && o.onClick) {
        const [px, py] = this.toSvg(e.clientX, e.clientY);
        const node = this.nearestNode(px, py, 14 * this.unit(), o.pool);
        const edge = o.edgeClick ? this.nearestEdge(px, py, 10 * this.unit()) : -1;
        o.onClick(node, edge, e);
      }
    });
    svg.addEventListener('pointermove', (e) => {
      if (down) {
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (!moved && Math.hypot(dx, dy) > 5) { moved = true; svg.classList.add('panning'); svg.setPointerCapture?.(e.pointerId); }
        if (moved) { const u = down.vb.w / svg.clientWidth; this.setVB({ ...down.vb, x: down.vb.x - dx * u, y: down.vb.y - dy * u }); tip.hide(); return; }
      }
      if (!o.onHover) return;
      const [px, py] = this.toSvg(e.clientX, e.clientY);
      const node = this.nearestNode(px, py, 10 * this.unit(), o.pool);
      const edge = node < 0 && o.hoverEdges ? this.nearestEdge(px, py, 6 * this.unit()) : -1;
      const html = node >= 0 || edge >= 0 ? o.onHover(node, edge) : null;
      if (html) tip.show(html, e.clientX, e.clientY); else tip.hide();
    });
    svg.addEventListener('pointerleave', () => tip.hide());
    svg.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault(); const [px, py] = this.toSvg(e.clientX, e.clientY);
      this.zoom(Math.exp(e.deltaY * 0.01), px, py);
    }, { passive: false });
    svg.addEventListener('dblclick', () => this.setVB(this.home));
  }
}

/* ================= 图表 ================= */
const charts = new Map();
function chartDefaults() {
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.font.size = 12;
  Chart.defaults.color = cssv('--text-secondary');
  Chart.defaults.borderColor = cssv('--grid');
}
Chart.register({
  id: 'cursor',
  afterDatasetsDraw(chart, _a, opts) {
    if (opts == null || opts.x == null) return;
    const xs = chart.scales.x, { top, bottom } = chart.chartArea, ctx = chart.ctx;
    const px = xs.getPixelForValue(opts.x);
    if (!(px >= chart.chartArea.left - 1 && px <= chart.chartArea.right + 1)) return;
    ctx.save(); ctx.strokeStyle = cssv('--text-primary'); ctx.globalAlpha = .55; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(px, top); ctx.lineTo(px, bottom); ctx.stroke(); ctx.restore();
  },
});
Chart.register({
  id: 'ptlabels',
  afterDatasetsDraw(chart) {
    const ctx = chart.ctx;
    chart.data.datasets.forEach((ds, i) => {
      if (!ds.ptLabels || chart.getDatasetMeta(i).hidden) return;
      ctx.save(); ctx.font = `600 11.5px ${Chart.defaults.font.family}`; ctx.fillStyle = cssv('--text-primary');
      chart.getDatasetMeta(i).data.forEach((pt, j) => {
        const t = ds.ptLabels[j]; if (!t) return;
        const al = ds.ptAlign?.[j] || (pt.x < chart.chartArea.right - 90 ? 'r' : 'l');
        if (al === 'b' || al === 't') { ctx.textAlign = 'center'; ctx.fillText(t, pt.x, pt.y + (al === 'b' ? 20 : -11)); return; }
        ctx.textAlign = al === 'r' ? 'left' : 'right';
        ctx.fillText(t, pt.x + (al === 'r' ? 10 : -10), pt.y + 4);
      });
      ctx.restore();
    });
  },
});
function register(id, builder) {
  const old = charts.get(id); if (old) old.inst.destroy();
  const rec = { builder, inst: builder() }; charts.set(id, rec); return rec.inst;
}
const C = (id) => charts.get(id)?.inst;
function rebuildCharts() { chartDefaults(); for (const r of charts.values()) { r.inst.destroy(); r.inst = r.builder(); } }
function baseOpts({ yTitle, xTitle, log, xlog, yMin, yMax, legend = true, xType } = {}) {
  return {
    responsive: true, maintainAspectRatio: false, animation: { duration: 350 },
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: legend, position: 'top', align: 'start', labels: { boxWidth: 14, boxHeight: 3 } },
      tooltip: { backgroundColor: cssv('--surface-1'), titleColor: cssv('--text-primary'), bodyColor: cssv('--text-secondary'), borderColor: cssv('--border'), borderWidth: 1, padding: 10 },
      cursor: {},
    },
    scales: {
      x: { ...(xlog ? { type: 'logarithmic' } : xType ? { type: xType } : {}), title: { display: !!xTitle, text: xTitle }, grid: { display: !!xlog || xType === 'linear', color: cssv('--grid') } },
      y: { type: log ? 'logarithmic' : 'linear', title: { display: !!yTitle, text: yTitle }, min: yMin, max: yMax, ticks: log ? {} : { callback: (v) => +(+v).toPrecision(4) }, grid: { color: cssv('--grid') }, border: { display: false } },
    },
  };
}
function lineChart(id, labels, series, o = {}) {
  return register(id, () => new Chart(document.getElementById(id), {
    type: 'line',
    data: { labels: typeof labels === 'function' ? labels() : labels, datasets: (typeof series === 'function' ? series() : series).map((s) => ({
      label: s.label, data: s.data, borderColor: cssv(s.color), backgroundColor: cssv(s.color),
      borderWidth: 2, pointRadius: s.points === false ? 0 : 4, pointHoverRadius: 6, borderDash: s.dash ? [5, 4] : [],
      spanGaps: true, tension: 0, pointBorderColor: cssv('--surface-1'), pointBorderWidth: 2, stepped: s.stepped || false,
    })) },
    options: (() => { const b = baseOpts(o); if (o.anim === false) b.animation = false; o.tweak?.(b); return b; })(),
  }));
}
function barChart(id, labels, series, o = {}) {
  return register(id, () => new Chart(document.getElementById(id), {
    type: 'bar',
    data: { labels: typeof labels === 'function' ? labels() : labels, datasets: (typeof series === 'function' ? series() : series).map((s) => ({
      label: s.label, data: s.data, backgroundColor: cssv(s.color), borderRadius: 4, borderSkipped: 'start',
      maxBarThickness: 34, categoryPercentage: .72, barPercentage: .9,
    })) },
    options: (() => { const b = baseOpts(o); if ((typeof series === 'function' ? series() : series).length === 1) b.plugins.legend.display = false; o.tweak?.(b); return b; })(),
  }));
}
function scatterChart(id, seriesFn, o = {}) {
  return register(id, () => new Chart(document.getElementById(id), {
    type: 'scatter',
    data: { datasets: seriesFn().map((s) => ({
      label: s.label, data: s.data, borderColor: cssv(s.color), backgroundColor: s.hollow ? cssv('--surface-1') : (s.alpha ? cssv(s.color) + s.alpha : cssv(s.color)),
      pointRadius: s.r ?? 6, pointHoverRadius: (s.r ?? 6) + 2, borderWidth: s.bw ?? 2, pointStyle: s.style || 'circle',
      showLine: !!s.line, borderDash: s.dash ? [5, 4] : [], tension: 0, ptLabels: s.ptLabels, ptAlign: s.ptAlign, order: s.order ?? 0, stepped: s.stepped || false,
      pointHitRadius: 8,
    })) },
    options: (() => { const b = baseOpts({ xType: 'linear', ...o }); b.interaction = { mode: 'nearest', intersect: true }; if (o.tooltip) b.plugins.tooltip.callbacks = { label: o.tooltip }; o.tweak?.(b); return b; })(),
  }));
}
const fixTicks = (opts, vals) => { const x = opts.scales.x; x.ticks = { maxRotation: 0, autoSkip: false, callback: (v) => +(+v).toPrecision(3) }; x.afterBuildTicks = (ax) => { ax.ticks = vals.filter((v) => v >= ax.min && v <= ax.max).map((value) => ({ value })); }; };
const logTick = (v) => { const l = v / 10 ** Math.floor(Math.log10(v) + 1e-9); return Math.abs(l - 1) < 1e-6 || Math.abs(l - 5) < 1e-6 ? +v.toPrecision(2) : ''; };
function setCursor(id, x) { const c = C(id); if (!c) return; c.options.plugins.cursor = { x }; c.update('none'); }

/* ================= 小组件 ================= */
function buttons(container, names, onPick, init = 0) {
  container.innerHTML = '';
  const bs = names.map((n, i) => {
    const b = document.createElement('button'); b.innerHTML = n;
    b.onclick = () => { bs.forEach((x) => x.classList.remove('on')); b.classList.add('on'); onPick(i); };
    container.appendChild(b); return b;
  });
  bs[init]?.classList.add('on');
  if (init >= 0) onPick(init);
  return bs;
}
function table(container, head, rows, numCols = [], rowAttr) {
  container.innerHTML = `<table><thead><tr>${head.map((h, i) => `<th class="${numCols.includes(i) ? 'num' : ''}">${h}</th>`).join('')}</tr></thead>
  <tbody>${rows.map((r, k) => `<tr ${rowAttr ? rowAttr(k) : ''}>${r.map((c, i) => `<td class="${numCols.includes(i) ? 'num' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
const kv = (box, pairs) => { box.innerHTML = pairs.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join(''); };
const glev = (n) => `<span class="glev">${[1, 2, 3, 4].map((i) => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</span>`;

/** 连续时间播放器：slider 为浮点时间，speed 为每秒推进的单位数 */
function player({ btn, slider, render, speed = 4, loop = false, onEnd }) {
  let raf = null, last = 0;
  const label = (on) => (btn.textContent = on ? '❚❚ 暂停' : '▶ 播放');
  const stop = () => { if (raf) cancelAnimationFrame(raf); raf = null; label(false); };
  const tick = (ts) => {
    const dt = Math.max(0, Math.min(0.1, (ts - last) / 1000)); last = ts;
    let v = +slider.value + dt * (typeof speed === 'function' ? speed() : speed);
    if (v >= +slider.max) { if (loop) v = 0; else { slider.value = slider.max; render(+slider.max); stop(); onEnd?.(); return; } }
    slider.value = v; render(v); raf = requestAnimationFrame(tick);
  };
  const start = () => { if (raf) return; if (+slider.value >= +slider.max) slider.value = 0; label(true); last = performance.now(); raf = requestAnimationFrame(tick); };
  btn.onclick = () => (raf ? stop() : start());
  slider.oninput = () => { render(+slider.value); };
  return { stop, start, get playing() { return !!raf; } };
}
function whenVisible(elm, on, off) {
  new IntersectionObserver((es) => es.forEach((e) => (e.isIntersecting ? on() : off?.()))).observe(elm);
}

/* ================= 规格卡 ================= */
function renderSpecs() {
  const rows = [
    ['面对的问题', (s) => s.problem],
    ['优化目标', (s) => (s.objective.includes('\\') || /^[a-zA-Z]/.test(s.objective) ? tx(s.objective) : s.objective)],
    ['核心评估函数', (s) => tx(s.core) + (s.coreNote ? `<span class="note">${s.coreNote}</span>` : ''), 'core'],
    ['适用前提', (s) => `<ul>${s.pre.map((p) => `<li>${p}</li>`).join('')}</ul>`],
    ['保证', (s) => `${glev(s.gLevel)}${s.guarantee}`],
    ['时间复杂度', (s) => tx(s.time)],
    ['空间复杂度', (s) => tx(s.space)],
    ['何时失效', (s) => s.fails],
    ['实现', (s) => (s.impl ? `<code>${s.impl}</code>` : '<span class="muted">定位说明（未实现）</span>')],
  ];
  $$('.spec[data-specs]').forEach((box) => {
    const ss = box.dataset.specs.split(',').map((id) => SPEC[id]);
    box.innerHTML = `<div class="spec-wrap"><table><thead><tr><th class="rowh">规格</th>${ss.map((s) => `<th>${s.name}<small>${s.en} · ${s.cls}</small></th>`).join('')}</tr></thead>
      <tbody>${rows.map(([h, f, cls]) => `<tr class="${cls || ''}"><th class="rowh">${h}</th>${ss.map((s) => `<td>${f(s)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    mathIn(box);
  });
}

/* ================= HERO ================= */
function hero() {
  const Lf = D.lifelong, F = Lf.frames;
  const m = new MapView($('#mapHero'), { nodes: false, edgeOpacity: 1, interactive: false, edgeWidth: .35 });
  const trail = m.layer('trail'), L = m.layer('agents');
  const n = F[0].length;
  const dots = [], trails = [];
  for (let i = 0; i < n; i++) {
    trails.push(el('path', { style: 'fill:none;stroke:var(--series-1);stroke-width:1;opacity:.3;stroke-linecap:round;stroke-linejoin:round' }, trail));
    dots.push(el('circle', { r: 1.6, style: 'fill:var(--series-1);stroke:var(--surface-1);stroke-width:.4' }, L));
  }
  const pos = (i, t) => { const a = F[Math.floor(t)][i], b = F[Math.min(F.length - 1, Math.floor(t) + 1)][i], f = t - Math.floor(t); return [m.X(a) + (m.X(b) - m.X(a)) * f, m.Y(a) + (m.Y(b) - m.Y(a)) * f]; };
  let t = 0, raf = null, last = 0;
  const frame = (ts) => {
    t += Math.max(0, Math.min(.1, (ts - last) / 1000)) * 3; last = ts; if (t >= F.length - 1) t = 0;
    for (let i = 0; i < n; i++) {
      const [x, y] = pos(i, t); dots[i].setAttribute('cx', x.toFixed(2)); dots[i].setAttribute('cy', y.toFixed(2));
      let d = ''; for (let k = 6; k >= 0; k--) { const tt = Math.max(0, t - k * .5); const [px, py] = pos(i, tt); d += `${d ? 'L' : 'M'}${px.toFixed(2)} ${py.toFixed(2)}`; }
      trails[i].setAttribute('d', d);
      const moving = F[Math.floor(t)][i] !== F[Math.min(F.length - 1, Math.floor(t) + 1)][i];
      dots[i].style.fill = moving ? 'var(--series-1)' : 'var(--series-4)';
    }
    $('#heroT').textContent = `t = ${Math.floor(t)}`;
    raf = requestAnimationFrame(frame);
  };
  whenVisible($('#mapHero'), () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }, () => { cancelAnimationFrame(raf); raf = null; });
  const thms = 16;
  $('#heroTiles').innerHTML = [
    [G.n, '节点'], [G.m, '有向边'], [D.graph.comp_sizes.length, '强连通分量'], [SPECS.length, '算法规格卡'], [6, '决策层次'], [thms, '定理 / 命题'], [11, '交互实验台'],
  ].map(([v, l]) => `<div class="tile"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');
}

/* ================= OVERVIEW ================= */
function overview() {
  const g = D.graph;
  const comp = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'];
  const indeg = new Int32Array(G.n), outdeg = new Int32Array(G.n);
  for (let e = 0; e < G.m; e++) { outdeg[G.src[e]]++; indeg[G.dst[e]]++; }
  const twoWay = new Uint8Array(G.m); for (let e = 0; e < G.m; e++) if (G.edge(G.dst[e], G.src[e]) != null) twoWay[e] = 1;
  const m = new MapView($('#mapOverview'), {
    nodes: false, edgeOpacity: .6,
    onHover: (v) => v < 0 ? null : `<b>节点 ${lab(v)}</b><br>坐标 (${fmt(G.x[v], 1)}, ${fmt(G.y[v], 1)}) m<br>出度 ${outdeg[v]} · 入度 ${indeg[v]}<br>强连通分量 SCC ${G.comp[v]}（${g.comp_sizes[G.comp[v]]} 节点）`,
  });
  const defs = el('defs', {}, m.svg);
  const mk = el('marker', { id: 'arr', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 4, markerHeight: 4, orient: 'auto-start-reverse' }, defs);
  el('path', { d: 'M0 0L10 5L0 10z', style: 'fill:var(--series-2)' }, mk);
  const views = [
    ['强连通分量', () => {
      const L = m.layer('ov');
      for (let i = 0; i < G.n; i++) m.dot(L, i, .55, `fill:${comp[G.comp[i]]}`);
      return g.comp_sizes.map((s, i) => `<span><i class="dot" style="background:${comp[i]}"></i>SCC ${i}（${s} 节点）</span>`).join('');
    }],
    ['通道方向', () => {
      const L = m.layer('ov');
      for (let e = 0; e < G.m; e++) if (!twoWay[e]) m.seg(L, e, 'stroke:var(--series-2);stroke-width:.4').setAttribute('marker-end', 'url(#arr)');
      for (let e = 0; e < G.m; e++) if (twoWay[e] && G.src[e] < G.dst[e]) m.seg(L, e, 'stroke:var(--series-1);stroke-width:.3;opacity:.7');
      const ow = twoWay.reduce((s, x) => s + (1 - x), 0);
      return `<span><i style="background:var(--series-1)"></i>双向通道（${g.two_way_edges} 条有向边）</span><span><i style="background:var(--series-2)"></i>单向边（${ow} 条）→ SCC 割裂的根源</span>`;
    }],
    ['惩罚边 w=3', () => {
      const L = m.layer('ov');
      for (let e = 0; e < G.m; e++) if (G.w[e] > 1) m.seg(L, e, 'stroke:var(--series-4);stroke-width:.6');
      return `<span><i style="background:var(--series-4)"></i>edgeWeight = 3（代价 ×3，A* 会尽量绕开）</span>`;
    }],
    ['出度', () => {
      const L = m.layer('ov'); const mx = Math.max(...outdeg);
      for (let i = 0; i < G.n; i++) m.dot(L, i, .35 + .25 * outdeg[i], `fill:${seq(outdeg[i] / mx)}`);
      return `<span><i style="background:linear-gradient(90deg,var(--seq-0),var(--seq-1));width:60px;height:8px"></i>出度 0 → ${mx}（分叉点是潜在的会车点）</span>`;
    }],
  ];
  buttons($('#ovLayers'), views.map((v) => v[0]), (i) => { $('#overviewLegend').innerHTML = views[i][1](); });
}

/* ================= FRAMEWORK ================= */
function framework() {
  const steps = [
    ['01 场景', '仓储 AMR', '805 个站点，单层，顶升 / 叉车'],
    ['02 抽象', '有向拓扑图', `G=(V,E)，${D.graph.comp_sizes.length} 个 SCC`],
    ['03 变量', '决策对象', '路径 / 时空路径 / 指派 / 策略'],
    ['04 约束', '可行域', '可达、顶点 / 对穿冲突、容量'],
    ['05 目标', '优化什么', '里程、转向、SOC、吞吐'],
    ['06 方法', '按层选型', '搜索 / 协调 / 优化 / 学习'],
    ['07 验证', '证明 + 实验', '最优证书、成功率、上界'],
  ];
  $('#pipeline').innerHTML = steps.map(([k, b, t]) => `<div class="st"><div class="k">${k}</div><b>${b}</b><span>${t}</span></div>`).join('');
  const sts = $$('#pipeline .st'); let ci = 0, timer = null;
  whenVisible($('#pipeline'), () => { if (!timer) timer = setInterval(() => { sts.forEach((s, i) => s.classList.toggle('lit', i === ci)); ci = (ci + 1) % sts.length; }, 1100); }, () => { clearInterval(timer); timer = null; });

  const M = D.mapf, L = D.lifelong, P = D.pareto, T = D.theory;
  const ppMax = maxN('PP');
  const best = rhcrBest();
  const S = D.single.summary, sA = S.find((r) => r.name === 'A*'), sD = S.find((r) => r.name === 'Dijkstra');
  const res = {
    L1: `多走 ${fmt(P.front[P.front.length - 1].f1 - P.front[0].f1, 2)} m 少转 ${P.front[0].f2 - P.front[P.front.length - 1].f2} 次弯；${P.front.filter((x) => !x.supported).length} 个点加权和找不到`,
    L2: `A* 比 Dijkstra 少扩展 ${fmt(sD.expanded / sA.expanded, 1)}×；D* Lite 把重规划变成局部修复`,
    L3: `CBS 最优但 ≤ ${maxN('CBS')} 台；PP ≤ ${ppMax} 台；RHCR 峰值 ${fmt(best.v, 2)} 任务/步`,
    L4: `指派全单模 ⇒ 精确多项式；贪心最多差 ${fmt(Math.max(...D.assign.rows.map((r) => r.greedy_gap_max)), 0)}%`,
    L5: `拥堵学习让 48 台成功率 ${fmt(D.hybrid.sweep[1].rows[0].success * 100, 0)}% → ${fmt(D.hybrid.sweep[1].rows[2].success * 100, 0)}%`,
    L6: `价格 ~ 介数 ρ=${fmt(T.spearman, 2)}；Θ ≤ N/${fmt(T.mean_hops, 1)}`,
  };
  const techs = { L1: ['单目标', '加权和', '帕累托', 'NSGA-II'], L2: ['BFS', 'Dijkstra', 'A*', 'D* Lite', 'SIPP'], L3: ['预约', 'PP', 'CBS', 'RHCR', 'PBS'], L4: ['匈牙利', 'ILP', 'SA', 'ACO'], L5: ['值迭代', 'Q-learning', 'MARL', '学习+规划'], L6: ['复杂性', '图论', '排队论'] };
  const impl = new Set(['单目标', '加权和', '帕累托', 'BFS', 'Dijkstra', 'A*', 'D* Lite', '预约', 'PP', 'CBS', 'RHCR', '匈牙利', 'SA', '值迭代', 'Q-learning', '学习+规划', '复杂性', '图论', '排队论']);
  const href = { L1: '#l1', L2: '#p1', L3: '#p3', L4: '#p5', L5: '#p6', L6: '#l6' };
  $('#layerStack').innerHTML = Object.entries(LAYERS).map(([id, l]) => `
    <div class="layer" data-l="${id}" style="--lc:var(${l.color})">
      <div class="ln">${id} ${l.name}<small>${l.q}</small></div>
      <div>${techs[id].map((t) => `<span class="pill ${impl.has(t) ? 'impl' : ''}">${t}</span>`).join('')}</div>
      <div class="res">${res[id]}</div>
      <div class="res"><a href="${href[id]}">推导与实验 →</a></div>
    </div>`).join('') + `<p class="muted"><span class="pill impl">已实现</span> 表示有 Rust 实现与实验；其余为定位说明。</p>`;
  guide();

  const rows = [
    ['帕累托标签', 'L1', '单车', '离线 / 在线', '完整前沿', '前沿可能很大'],
    ['A* / Dijkstra', 'L2', '单车', '在线（µs）', '最优', '无多车耦合'],
    ['D* Lite', 'L2', '单车', '在线增量', '每次最优', '不协调他车'],
    ['预约 + 绕行', 'L3', '多车（局部）', '实时执行', '仅安全（会死锁）', '无全局视野'],
    ['PP / RHCR', 'L3', '多车', '在线 / 滚动', '可行（不完备）', '依赖优先级顺序'],
    ['CBS', 'L3', '多车联合', '离线 / 小规模', 'SOC 最优', '指数时间'],
    ['匈牙利 / MILP', 'L4', '系统（分配）', '周期性', '精确 + 对偶证书', 'MILP 规模受限'],
    ['SA / ACO / NSGA-II', 'L4', '系统', '离线', '无（需实验度量）', '调参敏感'],
    ['Q-learning / MARL', 'L5', '策略', '持续学习', '表格型收敛', '泛化与安全'],
    ['学习 + PP', 'L5→L3', '系统 + 多车', '持续', '安全（规划层保证）', '不完备'],
  ];
  $('#posMatrix').innerHTML = `<thead><tr><th>方法</th><th>层</th><th>决策粒度</th><th>时间尺度</th><th>保证</th><th>主要局限</th></tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td>${i === 1 ? `<span class="pill" style="border-left:3px solid var(${LAYERS[c.slice(0, 2)].color})">${c}</span>` : c}</td>`).join('')}</tr>`).join('')}</tbody>`;
}

function guide() {
  const Q = [
    ['robots', '机器人数量', ['单台', '少量（≤ 12）', '大量（> 12）']],
    ['env', '环境', ['静态', '通道会临时封闭 / 变化']],
    ['task', '任务', ['一次性', '持续到达（需要指派）']],
    ['need', '要求', ['必须最优', '快速可行即可', '多个目标权衡']],
  ];
  const st = { robots: 0, env: 0, task: 0, need: 0 };
  $('#guideQ').innerHTML = Q.map(([k, l, opts]) => `<div class="qq"><div class="label">${l}</div><div class="seg" data-k="${k}">${opts.map((o, i) => `<button data-i="${i}" class="${i === 0 ? 'on' : ''}">${o}</button>`).join('')}</div></div>`).join('');
  $$('#guideQ .seg').forEach((s) => s.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$('button', s).forEach((x) => x.classList.toggle('on', x === b)); st[s.dataset.k] = +b.dataset.i; out();
  });
  const out = () => {
    let algos = [], chain = [], why = '';
    if (st.robots === 0) {
      if (st.need === 2) { algos = ['pareto']; chain = ['L1', 'L2']; why = '先在 L1 求出完整帕累托前沿，再由业务选择折中点；加权和会漏掉非支撑点（定理 1）。'; }
      else if (st.env === 1) { algos = ['dstar']; chain = ['L2']; why = '单车 + 边权变化：D* Lite 每次重规划仍最优，且只修复受影响区域。'; }
      else if (st.need === 0) { algos = ['astar']; chain = ['L2']; why = '单车静态最短路是多项式问题，A*（一致启发式）可证最优，µs 级完成。'; }
      else { algos = ['wastar']; chain = ['L2']; why = '允许 w 倍次优时，Weighted A* 扩展更少，代价有界 C ≤ wC*。'; }
      if (st.task === 1) { chain = ['L4', ...chain]; why += ' 持续任务流的单车场景，指派退化为排队顺序问题。'; }
    } else if (st.robots === 1) {
      if (st.task === 1) { algos = ['hungarian', 'rhcr']; chain = ['L4', 'L3', 'L2']; why = '任务先用匈牙利算法精确指派（全单模），再用 RHCR 滚动窗口持续消解冲突。'; }
      else if (st.need === 0) { algos = ['cbs']; chain = ['L3', 'L2']; why = '少量机器人且必须最优：CBS 给出 SOC 最优解（定理 9），本图 ≤ 12 台可在秒级完成。'; }
      else { algos = ['pp']; chain = ['L3', 'L2']; why = 'PP 只需 N 次时空 A*，毫秒级；不完备，但在中低密度下成功率高。'; }
      if (st.env === 1) { if (!algos.includes('rhcr')) algos.push('rhcr'); why += ' 环境变化时用滚动时域周期性重规划。'; }
      if (st.need === 2) why += ' 多目标时把 L1 的标量化目标写进低层代价。';
    } else {
      if (st.need === 0) { algos = ['hybrid', 'cbs']; chain = ['L6', 'L5', 'L3']; why = '大规模 MAPF 最优是 NP-hard（L6）：最优解不可得。可用 CBS 在小规模子问题上做离线基准，在线用学习 + PP 提高可解率。'; }
      else { algos = ['hybrid', 'pp']; chain = ['L5', 'L3', 'L2']; why = '高密度下 PP 成功率骤降；学到的拥堵价格把车流推离瓶颈，可解率显著提高，安全仍由 PP 保证（定理 15）。'; }
      if (st.task === 1) { algos.unshift('hungarian'); algos.push('rhcr'); chain = ['L4', ...chain.filter((x) => x !== 'L4')]; why += ' 持续任务流还需关注吞吐上界（Little 定律）与临界车队规模。'; }
    }
    algos = [...new Set(algos)];
    $('#guideOut').innerHTML = `<div class="label">推荐</div><div class="rec">${algos.map((a) => SPEC[a].name).join(' + ')}</div>
      <div class="chain">${chain.map((l) => `<span class="l" style="--lc:var(${LAYERS[l].color})">${l} ${LAYERS[l].name}</span>`).join('<span style="border:0;background:none">→</span>')}</div>
      <p>${why}</p><div class="controls">${algos.map((a) => `<a class="cta ghost" style="padding:4px 12px;font-size:12.5px" href="#${SPEC[a].sec}">${SPEC[a].name} →</a>`).join('')}</div>`;
    $$('#layerStack .layer').forEach((r) => r.classList.toggle('glow', chain.includes(r.dataset.l)));
  };
  out();
}

/* ================= ATLAS ================= */
function atlas() {
  $('#atlasGrid').innerHTML = SPECS.map((s) => `<a class="acard" data-l="${s.layer}" href="#${s.sec}" style="--lc:var(${LAYERS[s.layer].color})">
    <div class="top"><span class="nm">${s.name}</span><span class="ly">${s.layer} ${LAYERS[s.layer].name}</span></div>
    <div class="pb">${s.problem}</div>
    <div class="fx">${tx(s.core)}</div>
    <div class="meta"><span>${tx(s.time)}</span><span>${glev(s.gLevel)}${GLEVEL[s.gLevel]}</span></div></a>`).join('');
  buttons($('#atlasFilter'), ['全部', ...Object.entries(LAYERS).map(([k, l]) => `${k} ${l.name}`)], (i) => {
    const key = i === 0 ? null : Object.keys(LAYERS)[i - 1];
    $$('#atlasGrid .acard').forEach((c) => c.classList.toggle('dim', !!key && c.dataset.l !== key));
  });
}

/* ================= L1 帕累托 ================= */
function l1() {
  const P = D.pareto;
  let s = P.start, t = P.goal, res = null, clickGoal = false;
  const m = new MapView($('#mapL1'), {
    nodes: true, edgeOpacity: .8, pool: G.bigNodes,
    onClick: (v) => { if (v < 0) return; if (clickGoal) t = v; else s = v; clickGoal = !clickGoal; run(); },
    onHover: (v) => (v < 0 ? null : `节点 <b>${lab(v)}</b><br><span class="muted">点击设为${clickGoal ? '终点' : '起点'}</span>`),
  });
  const lamOf = () => Math.pow(10, +$('#l1Lam').value / 25 - 3);
  const pickW = () => { const lam = lamOf(); let b = 0; res.front.forEach((p, i) => { const F = p.f1 + lam * p.f2, B = res.front[b].f1 + lam * res.front[b].f2; if (F < B - 1e-9) b = i; }); return b; };
  const pickE = () => { const eps = +$('#l1Eps').value; let b = -1; res.front.forEach((p, i) => { if (p.f2 <= eps && (b < 0 || p.f1 < res.front[b].f1)) b = i; }); return b; };
  const ds = () => {
    if (!res || !res.front.length) return [];
    const F = res.front, iw = pickW(), ie = pickE(), lam = lamOf();
    const x0 = Math.min(...F.map((p) => p.f1)), x1 = Math.max(...F.map((p) => p.f1)), pad = Math.max(.05, (x1 - x0) * .25);
    const Fw = F[iw].f1 + lam * F[iw].f2; const iso = [];
    for (let k = 0; k <= 40; k++) { const x = x0 - pad + (x1 - x0 + 2 * pad) * k / 40; iso.push({ x, y: (Fw - x) / lam }); }
    return [
      { label: '前沿（阶梯）', data: F.slice().sort((a, b) => a.f1 - b.f1).map((p) => ({ x: p.f1, y: p.f2 })), color: '--neutral-ref', line: true, dash: true, r: 0, stepped: 'after' },
      { label: '支撑点', data: F.filter((p) => p.supported).map((p) => ({ x: p.f1, y: p.f2 })), color: '--series-1', r: 6 },
      { label: '非支撑点', data: F.filter((p) => !p.supported).map((p) => ({ x: p.f1, y: p.f2 })), color: '--series-1', hollow: true, r: 6 },
      { label: `等值线 f₁+λf₂`, data: iso, color: '--series-1', line: true, r: 0, bw: 1.5, dash: false },
      { label: '加权和选中', data: [{ x: F[iw].f1, y: F[iw].f2 }], color: '--series-1', r: 12, hollow: true, bw: 2.5 },
      ...(ie >= 0 ? [{ label: 'ε-约束选中', data: [{ x: F[ie].f1, y: F[ie].f2 }], color: '--series-2', r: 16, hollow: true, bw: 2, style: 'rectRounded' }] : []),
    ];
  };
  const chart = () => {
    const F = res && res.front.length ? res.front : [{ f1: 0, f2: 0 }];
    const x0 = Math.min(...F.map((p) => p.f1)), x1 = Math.max(...F.map((p) => p.f1)), pad = Math.max(.05, (x1 - x0) * .25);
    scatterChart('cL1', ds, { xTitle: 'f₁ 里程 (m)', yTitle: 'f₂ 转向次数', yMin: 0, yMax: Math.max(...F.map((p) => p.f2)) + 1,
      tooltip: (c) => `${c.dataset.label}: ${fmt(c.parsed.x, 2)} m, ${fmt(c.parsed.y, 0)} 次`,
      tweak: (b) => { b.scales.x.min = x0 - pad; b.scales.x.max = x1 + pad; b.animation = { duration: 200 }; } });
  };
  const update = () => {
    if (!res || !res.front.length) return;
    const ch = C('cL1'); const nd = ds();
    nd.forEach((d, i) => { if (ch.data.datasets[i]) ch.data.datasets[i].data = d.data; });
    if (ch.data.datasets.length !== nd.length) chart(); else ch.update();
    const lam = lamOf(), eps = +$('#l1Eps').value;
    $('#l1LamV').textContent = lam < .01 ? lam.toExponential(1) : fmt(lam, lam < 1 ? 3 : 1);
    $('#l1EpsV').textContent = eps;
    const F = res.front, iw = pickW(), ie = pickE();
    const Lp = m.layer('p');
    if (ie >= 0 && ie !== iw) m.line(Lp, F[ie].path, 'stroke:var(--series-2);stroke-width:.9;stroke-dasharray:1.6 1');
    m.line(Lp, F[iw].path, 'stroke:var(--series-1);stroke-width:.75;opacity:.9');
    F[iw].turns.forEach((v) => m.dot(Lp, v, .75, 'fill:var(--critical);stroke:var(--surface-1);stroke-width:.2'));
    m.marker(Lp, s, 's', 'S'); m.marker(Lp, t, 'g', 'G');
    const non = F.filter((p) => !p.supported);
    $('#l1Note').innerHTML = `λ = ${$('#l1LamV').textContent} m/次 时，加权和选中 <b>${fmt(F[iw].f1, 2)} m · ${F[iw].f2} 次转向</b>；` +
      (ie >= 0 ? `ε = ${eps} 时，ε-约束选中 <b>${fmt(F[ie].f1, 2)} m · ${F[ie].f2} 次</b>。` : `ε = ${eps} 时 ε-约束无可行解。`) +
      (non.length ? ` 前沿上有 <b>${non.length}</b> 个非支撑点（空心）：无论 λ 取多少，加权和都不会选中它们，只有 ε-约束能到达（定理 1）。` : ' 本对起终点的前沿全部是支撑点。') +
      ` 前沿两端：最短路需 ${F[0].f2} 次转向；多走 ${fmt(F[F.length - 1].f1 - F[0].f1, 2)} m 可降到 ${F[F.length - 1].f2} 次。`;
  };
  const run = () => {
    res = E.paretoFront(G, s, t);
    res.front.sort((a, b) => a.f1 - b.f1);
    $('#l1Stat').innerHTML = res.front.length ? `前沿 ${res.front.length} 个点 · 出队标签 ${res.popped} · ${fmt(res.ms, 1)} ms（浏览器）` : '<span style="color:var(--critical)">不可达：起终点不在同一强连通区域</span>';
    if (!res.front.length) { const Lp = m.layer('p'); m.marker(Lp, s, 's', 'S'); m.marker(Lp, t, 'g', 'G'); return; }
    $('#l1Eps').max = Math.max(...res.front.map((p) => p.f2)); $('#l1Eps').value = $('#l1Eps').max;
    m.fit(res.front.flatMap((p) => p.path), 8);
    chart(); update();
  };
  $('#l1Lam').oninput = update; $('#l1Eps').oninput = update;
  $('#l1Preset').onclick = () => { s = P.start; t = P.goal; run(); };
  $('#l1Rand').onclick = () => {
    const r = E.rng(Date.now() & 0xffff); let best = null;
    for (let k = 0; k < 120; k++) {
      const a = G.bigNodes[r.int(G.bigNodes.length)], b = G.bigNodes[r.int(G.bigNodes.length)]; if (a === b) continue;
      const f = E.paretoFront(G, a, b); if (!best || f.front.length > best[2]) best = [a, b, f.front.length];
      if (f.front.length >= 4 && f.front.some((p) => !p.supported)) break;
    }
    s = best[0]; t = best[1]; run();
  };
  run();
}

/* ================= P1 搜索实验台 ================= */
function p1() {
  const ex = D.single.example;
  const algos = [['BFS', 'bfs', 0], ['Dijkstra', 'best', 0], ['A*', 'best', 1], ['Weighted A*', 'best', 'w']];
  let s = ex.start, t = ex.goal, cur = 2, traces = [], tr = null, clickGoal = false, k = 0;
  const wv = () => +$('#p1W').value / 10;
  const m = new MapView($('#mapP1'), {
    nodes: false, edgeOpacity: .9,
    onClick: (v) => { if (v < 0) return; if (clickGoal) t = v; else s = v; clickGoal = !clickGoal; compute(true); },
    onHover: (v) => {
      if (v < 0 || !tr) return null;
      const closed = tr.expAt[v] >= 0 && tr.expAt[v] <= k, open = !closed && tr.openAt[v] >= 0 && tr.openAt[v] <= k;
      const g = E.gAt(tr, v, k), h = tr.mode === 'bfs' ? 0 : tr.w * G.h(v, t);
      return `<b>节点 ${lab(v)}</b> · ${closed ? 'CLOSED（第 ' + tr.expAt[v] + ' 步扩展）' : open ? 'OPEN' : '未发现'}<br>` +
        (g < Infinity ? `g = ${fmt(g, 2)}，${tr.mode === 'bfs' ? '' : `${tr.w === 1 ? 'h' : tr.w + '·h'} = ${fmt(h, 2)}，`}f = <b>${fmt(g + h, 2)}</b>` : '') +
        `<br><span class="muted">点击设为${clickGoal ? '终点' : '起点'}</span>`;
    },
  });
  // 预建节点图元
  const nodeG = m.layer('nodes'); const dots = [];
  for (let i = 0; i < G.n; i++) dots.push(m.dot(nodeG, i, .32, 'fill:var(--node);opacity:.55'));
  const theoryL = m.layer('theory'); m.root.insertBefore(theoryL, nodeG);
  let prevState = new Int8Array(G.n).fill(-1);
  const fChartData = () => tr.steps.map((x) => x.f);
  const renderState = (kk) => {
    k = Math.floor(kk); const n = tr.steps.length;
    const kc = Math.min(k, n - 1);
    for (let i = 0; i < G.n; i++) {
      const closed = tr.expAt[i] >= 0 && tr.expAt[i] <= kc, open = !closed && tr.openAt[i] >= 0 && tr.openAt[i] <= kc;
      const st = i === tr.steps[kc].v ? 3 : closed ? 2 : open ? 1 : 0;
      if (st === 2) { const c = seq(.25 + .75 * (1 - tr.expAt[i] / Math.max(1, n - 1))); dots[i].setAttribute('r', .62); dots[i].style.cssText = `fill:${c};opacity:1`; prevState[i] = 2; continue; }
      if (st === prevState[i]) continue; prevState[i] = st;
      if (st === 3) { dots[i].setAttribute('r', 1.1); dots[i].style.cssText = 'fill:var(--critical);stroke:var(--surface-1);stroke-width:.3'; }
      else if (st === 1) { dots[i].setAttribute('r', .75); dots[i].style.cssText = 'fill:var(--surface-1);stroke:var(--series-4);stroke-width:.35'; }
      else { dots[i].setAttribute('r', .32); dots[i].style.cssText = 'fill:var(--node);opacity:.55'; }
    }
    const Lp = m.layer('path');
    const done = kc >= n - 1 && tr.path.length;
    if (done) m.line(Lp, tr.path, 'stroke:var(--series-2);stroke-width:.8');
    else m.line(Lp, E.pathTo(tr, tr.steps[kc].v, kc), 'stroke:var(--series-2);stroke-width:.5;stroke-dasharray:1 .7;opacity:.85');
    m.marker(Lp, s, 's', 'S'); m.marker(Lp, t, 'g', 'G');
    // 侧栏
    const stp = tr.steps[kc], fmax = Math.max(...tr.steps.map((x) => x.f)) || 1;
    const isB = tr.mode === 'bfs';
    const hl = isB ? '' : tr.w === 1 ? 'h' : tr.w === 0 ? '' : `${tr.w}·h`;
    $('#p1FBar').innerHTML = isB ? `<div style="width:${stp.f / fmax * 100}%;background:var(--series-1)">depth ${stp.g}</div>` :
      `<div style="width:${stp.g / fmax * 100}%;background:var(--series-1)">g ${fmt(stp.g, 1)}</div>` + (tr.w > 0 ? `<div style="width:${stp.h / fmax * 100}%;background:var(--series-4)">${hl} ${fmt(stp.h, 1)}</div>` : '');
    kv($('#p1KV'), [
      ['步数', `${kc + 1} / ${n}`], ['节点', lab(stp.v)],
      [isB ? '深度' : 'g（已知代价）', fmt(stp.g, 2)], ...(isB || tr.w === 0 ? [] : [[hl + '（估计）', fmt(stp.h, 2)]]), ['f', `<b>${fmt(stp.f, 2)}</b>`],
      ['|OPEN|', stp.open], ['|CLOSED|', kc + 1],
      ...(done ? [['路径代价', fmt(tr.mode === 'bfs' ? tr.cost : tr.cost, 2) + ' m'], ['跳数', tr.hops]] : []),
    ]);
    table($('#p1Open'), ['节点', 'g', isB ? '' : 'h', 'f'], stp.top.map((x) => [lab(x.v), fmt(x.g, 1), isB ? '' : fmt(x.h, 1), `<b>${fmt(x.f, 1)}</b>`]), [1, 2, 3]);
    setCursor('cP1F', kc);
  };
  const fNote = () => {
    const f = tr.steps.map((x) => x.f); let dec = 0; for (let i = 1; i < f.length; i++) if (f[i] < f[i - 1] - 1e-9) dec++;
    const nm = algos[cur][0];
    $('#p1FNote').innerHTML = tr.mode === 'bfs' ? 'BFS 按层出队，深度单调。' :
      dec === 0 ? `${nm}：出队 f 单调不减（定理 4），首次出队即最优。` : `${nm}：f 序列出现 <b>${dec}</b> 次下降——${tr.w > 1 ? 'w·h 不再一致，' : ''}单调性被破坏，只保证 C ≤ wC*。`;
  };
  const sl = $('#p1Slider');
  const pl = player({ btn: $('#p1Play'), slider: sl, render: (v) => renderState(v), speed: () => +$('#p1Speed').value });
  const select = (i) => {
    cur = i; tr = traces[i]; prevState.fill(-1);
    sl.max = tr.steps.length - 1; sl.value = sl.max;
    lineChart('cP1F', () => tr.steps.map((_, j) => j + 1), () => [{ label: 'f', data: fChartData(), color: '--series-1', points: false }], { legend: false, anim: false, tweak: (b) => { b.scales.x.ticks = { maxTicksLimit: 5, maxRotation: 0 }; } });
    fNote(); renderState(+sl.max);
    $$('#p1Quad .q').forEach((q, j) => q.classList.toggle('on', j === i));
  };
  const drawTheory = () => {
    theoryL.innerHTML = '';
    if (!$('#p1Theory').checked) return;
    const d = E.dijkstraAll(G, s); const Cs = d[t]; if (Cs === Infinity) return;
    for (let v = 0; v < G.n; v++) {
      if (d[v] < Cs) m.dot(theoryL, v, 1.5, 'fill:var(--neutral-ref);opacity:.16');
      if (d[v] + G.h(v, t) < Cs) m.dot(theoryL, v, 1.5, 'fill:var(--series-1);opacity:.22');
    }
  };
  const quad = () => {
    $('#p1Quad').innerHTML = traces.map((tr2, i) => `<div class="q" data-i="${i}"><div class="t">${algos[i][0]}${i === 3 ? ` (w=${wv()})` : ''}<span>${tr2.expanded} 扩展 · ${!tr2.path.length ? '<b style="color:var(--critical)">不可达</b>' : (tr2.mode === 'bfs' ? tr2.hops + ' 跳 · ' : '') + fmt(tr2.mode === 'bfs' ? pathCost(tr2.path) : tr2.cost, 1) + ' m'}</span></div><svg></svg></div>`).join('');
    $$('#p1Quad .q').forEach((q, i) => {
      const mv = new MapView($('svg', q), { nodes: false, interactive: false, edgeOpacity: .7 });
      mv.fit([...traces[i].path, s, t, ...traces[2].steps.map((x) => x.v)], 10);
      const L = mv.layer('x'); const n = traces[i].steps.length;
      traces[i].steps.forEach((x, j) => mv.dot(L, x.v, .7, `fill:${seq(.25 + .75 * (1 - j / Math.max(1, n - 1)))}`));
      mv.line(L, traces[i].path, 'stroke:var(--series-2);stroke-width:.8');
      mv.dot(L, s, 1.2, 'fill:var(--text-primary)'); mv.dot(L, t, 1.2, 'fill:var(--series-3)');
      q.onclick = () => { $$('#p1Algos button')[i].click(); };
    });
  };
  const pathCost = (p) => { let c = 0; for (let i = 1; i < p.length; i++) c += G.cost[G.edge(p[i - 1], p[i])]; return c; };
  function compute(keep) {
    pl.stop();
    traces = algos.map(([, mode, w]) => E.traceSearch(G, s, t, mode, w === 'w' ? wv() : w));
    m.fit([...traces[1].steps.map((x) => x.v), s, t], 8);
    drawTheory(); quad(); select(keep ? cur : 2);
    if (!traces[1].path.length) $('#p1FNote').innerHTML = `<b style="color:var(--critical)">终点不可达</b>：起点（SCC ${G.comp[s]}）与终点（SCC ${G.comp[t]}）不在同一强连通分量，搜索耗尽了起点能到达的全部 ${traces[1].expanded} 个节点。`;
  }
  $('#p1W').oninput = () => { $('#p1WV').textContent = wv().toFixed(1); compute(true); };
  $('#p1Theory').onchange = drawTheory;
  $('#p1Far').onclick = () => { s = ex.start; t = ex.goal; compute(true); };
  $('#p1Rand').onclick = () => { // 随机挑一对 20–60 跳的起终点，让扩展形状清晰可见
    const r = E.rng(Date.now() & 0xffff);
    for (let k = 0; k < 200; k++) { s = G.bigNodes[r.int(G.bigNodes.length)]; const h = E.bfsHops(G, s); const c = G.bigNodes.filter((v) => h[v] >= 20 && h[v] <= 60); if (c.length) { t = c[r.int(c.length)]; break; } }
    compute(true);
  };
  $('#p1Step').onclick = () => { pl.stop(); sl.value = Math.min(+sl.max, Math.floor(+sl.value) + 1); renderState(+sl.value); };
  traces = algos.map(([, mode, w]) => E.traceSearch(G, s, t, mode, w === 'w' ? wv() : w));
  m.fit([...traces[1].steps.map((x) => x.v), s, t], 8);
  quad();
  buttons($('#p1Algos'), algos.map((a, i) => `${a[0]} <span class="muted">${['f=depth', 'f=g', 'f=g+h', 'f=g+w·h'][i]}</span>`), (i) => { pl.stop(); select(i); }, 2);

  // 批量实验（Rust）
  const S = D.single, sm = S.summary;
  barChart('cP1Exp', sm.map((r) => r.name), [{ label: '扩展节点', data: sm.map((r) => r.expanded), color: '--series-1' }], { yTitle: '节点数' });
  table($('#tP1'), ['算法', '扩展', 'µs/次', '代价/最优', '最坏', '精确最优 %'],
    sm.map((r) => [r.name, fmt(r.expanded, 0), fmt(r.us, 1), fmt(r.ratio_mean, 3), fmt(r.ratio_max, 3), fmt(r.optimal_pct, 0)]), [1, 2, 3, 4, 5]);
  const a = sm.find((r) => r.name === 'A*'), dj = sm.find((r) => r.name === 'Dijkstra');
  $('#p1Note').innerHTML = `A* 比 Dijkstra 少扩展 <b>${fmt(dj.expanded / a.expanded, 1)}×</b>，结果 100% 最优。wA* 实测最坏比值 ${fmt(sm[4].ratio_max, 3)}，远低于理论界。BFS 跳数最少但只有 ${fmt(sm[0].optimal_pct, 0)}% 的查询代价最优——单位时间模型与米制代价是两个不同的目标。生产用 <code>Searcher</code> 平均 <b>${fmt(S.fast_searcher_us, 1)} µs/次</b>。`;
}

/* ================= P2 D* Lite ================= */
function p2() {
  const ex = D.dynamic.example;
  let cost, ds, pos, traveled, blocked, events, lastD = [], lastA = [], timer = null;
  const t = ex.goal;
  const m = new MapView($('#mapP2'), {
    nodes: true, edgeOpacity: .9, edgeClick: true,
    onClick: (_v, e) => { if (e >= 0) block(e); },
    onHover: (_v, e) => (e >= 0 ? `通道 ${lab(G.src[e])} → ${lab(G.dst[e])}<br>代价 ${fmt(cost[e], 2)}<br><span class="muted">点击封闭${G.edge(G.dst[e], G.src[e]) != null ? '（双向）' : ''}</span>` : null),
    hoverEdges: true,
  });
  m.fit(ex.traveled.concat(ex.initial_path), 14);
  const liveChart = () => barChart('cP2Live', () => events.map((e, i) => (i === 0 ? '初始' : `#${i}`)), () => [
    { label: 'D* Lite', data: events.map((e) => e.d), color: '--series-1' }, { label: 'A* 从头', data: events.map((e) => e.a), color: '--series-2' }], { yTitle: '扩展' });
  const reset = () => {
    clearInterval(timer); timer = null; $('#p2Go').textContent = '▶ 行驶';
    cost = Float64Array.from(G.base); pos = ex.start; traveled = [pos]; blocked = [];
    ds = new E.DStarLite(G, pos, t, cost); lastD = ds.compute();
    const a = E.traceSearch(G, pos, t, 'best', 1, cost); lastA = a.steps.map((x) => x.v);
    events = [{ d: lastD.length, a: lastA.length }];
    liveChart(); draw();
  };
  const block = (e) => {
    if (pos === t) return;
    const es = [e]; const r = G.edge(G.dst[e], G.src[e]); if (r != null) es.push(r);
    const saved = es.map((x) => cost[x]);
    es.forEach((x) => (cost[x] = Infinity)); ds.changed(es);
    const exp = ds.compute();
    if (ds.g[pos] === Infinity) { // 不可达：撤销
      es.forEach((x, i) => (cost[x] = saved[i])); ds.changed(es); ds.compute();
      $('#p2Stat').innerHTML = '<span style="color:var(--critical)">封闭后终点不可达，已撤销</span>'; return;
    }
    blocked.push(...es); lastD = exp;
    const a = E.traceSearch(G, pos, t, 'best', 1, cost); lastA = a.steps.map((x) => x.v);
    events.push({ d: exp.length, a: lastA.length });
    $('#p2Stat').textContent = '';
    const ch = C('cP2Live'); ch.data.labels = events.map((_, i) => (i === 0 ? '初始' : `#${i}`)); ch.data.datasets[0].data = events.map((x) => x.d); ch.data.datasets[1].data = events.map((x) => x.a); ch.update();
    draw();
  };
  const draw = () => {
    const L = m.layer('dyn');
    lastA.forEach((v) => m.dot(L, v, .95, 'fill:none;stroke:var(--series-2);stroke-width:.25;opacity:.8'));
    lastD.forEach((v) => m.dot(L, v, .62, 'fill:var(--series-1)'));
    const p = ds.path();
    if (p) m.line(L, p, 'stroke:var(--series-3);stroke-width:.75');
    if (traveled.length > 1) m.line(L, traveled, 'stroke:var(--text-primary);stroke-width:.45;opacity:.6');
    for (const e of blocked) {
      m.seg(L, e, 'stroke:var(--critical);stroke-width:.9');
      const x = (m.X(G.src[e]) + m.X(G.dst[e])) / 2, y = (m.Y(G.src[e]) + m.Y(G.dst[e])) / 2;
      el('text', { x, y: y + .9, 'text-anchor': 'middle', style: 'fill:var(--critical);font-size:2.6px;font-weight:800' }, L).textContent = '✕';
    }
    m.marker(L, t, 'g', 'G');
    el('circle', { cx: m.X(pos), cy: m.Y(pos), r: 1.5, style: 'fill:var(--text-primary);stroke:var(--surface-1);stroke-width:.4' }, L);
    const re = events.slice(1); const sd = re.reduce((s, e) => s + e.d, 0), sa = re.reduce((s, e) => s + e.a, 0);
    kv($('#p2KV'), [
      ['重规划事件', re.length], ['本次 D* Lite 扩展', events[events.length - 1].d], ['本次 A* 从头扩展', events[events.length - 1].a],
      ['累计节省', re.length ? `${fmt(sa / Math.max(1, sd), 1)}×` : '–'], ['剩余代价 g(s)', fmt(ds.g[pos], 1) + ' m'], ['k_m（启发式偏移）', fmt(ds.km, 1)],
    ]);
  };
  const step = () => {
    const p = ds.path(); if (!p || p.length < 2) { clearInterval(timer); timer = null; $('#p2Go').textContent = '▶ 行驶'; return; }
    pos = p[1]; ds.move(pos); traveled.push(pos); lastD = []; lastA = []; draw();
    if (pos === t) { clearInterval(timer); timer = null; $('#p2Go').textContent = '▶ 行驶'; }
  };
  $('#p2Go').onclick = () => { if (timer) { clearInterval(timer); timer = null; $('#p2Go').textContent = '▶ 行驶'; } else { if (pos === t) reset(); timer = setInterval(step, 320); $('#p2Go').textContent = '❚❚ 暂停'; } };
  $('#p2Block').onclick = () => { const p = ds.path(); if (p && p.length > 3) block(G.edge(p[2], p[3])); };
  $('#p2Reset').onclick = reset;
  reset();

  // 批量（Rust）
  const ev = D.dynamic.events;
  const ks = [...new Set(ev.map((e) => e.k))].sort((a, b) => a - b);
  const avg = (k, f) => { const r = ev.filter((e) => e.k === k); return r.reduce((s, e) => s + e[f], 0) / r.length; };
  barChart('cP2', ks.map((k) => (k === 0 ? '初始规划' : `第 ${k} 次`)), [
    { label: 'D* Lite（增量）', data: ks.map((k) => avg(k, 'dstar')), color: '--series-1' },
    { label: 'A*（从头）', data: ks.map((k) => avg(k, 'astar')), color: '--series-2' },
  ], { yTitle: '扩展节点' });
  const re = ev.filter((e) => e.k > 0);
  const sd = re.reduce((s, e) => s + e.dstar, 0), sa = re.reduce((s, e) => s + e.astar, 0);
  $('#p2Summary').innerHTML = `<div class="tiles" style="margin:0 0 10px"><div class="tile good"><div class="v">${fmt(sa / sd, 1)}×</div><div class="l">重规划扩展减少</div></div>
    <div class="tile"><div class="v">${re.length}</div><div class="l">重规划事件</div></div></div>
    <p>初始规划两者相当（D* Lite 从终点反向）。之后每次封路，D* Lite 平均扩展 <b>${fmt(sd / re.length, 1)}</b> 个节点，A* 从头需要 <b>${fmt(sa / re.length, 1)}</b> 个。变化离机器人越近、剩余路径越短，增量修复收益越大。</p>`;
}

/* ================= P3 MAPF ================= */
function p3() {
  let inst = null, R = {}, curKey = 'cbs', sol = null, ctSel = -1, lb = 0;
  const m = new MapView($('#mapP3'), { nodes: true, edgeOpacity: .85 });
  m.fit(G.bigNodes, 4);
  const sl = $('#p3Slider');
  const names = { independent: '独立规划（下界，忽略冲突）', pp: '优先级规划 PP', cbs: 'CBS' };
  let agents = [], goalsL, pathsL, confL;
  const setup = () => {
    goalsL = m.layer('goals'); pathsL = m.layer('paths'); confL = m.layer('conf'); const AL = m.layer('agents');
    agents = inst.starts.map((_, i) => {
      const g = el('g', { class: 'agent' }, AL);
      el('circle', { r: 1.7, style: 'stroke:var(--surface-1);stroke-width:.4' }, g);
      el('text', { y: .7, 'text-anchor': 'middle', style: 'fill:#fff;font-size:1.9px;font-weight:700;pointer-events:none' }, g).textContent = i;
      return g;
    });
    inst.goals.forEach((v, i) => {
      el('rect', { x: m.X(v) - 1.1, y: m.Y(v) - 1.1, width: 2.2, height: 2.2, rx: .4, style: 'fill:var(--surface-1);stroke:var(--series-1);stroke-width:.3' }, goalsL);
      el('text', { x: m.X(v), y: m.Y(v) + .55, 'text-anchor': 'middle', style: 'fill:var(--text-secondary);font-size:1.4px;font-weight:600' }, goalsL).textContent = i;
    });
  };
  const curPaths = () => (curKey === 'cbs' && ctSel >= 0 ? R.cbs.tree[ctSel].paths : sol.paths);
  const render = (tt) => {
    const P = curPaths(); if (!P) return;
    const t0 = Math.floor(tt), f = tt - t0;
    const n = inst.starts.length;
    const occ = new Map();
    for (let i = 0; i < n; i++) {
      const p = P[i] && P[i].length ? P[i] : [inst.starts[i]];
      const a = E.posAt(p, t0), b = E.posAt(p, t0 + 1);
      const x = m.X(a) + (m.X(b) - m.X(a)) * f, y = m.Y(a) + (m.Y(b) - m.Y(a)) * f;
      agents[i].setAttribute('transform', `translate(${x.toFixed(2)},${y.toFixed(2)})`);
      const done = t0 >= p.length - 1;
      agents[i].firstChild.style.fill = !P[i] ? 'var(--neutral-ref)' : done ? 'var(--series-3)' : 'var(--series-1)';
      const v = f < .5 ? a : b; occ.set(v, (occ.get(v) || 0) + 1);
    }
    confL.innerHTML = '';
    for (const [v, c] of occ) if (c > 1) el('circle', { cx: m.X(v), cy: m.Y(v), r: 2.4, style: 'fill:none;stroke:var(--critical);stroke-width:.5' }, confL);
    const T = Math.max(...P.map((p) => (p ? p.length : 1)));
    $('#p3Info').innerHTML = `t = ${t0} / ${T - 1}`;
  };
  const drawPaths = () => {
    pathsL.innerHTML = ''; const P = curPaths(); if (!P) return;
    P.forEach((p) => { if (p) m.line(pathsL, p, 'stroke:var(--series-1);stroke-width:.4;opacity:.28'); });
    if (curKey === 'cbs' && ctSel >= 0) {
      const c = R.cbs.tree[ctSel].conflict;
      if (c) { const v = c.type === 'v' ? c.v : c.u; el('circle', { cx: m.X(v), cy: m.Y(v), r: 3.2, class: 'pulse', style: 'fill:none;stroke:var(--critical);stroke-width:.5' }, pathsL); }
    }
  };
  const pl = player({ btn: $('#p3Play'), slider: sl, render, speed: 4 });
  const show = (key) => {
    pl.stop(); curKey = key; sol = R[key]; ctSel = key === 'cbs' && R.cbs.solId >= 0 ? R.cbs.solId : (key === 'cbs' ? 0 : -1);
    const P = curPaths() || [];
    sl.max = Math.max(1, ...P.map((p) => (p ? p.length : 1))); sl.value = 0;
    drawPaths(); render(0); side(); if (key === 'cbs') tree(); $('#p3TreeWrap').style.display = key === 'cbs' ? '' : 'none';
    $$('#p3Res tbody tr').forEach((r) => r.classList.toggle('hi', r.dataset.k === key));
  };
  const side = () => {
    const box = $('#p3Side');
    if (curKey === 'independent') {
      const cs = R.independent.conflicts;
      box.innerHTML = `<div class="label">冲突（共 ${cs.length} 处）</div><p class="muted">各车只顾自己最短：SOC = 下界 ${lb}，但路径互相冲突。点击跳到冲突时刻。</p>` +
        `<div class="table-wrap"><table><thead><tr><th>类型</th><th>车</th><th>位置</th><th class="num">t</th></tr></thead><tbody>${cs.slice(0, 14).map((c, i) => `<tr data-i="${i}" style="cursor:pointer"><td>${c.type === 'v' ? '顶点' : '对穿'}</td><td>${c.a} × ${c.b}</td><td>${lab(c.type === 'v' ? c.v : c.u)}</td><td class="num">${c.t}</td></tr>`).join('')}</tbody></table></div>`;
      $$('tbody tr', box).forEach((r) => r.onclick = () => { const c = cs[+r.dataset.i]; sl.value = c.t; render(c.t); });
    } else if (curKey === 'pp') {
      const r = R.pp;
      box.innerHTML = `<div class="label">优先级顺序与逐车规划</div><p class="muted">按顺序逐车做时空 A*，已规划路径写入预约表；后来者只能绕开。</p>
        <div class="table-wrap"><table><thead><tr><th>优先级</th><th>车</th><th class="num">时长</th><th class="num">扩展</th><th></th></tr></thead><tbody>${r.log.map((x, i) => `<tr><td>${i + 1}</td><td>${x.agent}</td><td class="num">${x.len ?? '–'}</td><td class="num">${x.exp}</td><td>${x.ok ? '✓' : '<b style="color:var(--critical)">✗ 无解</b>'}</td></tr>`).join('')}</tbody></table></div>` +
        (r.success ? '' : `<p style="color:var(--critical)">车 ${r.failAgent} 在已有预约下找不到路径：PP 不完备（命题 8）。</p>`);
    } else {
      const r = R.cbs, N = ctSel >= 0 ? r.tree[ctSel] : null;
      const con = N && N.added ? (N.added.type === 'v' ? `车 ${N.added.a} ∉ (${lab(N.added.v)}, t=${N.added.t})` : `车 ${N.added.a} ∉ (${lab(N.added.u)}→${lab(N.added.v)}, t=${N.added.t})`) : '根节点（无约束）';
      kv(box, [['CT 节点（生成）', r.tree.length], ['CT 节点（展开）', r.hl], ['根节点 SOC', r.tree[0]?.cost ?? '–'], ['最优 SOC', r.soc ?? '–'], ['低层扩展', r.ll], ['结果', r.success ? '✓ 最优' : '✗ ' + r.note],
        ['—— 选中节点 #' + (N ? N.id : '–'), ''], ['深度', N ? N.depth : '–'], ['SOC', N ? fmt(N.cost, 0) : '–'], ['剩余冲突', N ? N.nconf : '–'], ['新增约束', con],
        ['下一冲突', N && N.conflict ? `${N.conflict.type === 'v' ? '顶点' : '对穿'} 车${N.conflict.a}×车${N.conflict.b} @ t=${N.conflict.t}` : (N ? '无（解）' : '–')]]);
      box.className = 'kv';
    }
    if (curKey !== 'cbs') box.className = '';
  };
  const tree = () => {
    const T = R.cbs.tree, svg = $('#p3Tree'); svg.innerHTML = '';
    if (!T.length) return;
    const keep = new Set(); for (let i = 0; i < Math.min(T.length, 90); i++) keep.add(i);
    for (let x = R.cbs.solId; x >= 0; x = T[x].parent) keep.add(x);
    const kids = new Map(); for (const i of keep) { const p = T[i].parent; if (p >= 0 && keep.has(p)) { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(i); } }
    let leaf = 0; const pos = new Map();
    const lay = (i) => { const ks = kids.get(i) || []; if (!ks.length) { pos.set(i, leaf++); return pos.get(i); } const xs = ks.map(lay); pos.set(i, (Math.min(...xs) + Math.max(...xs)) / 2); return pos.get(i); };
    lay(0);
    const dx = 46, dy = 54, W = Math.max(600, (leaf + 1) * dx), H = (Math.max(...[...keep].map((i) => T[i].depth)) + 1) * dy + 20;
    svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const X = (i) => 30 + pos.get(i) * dx, Y = (i) => 22 + T[i].depth * dy;
    const solSet = new Set(); for (let x = R.cbs.solId; x >= 0; x = T[x].parent) solSet.add(x);
    for (const i of keep) { const p = T[i].parent; if (p >= 0 && keep.has(p)) {
      el('path', { d: `M${X(p)} ${Y(p) + 10}C${X(p)} ${Y(p) + 30} ${X(i)} ${Y(i) - 30} ${X(i)} ${Y(i) - 10}`, style: `fill:none;stroke:${solSet.has(i) ? 'var(--series-3)' : 'var(--edge)'};stroke-width:${solSet.has(i) ? 2 : 1}` }, svg);
      const a = T[i].added; if (a) el('text', { x: (X(p) + X(i)) / 2 + 3, y: (Y(p) + Y(i)) / 2 + 3, style: 'fill:var(--text-muted);font-size:9px' }, svg).textContent = `a${a.a}`;
    } }
    for (const i of keep) {
      const N = T[i]; const g = el('g', { class: 'ctn', transform: `translate(${X(i)},${Y(i)})` }, svg);
      const fill = N.dead ? 'color-mix(in srgb, var(--critical) 18%, var(--surface-1))' : N.solution ? 'var(--series-3)' : N.expanded ? 'var(--surface-2)' : 'var(--surface-1)';
      el('rect', { x: -19, y: -10, width: 38, height: 20, rx: 6, style: `fill:${fill};stroke:${i === ctSel ? 'var(--text-primary)' : solSet.has(i) ? 'var(--series-3)' : 'var(--border)'};stroke-width:${i === ctSel ? 2 : 1};${N.expanded || N.dead ? '' : 'stroke-dasharray:3 2'}` }, g);
      el('text', { y: 4, 'text-anchor': 'middle', style: `fill:${N.solution ? '#fff' : 'var(--text-primary)'};font-size:11px;font-weight:650;font-variant-numeric:tabular-nums` }, g).textContent = N.dead ? '✗' : N.cost;
      g.addEventListener('click', () => { if (N.dead) return; ctSel = i; pl.stop(); const P = curPaths(); sl.max = Math.max(1, ...P.map((p) => p.length)); const ct = N.conflict ? N.conflict.t : 0; sl.value = ct; drawPaths(); render(ct); side(); tree(); });
      g.appendChild(Object.assign(document.createElementNS(NS, 'title'), { textContent: `#${N.id} SOC=${N.cost} 冲突=${N.nconf}` }));
    }
  };
  const results = () => {
    const rows = [['independent', R.independent], ['pp', R.pp], ['cbs', R.cbs]].map(([k, r]) => [names[k],
      k === 'independent' ? `${r.conflicts.length} 处冲突` : r.success ? '✓ 无冲突' : `✗ ${r.note || '失败'}`,
      r.soc ?? '–', r.soc ? fmt(r.soc / lb, 3) : '–', r.makespan ?? '–', r.ll, r.hl || '–', fmt(r.ms, 1)]);
    table($('#p3Res'), [`方法（${inst.starts.length} 台，下界 LB = ${lb}）`, '结果', 'SOC', 'SOC/LB', 'makespan', '低层扩展', '高层节点', 'ms'], rows, [2, 3, 4, 5, 6, 7], (k) => `data-k="${['independent', 'pp', 'cbs'][k]}" style="cursor:pointer"`);
    $$('#p3Res tbody tr').forEach((r) => r.onclick = () => { const i = ['independent', 'pp', 'cbs'].indexOf(r.dataset.k); $$('#p3Algos button')[i].click(); });
  };
  const solve = async (I) => {
    pl.stop(); inst = I; lb = E.lowerBound(G, inst);
    $('#p3Res').innerHTML = '<p class="muted" style="padding:10px 14px">求解中…（CBS 限时 2.5 s）</p>';
    await sleep(30);
    R.independent = E.independent(G, inst, 256);
    R.pp = E.prioritized(G, inst, [...Array(inst.starts.length).keys()]);
    R.cbs = E.cbs(G, inst, 256, 3000, 40000);
    setup(); results();
    buttons($('#p3Algos'), ['独立规划', '优先级规划 PP', 'CBS'], (i) => show(['independent', 'pp', 'cbs'][i]), R.cbs.success ? 2 : 1);
  };
  $('#p3N').oninput = () => ($('#p3NV').textContent = $('#p3N').value);
  $('#p3Run').onclick = () => solve(E.randomInstance(G, +$('#p3N').value, +$('#p3Seed').value));
  $('#p3Ex').onclick = () => solve({ starts: D.mapf.example.starts, goals: D.mapf.example.goals });
  solve(E.randomInstance(G, 8, 5));

  // 批量（Rust）
  const M = D.mapf; const ns = M.sweep.map((x) => x.n);
  const get = (algo, f) => M.sweep.map((x) => { const r = x.rows.find((y) => y.algo === algo); return r[f] == null ? null : r[f]; });
  const A = [['Reservation', '预约', '--series-1'], ['Reservation+Detour', '预约+绕行', '--series-2'], ['PP', 'PP', '--series-3'], ['CBS', 'CBS', '--series-4']];
  lineChart('cP3Succ', ns, [{ label: '独立规划恰好无冲突', data: get('Independent', 'success').map((x) => x * 100), color: '--neutral-ref', dash: true },
    ...A.map(([k, l, c]) => ({ label: l, data: get(k, 'success').map((x) => x * 100), color: c }))], { yTitle: '%', xTitle: '机器人数', yMin: 0, yMax: 100 });
  lineChart('cP3Soc', ns, A.map(([k, l, c]) => ({ label: l, data: get(k, 'soc_ratio'), color: c })), { yTitle: 'SOC / LB', xTitle: '机器人数' });
  lineChart('cP3Ms', ns, A.map(([k, l, c]) => ({ label: l, data: get(k, 'ms').map((x) => Math.max(x, 0.001)), color: c })), { yTitle: 'ms', xTitle: '机器人数', log: true });
  barChart('cP3Conf', ns, [{ label: '冲突数', data: get('Independent', 'conflicts'), color: '--neutral-ref' }], { yTitle: '冲突数', xTitle: '机器人数' });
  const rows = []; M.sweep.forEach((x) => x.rows.forEach((r) => rows.push([x.n, r.algo, fmt(r.success * 100, 0) + '%', fmt(r.soc_ratio, 3), fmt(r.makespan, 1), fmt(r.ms, 2)])));
  table($('#tP3'), ['N', '算法', '成功率', 'SOC/LB', 'makespan', 'ms'], rows, [0, 2, 3, 4, 5]);
}

/* ================= P4 Lifelong ================= */
function p4() {
  const Lf = D.lifelong, F = Lf.frames, n = F[0].length;
  const m = new MapView($('#mapP4'), { nodes: false, edgeOpacity: .8 });
  m.fit(G.bigNodes, 4);
  // 每帧累计的边通行次数
  const cum = [new Uint16Array(G.m)];
  for (let k = 1; k < F.length; k++) {
    const c = cum[k - 1].slice();
    for (let i = 0; i < n; i++) { const a = F[k - 1][i], b = F[k][i]; if (a !== b) { const e = G.edge(a, b); if (e != null) c[e]++; } }
    cum.push(c);
  }
  const maxC = Math.max(...cum[cum.length - 1]);
  const heat = m.layer('heat'), trail = m.layer('trail'), AL = m.layer('agents');
  const dots = [], trails = [];
  for (let i = 0; i < n; i++) {
    trails.push(el('path', { style: 'fill:none;stroke:var(--series-3);stroke-width:.6;opacity:.35;stroke-linecap:round;stroke-linejoin:round' }, trail));
    dots.push(el('circle', { r: 1.1, style: 'fill:var(--series-3);stroke:var(--surface-1);stroke-width:.3' }, AL));
  }
  const pos = (i, t) => { const k = Math.floor(t), a = F[k][i], b = F[Math.min(F.length - 1, k + 1)][i], f = t - k; return [m.X(a) + (m.X(b) - m.X(a)) * f, m.Y(a) + (m.Y(b) - m.Y(a)) * f]; };
  const curve = Lf.curves.find((c) => c.algo.startsWith('RHCR'));
  let lastK = -1;
  const render = (t) => {
    const k = Math.floor(t);
    let moving = 0;
    for (let i = 0; i < n; i++) {
      const [x, y] = pos(i, t); dots[i].setAttribute('cx', x.toFixed(2)); dots[i].setAttribute('cy', y.toFixed(2));
      const mv = F[k][i] !== F[Math.min(F.length - 1, k + 1)][i]; if (mv) moving++;
      dots[i].style.fill = mv ? 'var(--series-3)' : 'var(--series-4)';
      if ($('#p4Trail').checked) { let d = ''; for (let j = 8; j >= 0; j--) { const [px, py] = pos(i, Math.max(0, t - j * .5)); d += `${d ? 'L' : 'M'}${px.toFixed(2)} ${py.toFixed(2)}`; } trails[i].setAttribute('d', d); }
      else trails[i].setAttribute('d', '');
    }
    if (k !== lastK) {
      lastK = k; heat.innerHTML = '';
      if ($('#p4Heat').checked) { const c = cum[k]; for (let e = 0; e < G.m; e++) if (c[e]) m.seg(heat, e, `stroke:${seq(.15 + .85 * c[e] / maxC)};stroke-width:${(.3 + 1.1 * c[e] / maxC).toFixed(2)};opacity:.9`); }
      setCursor('cP4Cum', k);
      const done = curve.cumulative[k] ?? 0;
      kv($('#p4KV'), [['时间步 t', k], ['已完成任务', done], ['平均吞吐', fmt(done / Math.max(1, k), 3) + ' /步'], ['移动中', `${moving} 台`], ['等待中', `${n - moving} 台`]]);
    }
  };
  const sl = $('#p4Slider'); sl.max = F.length - 1;
  player({ btn: $('#p4Play'), slider: sl, render, speed: 5 });
  $('#p4Heat').onchange = () => { lastK = -1; render(+sl.value); };
  $('#p4Trail').onchange = () => render(+sl.value);
  const steps = F.map((_, i) => i);
  const colorOf = { 'Reservation': '--series-1', 'Reservation+Detour': '--series-2', 'RHCR (w=10,h=5)': '--series-3' };
  lineChart('cP4Cum', steps, Lf.curves.map((c) => ({ label: c.algo.replace(' (w=10,h=5)', '') + (c.deadlock != null ? `（t=${c.deadlock} 死锁）` : ''), data: c.cumulative.slice(0, F.length), color: colorOf[c.algo], points: false })), { yTitle: '完成任务', anim: false, tweak: (b) => { b.plugins.legend.labels.font = { size: 10.5 }; b.scales.x.ticks = { maxTicksLimit: 5, maxRotation: 0 }; } });
  render(0);

  const ns = Lf.rows.map((r) => r.n);
  const Pp = [['Reservation', '预约', '--series-1'], ['Reservation+Detour', '预约+绕行', '--series-2'], ['RHCR (w=10,h=5)', 'RHCR (w=10, h=5)', '--series-3']];
  lineChart('cP4Th', ns, Pp.map(([k, l, c]) => ({ label: l, data: Lf.rows.map((r) => r[k].throughput), color: c })), { yTitle: '任务/步', xTitle: '机器人数', yMin: 0 });
  const best = rhcrBest(); const dl = Lf.rows.reduce((s, r) => s + r['Reservation'].deadlocks, 0);
  $('#p4Summary').innerHTML = `<h4>观察</h4><p>纯预约策略在 ${Lf.rows.length * 3} 次运行中有 <b>${dl}</b> 次永久死锁：双向通道里迎面相遇的两车都在等对方。“等待 3 步后绕行”能缓解，但高密度下依然死锁。</p><p>RHCR 全程 0 碰撞、0 死锁，吞吐在 <b>${best.n} 台时达到峰值 ${fmt(best.v, 2)} 任务/步</b>，之后急剧下降：窗口内 PP 频繁失败，触发“全体等待”兜底，系统进入拥堵崩溃区。吞吐存在一个由拓扑瓶颈决定的<b>最优车队规模</b>（见 L6 排队论）。</p>`;
}

/* ================= P5 指派 ================= */
function buildAssign(N, seed) {
  const r = E.rng(seed); const pick = r.sample(G.bigNodes, 2 * N);
  const robots = pick.slice(0, N), tasks = pick.slice(N);
  const a = robots.map((v) => { const d = E.dijkstraAll(G, v); return tasks.map((t) => +d[t].toFixed(2)); });
  return { robots, tasks, a };
}
function p5() {
  let I = null, H = null, Gr = null, SA = null, show = 0, saTimer = null;
  const m = new MapView($('#mapP5'), { nodes: false, edgeOpacity: .8 });
  m.fit(G.bigNodes, 4);
  const canvas = $('#p5Mat');
  const methods = () => [['匈牙利（最优）', H.assign], ['贪心', Gr.assign], ['模拟退火', SA.assign]];
  const drawMap = () => {
    const L = m.layer('a'); const asg = methods()[show][1];
    I.robots.forEach((r, i) => {
      const t = I.tasks[asg[i]], opt = H.assign[i] === asg[i];
      el('line', { x1: m.X(r), y1: m.Y(r), x2: m.X(t), y2: m.Y(t), style: `stroke:${opt ? 'var(--text-secondary)' : 'var(--critical)'};stroke-width:${opt ? .35 : .55};${opt ? '' : 'stroke-dasharray:1.2 .8'}` }, L);
    });
    I.robots.forEach((r) => m.dot(L, r, 1.1, 'fill:var(--series-1);stroke:var(--surface-1);stroke-width:.3'));
    I.tasks.forEach((t) => el('rect', { x: m.X(t) - 1, y: m.Y(t) - 1, width: 2, height: 2, rx: .3, style: 'fill:var(--series-2);stroke:var(--surface-1);stroke-width:.3' }, L));
  };
  const drawMat = () => {
    const N = I.a.length, dpr = devicePixelRatio || 1;
    const W = Math.min(420, canvas.parentElement.clientWidth - 16), cell = Math.max(3, Math.floor(W / N)), S = cell * N;
    canvas.width = S * dpr; canvas.height = S * dpr; canvas.style.width = S + 'px'; canvas.style.height = S + 'px';
    const ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr);
    const mx = Math.max(...I.a.flat()), c0 = cssv('--seq-0'), c1 = cssv('--seq-1');
    const hx = (h) => { h = h.replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
    const A0 = hx(c0), A1 = hx(c1);
    const asg = methods()[show][1];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const tt = I.a[i][j] / mx; ctx.fillStyle = `rgb(${A0.map((x, k) => Math.round(x + (A1[k] - x) * tt)).join(',')})`;
      ctx.fillRect(j * cell, i * cell, cell - (cell > 6 ? 1 : 0), cell - (cell > 6 ? 1 : 0));
      if (Math.abs(H.u[i] + H.v[j] - I.a[i][j]) < 1e-6 && cell >= 8) { ctx.fillStyle = cssv('--series-3'); ctx.beginPath(); ctx.arc(j * cell + cell / 2, i * cell + cell / 2, Math.max(1.5, cell / 7), 0, 7); ctx.fill(); }
    }
    ctx.lineWidth = Math.max(1.5, cell / 10);
    for (let i = 0; i < N; i++) { const j = asg[i]; ctx.strokeStyle = H.assign[i] === j ? cssv('--text-primary') : cssv('--critical'); ctx.strokeRect(j * cell + 1, i * cell + 1, cell - 3, cell - 3); }
    canvas.onmousemove = (e) => {
      const rc = canvas.getBoundingClientRect(); const j = Math.floor((e.clientX - rc.left) / cell), i = Math.floor((e.clientY - rc.top) / cell);
      if (i < 0 || j < 0 || i >= N || j >= N) return tip.hide();
      const red = I.a[i][j] - H.u[i] - H.v[j];
      tip.show(`机器人 ${i} → 任务 ${j}<br>c<sub>ij</sub> = <b>${fmt(I.a[i][j], 2)}</b> m<br>u<sub>i</sub> = ${fmt(H.u[i], 2)}，v<sub>j</sub> = ${fmt(H.v[j], 2)}<br>约化代价 c − u − v = <b>${fmt(red, 2)}</b> ${Math.abs(red) < 1e-6 ? '（紧边）' : ''}${H.assign[i] === j ? '<br>✓ 最优指派' : ''}`, e.clientX, e.clientY);
    };
    canvas.onmouseleave = () => tip.hide();
  };
  const saCharts = (upto) => {
    const c = SA.curve.filter((x) => upto == null || x[0] <= upto);
    lineChart('cP5SA', () => c.map((x) => x[0]), () => [
      { label: 'SA 当前解', data: c.map((x) => x[1]), color: '--series-2', points: false },
      { label: 'SA 历史最优', data: c.map((x) => x[2]), color: '--series-1', points: false },
      { label: '最优（匈牙利）', data: c.map(() => H.cost), color: '--series-3', dash: true, points: false },
      { label: '贪心', data: c.map(() => Gr.cost), color: '--neutral-ref', dash: true, points: false },
    ], { yTitle: '总代价 (m)', xTitle: '迭代', anim: false, tweak: (b) => { b.scales.x.ticks = { maxTicksLimit: 6, maxRotation: 0 }; } });
    lineChart('cP5T', () => c.map((x) => x[0]), () => [{ label: '温度 T', data: c.map((x) => x[3]), color: '--series-4', points: false }], { yTitle: '温度 T（对数）', xTitle: '迭代', log: true, anim: false, legend: false, tweak: (b) => { b.scales.x.ticks = { maxTicksLimit: 6, maxRotation: 0 }; } });
  };
  const run = () => {
    clearInterval(saTimer);
    const N = +$('#p5N').value; I = buildAssign(N, +$('#p5Seed').value);
    let t0 = performance.now(); H = E.hungarian(I.a); const th = performance.now() - t0;
    t0 = performance.now(); Gr = E.greedyAssign(I.a); const tg = performance.now() - t0;
    t0 = performance.now(); SA = E.anneal(I.a, +$('#p5Iter').value * N, +$('#p5Seed').value); const ts = performance.now() - t0;
    const dual = H.u.reduce((x, y) => x + y, 0) + H.v.reduce((x, y) => x + y, 0);
    $('#p5Tiles').innerHTML = [
      [fmt(H.cost, 1), '最优代价（匈牙利）', 'good'], [fmt(dual, 1), '对偶值 Σu+Σv（= 证书）'], [`+${fmt((Gr.cost / H.cost - 1) * 100, 1)}%`, '贪心差距'],
      [`+${fmt((SA.cost / H.cost - 1) * 100, 2)}%`, `SA 差距（接受率 ${fmt(SA.acceptRate * 100, 0)}%）`], [`${fmt(th, 2)} ms`, '匈牙利耗时'], [`${fmt(ts, 1)} ms`, 'SA 耗时'],
    ].map(([v, l, c]) => `<div class="tile ${c || ''}"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');
    buttons($('#p5Show'), ['匈牙利（最优）', `贪心 +${fmt((Gr.cost / H.cost - 1) * 100, 1)}%`, `SA +${fmt((SA.cost / H.cost - 1) * 100, 2)}%`], (i) => { show = i; drawMap(); drawMat(); }, show);
    saCharts();
  };
  $('#p5N').oninput = () => ($('#p5NV').textContent = $('#p5N').value);
  $('#p5Run').onclick = run;
  $('#p5SA').onclick = () => {
    clearInterval(saTimer); const end = SA.curve[SA.curve.length - 1][0]; let k = 0;
    saTimer = setInterval(() => { k += end / 60; saCharts(Math.min(k, end)); if (k >= end) clearInterval(saTimer); }, 50);
  };
  themeHooks.push(() => I && drawMat());
  addEventListener('resize', () => I && drawMat());
  run();

  // 批量（Rust）
  const A = D.assign;
  barChart('cP5', A.rows.map((r) => `N=${r.n}`), [
    { label: '平均差距', data: A.rows.map((r) => r.greedy_gap_mean), color: '--series-1' },
    { label: '最大差距', data: A.rows.map((r) => r.greedy_gap_max), color: '--series-2' }], { yTitle: '% 高于最优' });
  const S = D.sa;
  barChart('cSaGap', S.rows.map((r) => `N=${r.n}`), [
    { label: '预算 2000·N', data: S.rows.map((r) => r.gap), color: '--series-1' },
    { label: '预算 100·N', data: S.rows.map((r) => r.gap_short), color: '--series-2' }], { yTitle: '% 高于最优' });
  table($('#p5Mapd'), ['分配方法', '分配代价（跳）', 'PP 成功', '执行 SOC'], A.mapd.runs.map((r) => [r.name, r.assign_cost, r.pp.success ? '✓' : '✗', r.pp.soc]), [1, 3]);
}

/* ================= P6 值迭代 / Q-learning ================= */
function p6() {
  let goal = D.rl.goal, vi = null, vmax = 1, reach = null;
  const m = new MapView($('#mapP6'), {
    nodes: false, edgeOpacity: .7,
    onClick: (v) => { if (v >= 0) { goal = v; build(); qReset(); } },
    onHover: (v) => { if (v < 0 || !vi) return null; bell(v); return `节点 <b>${lab(v)}</b>：V<sub>${k()}</sub> = ${fmt(vi[k()][v], 1)}<br><span class="muted">点击设为终点</span>`; },
  });
  const k = () => +$('#p6K').value;
  const NL = m.layer('n'); const dots = []; for (let i = 0; i < G.n; i++) dots.push(m.dot(NL, i, .5, ''));
  const RL = m.layer('ring');
  const render = (kk) => {
    const K = Math.floor(kk), V = vi[K], P = vi[Math.max(0, K - 1)], fin = vi[vi.length - 1];
    RL.innerHTML = '';
    let conv = 0, tot = 0;
    for (let i = 0; i < G.n; i++) {
      if (V[i] === Infinity) { dots[i].setAttribute('r', .32); dots[i].style.cssText = 'fill:var(--node);opacity:.35'; }
      else { dots[i].setAttribute('r', .7); dots[i].style.cssText = `fill:${seq(.15 + .85 * V[i] / vmax)}`; }
      if (K > 0 && V[i] !== P[i]) m.dot(RL, i, 1.15, 'fill:none;stroke:var(--series-2);stroke-width:.3');
      if (fin[i] < Infinity) { tot++; if (Math.abs(V[i] - fin[i]) < 1e-9) conv++; }
    }
    m.marker(RL, goal, 'g', 'G');
    $('#p6KInfo').textContent = `k = ${K} / ${vi.length - 1} · 已收敛 ${conv}/${tot}`;
    setCursor('cP6Conv', K);
  };
  const bell = (v) => {
    const K = Math.max(1, k()), P = vi[K - 1]; const rows = [];
    G.out(v, (w, e) => rows.push([w, e, G.cost[e], P[w]]));
    const best = Math.min(...rows.map((r) => r[2] + r[3]));
    $('#p6Bell').innerHTML = `<div style="margin-bottom:6px">${tx(`V_{${K}}(${lab(v)})=\\min_{e}\\big[c_e+V_{${K - 1}}(s')\\big]`)}</div>` +
      rows.map(([w, , c, pv]) => `<div class="row ${c + pv === best && best < Infinity ? 'best' : ''}"><span>→ ${lab(w)}</span><span>${fmt(c, 2)} + ${fmt(pv, 1)} = ${fmt(c + pv, 1)}</span></div>`).join('') +
      `<div class="row best"><span>${v === goal ? '终点' : '结果'}</span><span>${v === goal ? '0' : fmt(best, 1)}</span></div>`;
  };
  const build = () => {
    vi = E.valueIteration(G, goal); const fin = vi[vi.length - 1];
    vmax = Math.max(...[...fin].filter((x) => x < Infinity)) || 1;
    $('#p6K').max = vi.length - 1; $('#p6K').value = 0;
    const tot = fin.filter((x) => x < Infinity).length;
    lineChart('cP6Conv', vi.map((_, i) => i), [{ label: '已收敛 %', data: vi.map((V) => { let c = 0; for (let i = 0; i < G.n; i++) if (fin[i] < Infinity && Math.abs(V[i] - fin[i]) < 1e-9) c++; return c / tot * 100; }), color: '--series-2', points: false }], { legend: false, anim: false, yMin: 0, yMax: 100, tweak: (b) => { b.scales.x.ticks = { maxTicksLimit: 5, maxRotation: 0 }; } });
    render(0);
    reach = E.dijkstraAll(G, goal, true);
  };
  player({ btn: $('#p6Play'), slider: $('#p6K'), render, speed: 8 });
  build();

  // Q-learning
  let q = null, raf = null, qStart = null, errs = [];
  const mq = new MapView($('#mapP6Q'), { nodes: false, edgeOpacity: .7, onClick: (v) => { if (v >= 0) { qStart = v; qDraw(); } } });
  const QN = mq.layer('n'); const qd = []; for (let i = 0; i < G.n; i++) qd.push(mq.dot(QN, i, .4, 'fill:var(--node);opacity:.35'));
  const QP = mq.layer('p');
  const qErr = () => { let s = 0, c = 0; for (const v of q.pool) { const V = q.V(v); if (reach[v] > 0 && reach[v] < Infinity) { s += Math.min(1, Math.abs(V - reach[v]) / reach[v]); c++; } } return s / Math.max(1, c); };
  const qDraw = () => {
    for (let i = 0; i < G.n; i++) {
      let learned = false; G.out(i, (_w, e) => { if (q.vis[e]) learned = true; });
      if (i === goal || !learned) { qd[i].setAttribute('r', .32); qd[i].style.cssText = 'fill:var(--node);opacity:.35'; continue; }
      const V = q.V(i); qd[i].setAttribute('r', .7); qd[i].style.cssText = `fill:${seq(.15 + .85 * Math.min(1, V / vmax))}`;
    }
    QP.innerHTML = '';
    if (qStart != null) { const gp = q.greedyPath(qStart); mq.line(QP, gp.path, `stroke:${gp.ok ? 'var(--series-2)' : 'var(--critical)'};stroke-width:.8`); mq.marker(QP, qStart, 's', gp.ok ? 'S' : 'S ✗'); }
    mq.marker(QP, goal, 'g', 'G');
    $('#p6QInfo').textContent = `回合 ${q.episodes} · 交互步数 ${q.steps.toLocaleString()} · 误差 ${fmt(errs.length ? errs[errs.length - 1][1] : 1, 3)}`;
  };
  const qChart = () => { lineChart('cP6Q', () => errs.map((x) => x[0]), () => [{ label: '误差', data: errs.map((x) => x[1]), color: '--series-2', points: false }], { legend: false, anim: false, yMin: 0, xTitle: '回合', tweak: (b) => { b.scales.x.ticks = { maxTicksLimit: 5, maxRotation: 0 }; } }); };
  const qReset = () => {
    cancelAnimationFrame(raf); raf = null; $('#p6Train').textContent = '▶ 训练';
    q = new E.QLearner(G, goal, { alpha: +$('#p6A').value, eps: +$('#p6E').value, seed: 7 });
    qStart = q.pool.length ? q.pool.reduce((b, v) => (reach[v] < Infinity && reach[v] > reach[b] ? v : b), q.pool[0]) : null; errs = [[0, qErr()]]; qChart(); qDraw();
  };
  const train = () => {
    const t0 = performance.now(); let rec = false;
    while (performance.now() - t0 < 14 && q.episodes < 3000) { q.episode(); if (q.episodes % 20 === 0) { errs.push([q.episodes, qErr()]); rec = true; } }
    if (rec) { const ch = C('cP6Q'); ch.data.labels = errs.map((x) => x[0]); ch.data.datasets[0].data = errs.map((x) => x[1]); ch.update('none'); qDraw(); }
    if (q.episodes >= 3000 || (errs.length > 5 && errs[errs.length - 1][1] < 1e-4)) { cancelAnimationFrame(raf); raf = null; $('#p6Train').textContent = '▶ 训练'; qDraw(); return; }
    raf = requestAnimationFrame(train);
  };
  $('#p6Train').onclick = () => { if (raf) { cancelAnimationFrame(raf); raf = null; $('#p6Train').textContent = '▶ 训练'; } else { $('#p6Train').textContent = '❚❚ 暂停'; raf = requestAnimationFrame(train); } };
  $('#p6QReset').onclick = qReset; $('#p6A').onchange = qReset; $('#p6E').onchange = qReset;
  qReset();

  // 批量（Rust）
  const qq = D.rl.q, cols = ['--series-1', '--series-2', '--series-3'], lb = (r) => `α=${r.alpha}, ε=${r.eps}`;
  lineChart('cP6Succ', qq[0].episodes, qq.map((r, i) => ({ label: lb(r), data: r.success.map((x) => x * 100), color: cols[i], points: false })), { yTitle: '%', xTitle: '训练回合', yMin: 0, yMax: 100 });
  lineChart('cP6Err', qq[0].episodes, qq.map((r, i) => ({ label: lb(r), data: r.v_err, color: cols[i], points: false })), { yTitle: '|V+d*|/d*', xTitle: '训练回合', yMin: 0 });
}

/* ================= P7 学习 + 规划 ================= */
function p7() {
  const Hy = D.hybrid, c = Hy.curve, B = D.theory.betweenness, pen = c.penalty;
  const mp = new MapView($('#mapP7'), { nodes: false, edgeOpacity: .5, hoverEdges: true, onHover: (_v, e) => (e >= 0 ? `${lab(G.src[e])}→${lab(G.dst[e])}<br>p = <b>${fmt(pen[e], 2)}</b>，B = ${fmt(B[e], 4)}` : null) });
  const mb = new MapView($('#mapP7B'), { nodes: false, edgeOpacity: .5, hoverEdges: true, onHover: (_v, e) => (e >= 0 ? `${lab(G.src[e])}→${lab(G.dst[e])}<br>B = <b>${fmt(B[e], 4)}</b>，p = ${fmt(pen[e], 2)}` : null) });
  mp.fit(G.bigNodes, 4); mb.fit(G.bigNodes, 4);
  const draw = (mv, vals) => {
    const pct = +$('#p7Top').value / 100; const L = mv.layer('v');
    const idx = vals.map((v, e) => [v, e]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]);
    const top = idx.slice(0, Math.max(1, Math.round(idx.length * pct))).reverse(); const mx = idx[0][0];
    for (const [v, e] of top) mv.seg(L, e, `stroke:${seq(v / mx)};stroke-width:${(.3 + 1.2 * v / mx).toFixed(2)}`);
  };
  const upd = () => { $('#p7TopV').textContent = $('#p7Top').value + '%'; draw(mp, pen); draw(mb, B); };
  $('#p7Top').oninput = upd; upd();
  const pts = []; for (let e = 0; e < G.m; e++) if (pen[e] > 0.01 || B[e] > 0.001) pts.push({ x: B[e], y: pen[e] });
  scatterChart('cP7Sc', () => [{ label: `边（Spearman ρ = ${fmt(D.theory.spearman, 2)}）`, data: pts, color: '--series-2', r: 3, bw: 0, alpha: '99' }], { xTitle: '边介数 B(e)', yTitle: '学到的价格 p_e' });
  lineChart('cP7Curve', c.learned.map((r) => r.r + 1), [
    { label: '随机重启（不学习）', data: c.restart.map((r) => (r.ok ? 64 : r.planned)), color: '--series-1' },
    { label: '拥堵学习', data: c.learned.map((r) => (r.ok ? 64 : r.planned)), color: '--series-3' }], { yTitle: '成功规划车辆数', xTitle: '轮次', yMax: 64 });
  const ns = Hy.sweep.map((s) => s.n), names = Hy.sweep[0].rows.map((r) => r.algo);
  const zh = { 'PP (fixed order)': 'PP（固定顺序）', 'PP + random restarts': 'PP + 随机重启', 'Learned congestion + PP': '拥堵学习 + PP' };
  lineChart('cP7Succ', ns, names.map((n, i) => ({ label: zh[n], data: Hy.sweep.map((s) => s.rows[i].success * 100), color: ['--series-1', '--series-2', '--series-3'][i] })), { yTitle: '%', xTitle: '机器人数', yMin: 0, yMax: 100 });
  const nodes = $$('#p7Loop .node'); let ci = 0, timer = null;
  whenVisible($('#p7Loop'), () => { if (!timer) timer = setInterval(() => { nodes.forEach((n, i) => n.classList.toggle('lit', i === ci)); ci = (ci + 1) % nodes.length; }, 900); }, () => { clearInterval(timer); timer = null; });
}

/* ================= L6 理论 ================= */
function l6() {
  const T = D.theory;
  $('#spearman').textContent = fmt(T.spearman, 3); $('#ed').textContent = fmt(T.mean_hops, 2);
  const cx = [
    ['P · 多项式', '直接求精确解', '5%', ['单车最短路 \\(O(m+n\\log n)\\)', '任务指派 \\(O(n^3)\\)', '值迭代 \\(O(Lm)\\)', '边介数 \\(O(nm)\\)', 'MAPF 可行性（无向图）']],
    ['输出敏感 / 伪多项式', '实际规模小则精确', '35%', ['双目标前沿：最坏指数级，本图平均 ' + D.pareto.mean_front + ' 点', 'D* Lite：每次 ≤ 一次完整搜索']],
    ['NP-hard', '小规模精确 / 大规模近似', '70%', ['MAPF（SOC / makespan 最优）', '时间扩展网络 ILP', '一般 VRP / MAPD 联合优化']],
    ['在线 / 随机', '无“最优解”，比较策略', '100%', ['Lifelong 吞吐：用 Little 上界衡量', 'MDP 泛化：只有表格型有保证']],
  ];
  $('#cxLadder').innerHTML = cx.map(([h, s, cut, items]) => `<div class="cx"><div class="h">${h}<span>${s}</span></div><div class="bar" style="--cut:${100 - parseFloat(cut)}%"></div><ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul></div>`).join('');
  mathIn($('#cxLadder'));
  const mv = new MapView($('#mapL6'), { nodes: false, edgeOpacity: .5, hoverEdges: true, onHover: (_v, e) => (e >= 0 ? `${lab(G.src[e])} → ${lab(G.dst[e])}<br>B(e) = <b>${fmt(T.betweenness[e], 4)}</b>` : null) });
  const upd = () => {
    const pct = +$('#l6Top').value / 100; $('#l6TopV').textContent = $('#l6Top').value + '%';
    const L = mv.layer('b'); const idx = T.betweenness.map((b, e) => [b, e]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]);
    const mx = idx[0][0]; idx.slice(0, Math.max(1, Math.round(idx.length * pct))).reverse().forEach(([b, e]) => mv.seg(L, e, `stroke:${seq(b / mx)};stroke-width:${(.25 + 1.3 * b / mx).toFixed(2)}`));
  };
  $('#l6Top').oninput = upd; upd();
  lineChart('cL6', T.little.map((r) => r.n), [
    { label: 'Little 上界 N/E[d]', data: T.little.map((r) => r.bound), color: '--neutral-ref', dash: true },
    { label: 'RHCR 实测', data: T.little.map((r) => r.rhcr), color: '--series-3' }], { yTitle: '任务/步', xTitle: '机器人数', yMin: 0 });
  const sN = $('#l6N'); sN.max = T.little.length - 1;
  const u = () => { const r = T.little[+sN.value]; $('#l6NV').textContent = `N = ${r.n}`;
    kv($('#l6KV'), [['上界 Θ_max = N / E[d]', fmt(r.bound, 3)], ['RHCR 实测 Θ', fmt(r.rhcr, 3)], ['拥堵效率 Θ/Θ_max', `<b>${fmt(r.rhcr / r.bound * 100, 0)}%</b>`], ['平均任务时长 W = N/Θ', fmt(r.n / r.rhcr, 1) + ' 步']]); setCursor('cL6', +sN.value); };
  sN.oninput = u; u();
}

/* ================= 全局对比 ================= */
function maxN(algo, thr = .8) { let n = 0; for (const s of D.mapf.sweep) { const r = s.rows.find((x) => x.algo === algo); if (r && r.success >= thr) n = s.n; } return n; }
function rhcrBest() { return D.lifelong.rows.reduce((a, r) => (r['RHCR (w=10,h=5)'].throughput > a.v ? { n: r.n, v: r['RHCR (w=10,h=5)'].throughput } : a), { v: 0 }); }
function maxN2(algo, thr = .8) { let n = 0; for (const s of D.mapf2.sweep) { const r = s.rows.find((x) => x.algo === algo); if (r && r.success >= thr) n = s.n; } return n; }
function hmax(i) { let n = 0; for (const s of D.hybrid.sweep) if (s.rows[i].success >= .8) n = s.n; return n; }

function compare() {
  const S = D.single.summary, sm = (n) => S.find((r) => r.name === n);
  const ev = D.dynamic.events.filter((e) => e.k > 0);
  const best = rhcrBest();
  const measured = {
    bfs: `${fmt(sm('BFS').us, 1)} µs；${fmt(sm('BFS').optimal_pct, 0)}% 代价最优`,
    dijkstra: `${fmt(sm('Dijkstra').expanded, 0)} 扩展 / ${fmt(sm('Dijkstra').us, 1)} µs`,
    astar: `${fmt(sm('A*').expanded, 0)} 扩展 / ${fmt(sm('A*').us, 1)} µs；100% 最优`,
    wastar: `${fmt(S[S.length - 1].expanded, 0)} 扩展；最坏 ${fmt(S[S.length - 1].ratio_max, 3)}×`,
    dstar: `重规划 ${fmt(ev.reduce((s, e) => s + e.dstar, 0) / ev.length, 0)} vs A* ${fmt(ev.reduce((s, e) => s + e.astar, 0) / ev.length, 0)} 扩展`,
    pareto: `平均前沿 ${D.pareto.mean_front} 点，最大 ${D.pareto.max_front}`,
    reserve: `≥80% 成功：≤ ${maxN('Reservation+Detour') || '<4'} 台`,
    pp: `≥80% 成功：≤ ${maxN('PP')} 台`,
    cbs: `≥80% 成功：≤ ${maxN('CBS')} 台`,
    rhcr: `峰值 ${fmt(best.v, 2)} 任务/步（${best.n} 台）`,
    ilp: '—',
    hungarian: `N=${D.assign.rows[D.assign.rows.length - 1].n}：${fmt(D.assign.rows[D.assign.rows.length - 1].ms, 2)} ms，对偶差 ~1e-12`,
    greedy: `最多差 ${fmt(Math.max(...D.assign.rows.map((r) => r.greedy_gap_max)), 0)}%`,
    sa: `N=80 短预算差 ${fmt(D.sa.rows[D.sa.rows.length - 1].gap_short, 1)}%`,
    vi: `${D.rl.vi.length} 轮精确收敛`,
    qlearn: '收敛到 Bellman 解',
    hybrid: `48 台成功率 ${fmt(D.hybrid.sweep[1].rows[2].success * 100, 0)}%`,
    brandes: `与学到价格 ρ = ${fmt(D.theory.spearman, 2)}`,
  };
  let filter = null, sortK = null, sortDir = 1;
  const cols = [['算法', (s) => s.name, (s) => s.name], ['层', (s) => `<span class="pill" style="border-left:3px solid var(${LAYERS[s.layer].color})">${s.layer}</span>`, (s) => s.layer],
    ['问题', (s) => s.problem, (s) => s.problem], ['核心评估函数', (s) => tx(s.core), null], ['保证', (s) => `${glev(s.gLevel)}${GLEVEL[s.gLevel]}`, (s) => -s.gLevel],
    ['时间复杂度', (s) => tx(s.time), null], ['本图实测', (s) => measured[s.id] ?? (s.meas ? (() => { try { return s.meas(D); } catch (e) { return '—'; } })() : '—'), null]];
  const drawT = () => {
    let rows = SPECS.filter((s) => !filter || s.layer === filter);
    if (sortK != null) rows = rows.slice().sort((a, b) => { const x = cols[sortK][2](a), y = cols[sortK][2](b); return (x > y ? 1 : x < y ? -1 : 0) * sortDir; });
    $('#cmpTable').innerHTML = `<thead><tr>${cols.map((c, i) => `<th data-i="${i}" class="${sortK === i ? (sortDir > 0 ? 'asc' : 'desc') : ''}">${c[0]}</th>`).join('')}</tr></thead><tbody>${rows.map((s) => `<tr>${cols.map((c, i) => `<td>${i === 0 ? `<a href="#${s.sec}"><b>${c[1](s)}</b></a>` : c[1](s)}</td>`).join('')}</tr>`).join('')}</tbody>`;
    $$('#cmpTable th').forEach((th) => th.onclick = () => { const i = +th.dataset.i; if (!cols[i][2]) return; if (sortK === i) sortDir = -sortDir; else { sortK = i; sortDir = 1; } drawT(); });
  };
  buttons($('#cmpFilter'), ['全部', ...Object.keys(LAYERS)], (i) => { filter = i === 0 ? null : Object.keys(LAYERS)[i - 1]; drawT(); });

  // 保证 × 可扩展性
  const pts = [
    ['预约（N<4 即失败）', Math.max(2, maxN('Reservation')), .9, 'r'], ['预约+绕行', Math.max(2, maxN('Reservation+Detour')), 1.2, 'r'],
    ['PP（固定顺序）', maxN('PP'), 2, 'l'], ['CBS', maxN('CBS'), 3, 'r'],
    ['PP+随机重启', hmax(1) || 2, 1.65, 'l'], ['学习+PP', hmax(2) || 2, 2.35, 't'],
    ['ECBS w=1.5', maxN2('ECBS (w=1.5)'), 2.7, 'l'], ['LaCAM（完备）', maxN2('LaCAM'), 2.15, 'b'], ['PIBT', Math.max(2, maxN2('PIBT')), 1.05, 'l'],
  ];
  scatterChart('cQuad', () => [{ label: '方法', data: pts.map((p) => ({ x: p[1], y: p[2] })), color: '--series-1', r: 8, ptLabels: pts.map((p) => p[0]), ptAlign: pts.map((p) => p[3]) }],
    { xTitle: '成功率 ≥ 80% 的最大机器人数（对数）', yTitle: '保证等级', xlog: true, legend: false, yMin: 0, yMax: 4, tooltip: (c) => `${pts[c.dataIndex][0]}: N≤${pts[c.dataIndex][1]}, ${GLEVEL[Math.round(pts[c.dataIndex][2])]}`,
      tweak: (b) => { b.scales.y.ticks = { stepSize: 1, callback: (v) => GLEVEL[v] ?? '' }; b.scales.x.min = 1.5; b.scales.x.max = 200; fixTicks(b, [2, 4, 8, 16, 32, 64, 128]); } });
  $('#gLevels').innerHTML = GLEVEL.map((g, i) => `<div>${glev(i)}<span>${i} · ${g}</span></div>`).join('');

  // 质量 × 时间
  const ss = S.map((r) => r.name);
  scatterChart('cQT1', () => [{ label: '', data: S.map((r) => ({ x: r.expanded, y: r.optimal_pct })), color: '--series-1', r: 7, ptLabels: ss, ptAlign: ['l', 'l', 'r', 't', 'b'] }],
    { xTitle: '平均扩展节点（对数）', yTitle: '精确最优 %', xlog: true, legend: false, yMin: 40, yMax: 110, tooltip: (c) => `${ss[c.dataIndex]}: ${fmt(c.parsed.x, 0)} 扩展, ${fmt(c.parsed.y, 0)}% 最优, ${fmt(S[c.dataIndex].us, 1)} µs`,
      tweak: (b) => { fixTicks(b, [30, 50, 100, 200, 300]); b.scales.x.min = 28; b.scales.x.max = 330; } });
  const s8 = D.mapf.sweep.find((x) => x.n === 8);
  const mrows = s8.rows.filter((r) => r.algo !== 'Independent' && r.soc_ratio != null);
  scatterChart('cQT2', () => [{ label: '', data: mrows.map((r) => ({ x: Math.max(r.ms, .001), y: r.soc_ratio })), color: '--series-3', r: 7, ptLabels: mrows.map((r) => `${r.algo.replace('Reservation', '预约').replace('+Detour', '+绕行')} (${fmt(r.success * 100, 0)}%)`) }],
    { xTitle: 'ms（对数）', yTitle: 'SOC / LB', xlog: true, legend: false, tweak: (b) => fixTicks(b, [0.01, 0.1, 1, 10, 100, 1000]) });
  setTimeout(() => {
    const I = buildAssign(40, 11); const out = [];
    let t0 = performance.now(); const h = E.hungarian(I.a); out.push(['匈牙利', performance.now() - t0, 0]);
    t0 = performance.now(); const g = E.greedyAssign(I.a); out.push(['贪心', performance.now() - t0, (g.cost / h.cost - 1) * 100]);
    for (const it of [50, 300, 2000]) { t0 = performance.now(); const s = E.anneal(I.a, it * 40, 5); out.push([`SA ${it}·N`, performance.now() - t0, (s.cost / h.cost - 1) * 100]); }
    scatterChart('cQT3', () => [{ label: '', data: out.map((o) => ({ x: Math.max(o[1], .01), y: o[2] })), color: '--series-4', r: 7, ptLabels: out.map((o) => o[0]), ptAlign: ['t', 'r', 'r', 't', 'l'] }],
      { xTitle: 'ms（对数）', yTitle: '% 高于最优', xlog: true, legend: false, yMin: 0, tweak: (b) => fixTicks(b, [0.01, 0.1, 1, 10, 100, 1000]) });
  }, 200);

  // 雷达
  let picked = ['astar', 'pp', 'cbs', 'hybrid'];
  const radarCols = ['--series-1', '--series-2', '--series-3', '--series-4'];
  const radar = () => register('cRadar', () => new Chart($('#cRadar'), {
    type: 'radar',
    data: { labels: AXES, datasets: picked.map((id, i) => ({ label: SPEC[id].name, data: SPEC[id].score, borderColor: cssv(radarCols[i]), backgroundColor: cssv(radarCols[i]) + '22', borderWidth: 2, pointRadius: 3, pointBackgroundColor: cssv(radarCols[i]) })) },
    options: { responsive: true, maintainAspectRatio: false, animation: { duration: 400 }, plugins: { legend: { position: 'top', align: 'start', labels: { boxWidth: 14, boxHeight: 3 } } },
      scales: { r: { min: 0, max: 5, ticks: { stepSize: 1, display: false }, grid: { color: cssv('--grid') }, angleLines: { color: cssv('--grid') }, pointLabels: { font: { size: 12.5 }, color: cssv('--text-secondary') } } } },
  }));
  const pickUI = () => {
    $('#radarPick').innerHTML = SPECS.filter((s) => s.impl).map((s) => `<button data-id="${s.id}" class="${picked.includes(s.id) ? 'on' : ''}">${s.name}</button>`).join('');
    $$('#radarPick button').forEach((b) => b.onclick = () => {
      const id = b.dataset.id;
      if (picked.includes(id)) { if (picked.length > 1) picked = picked.filter((x) => x !== id); } else { picked.push(id); if (picked.length > 4) picked.shift(); }
      pickUI(); radar();
    });
  };
  pickUI(); radar();
}

/* ================= 结论 ================= */
function boundary() {
  const M = D.mapf, H = D.hybrid;
  const soc = (algo) => { const v = M.sweep.map((s) => s.rows.find((x) => x.algo === algo).soc_ratio).filter((x) => x != null); return v.length ? fmt(Math.max(...v), 3) : '–'; };
  const ms = (algo) => { const r = M.sweep.map((s) => s.rows.find((x) => x.algo === algo).ms); return `${fmt(r[0], 2)} → ${fmt(r[r.length - 1], 1)}`; };
  const rows = [
    ['独立 A* + 预约', '仅安全（会死锁）', `${maxN('Reservation') || '<4'}`, soc('Reservation'), ms('Reservation'), '低密度、单向/环形通道布局'],
    ['预约 + 绕行', '仅安全', `${maxN('Reservation+Detour') || '<4'}`, soc('Reservation+Detour'), ms('Reservation+Detour'), '低中密度的实时系统'],
    ['PP', '可行但不完备', `${maxN('PP')}`, soc('PP'), ms('PP'), '中密度在线部署的主力'],
    ['CBS', 'SOC 最优', `${maxN('CBS')}`, soc('CBS'), ms('CBS'), '小规模 / 离线基准'],
    ['PP + 随机重启', '不完备', `${hmax(1) || '<32'}`, '–', '–', '顺序敏感的实例'],
    ['拥堵学习 + PP', '安全；不完备', `${hmax(2) || '<32'}`, '–', '–', '高密度、瓶颈明显的拓扑'],
    ...['ECBS (w=1.5)', 'LaCAM', 'PIBT'].map((a) => { const r = D.mapf2.sweep.map((x) => x.rows.find((y) => y.algo === a)); const q = r.filter((x) => x.success > 0).map((x) => x.ratio_max ?? x.ratio);
      return [a === 'LaCAM' ? 'LaCAM' : a === 'PIBT' ? 'PIBT' : 'ECBS（w = 1.5）', a === 'LaCAM' ? '完备、非最优' : a === 'PIBT' ? '每步无冲突；不完备' : 'SOC ≤ 1.5 × OPT（自带下界）', `${maxN2(a) || '<4'}`, q.length ? fmt(Math.max(...q), 3) : '–', `${fmt(r[0].ms, 2)} → ${fmt(r.at(-1).ms, 0)}`,
        a === 'LaCAM' ? '高密度、只要可行解' : a === 'PIBT' ? '超大规模、每步实时决策' : '中高密度、要质量保证'];
    }),
  ];
  $('#tBoundary').innerHTML = `<thead><tr><th>方法</th><th>最优性保证</th><th class="num">成功率 ≥80% 的最大 N</th><th class="num">最坏 SOC/LB</th><th class="num">ms（N 最小 → 最大）</th><th>适用场景</th></tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${[2, 3, 4].includes(i) ? 'num' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody>`;
  const best = rhcrBest();
  const ecbsWorst = Math.max(...D.mapf2.sweep.map((x) => x.rows.find((y) => y.algo === 'ECBS (w=1.5)')).filter((x) => x.success > 0).map((x) => x.ratio));
  $('#conclusions').innerHTML = [
    `<b>单车层面，最优性已经解决。</b>A* 可证最优、µs 级；D* Lite 把重规划成本降低一个数量级。多车场景的真正难点是<b>耦合</b>，不是单车搜索。`,
    `<b>拓扑决定难度。</b>大量双向窄通道使“独立最短路 + 预约”几乎必然迎面死锁；独立规划在 8 台车时就几乎每个实例都有冲突。`,
    `<b>CBS 的最优性代价是时间。</b>≤ ${maxN('CBS')} 台给出最优 SOC（最坏比下界高 ${fmt((parseFloat(soc('CBS')) - 1) * 100, 1)}%）；超过 16 台 1.5 s 内无法完成。PP 撑到 ${maxN('PP')} 台，SOC 高约 ${fmt((parseFloat(soc('PP')) - 1) * 100, 0)}%。<b>有界次优是最好的折中</b>：ECBS 只放宽到 1.5 倍，就能解到 ${maxN2('ECBS (w=1.5)')} 台，实测 SOC 比下界最多高约 ${fmt((ecbsWorst - 1) * 100, 0)}%。`,
    `<b>数学优化适合可分解的子问题。</b>指派全单模，匈牙利毫秒级精确求解，比贪心最多好 ${fmt(Math.max(...D.assign.rows.map((r) => r.greedy_gap_max)), 0)}%；完整时空 MAPF ILP 不具备这一性质。`,
    `<b>学习层提高的是可解率，不是可行性。</b>拥堵学习让 PP 在 48 台时成功率从 ${fmt(H.sweep[1].rows[0].success * 100, 0)}% 升到 ${fmt(H.sweep[1].rows[2].success * 100, 0)}%（随机重启 ${fmt(H.sweep[1].rows[1].success * 100, 0)}%），无冲突性始终由规划层保证。`,
    `<b>持续运行存在临界规模。</b>RHCR 吞吐在约 ${best.n} 台达到峰值 ${fmt(best.v, 2)} 后崩溃。下一步研究：用学习方法（优先级、准入控制、拥堵定价）把系统维持在峰值附近。`,
  ].map((x, i) => `<div class="concl"><div class="n">0${i + 1}</div>${x}</div>`).join('');
}

/* ================= 通用：代码、标签页、主题、导航 ================= */
function codePanels() {
  $$('details.code').forEach((d) => {
    const load = async () => {
      const code = $('code', d);
      if (!d.open || code.dataset.loaded) return;
      code.dataset.loaded = 1;
      try { const b = window.__BUNDLE?.src?.[d.dataset.src]; if (b != null) code.textContent = b; else { const r = await fetch(d.dataset.src); if (!r.ok) throw new Error(r.status); code.textContent = await r.text(); } hljs.highlightElement(code); }
      catch (e) { code.textContent = `// 无法加载 ${d.dataset.src}（请通过本地静态服务器打开页面，或使用 scripts/bundle.py 生成的离线版）`; }
    };
    d.addEventListener('toggle', load);
    d._load = load;
  });
}
function tabs() {
  $$('.tabs').forEach((t) => {
    const bs = $$('.tabbar button', t), ps = $$(':scope > .tabpane', t);
    bs.forEach((b) => b.onclick = () => {
      bs.forEach((x) => x.classList.toggle('on', x === b));
      ps.forEach((p) => p.classList.toggle('on', p.dataset.pane === b.dataset.tab));
      const p = ps.find((x) => x.dataset.pane === b.dataset.tab);
      $$('canvas', p).forEach((cv) => Chart.getChart(cv)?.resize());
      $$('details.code', p).forEach((d) => d._load?.());
    });
  });
}
function applyHl() {
  const t = document.documentElement.dataset.theme;
  const isDark = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  $('#hl-dark').disabled = !isDark; $('#hl-light').disabled = isDark;
}
function theme() {
  try { const t = localStorage.getItem('theme'); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
  applyHl();
  const onChange = () => { applyHl(); rebuildCharts(); themeHooks.forEach((f) => f()); };
  $('#themeBtn').onclick = () => {
    const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const nx = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = nx;
    try { localStorage.setItem('theme', nx); } catch (e) {}
    onChange();
  };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', onChange);
}
function navSpy() {
  const links = $$('nav.side a');
  const obs = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) links.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#' + e.target.id));
  }), { rootMargin: '-35% 0px -60% 0px' });
  $$('main section').forEach((s) => obs.observe(s));
  addEventListener('scroll', () => { const h = document.documentElement; $('#progress').style.width = (h.scrollTop / (h.scrollHeight - h.clientHeight) * 100) + '%'; }, { passive: true });
}
function reveal() {
  const els = $$('main .card, main .lab, main .layer, main .acard, main .tile, main .spec, main .formula-strip, main .pipeline, main .concl, main .cx, main .guide');
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -40px 0px' });
  els.forEach((x, i) => { if (x.closest('#hero')) return; x.classList.add('rv'); x.style.transitionDelay = `${(i % 4) * 40}ms`; io.observe(x); });
}

/* ================= 启动 ================= */
(async function main() {
  theme(); chartDefaults();
  const names = ['graph', 'single', 'dynamic', 'mapf', 'assign', 'rl', 'hybrid', 'lifelong', 'pareto', 'sa', 'theory', 'single2', 'moo', 'mapf2', 'assign2', 'rl2'];
  try {
    await Promise.all(names.map(async (n) => { D[n] = window.__BUNDLE?.data?.[n] ?? await (await fetch(`data/${n}.json`)).json(); }));
  } catch (e) {
    $('main').insertAdjacentHTML('afterbegin', '<div class="card warnbox">无法加载 data/*.json：请先运行 <code>pixi run experiments</code>，再用 <code>pixi run serve</code> 打开页面。</div>');
    return;
  }
  G = new E.Graph(D.graph);
  try { window.ZOO.zooSpecs(); } catch (e) { console.error(e); }
  renderSpecs();
  mathIn($('main'));
  for (const f of [hero, overview, framework, atlas, l1, p1, p2, p3, p4, p5, p6, p7, l6, compare, boundary]) {
    try { f(); } catch (e) { console.error(f.name, e); }
  }
  const K = window.CONCEPTS;
  for (const f of [window.ZOO.gaps, window.ZOO.rlwhen, K.glossarySec, K.guarantee, K.regime, K.howto, K.autolink]) {
    try { f(); } catch (e) { console.error(f.name, e); }
  }
  codePanels(); tabs(); navSpy(); reveal();
})();
