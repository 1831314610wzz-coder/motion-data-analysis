import test from "node:test";
import assert from "node:assert/strict";

import {
  attachTrialToProject,
  buildProjectManifest,
  comparisonGateState,
  createResearchProject,
  normalizeResearchProject,
  settingsForTrial,
  ensureProcessingBaseline,
  createProcessingVersion,
  restoreProcessingVersion,
  selectionRange,
  minMaxDownsample,
  strictNumeric,
  migrateTrialArchive,
  trialRequiredFindings,
  trialWorkflowState,
} from "../workspace-model.mjs";

function completeTrial(overrides = {}) {
  return {
    id: "trial-a",
    name: "盗令-薄底",
    source: "D:/capture/a.fbx",
    columns: ["time", "lfoot_x"],
    rows: [{ time: 0, lfoot_x: 1 }],
    mapping: { time: "time", leftFootX: "lfoot_x" },
    metadata: {
      performer: "演员甲",
      footwear: "薄底状态",
      play: "四郎探母",
      role: "萧太后",
      passage: "盗令",
      markerPlan: "方案 v1",
    },
    ...overrides,
  };
}

test("project manifest stores references instead of frame rows", () => {
  const project = createResearchProject({ id: "project-a" });
  const trial = completeTrial();
  attachTrialToProject(project, trial.id);
  const manifest = buildProjectManifest(project, { trials: [trial], evidence: [] });
  assert.equal(manifest.trialReferences.length, 1);
  assert.equal(manifest.trialReferences[0].rowCount, 1);
  assert.equal("rows" in manifest.trialReferences[0], false);
  assert.deepEqual(manifest.batches[0].trialIds, [trial.id]);
});

test("comparison gate distinguishes pending and not-met checks", () => {
  assert.equal(comparisonGateState([{ status: "confirmed", pass: true }]).status, "confirmed");
  assert.equal(comparisonGateState([{ status: "pending", pass: false }]).status, "pending");
  assert.equal(comparisonGateState([{ status: "unknown", pass: false }]).status, "pending");
  assert.equal(comparisonGateState([{ status: "not-met", pass: false }]).status, "exploratory");
});

test("legacy trial archives migrate without changing source rows", () => {
  const rows = [{ time: 0, value: 12 }];
  const migrated = migrateTrialArchive({
    generatedAt: "2026-01-01T00:00:00Z",
    trial: { name: "legacy", columns: ["time", "value"], rows, mapping: {} },
    processingTrace: { dataState: "parsed-source-data" },
  });
  assert.deepEqual(migrated.rows, rows);
  assert.equal(migrated.processingRevisions[0].type, "legacy-import");
  assert.equal(migrated.metadata.performer, "待填写");
});

test("workflow readiness uses explicit findings rather than a score", () => {
  const incomplete = completeTrial({ metadata: { ...completeTrial().metadata, performer: "待填写" } });
  assert.deepEqual(trialRequiredFindings(incomplete).map((item) => item.key), ["performer"]);
  const workflow = trialWorkflowState(incomplete, { missingRate: 3, spikeRate: 0, floorGap: 0 });
  assert.equal(workflow.readyForArchive, false);
  assert.match(workflow.reviewItems[0], /缺失率/);
  assert.equal("score" in workflow, false);
});

test("imported source defaults require an actual point scheme and footwear confirmation", () => {
  const trial = completeTrial({ metadata: {
    ...completeTrial().metadata,
    footwear: "船底靴（来源文件标签）",
    footwearConfirmed: false,
    markerPlan: "FBX 骨骼动画自动解析，点位与脚部配置待核对",
  } });
  const before = structuredClone(trial);
  assert.deepEqual(trialRequiredFindings(trial), [
    { key: "markerPlan", label: "点位与脚部配置" },
    { key: "footwearConfirmation", label: "穿戴状态确认" },
  ]);
  assert.equal(trialWorkflowState(trial).readyForArchive, false);
  assert.deepEqual(trial, before);
  trial.metadata.footwearConfirmed = true;
  assert.equal(trialWorkflowState(trial).readyForArchive, false);
  trial.metadata.footwearConfirmed = false;
  trial.metadata.markerPlan = "方案 v2，左右脚跟与前足标记，脚段映射表 A";
  assert.equal(trialWorkflowState(trial).readyForArchive, false);
  trial.metadata.footwearConfirmed = true;
  assert.equal(trialWorkflowState(trial).readyForArchive, true);
  assert.equal(trial.metadata.footwear, before.metadata.footwear);
});

test("required metadata detects embedded unresolved status without changing stored labels", () => {
  for (const key of ["performer", "footwear", "play", "role", "passage", "markerPlan"]) {
    for (const status of ["待填写", "待核对", "未确认", "未知"]) {
      const trial = completeTrial({ metadata: { ...completeTrial().metadata, [key]: `FBX 来源（${status}）` } });
      const before = structuredClone(trial);
      assert.deepEqual(trialRequiredFindings(trial).map((finding) => finding.key), [key]);
      assert.equal(trialWorkflowState(trial).readyForArchive, false);
      assert.deepEqual(trial, before);
    }
  }
});

