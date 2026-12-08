import { minMaxDownsample } from './workspace-model.mjs';

export function nearestIndex(values, target) {
  let lo = 0, hi = values.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (values[mid] < target) lo = mid + 1; else hi = mid; }
  if (!values.length) return -1;
  if (lo === 0) return 0;
  if (lo === values.length) return lo - 1;
  return target - values[lo - 1] <= values[lo] - target ? lo - 1 : lo;
}

export function prepareFacets(config, limit = 1500, visibleRange = null) {
  let min = Infinity, max = -Infinity;
  const samples = config.series.map(series => {
    const xs = series.x || config.x || [];
    const points = series.values.map((y, i) => {
      const x = xs[i];
      if (Number.isFinite(x)) { min = Math.min(min, x); max = Math.max(max, x); }
      return { x, y: Number.isFinite(y) ? y : null, index: i };
    });
    // A missing timestamp interrupts the path too; do not silently join its neighbours.
    let previous = xs.find(Number.isFinite) ?? 0;
    for (let i = 0; i < points.length; i++) {
      if (Number.isFinite(points[i].x)) previous = points[i].x;
      else points[i] = { ...points[i], x: previous, y: null };
    }
    const visible = visibleRange ? points.filter(p => p.x >= visibleRange[0] && p.x <= visibleRange[1]) : points;
    return minMaxDownsample(visible, limit);
  });
  return { data: [null, ...samples.map(points => [points.map(p => p.x), points.map(p => p.y)])],
    range: Number.isFinite(min) ? [min, max > min ? max : min + 1] : [0, 1] };
}

export function boundedZoom(range, full, factor, center = (range[0] + range[1]) / 2) {
  const span = Math.min(full[1] - full[0], Math.max((full[1] - full[0]) / 100000, (range[1] - range[0]) * factor));
  const ratio = Math.max(0, Math.min(1, (center - range[0]) / (range[1] - range[0] || 1)));
  const min = Math.max(full[0], Math.min(full[1] - span, center - ratio * span));
  return [min, min + span];
}

