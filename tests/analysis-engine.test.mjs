import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTrial, detectTrialFindings, alignedSeries } from '../analysis-engine.mjs';

function fixture(count = 5, unit = 'mm') {
  const factor = unit === 'm' ? 1000 : unit === 'cm' ? 10 : 1;
  const mapping = { time: 'time' };
  const rows = Array.from({ length: count }, (_, i) => {
    const row = { time: 10 + i * .1 };
    for (const prefix of ['leftFoot', 'rightFoot', 'pelvis']) {
      for (const [axis, value] of [['X', i * 10], ['Y', 0], ['Z', prefix === 'pelvis' ? 1000 : 0]]) {
        const key = prefix + axis;
        mapping[key] = key; row[key] = value / factor;
      }
    }
    for (const key of ['leftHip', 'rightHip', 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle',
      'leftFootPitch', 'rightFootPitch', 'trunkTilt']) {
      mapping[key] = key; row[key] = i * 2;
    }
    for (const key of ['leftThigh', 'rightThigh', 'leftShank', 'rightShank', 'leftFoot', 'rightFoot']) {
      mapping[key + 'Length'] = key + 'Length'; row[key + 'Length'] = 400 / factor;
    }
    return row;
  });
  return { rows, mapping, sourceSettings: { unit, fps: 10 }, processingSettings: { smoothing: 1 } };
}
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
const nan = value => assert.ok(Number.isNaN(value), `expected NaN, got ${value}`);

test('empty input returns null', () => {
  assert.equal(analyzeTrial(null), null);
  assert.equal(analyzeTrial({ rows: [] }), null);
});

test('mm/cm/m inputs produce identical positions, lengths, velocity and degree angles', () => {
  for (const unit of ['mm', 'cm', 'm']) {
    const m = analyzeTrial(fixture(5, unit));
    near(m.time[4], .4); near(m.duration, .4);
    near(m.left.x[4], 40); near(m.pelvis.z[0], 1000);
    near(m.summary.leftPath, 40); near(m.speeds.left[1], 100);
    near(m.summary.thighLengthMean, 400); near(m.summary.shankLengthMean, 400);
    near(m.summary.footLengthMean, 400); near(m.angles.leftHip[4], 8);
    near(m.footPitch.left[4], 8); near(m.trunkTilt[4], 8);
    near(m.summary.leftSupportRatio, 100); near(m.summary.hipKneeCoordination, 1);
    near(m.summary.kneeAnkleCoordination, 1); near(m.summary.pelvisSupportDistanceMean, 1000);
    near(m.summary.trunkStability, Math.sqrt(8)); near(m.summary.footPitchMean, 4);
    assert.deepEqual(m.phases, [{ label: 'double', start: 0, end: m.time[4], count: 5 }]);
  }
});

test('result retains every original computeMetrics field plus originalIndices', () => {
  const m = analyzeTrial(fixture());
  assert.deepEqual(Object.keys(m).sort(), ['time', 'duration', 'left', 'right', 'pelvis', 'axes', 'speeds',
    'support', 'phases', 'angles', 'footPitch', 'segmentLengths', 'trunkTilt', 'summary', 'originalIndices','algorithmVersion','lowReference','excludedRanges'].sort());
  assert.deepEqual(Object.keys(m.summary).sort(), ['samples', 'duration', 'estimatedSteps', 'cadence', 'leftPath',
    'rightPath', 'pelvisLateralRange', 'pelvisVerticalRange', 'trunkStability', 'leftSupportRatio',
    'rightSupportRatio', 'hipKneeCoordination', 'kneeAnkleCoordination', 'missingRate', 'spikeRate',
    'floorGap', 'footFloorMean', 'supportHeightVariability', 'footPitchMean', 'footPitchAbsoluteMean',
    'footPitchVariability', 'pelvisSupportDistanceMean', 'pelvisSupportDistanceVariability', 'thighLengthMean',
    'shankLengthMean', 'footLengthMean', 'mappingCoverage', 'leftFloor', 'rightFloor','selectedFrames','excludedFrames','missingCells','totalCells','validFrames'].sort());
});

test('strict blanks and nonnumeric cells remain missing, including the first velocity', () => {
  for (const blank of [null, '', '  ', undefined, false, true, Infinity, 'bad']) {
    const trial = fixture(3);
    trial.rows[0].leftFootX = blank;
    trial.rows[0].leftFootPitch = blank;
    trial.rows[0].leftThighLength = blank;
    const m = analyzeTrial(trial);
    nan(m.left.x[0]); nan(m.speeds.left[0]); nan(m.speeds.left[1]);
    nan(m.footPitch.left[0]); nan(m.segmentLengths.leftThigh[0]);
    assert.equal(m.support.left[0], null);
    assert.equal(m.phases[0].label, 'unknown');
    near(m.summary.leftSupportRatio, 100);
    near(m.summary.missingRate, 3 / (3 * Object.keys(trial.mapping).length) * 100);
  }
});

