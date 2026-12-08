export const PROJECT_ARCHIVE_TYPE = "jingju-motion-research-project";
export const PROJECT_ARCHIVE_VERSION = 3;

const clone = (value) => structuredClone(value);

function freezeSnapshot(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freezeSnapshot);
    Object.freeze(value);
  }
  return value;
}

export function strictNumeric(value) {
  if (typeof value !== "number" && typeof value !== "string") return NaN;
  if (typeof value === "string" && !value.trim()) return NaN;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

// Precedence is defaults < source settings < per-trial processing settings.
export function settingsForTrial(trial, defaults = {}) {
  return clone({ ...defaults, ...trial?.sourceSettings, ...trial?.processingSettings });
}

function processingSnapshot(trial, settings, reason, name) {
  return freezeSnapshot({
    id: makeId("processing"), name, reason, createdAt: new Date().toISOString(),
    settings: clone({algorithmVersion:'kinematics-v3',excludedRanges:[],...settings}), mapping: clone(trial.mapping || {}),
    sourceSettings: clone(trial.sourceSettings || {}),
    heightCalibration: clone(trial.heightCalibration ?? null),
  });
}

// Legacy derived data retains its existing calibration; no raw baseline is invented.
export function ensureProcessingBaseline(trial, defaults = {}) {
  if (!Array.isArray(trial.processingVersions)) trial.processingVersions = [];
  if (!trial.processingVersions.length) {
    trial.processingVersions.push(processingSnapshot(trial, settingsForTrial(trial, defaults), "baseline", "Baseline"));
  }
  trial.processingVersions.forEach(freezeSnapshot);
  const active = trial.processingVersions.find((version) => version.id === trial.activeProcessingVersionId);
  if (!active) trial.activeProcessingVersionId = trial.processingVersions[0].id;
  return trial.processingVersions[0];
}

export function createProcessingVersion(trial, settings, reason = "") {
  ensureProcessingBaseline(trial);
  const active = trial.processingVersions.find((version) => version.id === trial.activeProcessingVersionId);
  const resolved = { ...settingsForTrial(trial, active?.settings), ...settings };
  const version = processingSnapshot(trial, resolved, reason, `Version ${trial.processingVersions.length + 1}`);
  trial.processingVersions.push(version);
  trial.processingSettings = clone(version.settings);
  trial.activeProcessingVersionId = version.id;
  return version;
}

// Configuration only: the caller must adjust raw/derived row heights separately.
export function restoreProcessingVersion(trial, id) {
  const version = trial.processingVersions?.find((item) => item.id === id);
  if (!version) return null;
  trial.mapping = clone(version.mapping || {});
  trial.sourceSettings = clone(version.sourceSettings || {});
  trial.processingSettings = clone(version.settings || {});
  trial.heightCalibration = clone(version.heightCalibration ?? null);
  trial.activeProcessingVersionId = version.id;
  return version;
}

// Inclusive row indices. Missing bounds select the full loaded range.
export function selectionRange(trial, selection = {}) {
  const count = trial?.rows?.length || 0;
  if (!count) return null;
  const bound = (value, fallback) => {
    const number = strictNumeric(value);
    return Number.isFinite(number) ? Math.max(0, Math.min(count - 1, Math.floor(number))) : fallback;
  };
  const start = bound(selection?.startIndex, 0);
  const end = bound(selection?.endIndex, count - 1);
  return { startIndex: Math.min(start, end), endIndex: Math.max(start, end) };
}

// maxPoints is a soft cap: endpoints, run extrema and gap markers take priority.
export function minMaxDownsample(points, maxPoints = 1000) {
  if (!Array.isArray(points)) return [];
  const limit = Math.max(2, Math.floor(strictNumeric(maxPoints) || 1000));
  if (points.length <= limit) return points.slice();
  const keep = new Set();
  const runs = [];
  let start = null;
  let inGap = false;
  points.forEach((point, index) => {
    const valid = Number.isFinite(strictNumeric(point?.x)) && Number.isFinite(strictNumeric(point?.y));
    if (valid) {
      if (start === null) start = index;
      inGap = false;
    } else {
      if (start !== null) runs.push([start, index - 1]);
      start = null;
      if (!inGap) keep.add(index);
      inGap = true;
    }
  });
  if (start !== null) runs.push([start, points.length - 1]);
  const validCount = runs.reduce((sum, [a, b]) => sum + b - a + 1, 0);
  for (const [a, b] of runs) {
    keep.add(a); keep.add(b);
    const buckets = Math.max(1, Math.floor((limit - keep.size) * (b - a + 1) / Math.max(1, validCount) / 2));
    for (let bucket = 0; bucket < buckets; bucket++) {
      const lo = a + Math.floor((b - a + 1) * bucket / buckets);
      const hi = a + Math.floor((b - a + 1) * (bucket + 1) / buckets);
      let min = lo, max = lo;
      for (let index = lo + 1; index < hi; index++) {
        if (strictNumeric(points[index].y) < strictNumeric(points[min].y)) min = index;
        if (strictNumeric(points[index].y) > strictNumeric(points[max].y)) max = index;
      }
      keep.add(min); keep.add(max);
    }
  }
  return [...keep].sort((a, b) => a - b).map((index) => points[index]);
}

const PLACEHOLDER_VALUES = new Set(["", "待填写", "未填写", "未知"]);

function makeId(prefix) {
  if (globalThis.crypto?.randomUUID) return `${prefix}-${globalThis.crypto.randomUUID()}`;
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function createResearchProject(overrides = {}) {
  const projectId = overrides.id || makeId("project");
  const batchId = overrides.activeBatchId || makeId("batch");
  const createdAt = overrides.createdAt || new Date().toISOString();
  return {
    archiveType: PROJECT_ARCHIVE_TYPE,
    archiveVersion: PROJECT_ARCHIVE_VERSION,
    id: projectId,
    title: "船底靴动作数字化采集方法研究",
    caseStudy: "《四郎探母》萧太后“盗令”",
    researchBoundary:
      "平台整理运动学证据、处理记录与人工复核材料，不自动生成论文结论。",
    createdAt,
    updatedAt: createdAt,
    activeBatchId: batchId,
    batches: [
      {
        id: batchId,
        name: "采集批次 1",
        stage: "planned",
        date: "",
        location: "",
        operator: "",
        protocolVersion: "",
        trialIds: [],
      },
    ],
    comparisonIds: [],
    trialReferences: [],
    comparisonReferences: [],
    evidence: [],
    researchIssues: [],
    thesisAssets: [],
    analysisSelections: [],
    capturePlan: [],
    resourceLinks: [],
    ...overrides,
  };
}

export function normalizeResearchProject(project, trials = []) {
  const normalized = createResearchProject(project || {});
  normalized.archiveVersion = Math.max(PROJECT_ARCHIVE_VERSION, Number(project?.archiveVersion) || 1);
  for (const key of ["trialReferences", "comparisonReferences", "evidence", "researchIssues", "thesisAssets", "analysisSelections", "capturePlan", "resourceLinks"]) {
    normalized[key] = clone(Array.isArray(normalized[key]) ? normalized[key] : []);
  }
  normalized.batches = Array.isArray(project?.batches) && project.batches.length
    ? project.batches.map((batch) => ({
        ...clone(batch),
        id: batch.id || makeId("batch"),
        name: batch.name || "未命名采集批次",
        date: batch.date || "",
        stage: batch.stage || "planned",
        location: batch.location || "",
        operator: batch.operator || "",
        protocolVersion: batch.protocolVersion || "",
        trialIds: Array.isArray(batch.trialIds) ? [...new Set(batch.trialIds)] : [],
      }))
    : normalized.batches;
  if (!normalized.batches.some((batch) => batch.id === normalized.activeBatchId)) {
    normalized.activeBatchId = normalized.batches[0].id;
  }
  const assigned = new Set(normalized.batches.flatMap((batch) => batch.trialIds));
  const activeBatch = normalized.batches.find((batch) => batch.id === normalized.activeBatchId);
  trials.forEach((trial) => {
    if (trial?.id && !assigned.has(trial.id)) {
      activeBatch.trialIds.push(trial.id);
      assigned.add(trial.id);
    }
  });
  return normalized;
}

export function attachTrialToProject(project, trialId, batchId = project?.activeBatchId) {
  if (!project || !trialId) return project;
  project.batches.forEach((batch) => {
    batch.trialIds = batch.trialIds.filter((id) => id !== trialId);
  });
  const target = project.batches.find((batch) => batch.id === batchId) || project.batches[0];
  if (target && !target.trialIds.includes(trialId)) target.trialIds.push(trialId);
  project.activeBatchId = target?.id || project.activeBatchId;
  project.updatedAt = new Date().toISOString();
  return project;
}

export function isPlaceholder(value) {
  return PLACEHOLDER_VALUES.has(String(value ?? "").trim());
}

export function trialRequiredFindings(trial) {
  if (!trial) return [{ key: "trial", label: "尚未选择采集条目" }];
  const fields = [
    ["performer", "采集对象"],
    ["footwear", "鞋具"],
    ["play", "剧目"],
    ["role", "角色"],
    ["passage", "动作段落"],
    ["markerPlan", "点位与脚部配置"],
  ];
  const findings = fields
    .filter(([key]) => isPlaceholder(trial.metadata?.[key])
      || /待填写|待核对|未确认|未知/.test(String(trial.metadata?.[key] ?? "")))
    .map(([key, label]) => ({ key, label }));
  if (trial.metadata?.footwearConfirmed === false) {
    findings.push({ key: "footwearConfirmation", label: "穿戴状态确认" });
  }
  return findings;
}

export function trialWorkflowState(trial, summary = {}) {
  const findings = trialRequiredFindings(trial);
  const mappingCount = Object.values(trial?.mapping || {}).filter(Boolean).length;
  const reviewItems = [];
  if (Number(summary.missingRate) > 2) reviewItems.push("缺失率超过 2%，需要回查遮挡与补点记录");
  if (Number(summary.spikeRate) > 0.2) reviewItems.push("脚部轨迹存在速度跳变，需要回查标记交换");
  if (Number(summary.floorGap) > 15) reviewItems.push("左右低位基准差超过 15 mm，需要复核坐标基准");
  return {
    metadata: findings.length ? "incomplete" : "complete",
    dataState: trial?.heightCalibration?.applied ? "derived" : "parsed",
    mappingCount,
    reviewItems,
    readyForAnalysis: Boolean(trial?.rows?.length && mappingCount >= 8),
    readyForArchive: findings.length === 0 && Boolean(trial?.rows?.length),
    findings,
  };
}

export function comparisonGateState(checks = []) {
  if (!checks.length) return { status: "unknown", label: "尚未建立可比性检查", pending: 0 };
  const failed = checks.filter(
    (check) => check.status === "not-met" || (!check.status && check.pass === false),
  );
  const pending = checks.filter(
    (check) => check.status === "pending" || check.status === "unknown" || check.pass == null,
  );
  if (failed.length) {
    return { status: "exploratory", label: "仅可作探索性查看", pending: failed.length + pending.length };
  }
  if (pending.length) {
    return { status: "pending", label: "可比条件待确认", pending: pending.length };
  }
  return { status: "confirmed", label: "可比条件已确认", pending: 0 };
}

export function migrateTrialArchive(payload) {
  const record = payload?.trial || payload;
  if (!record || !Array.isArray(record.rows) || !Array.isArray(record.columns)) {
    throw new Error("档案缺少逐帧数据或字段定义");
  }
  const algorithm=record.processingSettings?.algorithmVersion;
  if(algorithm&&!['kinematics-v2','kinematics-v3'].includes(algorithm))throw new Error(`不支持的算法版本 ${algorithm}，请使用对应版本的平台读取。`);
  return {
    ...record,
    id: record.id || makeId("trial"),
    metadata: {
      performer: "待填写",
      footwear: "待填写",
      play: "待填写",
      role: "待填写",
      passage: "待填写",
      markerPlan: "待填写",
      captureDate: "",
      notes: "",
      ...(record.metadata || {}),
    },
    mapping: record.mapping || {},
    processingRevisions: Array.isArray(record.processingRevisions)
      ? record.processingRevisions
      : payload?.processingTrace
        ? [{ id: makeId("revision"), type: "legacy-import", createdAt: payload.generatedAt || "", detail: payload.processingTrace }]
        : [],
    sourceFingerprint: record.sourceFingerprint || null,
    processingSettings:{...record.sourceSettings,...record.processingSettings,algorithmVersion:record.processingSettings?.algorithmVersion || 'kinematics-v2'},
    processingVersions:(record.processingVersions || []).map(v=>({...v,settings:{...v.settings,algorithmVersion:v.settings?.algorithmVersion || 'kinematics-v2'}})),
  };
}

export function buildProjectManifest(project, context = {}) {
  const trials = Array.isArray(context.trials) ? context.trials : [];
  const normalized = normalizeResearchProject(project, trials);
  const references = new Map(normalized.trialReferences.map((item) => [item.id, item]));
  for (const trial of trials) {
    if (!trial?.id) continue;
    const previous = references.get(trial.id) || {};
    const reference = { ...previous, id: trial.id };
    for (const key of ["name", "source", "archiveName"]) {
      if (trial[key] !== undefined) reference[key] = clone(trial[key]);
    }
    reference.sourceFingerprint = trial.sourceFingerprint === undefined
      ? previous.sourceFingerprint ?? null : clone(trial.sourceFingerprint);
    if (trial.metadata !== undefined) reference.metadata = { ...previous.metadata, ...clone(trial.metadata) };
    if (Array.isArray(trial.rows)) reference.rowCount = trial.rows.length;
    if (Array.isArray(trial.processingRevisions)) reference.processingRevisionCount = trial.processingRevisions.length;
    if (Array.isArray(trial.processingVersions)) reference.processingVersionCount = trial.processingVersions.length;
    if (trial.activeProcessingVersionId !== undefined) reference.activeProcessingVersionId = trial.activeProcessingVersionId;
    for(const key of ['workspaceName','baseArchiveName','videoAssociation','analysisSelection','resourceLinks','planId','saveState'])if(trial[key]!==undefined)reference[key]=clone(trial[key]);
    if (Object.hasOwn(trial, "heightCalibration") || Array.isArray(trial.rows)) {
      reference.dataState = trial.heightCalibration?.applied ? "derived" : "parsed";
    }
    references.set(trial.id, reference);
  }
  return {
    ...normalized,
    archiveType: PROJECT_ARCHIVE_TYPE,
    archiveVersion: PROJECT_ARCHIVE_VERSION,
    updatedAt: new Date().toISOString(),
    trialReferences: [...references.values()],
    comparisonReferences: clone(Array.isArray(context.comparisons) ? context.comparisons : normalized.comparisonReferences),
    evidence: clone(Array.isArray(context.evidence) ? context.evidence : normalized.evidence),
  };
}
