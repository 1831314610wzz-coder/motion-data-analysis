// Pure numerical core. Positions/lengths are mm, speeds mm/s, angles degrees.
const BASE = { fps: 100, unit: 'mm', verticalAxis: 'Z', smoothing: 5,
  supportSpeed: 180, supportHeight: 32, spikeSpeed: 4500 };
export const ANALYSIS_VERSION = 'kinematics-v3';
const fullProcessingCache = new WeakMap();
const numeric = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim()))
  && Number.isFinite(Number(v)) ? Number(v) : NaN;
const valid = (a) => a.filter(Number.isFinite);
const sum = (a) => a.reduce((s, v) => s + v, 0);
const mean = (a) => { const v = valid(a); return v.length ? sum(v) / v.length : NaN; };
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map(v => (v - m) ** 2))); };
function range(a) {
  let lo = Infinity, hi = -Infinity;
  for (const v of a) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  return lo === Infinity ? NaN : hi - lo;
}
const atLeast = (a, b) => Number.isFinite(a) && a >= b - 1e-10;
const atMost = (a, b) => Number.isFinite(a) && a <= b + 1e-10;
function percentile(a, p) {
  const v = valid(a).sort((x, y) => x - y);
  if (!v.length) return NaN;
  const i = (v.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return v[lo] + (v[hi] - v[lo]) * (i - lo);
}
function correlation(a, b) {
  const pairs = a.map((v, i) => [v, b[i]]).filter(p => p.every(Number.isFinite));
  if (pairs.length < 3) return NaN;
  const mx = mean(pairs.map(p => p[0])), my = mean(pairs.map(p => p[1]));
  const numerator = sum(pairs.map(([x, y]) => (x - mx) * (y - my)));
  const denominator = Math.sqrt(sum(pairs.map(([x]) => (x - mx) ** 2)) *
    sum(pairs.map(([, y]) => (y - my) ** 2)));
  return denominator ? numerator / denominator : NaN;
}
function smooth(values, size) {
  const window = Math.max(1, Math.round(numeric(size)) || 1);
  let queue = [], total = 0;
  return values.map(value => {
    if (!Number.isFinite(value)) { queue = []; total = 0; return NaN; }
    queue.push(value); total += value;
    if (queue.length > window) total -= queue.shift();
    return total / queue.length;
  });
}
const pointValid = (c, i) => [c.x[i], c.y[i], c.z[i]].every(Number.isFinite);
const distance = (c, i) => Math.hypot(c.x[i] - c.x[i - 1], c.y[i] - c.y[i - 1], c.z[i] - c.z[i - 1]);
function speeds(c, time) {
  return time.map((t, i) => {
    if (!Number.isFinite(t) || !pointValid(c, i)) return NaN;
    if (!i) return 0;
    const dt = t - time[i - 1];
    return dt > 0 && pointValid(c, i - 1) ? distance(c, i) / dt : NaN;
  });
}
function pathLength(c, time) {
  let total = 0, segments = 0;
  for (let i = 1; i < time.length; i++) {
    if (pointValid(c, i) && pointValid(c, i - 1) && time[i] > time[i - 1]) {
      total += distance(c, i); segments++;
    }
  }
  return segments ? total : NaN;
}
function axes(c, settings) {
  const key = String(settings.verticalAxis).toLowerCase();
  const verticalKey = ['x', 'y', 'z'].includes(key) ? key : 'z';
  const horizontalKeys = ['x', 'y', 'z'].filter(k => k !== verticalKey);
  return { vertical: c[verticalKey], h1: c[horizontalKeys[0]], h2: c[horizontalKeys[1]], horizontalKeys };
}
function transitions(a) {
  return a.reduce((n, v, i) => n + (i > 0 && typeof v === 'boolean' &&
    typeof a[i - 1] === 'boolean' && v !== a[i - 1] ? 1 : 0), 0);
}
function phasesFor(left, right, time) {
  const phases = [];
  left.forEach((l, i) => {
    const r = right[i];
    const label = typeof l !== 'boolean' || typeof r !== 'boolean' ? 'unknown' :
      l && r ? 'double' : l ? 'left' : r ? 'right' : 'flight';
    const last = phases.at(-1);
    if (!last || last.label !== label) phases.push({ label, start: time[i], end: time[i], count: 1 });
    else { last.end = time[i]; last.count++; }
  });
  return phases;
}

/** Selection bounds are inclusive seconds relative to the original capture start.
 * Exclusions remain in the selected arrays as NaN; original rows are never changed.
 * Unknown support is null (never a valid flight or support observation).
 */
export function analyzeTrial(trial, defaults = {}, options = {}) {
  if (!trial?.rows?.length) return null;
  const settings = { ...BASE, ...defaults, ...trial.sourceSettings, ...trial.processingSettings, ...options.settings };
  const mapping = options.mapping ?? trial.mapping ?? {};
  const rows = trial.rows;
  const algorithm=options.settings?.algorithmVersion ?? trial.processingSettings?.algorithmVersion ?? ANALYSIS_VERSION;
  if(!['kinematics-v2',ANALYSIS_VERSION].includes(algorithm))throw new Error(`不支持的算法版本 ${algorithm}，请使用对应版本的平台读取。`);
  const stable = algorithm !== 'kinematics-v2';
  const statisticalSelection = options.selection;
  const useCache=stable&&options.cacheKey!==undefined;
  const cacheKey=JSON.stringify([options.cacheKey,settings,mapping,trial.heightCalibration,settings.excludedRanges ?? statisticalSelection?.excludedRanges ?? []]);
  const cached=fullProcessingCache.get(trial);
  if(useCache&&cached?.key===cacheKey&&cached.rows===rows&&cached.timestamps===trial.timestamps)
    return summarizeProcessed(trial,settings,mapping,cached.value,statisticalSelection);
  const read = signal => rows.map(row => mapping[signal] ? numeric(row[mapping[signal]]) : NaN);
  const fps = numeric(settings.fps) > 0 ? numeric(settings.fps) : BASE.fps;
  let rawTime = read('time');
  if (!mapping.time && (Array.isArray(trial.timestamps) || ArrayBuffer.isView(trial.timestamps))) {
    rawTime = rows.map((_, i) => numeric(trial.timestamps[i]));
  }
  let scale = 1;
  if (!mapping.time && !trial.timestamps && !rawTime.some(Number.isFinite)) {
    rawTime = read('frame'); scale = fps;
    if (!mapping.frame) rawTime = rows.map((_, i) => i);
  }
  // A mapped but blank timestamp stays missing instead of inventing a time.
  if (!mapping.time && !mapping.frame && !trial.timestamps) scale = fps;
  const first = rawTime.find(Number.isFinite) ?? 0;
  const captureTime = rawTime.map(t => (t - first) / scale);
  const selection = stable ? null : statisticalSelection;
  const exclusions = stable ? settings.excludedRanges ?? statisticalSelection?.excludedRanges ?? [] : selection?.excludedRanges || [];
  const start = numeric(selection?.start), end = numeric(selection?.end);
  const originalIndices = rows.map((_, i) => i).filter(i => !selection ||
    ((!Number.isFinite(start) || atLeast(captureTime[i], start)) && (!Number.isFinite(end) || atMost(captureTime[i], end))));
  let time = originalIndices.map(i => captureTime[i]);
  let included = time.map(t => !exclusions.some(r => {
    const lo = numeric(r.start), hi = numeric(r.end);
    return Number.isFinite(lo) && Number.isFinite(hi) && atLeast(t, lo) && atMost(t, hi);
  }));
  const values = signal => { const all = read(signal); return originalIndices.map((i, j) =>
    included[j] && Number.isFinite(time[j]) ? all[i] : NaN); };
  const factor = settings.unit === 'm' ? 1000 : settings.unit === 'cm' ? 10 : 1;
  const smoothed = signal => smooth(values(signal), settings.smoothing);
  const coordinates = prefix => Object.fromEntries(['x', 'y', 'z'].map(k =>
    [k, smooth(values(prefix + k.toUpperCase()).map(v => v * factor), settings.smoothing)]));
  let left = coordinates('leftFoot'), right = coordinates('rightFoot'), pelvis = coordinates('pelvis');
  let leftAxes = axes(left, settings), rightAxes = axes(right, settings), pelvisAxes = axes(pelvis, settings);
  let leftSpeed = speeds(left, time), rightSpeed = speeds(right, time);
  const leftFloor = percentile(leftAxes.vertical, .05), rightFloor = percentile(rightAxes.vertical, .05);
  const supportFor = (speed, vertical, floor) => speed.map((v, i) =>
    Number.isFinite(v) && Number.isFinite(vertical[i]) && Number.isFinite(floor) ?
      v <= settings.supportSpeed && vertical[i] <= floor + settings.supportHeight : null);
  let leftSupport = supportFor(leftSpeed, leftAxes.vertical, leftFloor);
  let rightSupport = supportFor(rightSpeed, rightAxes.vertical, rightFloor);
  let angles = Object.fromEntries(['leftHip', 'rightHip', 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle']
    .map(k => [k, smoothed(k)]));
  let footPitch = { left: smoothed('leftFootPitch'), right: smoothed('rightFootPitch') };
  let segmentLengths = Object.fromEntries(['leftThigh', 'rightThigh', 'leftShank', 'rightShank', 'leftFoot', 'rightFoot']
    .map(k => [k, values(k + 'Length').map(v => v * factor)]));
  let trunkTilt = smoothed('trunkTilt');
  const prepared={time,included,left,right,pelvis,leftAxes,rightAxes,pelvisAxes,leftSpeed,rightSpeed,leftFloor,rightFloor,leftSupport,rightSupport,angles,footPitch,segmentLengths,trunkTilt,originalIndices,stable,exclusions};
  if(useCache)fullProcessingCache.set(trial,{key:cacheKey,rows,timestamps:trial.timestamps,value:prepared});
  return summarizeProcessed(trial,settings,mapping,prepared,statisticalSelection);
}

function summarizeProcessed(trial,settings,mapping,prepared,statisticalSelection){
  let {time,included,left,right,pelvis,leftAxes,rightAxes,pelvisAxes,leftSpeed,rightSpeed,leftSupport,rightSupport,angles,footPitch,segmentLengths,trunkTilt}=prepared;
  const {leftFloor,rightFloor,originalIndices,stable,exclusions}=prepared,rows=trial.rows;
  let selectedIndices = originalIndices;
  if (stable && statisticalSelection) {
    const lo = numeric(statisticalSelection.start), hi = numeric(statisticalSelection.end);
    const chosen = time.map((_, i) => i).filter(i => (!Number.isFinite(lo) || atLeast(time[i], lo)) && (!Number.isFinite(hi) || atMost(time[i], hi)));
    const pick = values => chosen.map(i => values[i]);
    const pickObject = object => Object.fromEntries(Object.entries(object).map(([key,value])=>[key,Array.isArray(value)?pick(value):value]));
    selectedIndices = chosen.map(i=>originalIndices[i]);
    time=pick(time);included=pick(included);
    left=pickObject(left);right=pickObject(right);pelvis=pickObject(pelvis);
    leftAxes=axes(left,settings);rightAxes=axes(right,settings);pelvisAxes=axes(pelvis,settings);
    leftSpeed=pick(leftSpeed);rightSpeed=pick(rightSpeed);leftSupport=pick(leftSupport);rightSupport=pick(rightSupport);
    angles=pickObject(angles);footPitch=pickObject(footPitch);segmentLengths=pickObject(segmentLengths);trunkTilt=pick(trunkTilt);
  }
  const phases = phasesFor(leftSupport,rightSupport,time);
  const estimatedSteps = Math.max(0, Math.round(Math.max(transitions(leftSupport),transitions(rightSupport))/2));
  const supportValues = (a, s) => a.filter((_, i) => s[i] === true);
  const leftSupportHeight = supportValues(leftAxes.vertical, leftSupport);
  const rightSupportHeight = supportValues(rightAxes.vertical, rightSupport);
  const leftSupportPitch = supportValues(footPitch.left, leftSupport), rightSupportPitch = supportValues(footPitch.right, rightSupport);
  const pelvisSupportDistances = pelvisAxes.vertical.map((v, i) => v - mean([
    leftSupport[i] === true ? leftAxes.vertical[i] : NaN,
    rightSupport[i] === true ? rightAxes.vertical[i] : NaN,
  ]));
  const columns = Object.values(mapping).filter(Boolean);
  let totalCells = 0, missingCells = 0;
  selectedIndices.forEach((i, j) => {
    if (!included[j]) return;
    columns.forEach(c => { totalCells++; if (!Number.isFinite(numeric(rows[i][c]))) missingCells++; });
  });
  const samples = included.filter(Boolean).length;
  const duration = time.length ? time.at(-1) - time[0] : 0;
  const spikes = [...leftSpeed, ...rightSpeed].filter(v => v > settings.spikeSpeed).length;
  const ratio = s => mean(s.filter(v => typeof v === 'boolean').map(Number)) * 100;
  return {
    time, duration, left, right, pelvis,
    axes: { left: leftAxes, right: rightAxes, pelvis: pelvisAxes },
    speeds: { left: leftSpeed, right: rightSpeed }, support: { left: leftSupport, right: rightSupport },
    phases, angles, footPitch, segmentLengths, trunkTilt, originalIndices:selectedIndices,
    algorithmVersion: stable ? ANALYSIS_VERSION : 'kinematics-v2',
    lowReference:{left:leftFloor,right:rightFloor,scope:stable?'full-valid-data':'legacy-selection'},
    excludedRanges:exclusions,
    summary: {
      samples, duration, selectedFrames:time.length,excludedFrames:included.filter(v=>!v).length,
      missingCells,totalCells,validFrames:time.filter((t,i)=>included[i]&&Number.isFinite(t)&&pointValid(left,i)&&pointValid(right,i)).length,
      estimatedSteps, cadence: duration > 0 ? estimatedSteps / duration * 60 : NaN,
      leftPath: pathLength(left, time), rightPath: pathLength(right, time),
      pelvisLateralRange: range(pelvisAxes.h2), pelvisVerticalRange: range(pelvisAxes.vertical),
      trunkStability: sd(trunkTilt), leftSupportRatio: ratio(leftSupport), rightSupportRatio: ratio(rightSupport),
      hipKneeCoordination: mean([correlation(angles.leftHip, angles.leftKnee), correlation(angles.rightHip, angles.rightKnee)]),
      kneeAnkleCoordination: mean([correlation(angles.leftKnee, angles.leftAnkle), correlation(angles.rightKnee, angles.rightAnkle)]),
      missingRate: (totalCells ? missingCells / totalCells : 1) * 100,
      spikeRate: (samples ? spikes / (samples * 2) : 1) * 100,
      floorGap: Math.abs(leftFloor - rightFloor), footFloorMean: mean([leftFloor, rightFloor]),
      supportHeightVariability: mean([sd(leftSupportHeight), sd(rightSupportHeight)]),
      footPitchMean: mean([...leftSupportPitch, ...rightSupportPitch]),
      footPitchAbsoluteMean: mean([...leftSupportPitch, ...rightSupportPitch].map(Math.abs)),
      footPitchVariability: mean([sd(leftSupportPitch), sd(rightSupportPitch)]),
      pelvisSupportDistanceMean: mean(pelvisSupportDistances), pelvisSupportDistanceVariability: sd(pelvisSupportDistances),
      thighLengthMean: mean([mean(segmentLengths.leftThigh), mean(segmentLengths.rightThigh)]),
      shankLengthMean: mean([mean(segmentLengths.leftShank), mean(segmentLengths.rightShank)]),
      footLengthMean: mean([mean(segmentLengths.leftFoot), mean(segmentLengths.rightFoot)]),
      mappingCoverage: Math.min(1, columns.length / 11) * 100, leftFloor, rightFloor,
    },
  };
}

/** Findings refer to the supplied metrics' capture-relative times and mm/s speeds. */
export function detectTrialFindings(trial, metrics, settings = {}) {
  if (!metrics) return [];
  const resolved = { ...BASE, ...trial?.sourceSettings, ...trial?.processingSettings, ...settings };
  const findings = [];
  const runs = (mask, kind, signal, detail) => {
    let start = -1;
    for (let i = 0; i <= mask.length; i++) {
      if (mask[i] && start < 0) start = i;
      if (!mask[i] && start >= 0) {
        findings.push({ id: `${kind}-${signal}-${metrics.originalIndices?.[start] ?? start}`,
          kind, label: `${{left:'左足',right:'右足',pelvis:'骨盆',time:'时间戳'}[signal] || signal} ${{gap:'原始缺失',excluded:'人工排除',spike:'处理后速度超阈值',duplicate:'重复',reversed:'倒序'}[kind] || kind}`, timeStart: metrics.time[start], timeEnd: metrics.time[i - 1],
          sourceFrameStart:(metrics.originalIndices?.[start] ?? start)+1,sourceFrameEnd:(metrics.originalIndices?.[i-1] ?? i-1)+1,detail });
        start = -1;
      }
    }
  };
  for (const signal of ['left', 'right', 'pelvis']) {
    const prefix=signal==='left'?'leftFoot':signal==='right'?'rightFoot':'pelvis';
    runs(metrics.time.map((t,i)=>['X','Y','Z'].some(axis=>!Number.isFinite(numeric(trial.rows[metrics.originalIndices[i]][trial.mapping[prefix+axis]])))),
      'gap', signal, '原始坐标缺失；不推断相邻动作。');
    if (metrics.speeds[signal]) runs(metrics.speeds[signal].map(v => Number.isFinite(v) && v > resolved.spikeSpeed),
      'spike', signal, `Speed exceeds ${resolved.spikeSpeed} mm/s in the supplied metrics.`);
  }
  runs(metrics.time.map(t=>(resolved.excludedRanges || []).some(r=>t>=r.start&&t<=r.end)),'excluded','time','人工排除为处理操作，不等于原始缺失。');
  runs(metrics.time.map(t=>!Number.isFinite(t)),'gap','time','原始时间戳缺失；请按原始帧号复核，不补造时间。');
  runs(metrics.time.map((t,i)=>i>0&&Number.isFinite(t)&&t===metrics.time[i-1]),'duplicate','time','同一时间戳对应多条原始记录，需要人工复核。');
  runs(metrics.time.map((t,i)=>i>0&&Number.isFinite(t)&&t<metrics.time[i-1]),'reversed','time','时间戳倒序；不自动排序或改写原始帧。');
  return findings;
}

/** Normalized x is 0..100, with the anchor at 50. Seconds mode keeps raw samples. */
export function alignedSeries(times, values, { start, end, anchor } = {}, axis = 'seconds', points = 300) {
  const ts = Array.from(times, numeric), vs = Array.from(values, numeric);
  const finite = valid(ts);
  start = Number.isFinite(numeric(start)) ? numeric(start) : finite[0];
  end = Number.isFinite(numeric(end)) ? numeric(end) : finite.at(-1);
  anchor = Number.isFinite(numeric(anchor)) ? numeric(anchor) : start;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return { x: [], values: [] };
  if (axis === 'seconds') {
    const indices = ts.map((_, i) => i).filter(i => ts[i] >= start && ts[i] <= end);
    return { x: indices.map(i => ts[i] - anchor), values: indices.map(i => vs[i]) };
  }
  const count = Math.max(2, Math.round(numeric(points)) || 300);
  const pivot = anchor > start && anchor < end;
  const x = Array.from({ length: count }, (_, i) => i / (count - 1) * 100);
  const targets = x.map(p => pivot ? p <= 50 ? start + (anchor - start) * p / 50 :
    anchor + (end - anchor) * (p - 50) / 50 : start + (end - start) * p / 100);
  // Only adjacent original samples may define an interpolation segment.
  const output = targets.map(t => {
    for (let i = 0; i < ts.length; i++) {
      if (Math.abs(ts[i] - t) < 1e-10) return vs[i] ?? NaN;
      if (i && ts[i - 1] < t && t < ts[i] && Number.isFinite(vs[i - 1]) && Number.isFinite(vs[i])) {
        return vs[i - 1] + (vs[i] - vs[i - 1]) * (t - ts[i - 1]) / (ts[i] - ts[i - 1]);
      }
    }
    return NaN;
  });
  return { x, values: output };
}