test('causal moving average preserves missing samples and resets at gaps', () => {
  const trial = fixture(5);
  trial.processingSettings.smoothing = 3;
  trial.rows[2].leftFootX = '';
  trial.rows[2].leftHip = '';
  const m = analyzeTrial(trial);
  assert.deepEqual(m.left.x, [0, 5, NaN, 30, 35]);
  assert.deepEqual(m.angles.leftHip, [0, 1, NaN, 6, 7]);
  nan(m.speeds.left[2]); nan(m.speeds.left[3]);
  near(m.summary.leftPath, 10);
});

test('selection is explicit, inclusive and capture-relative, with original indices', () => {
  const trial = fixture(6);
  trial.analysisSelection = { start: .1, end: .2 };
  assert.equal(analyzeTrial(trial).summary.samples, 6);
  const m = analyzeTrial(trial, {}, { selection: { start: .15, end: .45 } });
  assert.deepEqual(m.originalIndices, [2, 3, 4]);
  near(m.time[0], .2); near(m.time[2], .4); near(m.duration, .2);
  near(m.summary.samples, 3); near(m.summary.leftPath, 20);
  near(m.summary.footPitchMean, 6);
  assert.deepEqual(analyzeTrial(trial, {}, { selection: { start: .1, end: .3 } }).originalIndices, [1, 2, 3]);
});

test('exclusions mask rows and reset smoothing without stitching path, speed or transitions', () => {
  const trial = fixture(5);
  const before = structuredClone(trial);
  const m = analyzeTrial(trial, {}, { settings: { smoothing: 3 },
    selection: { start: 0, end: 1, excludedRanges: [{ start: .15, end: .25 }] } });
  assert.deepEqual(m.originalIndices, [0, 1, 2, 3, 4]);
  assert.deepEqual(m.left.x, [0, 5, NaN, 30, 35]);
  near(m.summary.samples, 4); near(m.summary.missingRate, 0);
  near(m.summary.leftPath, 10); near(m.summary.leftSupportRatio, 100);
  nan(m.speeds.left[2]); nan(m.speeds.left[3]);
  assert.equal(m.phases[1].label, 'unknown'); assert.equal(m.summary.estimatedSteps, 0);
  assert.deepEqual(trial, before);
});

test('isolated valid positions have no valid path segments; missing feet are never flight', () => {
  const trial = fixture(3);
  for (const row of trial.rows) { row.rightFootX = null; }
  trial.rows[1].leftFootX = null;
  const m = analyzeTrial(trial);
  nan(m.summary.leftPath); nan(m.summary.rightPath); nan(m.summary.rightSupportRatio);
  assert.ok(m.phases.every(p => p.label === 'unknown'));
  const excluded = analyzeTrial(trial, {}, { selection: { excludedRanges: [{ start: 0, end: 1 }] } });
  assert.equal(excluded.summary.samples, 0); nan(excluded.summary.leftSupportRatio);
});

test('settings precedence and mapping overrides are local and source rows stay untouched', () => {
  const a = fixture(3), b = fixture(3);
  delete a.mapping.time; delete b.mapping.time;
  a.sourceSettings = { fps: 20, unit: 'cm', verticalAxis: 'Y' };
  a.processingSettings = { smoothing: 2, supportSpeed: 1 };
  const before = structuredClone(a);
  const ma = analyzeTrial(a, { fps: 1, unit: 'm', smoothing: 5 });
  near(ma.time[2], .1); near(ma.left.x[2], 150);
  assert.deepEqual(ma.axes.left.horizontalKeys, ['x', 'z']);
  near(ma.summary.leftSupportRatio, 100 / 3);
  const mb = analyzeTrial(b); near(mb.time[2], .2); near(mb.left.x[2], 20);
  const override = analyzeTrial(a, {}, { settings: { fps: 4, unit: 'mm', smoothing: 1, verticalAxis: 'Z' },
    mapping: { ...a.mapping, leftFootX: 'rightFootZ' } });
  near(override.time[2], .5); near(override.left.x[2], 0);
  assert.deepEqual(a, before);
});

test('mapped irregular timestamp arrays, frame times and explicit timestamps retain original intervals', () => {
  const trial = fixture(4);
  [100, 100.1, 100.3, 100.7].forEach((t, i) => { trial.rows[i].time = t; });
  const m = analyzeTrial(trial); near(m.time[3], .7); near(m.speeds.left[2], 50);
  trial.rows[1].time = ' ';
  const missing = analyzeTrial(trial); nan(missing.time[1]); nan(missing.speeds.left[1]); nan(missing.speeds.left[2]);
  delete trial.mapping.time;
  trial.mapping.frame = 'frame';
  [50, 51, 54, 56].forEach((f, i) => { trial.rows[i].frame = f; });
  near(analyzeTrial(trial).time[2], .4);
  delete trial.mapping.frame;
  trial.timestamps = new Float64Array([8, 8.1, 8.4, 8.6]);
  near(analyzeTrial(trial).time[2], .4);
});