test("legacy archives do not acquire a false footwear confirmation flag", () => {
  const trial = migrateTrialArchive(completeTrial());
  assert.equal(Object.hasOwn(trial.metadata, "footwearConfirmed"), false);
  assert.deepEqual(trialRequiredFindings(trial), []);
  assert.equal(trialWorkflowState(trial).readyForArchive, true);
  assert.equal(Object.hasOwn(trial.metadata, "footwearConfirmed"), false);
});

test("v1 project upgrades additively with blank dates and planned batches", () => {
  const legacy = {
    archiveVersion: 1, id: "legacy", future: { retained: true }, activeBatchId: "b",
    batches: [{ id: "b", date: "", futureBatch: { value: 12 }, trialIds: ["unloaded"] }],
    trialReferences: [{ id: "unloaded", sourceFingerprint: null, metadata: { captureDate: "" } }],
  };
  const before = structuredClone(legacy);
  const project = normalizeResearchProject(legacy);
  assert.equal(project.archiveVersion, 3);
  assert.equal(project.batches[0].stage, "planned");
  assert.equal(project.batches[0].date, "");
  assert.deepEqual(project.future, legacy.future);
  assert.deepEqual(project.batches[0].futureBatch, { value: 12 });
  for (const field of ["researchIssues", "thesisAssets", "analysisSelections"]) assert.deepEqual(project[field], []);
  assert.deepEqual(legacy, before);
  assert.equal(normalizeResearchProject({ ...legacy, archiveVersion: 8 }).archiveVersion, 8);
  for (const stage of ["planned", "preliminary", "formal"]) {
    assert.equal(normalizeResearchProject({ batches: [{ stage }] }).batches[0].stage, stage);
  }
});

test("partial project restore merges references by id and retains evidence unless replaced", () => {
  const project = createResearchProject({
    trialReferences: [
      { id: "trial-a", archiveName: "old.json", future: 42, metadata: { captureDate: "", retained: true } },
      { id: "unloaded", archiveName: "unloaded.json", sourceFingerprint: null, rowCount: 80 },
    ],
    comparisonReferences: [{ id: "comparison", trialIds: ["trial-a", "unloaded"] }],
    evidence: [{ id: "evidence", trialId: "unloaded" }],
    researchIssues: [{ id: "issue", trialId: "unloaded" }],
    thesisAssets: [{ id: "asset", imageUrl: "/api/research-image?name=hash.png" }],
    analysisSelections: [{ id: "selection", trialId: "unloaded" }],
  });
  const before = structuredClone(project);
  const manifest = buildProjectManifest(project, { trials: [completeTrial()] });
  assert.equal(manifest.archiveVersion, 3);
  assert.equal(manifest.trialReferences.length, 2);
  assert.equal(manifest.trialReferences[0].archiveName, "old.json");
  assert.equal(manifest.trialReferences[0].future, 42);
  assert.equal(manifest.trialReferences[0].metadata.captureDate, "");
  assert.deepEqual(manifest.trialReferences[1], project.trialReferences[1]);
  for (const field of ["comparisonReferences", "evidence", "researchIssues", "thesisAssets", "analysisSelections"]) {
    assert.deepEqual(manifest[field], project[field]);
  }
  manifest.evidence[0].id = "changed";
  assert.deepEqual(project, before);
  const replaced = buildProjectManifest(project, { comparisons: [], evidence: [] });
  assert.deepEqual(replaced.comparisonReferences, []);
  assert.deepEqual(replaced.evidence, []);
  assert.equal(replaced.trialReferences.length, 2);
});

test("reference fingerprints stay unknown and missing source dates are never inferred", () => {
  const trial = completeTrial({ sourceFingerprint: null, metadata: { captureDate: "" } });
  const reference = buildProjectManifest(createResearchProject(), { trials: [trial] }).trialReferences[0];
  assert.equal(reference.sourceFingerprint, null);
  assert.equal(reference.metadata.captureDate, "");
  assert.equal(migrateTrialArchive(trial).metadata.captureDate, "");
});

test("per-trial settings merge independently without aliasing defaults", () => {
  const defaults = { fps: 60, unit: "mm", filter: { cutoff: 3 } };
  const trial = completeTrial({ sourceSettings: { fps: 120 }, processingSettings: { fps: 100 } });
  const settings = settingsForTrial(trial, defaults);
  assert.deepEqual(settings, { fps: 100, unit: "mm", filter: { cutoff: 3 } });
  settings.filter.cutoff = 9;
  assert.equal(defaults.filter.cutoff, 3);
  assert.equal(settingsForTrial(completeTrial(), defaults).fps, 60);
});