export function mountInteractiveChart(host, config, callbacks = {}) {
  const Plot = window.uPlot;
  if (!Plot) throw new Error('曲线组件未加载，请刷新页面。');
  let disposed = false, mode = 'cursor', mute = false, lastDrag = 0, current = callbacks.cursor ?? 0;
  const prepared = prepareFacets(config, Math.max(1200, Math.round(host.clientWidth * 2)));
  const full = prepared.range;
  const range = callbacks.range || full;
  const lookups = config.series.map(series => (series.x || config.x || []).map((x,i)=>({x,i})).filter(p=>Number.isFinite(p.x)).sort((a,b)=>a.x-b.x));
  const lookupTimes = lookups.map(points=>points.map(p=>p.x));
  const format = value => Number.isFinite(value) ? value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) : '缺失';
  const plot = new Plot({ mode: 2, width: Math.max(240, host.clientWidth), height: 270,
    legend: { show: false },
    scales: { x: { time: false, range: [range[0], range[1]] }, y: {} },
    axes: [{ font: '14px "Microsoft YaHei", sans-serif', stroke: '#606060', grid: { show: false }, label: config.xUnit || 's', labelSize: 24, values: (_, values) => values.map(format) },
      { font: '14px "Microsoft YaHei", sans-serif', stroke: '#606060', grid: { stroke: '#ededed', width: 1 }, size: 64, label: config.unit, labelSize: 24, values: (_, values) => values.map(format) }],
    series: [{}, ...config.series.map(series => ({ label: series.label, stroke: series.color, width: 1.6, dash: series.dash || [], spanGaps: false,
      paths: config.interpolation==='step' ? Plot.paths.stepped({align:1}) : Plot.paths.linear(), points: { show: false }, facets: [{ scale: 'x', sorted: 0 }, { scale: 'y', sorted: 0 }] }))],
    cursor: { y: false, points: { show: false }, drag: { x: true, y: false, setScale: false, dist: 6 } },
    hooks: {
      setCursor: [u => { if (!mute && u.cursor.left >= 0) callbacks.onHover?.(u.posToVal(u.cursor.left, 'x')); }],
      setSelect: [u => {
        if (mute || u.select.width < 6) return;
        lastDrag = performance.now();
        const selected = [u.posToVal(u.select.left, 'x'), u.posToVal(u.select.left + u.select.width, 'x')];
        u.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
        if (mode === 'select') callbacks.onSelect?.(...selected);
        else if (mode === 'zoom') callbacks.onRange?.(selected);
      }],
    },
  }, prepared.data, host);
  host.tabIndex = 0;
  host.setAttribute('role', 'group');
  host.setAttribute('aria-label', `${config.title}，${config.unit}`);
  const tellRange = factor => callbacks.onRange?.(boundedZoom([plot.scales.x.min, plot.scales.x.max], full, factor, current));
  const click = event => {
    if (performance.now() - lastDrag < 100) return;
    callbacks.onSeek?.(plot.posToVal(event.clientX - plot.over.getBoundingClientRect().left, 'x'));
  };
  const wheel = event => {
    // Wheel remains ordinary page scrolling unless the user requests zoom.
    if (!event.ctrlKey) return;
    event.preventDefault();
    const center = plot.posToVal(event.clientX - plot.over.getBoundingClientRect().left, 'x');
    callbacks.onRange?.(boundedZoom([plot.scales.x.min, plot.scales.x.max], full, event.deltaY > 0 ? 1.25 : .8, center));
  };
  const keys = event => {
    if (event.target !== host) return;
    if (['ArrowLeft','ArrowRight','Home','End','+','=','-','0'].includes(event.key)) event.preventDefault();
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if(callbacks.onStep)callbacks.onStep(event.key==='ArrowLeft'?-1:1);
      else callbacks.onSeek?.(Math.max(full[0],Math.min(full[1],current+(event.key==='ArrowLeft'?-1:1)*(callbacks.step || .01)*(event.shiftKey?10:1))));
    }
    else if (event.key === 'Home' || event.key === 'End') callbacks.onSeek?.(event.key === 'Home' ? full[0] : full[1]);
    else if (event.key === '+' || event.key === '=') tellRange(.8);
    else if (event.key === '-') tellRange(1.25);
    else if (event.key === '0') callbacks.onRange?.(full);
  };
  plot.over.addEventListener('click', click);
  plot.over.addEventListener('wheel', wheel, { passive: false });
  host.addEventListener('keydown', keys);
  const resize = new ResizeObserver(() => { if (!disposed) plot.setSize({ width: Math.max(240, host.clientWidth), height: 270 }); });
  resize.observe(host);
  const updateEmpty = () => {
    const message = host.parentElement.querySelector('.chart-empty');
    if (message) message.hidden = plot.data.slice(1).some((data,i)=>plot.series[i+1].show && data[1].some(Number.isFinite));
  };
  const api = {
    config, plot, full,
    cursor(time) {
      current = time;
      mute = true;
      plot.setCursor({ left: time >= plot.scales.x.min-1e-8 && time <= plot.scales.x.max+1e-8 ? plot.valToPos(Math.max(plot.scales.x.min,Math.min(plot.scales.x.max,time)), 'x') : -10, top: 0 }, false);
      mute = false;
      config.series.forEach((series, i) => {
        const xs = lookupTimes[i], point = lookups[i][nearestIndex(xs,time)], index = point?.i ?? -1;
        const output = host.closest('.chart-panel')?.querySelector(`[data-series-value="${config.key}:${i}"]`);
        if (output) { output.textContent = time < xs[0]-1e-8 || time > xs.at(-1)+1e-8 ? '区间外' : format(series.values[index]); output.title = index < 0 ? '' : `${format(point.x)} ${config.xUnit || 's'}`; }
      });
    },
    range(values) {
      mute = true;
      plot.setData(prepareFacets(config, Math.max(1200, Math.round(host.clientWidth * 2)), values).data, false);
      plot.setScale('x', { min: values[0], max: values[1] });
      config._displayRange = values.slice();
      mute = false;
      updateEmpty();
    },
    setMode(value) { mode = value; plot.cursor.drag.x = value !== 'cursor'; },
    series(index, visible) { plot.setSeries(index + 1, { show: visible }); updateEmpty(); },
    destroy() { disposed = true; resize.disconnect(); host.removeEventListener('keydown', keys); plot.destroy(); delete host._interactive; },
  };
  api.setMode('cursor');
  updateEmpty();
  host._interactive = api;
  return api;
}

export function disposeWorkspaceCharts(root) {
  root.querySelectorAll('[data-interactive-chart]').forEach(host => host._interactive?.destroy());
}