test('findings group gaps and threshold velocities in metric mm/s', () => {
  const trial = fixture(5, 'm');
  trial.rows[2].leftFootX = null;
  const m = analyzeTrial(trial);
  const findings = detectTrialFindings(trial, m, { spikeSpeed: 90 });
  const gap = findings.find(f => f.kind === 'gap' && f.label.startsWith('左足'));
  near(gap.timeStart, .2); near(gap.timeEnd, .2);
  assert.ok(findings.some(f => f.kind === 'spike' && f.label.startsWith('右足')));
  assert.deepEqual(Object.keys(gap).sort(), ['id', 'kind', 'label', 'timeStart', 'timeEnd', 'detail','sourceFrameStart','sourceFrameEnd'].sort());
  assert.equal(gap.sourceFrameStart,3);
  assert.deepEqual(findings, detectTrialFindings(trial, m, { spikeSpeed: 90 }));
  assert.deepEqual(detectTrialFindings(trial, m, { spikeSpeed: 1000 }).filter(f => f.kind === 'spike'), []);
});

test('findings distinguish source gaps, manual exclusions and duplicate or reversed timestamps',()=>{
 const t=fixture(5);t.rows[1].leftFootX=null;t.rows[2].time=t.rows[1].time;t.rows[3].time=t.rows[1].time-.02;
 t.processingSettings.excludedRanges=[{start:0,end:0,reason:'人工排除'}];
 const findings=detectTrialFindings(t,analyzeTrial(t));
 assert.ok(findings.some(f=>f.kind==='gap'&&f.sourceFrameStart===2));
 assert.ok(findings.some(f=>f.kind==='excluded'&&f.sourceFrameStart===1));
 assert.ok(findings.some(f=>f.kind==='duplicate'&&f.sourceFrameStart===3));
 assert.ok(findings.some(f=>f.kind==='reversed'&&f.sourceFrameStart===4));
 assert.ok(!findings.some(f=>f.kind==='gap'&&f.sourceFrameStart===1));
});

test('seconds alignment filters raw observations and retains irregular sampling and gaps', () => {
  assert.deepEqual(alignedSeries([0, .2, .7, 1], [0, NaN, 7, 10], { start: .1, end: 1, anchor: .7 }),
    { x: [-.49999999999999994, 0, .30000000000000004], values: [NaN, 7, 10] });
});

test('normalized alignment places an interior anchor at 50 percent with piecewise linear interpolation', () => {
  const result = alignedSeries([0, 1, 2, 4, 6], [0, 10, 20, 40, 60],
    { start: 0, end: 6, anchor: 2 }, 'normalized', 5);
  assert.deepEqual(result, { x: [0, 25, 50, 75, 100], values: [0, 10, 20, 40, 60] });
});

test('normalized alignment never interpolates across missing values or missing timestamps', () => {
  const result = alignedSeries([0, 1, 2, 3, 4], [0, 1, NaN, 3, 4],
    { start: 0, end: 4, anchor: 2 }, 'normalized', 9);
  assert.deepEqual(result.values, [0, .5, 1, NaN, NaN, NaN, 3, 3.5, 4]);
  const missing = alignedSeries([0, NaN, 2], [0, 1, 2], { start: 0, end: 2, anchor: 1 }, 'normalized', 3);
  nan(missing.values[1]);
  assert.deepEqual(alignedSeries([], []), { x: [], values: [] });
});

test('long capture ranges do not depend on engine argument limits', () => {
  const rows = Array.from({ length: 130000 }, (_, i) => ({ y: i }));
  const m = analyzeTrial({ rows, mapping: { pelvisY: 'y' } }, { smoothing: 1 });
  near(m.summary.pelvisLateralRange, 129999);
  assert.equal(m.summary.samples, rows.length);
});

test('finite motion retains floor percentile, support thresholds, flight and transition formulas', () => {
  const trial = fixture(5);
  for (const row of trial.rows) row.leftFootX = row.rightFootX = 0;
  [0, 100, 0, 100, 0].forEach((z, i) => {
    trial.rows[i].leftFootZ = z; trial.rows[i].rightFootZ = z;
  });
  const m = analyzeTrial(trial);
  near(m.summary.leftFloor, 0); near(m.summary.leftSupportRatio, 20);
  near(m.summary.estimatedSteps, 1); near(m.summary.cadence, 150);
  assert.deepEqual(m.phases.map(p => p.label), ['double', 'flight']);
  near(m.summary.leftPath, 400);
});