test("baseline and versions are immutable full snapshots; restore leaves rows to caller", () => {
  const trial = completeTrial({
    sourceSettings: { fps: 120, unit: "mm" },
    heightCalibration: { applied: true, offsetRaw: 12, columns: ["lfoot_z"] },
  });
  const rows = trial.rows;
  const baseline = ensureProcessingBaseline(trial, { threshold: 5 });
  assert.equal(ensureProcessingBaseline(trial), baseline);
  assert.equal(trial.activeProcessingVersionId, baseline.id);
  assert.equal(baseline.heightCalibration.offsetRaw, 12);
  assert.equal(baseline.settings.threshold, 5);
  assert.throws(() => { baseline.heightCalibration.offsetRaw = 8; }, TypeError);
  trial.mapping.leftFootX = "other";
  trial.heightCalibration.offsetRaw = 20;
  const settings = { fps: 200, filter: { cutoff: 8 } };
  const next = createProcessingVersion(trial, settings, "footwear alignment");
  settings.filter.cutoff = 100;
  assert.equal(next.settings.filter.cutoff, 8);
  assert.equal(next.settings.threshold, 5);
  assert.equal(trial.processingSettings.fps, 200);
  assert.equal(next.reason, "footwear alignment");
  assert.ok(next.name && next.createdAt && next.id);
  assert.equal(restoreProcessingVersion(trial, baseline.id), baseline);
  assert.deepEqual(trial.mapping, baseline.mapping);
  assert.deepEqual(trial.sourceSettings, baseline.sourceSettings);
  assert.deepEqual(trial.processingSettings, baseline.settings);
  assert.deepEqual(trial.heightCalibration, baseline.heightCalibration);
  assert.equal(trial.rows, rows);
  trial.heightCalibration.columns.push("other");
  assert.deepEqual(baseline.heightCalibration.columns, ["lfoot_z"]);
  const before = structuredClone(trial);
  assert.equal(restoreProcessingVersion(trial, "absent"), null);
  assert.deepEqual(trial, before);
});

test("processing history retains more than 80 versions and restores earlier versions", () => {
  const trial = completeTrial();
  const first = ensureProcessingBaseline(trial, { fps: 60 });
  for (let i = 0; i < 100; i++) createProcessingVersion(trial, { fps: i + 1 }, "revision");
  assert.equal(trial.processingVersions.length, 101);
  assert.equal(new Set(trial.processingVersions.map((version) => version.id)).size, 101);
  assert.equal(restoreProcessingVersion(trial, first.id), first);
  assert.equal(trial.processingSettings.fps, 60);
  const imported = structuredClone(trial);
  ensureProcessingBaseline(imported);
  assert.equal(imported.processingVersions.length, 101);
  assert.ok(Object.isFrozen(imported.processingVersions[0].settings));
});

test("strict numeric parsing never turns missing values into zero", () => {
  for (const value of ["", "  ", null, undefined, NaN, Infinity, -Infinity, "NaN", "Infinity", {}, [], true]) {
    assert.ok(Number.isNaN(strictNumeric(value)), String(value));
  }
  for (const [value, expected] of [[0, 0], ["0", 0], [" -1.25 ", -1.25], ["1e3", 1000]]) {
    assert.equal(strictNumeric(value), expected);
  }
});

test("selection clamps and orders inclusive row indices", () => {
  const trial = { rows: Array(10).fill({}) };
  assert.deepEqual(selectionRange(trial), { startIndex: 0, endIndex: 9 });
  assert.deepEqual(selectionRange(trial, { startIndex: 20, endIndex: -2 }), { startIndex: 0, endIndex: 9 });
  assert.deepEqual(selectionRange(trial, { startIndex: 6.5, endIndex: 3 }), { startIndex: 3, endIndex: 6 });
  assert.deepEqual(selectionRange(trial, { startIndex: "", endIndex: null }), { startIndex: 0, endIndex: 9 });
  assert.equal(selectionRange({ rows: [] }), null);
});

test("min/max downsampling retains extremes and missing gaps in chronological order", () => {
  const points = Array.from({ length: 10000 }, (_, x) => ({ x, y: Math.sin(x) }));
  points[123].y = -1000;
  points[8999].y = 2000;
  for (const index of [2000, 2001, 2002]) points[index].y = null;
  points[5000].y = "";
  points[7000].y = NaN;
  const original = structuredClone(points);
  const result = minMaxDownsample(points, 100);
  assert.ok(result.length <= 100);
  for (const index of [0, 123, 1999, 2000, 2003, 4999, 5000, 5001, 6999, 7000, 7001, 8999, 9999]) {
    assert.ok(result.includes(points[index]), `missing ${index}`);
  }
  assert.ok(result.every((point, index) => index === 0 || point.x > result[index - 1].x));
  assert.deepEqual(points, original);
  assert.deepEqual(minMaxDownsample([]), []);
  assert.deepEqual(minMaxDownsample(points.slice(0, 4)), points.slice(0, 4));
});

test("gap boundaries take priority when the point budget is too small", () => {
  const points = [{ x: 0, y: null }, { x: 1, y: 5 }, { x: 2, y: undefined }, { x: 3, y: 8 }, { x: 4, y: NaN }];
  assert.deepEqual(minMaxDownsample(points, 2), points);
});
