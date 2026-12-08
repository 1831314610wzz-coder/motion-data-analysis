import { parseFbxFile } from "./fbx-parser.js?v=20261024-02";
import { destroyFbxViewer, mountFbxViewer } from "./fbx-viewer.js?v=20261024-03";
import {
  attachTrialToProject,
  buildProjectManifest,
  comparisonGateState,
  createResearchProject,
  migrateTrialArchive,
  normalizeResearchProject,
  trialRequiredFindings,
  trialWorkflowState,
  settingsForTrial,
  ensureProcessingBaseline,
  createProcessingVersion,
  restoreProcessingVersion,
  strictNumeric,
} from "./workspace-model.mjs?v=20261024-02";
import { analyzeTrial, detectTrialFindings, ANALYSIS_VERSION } from './analysis-engine.mjs';
import { buildTrialWorkspace,commitTrialWorkspace,applyTrialWorkspace } from './trial-workspace.mjs';
import { studentCaptureTemplate,retakePlan,suggestPlanPairs,CATEGORIES,PLAN_STATES,RESOURCE_KINDS } from './capture-plan.mjs';
import { createTimeController,nextTimestamp,videoTransform,dataTime } from './time-controller.mjs';
import { renderVideoPanel,bindVideos,synchronizeVideo,captureVideoFrame } from './research-video.mjs';
import {problemPackageFiles} from './problem-bundles.mjs';
import { renderProjectOverview, renderCaptureLibrary, renderProcessingWorkspace, renderResearchComparison, bindResearchWorkspace, paintWorkspaceCharts, chartDefinitions, comparisonCharts, drawResearchChart, batchRecords, renderDataRows } from './research-workspace.mjs';
import { renderThesisMaterials, bindThesisMaterials, buildThesisBundle, createThesisMarkdown, getPackageFiles } from './thesis-materials.mjs';
import { zipSync, strToU8 } from './vendor/libs/fflate.module.js';
import { translateCoordinateRows, restoredComparisonConfiguration, finiteExtent } from './research-session.mjs';
import { disposeWorkspaceCharts } from './interactive-charts.mjs';
import { buildFigureRequest } from './research-figures.mjs';

const VIEW_META = {
  overview: { eyebrow: "研究项目", title: "项目概览" },
  library: { eyebrow: "研究项目", title: "采集资料" },
  import: { eyebrow: "采集档案", title: "导入、校验与处理" },
  analysis: { eyebrow: "研究项目", title: "处理分析" },
  comparison: { eyebrow: "研究项目", title: "对照研究" },
  quality: { eyebrow: "数据复核", title: "点位数据复核" },
  annotations: { eyebrow: "证据标注", title: "关键帧与定性材料互证" },
  report: { eyebrow: "研究项目", title: "论文材料" },
};

const SIGNALS = {
  time: { label: "时间", aliases: ["time", "seconds", "sec", "timestamp", "时间"] },
  frame: { label: "帧号", aliases: ["frame", "frames", "帧", "帧号"] },
  pelvisX: { label: "骨盆 X", aliases: ["pelvis_x", "pelvis:x", "hipcenter_x", "sacrum_x", "骨盆x"] },
  pelvisY: { label: "骨盆 Y", aliases: ["pelvis_y", "pelvis:y", "hipcenter_y", "sacrum_y", "骨盆y"] },
  pelvisZ: { label: "骨盆 Z", aliases: ["pelvis_z", "pelvis:z", "hipcenter_z", "sacrum_z", "骨盆z"] },
  leftFootX: { label: "左脚 X", aliases: ["lfoot_x", "leftfoot_x", "ltoe_x", "lankle_x", "左脚x"] },
  leftFootY: { label: "左脚 Y", aliases: ["lfoot_y", "leftfoot_y", "ltoe_y", "lankle_y", "左脚y"] },
  leftFootZ: { label: "左脚 Z", aliases: ["lfoot_z", "leftfoot_z", "ltoe_z", "lankle_z", "左脚z"] },
  rightFootX: { label: "右脚 X", aliases: ["rfoot_x", "rightfoot_x", "rtoe_x", "rankle_x", "右脚x"] },
  rightFootY: { label: "右脚 Y", aliases: ["rfoot_y", "rightfoot_y", "rtoe_y", "rankle_y", "右脚y"] },
  rightFootZ: { label: "右脚 Z", aliases: ["rfoot_z", "rightfoot_z", "rtoe_z", "rankle_z", "右脚z"] },
  trunkTilt: { label: "躯干倾角", aliases: ["trunk_tilt", "trunkangle", "torso_tilt", "躯干倾角"] },
  leftHip: { label: "左髋角", aliases: ["lhip_angle", "lefthipangle", "hip_l", "左髋角"] },
  rightHip: { label: "右髋角", aliases: ["rhip_angle", "righthipangle", "hip_r", "右髋角"] },
  leftKnee: { label: "左膝角", aliases: ["lknee_angle", "leftkneeangle", "knee_l", "左膝角"] },
  rightKnee: { label: "右膝角", aliases: ["rknee_angle", "rightkneeangle", "knee_r", "右膝角"] },
  leftAnkle: { label: "左踝角", aliases: ["lankle_angle", "leftankleangle", "ankle_l", "左踝角"] },
  rightAnkle: { label: "右踝角", aliases: ["rankle_angle", "rightankleangle", "ankle_r", "右踝角"] },
  leftFootPitch: { label: "左脚底俯仰角", aliases: ["lfoot_pitch", "leftfootpitch", "footpitch_l", "左脚底俯仰角"] },
  rightFootPitch: { label: "右脚底俯仰角", aliases: ["rfoot_pitch", "rightfootpitch", "footpitch_r", "右脚底俯仰角"] },
  leftThighLength: { label: "左大腿骨段长度", aliases: ["lthigh_length", "leftthighlength", "左大腿骨段长度"] },
  rightThighLength: { label: "右大腿骨段长度", aliases: ["rthigh_length", "rightthighlength", "右大腿骨段长度"] },
  leftShankLength: { label: "左小腿骨段长度", aliases: ["lshank_length", "leftshanklength", "左小腿骨段长度"] },
  rightShankLength: { label: "右小腿骨段长度", aliases: ["rshank_length", "rightshanklength", "右小腿骨段长度"] },
  leftFootLength: { label: "左脚段长度", aliases: ["lfoot_length", "leftfootlength", "左脚段长度"] },
  rightFootLength: { label: "右脚段长度", aliases: ["rfoot_length", "rightfootlength", "右脚段长度"] },
};

const DEFAULT_DATA_SOURCE_PATH = "D:\\resource\\作业\\FBX";

const state = {
  currentView: "overview",
  trials: [],
  activeTrialId: "",
  settings: {
    fps: 100,
    verticalAxis: "Z",
    unit: "mm",
    smoothing: 5,
    supportSpeed: 180,
    supportHeight: 32,
    spikeSpeed: 4500,
  },
  annotations: [],
  project: createResearchProject(),
  projects: {
    files: [],
    selectedName: "",
    loading: false,
    error: "",
  },
  trialArchives: {
    files: [],
    selectedName: "",
    loading: false,
    error: "",
  },
  ui: {
    materialsTab: 'assets',
    comparisonMode: 'conditions',
    cursor: 0,
    inspectorOpen: false,
    importStep: 1,
    reportMode: "record",
    analysisGroup: "foot",
    trialSearch: "",
    trialStatusFilter: "all",
    pendingSeekTime: null,
    editingAnnotationId: "",
  },
  comparison: {
    axis: 'seconds',
    alignment: {},
    checkOverrides: {},
    baselineId: "",
    conditionId: "",
    samePerformer: false,
    sameMovement: false,
    sameOrigin: false,
    sameProtocol: false,
  },
  dataSource: {
    path: DEFAULT_DATA_SOURCE_PATH,
    files: [],
    scannedAt: "",
    error: "",
    loading: false,
  },
  comparisonArchives: {
    files: [],
    selectedName: "",
    loading: false,
    error: "",
    message: "",
  },
};

const DEFAULT_ANALYSIS_SETTINGS = Object.freeze({...state.settings,algorithmVersion:ANALYSIS_VERSION,excludedRanges:[]});
let importQueue=[];
let workspaceDrafts={};
const videoFiles=new Map(),timeController=createTimeController();
const videoInput=document.createElement('input');videoInput.type='file';videoInput.accept='video/*';videoInput.hidden=true;document.body.append(videoInput);let videoTrialId='';
videoInput.addEventListener('change',async()=>{
  const file=videoInput.files[0],trial=trialById(videoTrialId);videoInput.value='';if(!file||!trial)return;
  try{
    const identity=await fileFingerprint(file),existing=trial.videoAssociation;
    const match=!!identity.sha256&&existing?.identity?.sha256===identity.sha256;
    if(existing&&!match&&!window.confirm('视频身份不同或无法核实。重新关联将清除原同步锚点，是否继续？'))return;
    if(videoFiles.has(trial.id))URL.revokeObjectURL(videoFiles.get(trial.id).url);
    trial.videoAssociation=match?existing:{identity,anchors:[],basis:'',status:'pending'};
    videoFiles.set(trial.id,{url:URL.createObjectURL(file)});trial.saveState='dirty';await saveWorkspace(trial);render();
  }catch(error){showToast(error.message,'error');}
});
const batchFileInput=document.createElement('input');batchFileInput.type='file';batchFileInput.accept='.fbx,.csv,.txt';batchFileInput.multiple=true;batchFileInput.hidden=true;document.body.append(batchFileInput);
batchFileInput.addEventListener('change',async()=>{
  importQueue=Array.from(batchFileInput.files).map(file=>({file,name:file.name,status:'读取中'}));batchFileInput.value='';state.ui.libraryTab='plan';setView('library');
  const seen=new Set([...state.trials,...state.project.trialReferences].map(t=>t.sourceFingerprint?.sha256).filter(Boolean));
  for(const item of importQueue){try{item.fingerprint=await fileFingerprint(item.file);const hash=item.fingerprint.sha256;item.status=hash&&seen.has(hash)?'重复文件，不导入':'待确认';if(hash)seen.add(hash);}catch(error){item.status='失败';item.error=error.message;}render();}
});
const viewRoot = document.querySelector("#viewRoot");
const trialSelect = document.querySelector("#trialSelect");
const projectSelect = document.querySelector("#projectSelect");
const batchSelect = document.querySelector("#batchSelect");
const contextInspector = document.querySelector("#contextInspector");
const appToast = document.querySelector("#appToast");
const fileInput = document.querySelector("#fileInput");
const runtimeFbxAssets = new Map();
const comparisonFbxViewers = [];
let activeFbxViewer = null;
let workspaceContext = null;
let comparisonPlaying = false;
let comparisonPlayFrame = 0;
let analysisPlaying = false;
let analysisPlayFrame = 0;
let rebindTrialId = '';
const metricsCache = new WeakMap();
timeController.subscribe(time=>synchronizeVideo(viewRoot,activeTrial(),time));
const COMPARISON_ARCHIVE_KEY = "jingju-motion-comparison-archives";

function uid(prefix = "id") {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function showToast(message, tone = "info") {
  if (!appToast) return;
  appToast.textContent = message;
  appToast.className = `app-toast is-${tone}`;
  appToast.hidden = false;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => {
    appToast.hidden = true;
  }, 4200);
}

function activeBatch() {
  return state.project?.batches?.find((batch) => batch.id === state.project.activeBatchId) || null;
}

function recordProcessingRevision(trial, type, detail) {
  if (!trial) return;
  if (!Array.isArray(trial.processingRevisions)) trial.processingRevisions = [];
  trial.processingRevisions.push({
    id: uid("revision"),
    type,
    detail,
    createdAt: new Date().toISOString(),
  });
  metricsCache.delete(trial);
}

async function fileFingerprint(file) {
  const fingerprint = {
    name: file.name,
    size: file.size,
    lastModified: file.lastModified || 0,
    sha256: "",
    status: "pending",
  };
  if (!globalThis.crypto?.subtle) return { ...fingerprint, status: "unavailable" };
  try {
    const buffer = await file.arrayBuffer();
    const hash = await crypto.subtle.digest("SHA-256", buffer);
    fingerprint.sha256 = [...new Uint8Array(hash)]
      .map((value) => value.toString(16).padStart(2, "0"))
      .join("");
    fingerprint.status = "complete";
  } catch (error) {
    fingerprint.status = "failed";
    fingerprint.error = error.message || String(error);
  }
  return fingerprint;
}

function shortHash(fingerprint) {
  return fingerprint?.sha256 ? `${fingerprint.sha256.slice(0, 12)}…` : "待生成";
}

function refreshIcons() {
  window.lucide?.createIcons({
    attrs: {
      "stroke-width": 1.8,
      "aria-hidden": "true",
    },
  });
}

function safeFilename(value) {
  return String(value || "未命名")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 80);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function mean(values) {
  const valid = values.filter(Number.isFinite);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : NaN;
}

function sum(values) {
  return values.filter(Number.isFinite).reduce((total, value) => total + value, 0);
}

function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return NaN;
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function standardDeviation(values) {
  const avg = mean(values);
  if (!Number.isFinite(avg)) return NaN;
  const valid = values.filter(Number.isFinite);
  return Math.sqrt(mean(valid.map((value) => (value - avg) ** 2)));
}

function range(values) {
  const valid = values.filter(Number.isFinite);
  if (!valid.length) return NaN;
  return Math.max(...valid) - Math.min(...valid);
}

function correlation(a, b) {
  const pairs = a
    .map((value, index) => [value, b[index]])
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  if (pairs.length < 3) return NaN;
  const xs = pairs.map((pair) => pair[0]);
  const ys = pairs.map((pair) => pair[1]);
  const mx = mean(xs);
  const my = mean(ys);
  const numerator = sum(pairs.map(([x, y]) => (x - mx) * (y - my)));
  const denominator = Math.sqrt(
    sum(xs.map((x) => (x - mx) ** 2)) * sum(ys.map((y) => (y - my) ** 2)),
  );
  return denominator ? numerator / denominator : NaN;
}

function movingAverage(values, windowSize) {
  const window = Math.max(1, Math.round(windowSize));
  if (window <= 1) return [...values];
  const result = [];
  let running = 0;
  let count = 0;
  const queue = [];
  values.forEach((value) => {
    queue.push(value);
    if (Number.isFinite(value)) {
      running += value;
      count += 1;
    }
    if (queue.length > window) {
      const removed = queue.shift();
      if (Number.isFinite(removed)) {
        running -= removed;
        count -= 1;
      }
    }
    result.push(count ? running / count : NaN);
  });
  return result;
}

function pathLength(x, y, z) {
  let total = 0;
  for (let i = 1; i < x.length; i += 1) {
    if ([x[i], y[i], z[i], x[i - 1], y[i - 1], z[i - 1]].every(Number.isFinite)) {
      total += Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1], z[i] - z[i - 1]);
    }
  }
  return total;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatNumber(value, digits = 1, fallback = "未计算") {
  return Number.isFinite(value) ? value.toFixed(digits) : fallback;
}

function createDemoTrial(options = {}) {
  const {
    name = "萧太后步法演示数据",
    footwear = "船底靴",
    baselineLift = 0,
    asymmetry = 0,
    pitchNoise = 0,
    supportJitter = 0,
    footSegmentScale = 1,
  } = options;
  const fps = 100;
  const duration = 8;
  const rows = [];
  const total = duration * fps;
  const cycleDuration = 1.74;
  const bodySpeed = 255;
  const stride = cycleDuration * bodySpeed;

  function smoothStep(value) {
    return value * value * (3 - 2 * value);
  }

  function demoFoot(t, phaseOffset, lateralBase) {
    const shifted = t + phaseOffset;
    const cycleIndex = Math.floor(shifted / cycleDuration);
    const phase = (shifted % cycleDuration) / cycleDuration;
    const touchdown = cycleIndex * stride - phaseOffset * bodySpeed;
    const stanceRatio = 0.62;
    if (phase < stanceRatio) {
      return {
        x: touchdown,
        y: lateralBase + 4 * Math.sin(phase * Math.PI),
        z: 24,
      };
    }
    const swingPhase = (phase - stanceRatio) / (1 - stanceRatio);
    return {
      x: touchdown + stride * smoothStep(swingPhase),
      y: lateralBase + 8 * Math.sin(swingPhase * Math.PI),
      z: 24 + 86 * Math.sin(swingPhase * Math.PI) ** 1.55,
    };
  }

  for (let i = 0; i < total; i += 1) {
    const t = i / fps;
    const cycle = t * 1.15 * Math.PI * 2;
    const progress = t * bodySpeed;
    const lateral = 54 * Math.sin(cycle * 0.5);
    const pelvisZ = 935 + 17 * Math.sin(cycle * 2) + 6 * Math.sin(cycle * 0.5);
    const leftFoot = demoFoot(t, 0, -72);
    const rightFoot = demoFoot(t, cycleDuration / 2, 72);
    const leftSwingRatio = clamp((leftFoot.z - 24) / 86, 0, 1);
    const rightSwingRatio = clamp((rightFoot.z - 24) / 86, 0, 1);

    rows.push({
      Frame: i + 1,
      Time: t,
      Pelvis_X: progress,
      Pelvis_Y: lateral,
      Pelvis_Z: pelvisZ,
      LFoot_X: leftFoot.x,
      LFoot_Y: leftFoot.y + lateral * 0.1,
      LFoot_Z: leftFoot.z,
      RFoot_X: rightFoot.x,
      RFoot_Y: rightFoot.y + lateral * 0.1,
      RFoot_Z: rightFoot.z,
      Trunk_Tilt: 2.7 * Math.sin(cycle * 0.5) + 0.7 * Math.sin(cycle * 2),
      LHip_Angle: 16 + 17 * Math.sin(cycle),
      RHip_Angle: 16 + 17 * Math.sin(cycle + Math.PI),
      LKnee_Angle: 18 + 29 * leftSwingRatio + 4 * Math.sin(cycle * 2),
      RKnee_Angle: 18 + 29 * rightSwingRatio + 4 * Math.sin(cycle * 2 + Math.PI),
      LAnkle_Angle: 4 + 12 * Math.sin(cycle + 0.5),
      RAnkle_Angle: 4 + 12 * Math.sin(cycle + Math.PI + 0.5),
      LFoot_Pitch:
        2.5 * Math.sin(cycle + 0.35) +
        pitchNoise * Math.sin(cycle * 7.3),
      RFoot_Pitch:
        2.5 * Math.sin(cycle + Math.PI + 0.35) +
        pitchNoise * Math.sin(cycle * 6.7 + 0.4),
      LThigh_Length: 425,
      RThigh_Length: 425,
      LShank_Length: 410,
      RShank_Length: 410,
      LFoot_Length: 170 * footSegmentScale,
      RFoot_Length: 170 * footSegmentScale,
    });
    const row = rows[rows.length - 1];
    const contactJitter = supportJitter * Math.sin(cycle * 9.1);
    row.LFoot_Z += baselineLift + contactJitter;
    row.RFoot_Z += baselineLift + asymmetry - contactJitter * 0.65;
  }

  const columns = Object.keys(rows[0]);
  return {
    id: uid("trial"),
    name,
    source: "平台内置模拟数据",
    sourceSettings: { fps, unit: "mm", verticalAxis: "Z" },
    columns,
    rows,
    mapping: autoMap(columns),
    metadata: {
      performer: "演示演员 A",
      footwear,
      play: "《四郎探母》",
      role: "萧太后",
      passage: "待依据正式采集确定",
      markerPlan: "自定义脚部点位演示",
      captureDate: "2026-06-05",
      notes: "用于验证平台分析流程，不作为论文实验结果。",
    },
  };
}

function createComparisonDemoPair() {
  const baseline = createDemoTrial({
    name: "普通薄底状态演示",
    footwear: "薄底鞋",
  });
  const condition = createDemoTrial({
    name: "厚底靴默认模板演示",
    footwear: "厚底靴",
    baselineLift: 78,
    asymmetry: 22,
    pitchNoise: 4.5,
    supportJitter: 8,
    footSegmentScale: 1.12,
  });
  baseline.metadata.performer = "同一演示演员";
  condition.metadata.performer = "同一演示演员";
  baseline.metadata.passage = "同一动作段落";
  condition.metadata.passage = "同一动作段落";
  baseline.metadata.markerPlan = "普通薄底脚部模板";
  condition.metadata.markerPlan = "厚底靴沿用默认脚部模板";
  baseline.metadata.notes = "对比功能演示数据，不作为论文实验结果。";
  condition.metadata.notes = "人为加入脚部抬升、左右偏差与支撑期波动，仅用于演示比较逻辑。";
  return [baseline, condition];
}

function normalizedHeader(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replaceAll(" ", "")
    .replaceAll("-", "_")
    .replaceAll(".", "_");
}

function autoMap(columns) {
  const mapping = {};
  const normalized = columns.map((column) => [column, normalizedHeader(column)]);
  Object.entries(SIGNALS).forEach(([key, definition]) => {
    const aliases = definition.aliases.map(normalizedHeader);
    const exact = normalized.find(([, header]) => aliases.includes(header));
    const partial = normalized.find(([, header]) =>
      aliases.some((alias) => header.includes(alias) || alias.includes(header)),
    );
    mapping[key] = exact?.[0] || partial?.[0] || "";
  });
  return mapping;
}

function parseCsvLine(line, delimiter) {
  const values = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === delimiter && !quoted) {
      values.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  values.push(current.trim());
  return values;
}

function parseCsv(text) {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length);
  if (lines.length < 2) throw new Error("文件中没有足够的数据行。");

  const candidates = [",", "\t", ";"];
  const delimiter = candidates
    .map((candidate) => ({
      candidate,
      count: parseCsvLine(lines[0], candidate).length,
    }))
    .sort((a, b) => b.count - a.count)[0].candidate;

  const headerIndex = lines
    .slice(0, Math.min(8, lines.length))
    .map((line, index) => {
      const cells = parseCsvLine(line, delimiter);
      const textCells = cells.filter((cell) => cell && !Number.isFinite(Number(cell))).length;
      return { index, cells, score: textCells + cells.length * 0.1 };
    })
    .sort((a, b) => b.score - a.score)[0].index;

  const rawHeaders = parseCsvLine(lines[headerIndex], delimiter);
  const headers = rawHeaders.map((header, index) => header || `Column_${index + 1}`);
  const rows = lines.slice(headerIndex + 1).map((line) => {
    const values = parseCsvLine(line, delimiter);
    const row = {};
    headers.forEach((header, index) => {
      const raw = values[index] ?? "";
      const numeric = Number(raw);
      row[header] = raw !== "" && Number.isFinite(numeric) ? numeric : raw;
    });
    return row;
  });

  const numericRows = rows.filter((row) =>
    headers.some((header) => Number.isFinite(Number(row[header]))),
  );
  if (numericRows.length < 2) throw new Error("没有识别到连续的数值数据。");
  return { columns: headers, rows: numericRows };
}

function activeTrial() {
  return state.trials.find((trial) => trial.id === state.activeTrialId) || null;
}

function getColumn(trial, signal) {
  return trial?.mapping?.[signal] || "";
}

function getValues(trial, signal) {
  const column = getColumn(trial, signal);
  if (!column) return [];
  return trial.rows.map((row) => {
    const value = strictNumeric(row[column]);
    return Number.isFinite(value) ? value : NaN;
  });
}

function getTime(trial) {
  const settings = trialSettings(trial);
  const time = getValues(trial, "time");
  if (time.length && time.some(Number.isFinite)) {
    const first = time.find(Number.isFinite) || 0;
    return time.map((value, index) =>
      Number.isFinite(value) ? value - first : index / settings.fps,
    );
  }
  const frame = getValues(trial, "frame");
  if (frame.length && frame.some(Number.isFinite)) {
    const first = frame.find(Number.isFinite) || 0;
    return frame.map((value, index) =>
      Number.isFinite(value) ? (value - first) / settings.fps : index / settings.fps,
    );
  }
  return trial.rows.map((_, index) => index / settings.fps);
}

function trialSettings(trial) {
  return settingsForTrial(trial, DEFAULT_ANALYSIS_SETTINGS);
}

function unitFactorToMm(settings) {
  if (settings?.unit === "m") return 1000;
  if (settings?.unit === "cm") return 10;
  return 1;
}

function verticalPositionColumns(trial, settings = trialSettings(trial)) {
  const verticalKey = String(settings?.verticalAxis || "Z").toUpperCase();
  return ["pelvis", "leftFoot", "rightFoot"]
    .map((prefix) => getColumn(trial, `${prefix}${verticalKey}`))
    .filter(Boolean);
}

function fbxWorldYColumns(trial) {
  return ["pelvisY", "leftFootY", "rightFootY"]
    .map((signal) => getColumn(trial, signal))
    .filter(Boolean);
}

function calibrationTranslationColumns(trial, settings, estimate) {
  if (estimate?.referenceSource === "fbx-info") {
    const worldYColumns = fbxWorldYColumns(trial);
    if (worldYColumns.length) return worldYColumns;
  }
  return verticalPositionColumns(trial, settings);
}

function estimateFirstFrameGroundOffset(trial, settings = trialSettings(trial)) {
  const factor = unitFactorToMm(settings);
  const fallbackColumns = verticalPositionColumns(trial, settings);
  const worldYColumns = fbxWorldYColumns(trial);
  const firstFrameLowestPointRaw = Number(trial?.fbxInfo?.firstFrameLowestPointRaw);
  if (Number.isFinite(firstFrameLowestPointRaw)) {
    return {
      available: true,
      rowIndex: 0,
      columns: worldYColumns.length ? worldYColumns : fallbackColumns,
      supportHeightRaw: firstFrameLowestPointRaw,
      supportHeightMm: firstFrameLowestPointRaw * factor,
      referenceHeightRaw: firstFrameLowestPointRaw,
      referenceHeightMm: firstFrameLowestPointRaw * factor,
      referenceLabel: "第一帧最低骨骼点",
      referenceSource: "fbx-info",
      referenceNodeName: trial?.fbxInfo?.firstFrameLowestPointNodeName || "",
      referenceTime: 0,
      offsetRaw: firstFrameLowestPointRaw,
      offsetMm: firstFrameLowestPointRaw * factor,
    };
  }

  if (!trial?.rows?.length || !fallbackColumns.length) {
    return {
      available: false,
      reason: "当前数据缺少可用于高度基准校正的骨骼最低点信息或垂直坐标列。",
      columns: fallbackColumns,
    };
  }

  const scanCount = Math.min(30, trial.rows.length);
  for (let index = 0; index < scanCount; index += 1) {
    const values = fallbackColumns
      .map((column) => Number(trial.rows[index]?.[column]))
      .filter(Number.isFinite);
    if (!values.length) continue;
    const minValue = Math.min(...values);
    return {
      available: true,
      rowIndex: index,
      columns: fallbackColumns,
      supportHeightRaw: minValue,
      supportHeightMm: minValue * factor,
      referenceHeightRaw: minValue,
      referenceHeightMm: minValue * factor,
      referenceLabel: "第一帧可识别最低点",
      referenceSource: "row-columns-fallback",
      referenceNodeName: "",
      referenceTime: index / settings.fps,
      offsetRaw: minValue,
      offsetMm: minValue * factor,
    };
  }

  return {
    available: false,
    reason: "前 30 帧中没有找到可用于高度基准校正的有效垂直坐标值。",
    columns: fallbackColumns,
  };
}

function shiftTrialVerticalColumns(trial, columns, deltaRaw) {
  if (!trial?.rows?.length || !columns?.length || !Number.isFinite(deltaRaw)) return;
  trial.rows = translateCoordinateRows(trial.rows,columns,deltaRaw);
}

function calibrationDirection(offsetMm) {
  if (!Number.isFinite(offsetMm) || Math.abs(offsetMm) < 0.001) return "无需平移";
  return offsetMm > 0 ? "整体下移" : "整体上移";
}

function calibrationStatusText(calibration) {
  if (!calibration?.applied) return "未应用";
  return `${calibrationDirection(calibration.offsetMm)} ${formatNumber(Math.abs(calibration.offsetMm), 1)} mm`;
}

function viewerDisplayVerticalOffsetRaw(trial) {
  const offsetRaw = Number(trial?.heightCalibration?.offsetRaw);
  if (!trial?.heightCalibration?.applied || !Number.isFinite(offsetRaw)) return 0;
  return -offsetRaw;
}

function viewerInfoWithCalibration(trial, overrides = {}) {
  return {
    ...(trial?.fbxInfo || {}),
    ...overrides,
    displayVerticalOffsetRaw: viewerDisplayVerticalOffsetRaw(trial),
    displayHeightCalibrationApplied: Boolean(trial?.heightCalibration?.applied),
    displayCalibrationStatus: calibrationStatusText(trial?.heightCalibration),
  };
}

function applyGroundCalibration(trial) {
  if (!trial || trial.heightCalibration?.applied) return false;
  ensureProcessingBaseline(trial,DEFAULT_ANALYSIS_SETTINGS);
  const settings = trialSettings(trial);
  const estimate = estimateFirstFrameGroundOffset(trial, settings);
  if (!estimate.available) {
    showToast(estimate.reason || "当前无法完成高度基准校正。请先核对足部字段。",'error');
    return false;
  }
  const columns = calibrationTranslationColumns(trial, settings, estimate);
  if (!columns.length) {
    showToast("当前未识别到可平移的坐标列，请先核对字段映射。",'error');
    return false;
  }

  shiftTrialVerticalColumns(trial, columns, -estimate.offsetRaw);
  trial.heightCalibration = {
    type: "first-frame-lowest-point-offset",
    label: "第一帧最低骨骼点到地网格的整体校正",
    applied: true,
    appliedAt: new Date().toISOString(),
    verticalAxis: estimate.referenceSource === "fbx-info" ? "Y" : settings.verticalAxis,
    unit: settings.unit,
    groundLevelRaw: 0,
    supportRowIndex: estimate.rowIndex,
    supportColumns: estimate.columns,
    translatedColumns: columns,
    supportHeightRaw: estimate.supportHeightRaw,
    supportHeightMm: estimate.supportHeightMm,
    referenceHeightRaw: estimate.referenceHeightRaw ?? estimate.supportHeightRaw,
    referenceHeightMm: estimate.referenceHeightMm ?? estimate.supportHeightMm,
    referenceLabel: estimate.referenceLabel || "首帧最底端骨骼点",
    referenceSource: estimate.referenceSource || "",
    referenceNodeName: estimate.referenceNodeName || "",
    referenceTime: estimate.referenceTime ?? null,
    offsetRaw: estimate.offsetRaw,
    offsetMm: estimate.offsetMm,
    interpretationBoundary:
      "该处理让第一帧最低骨骼点落到三维地网格上，并按同一偏移修正整段数据的固定高度偏移，不改变骨骼长度、关节角度、脚段方向和约束关系。VSS 骨架、脚段模板和约束仍需在工程软件中复核。",
  };
  recordProcessingRevision(trial, "height-translation", {
    label: "应用整体高度平移",
    offsetMm: estimate.offsetMm,
    translatedColumns: columns,
  });
  createProcessingVersion(trial,trialSettings(trial),'整体高度平移');
  document.body.dataset.lastAction = "applied-ground-calibration";
  persist();
  render();
  return true;
}

function revertGroundCalibration(trial) {
  const calibration = trial?.heightCalibration;
  if (!trial || !calibration?.applied) return false;
  const columns = calibration.translatedColumns?.length
    ? calibration.translatedColumns
    : verticalPositionColumns(trial, trialSettings(trial));
  shiftTrialVerticalColumns(trial, columns, calibration.offsetRaw);
  recordProcessingRevision(trial, "height-translation-reverted", {
    label: "撤销整体高度平移",
    offsetMm: calibration.offsetMm,
  });
  delete trial.heightCalibration;
  createProcessingVersion(trial,trialSettings(trial),'撤销整体高度平移');
  document.body.dataset.lastAction = "reverted-ground-calibration";
  persist();
  render();
  return true;
}

function coordinateSet(trial, prefix, settings = trialSettings(trial)) {
  const factor = settings.unit === "m" ? 1000 : settings.unit === "cm" ? 10 : 1;
  return {
    x: movingAverage(getValues(trial, `${prefix}X`).map((v) => v * factor), state.settings.smoothing),
    y: movingAverage(getValues(trial, `${prefix}Y`).map((v) => v * factor), state.settings.smoothing),
    z: movingAverage(getValues(trial, `${prefix}Z`).map((v) => v * factor), state.settings.smoothing),
  };
}

function coordinateAxes(coords, settings) {
  const verticalKey = settings.verticalAxis.toLowerCase();
  const horizontalKeys = ["x", "y", "z"].filter((key) => key !== verticalKey);
  return {
    vertical: coords[verticalKey],
    h1: coords[horizontalKeys[0]],
    h2: coords[horizontalKeys[1]],
    horizontalKeys,
  };
}

function speeds(coords, time) {
  const result = [0];
  for (let i = 1; i < time.length; i += 1) {
    const dt = time[i] - time[i - 1];
    if (
      dt > 0 &&
      [coords.x[i], coords.y[i], coords.z[i], coords.x[i - 1], coords.y[i - 1], coords.z[i - 1]].every(
        Number.isFinite,
      )
    ) {
      result.push(
        Math.hypot(
          coords.x[i] - coords.x[i - 1],
          coords.y[i] - coords.y[i - 1],
          coords.z[i] - coords.z[i - 1],
        ) / dt,
      );
    } else {
      result.push(NaN);
    }
  }
  return result;
}

function countTransitions(values) {
  let transitions = 0;
  for (let i = 1; i < values.length; i += 1) {
    if (values[i] !== values[i - 1]) transitions += 1;
  }
  return transitions;
}

function buildPhases(leftSupport, rightSupport, time) {
  const labels = leftSupport.map((left, index) => {
    const right = rightSupport[index];
    if (left && right) return "double";
    if (left) return "left";
    if (right) return "right";
    return "flight";
  });
  const phases = [];
  labels.forEach((label, index) => {
    const last = phases[phases.length - 1];
    if (!last || last.label !== label) {
      phases.push({
        label,
        start: time[index] || 0,
        end: time[index] || 0,
        count: 1,
      });
    } else {
      last.end = time[index] || last.end;
      last.count += 1;
    }
  });
  return phases;
}

function computeMetrics(trial, options = {}) {
  if (!trial?.rows?.length) return null;
  const draft = state.currentView === 'analysis' && state.ui.parameterDraft?.trialId === trial.id ? state.ui.parameterDraft : null;
  const effective = {...options, cacheKey:trial.activeProcessingVersionId || 'unsaved', settings: options.settings || draft || trialSettings(trial)};
  const key = JSON.stringify([trial.mapping, trial.processingSettings, trial.sourceSettings, trial.heightCalibration, trial.rows.length, effective]);
  const cached = metricsCache.get(trial);
  if (cached?.key === key) return cached.value;
  const value = analyzeTrial(trial, DEFAULT_ANALYSIS_SETTINGS, effective);
  metricsCache.set(trial,{key,value});
  return value;
}


function qualityReview(summary = {}) {
  const checks = [];
  if (summary.mappingCoverage < 75) checks.push("核心字段映射不足");
  if (summary.missingRate > 2) checks.push("缺失数据偏多");
  if (summary.spikeRate > 0.2) checks.push("脚部轨迹存在速度跳变");
  if (summary.floorGap > 15) checks.push("左右低位基准差偏大");

  const blocking =
    summary.mappingCoverage < 60 ||
    summary.missingRate > 5 ||
    summary.spikeRate > 1 ||
    summary.floorGap > 30;
  const label = blocking ? "暂缓解释" : checks.length ? "需人工复核" : "可进入整理";
  return {
    label,
    className: blocking || checks.length ? "warn" : "good",
    checks,
    note: checks.length
      ? checks.join("；")
      : "当前自动提示未发现明显阻断项，仍需结合贴点照片、同步视频和工程文件复核。",
  };
}

function summaryForExport(summary = {}) {
  return {
    ...summary,
    qualityReview: qualityReview(summary),
  };
}

function processingTraceForTrial(trial) {
  const calibration = trial?.heightCalibration || null;
  const settings = trialSettings(trial);
  return {
    projectId: state.project?.id || "",
    batchId: activeBatch()?.id || "",
    source: trial?.source || "",
    sourceFingerprint: trial?.sourceFingerprint || null,
    sourceSettings: trial?.sourceSettings || null,
    activeSettings: settings,
    rowCount: trial?.rows?.length || 0,
    columnCount: trial?.columns?.length || 0,
    mappedFieldCount: Object.values(trial?.mapping || {}).filter(Boolean).length,
    dataState: calibration?.applied ? "height-calibrated-derived-data" : "parsed-source-data",
    heightCalibration: calibration || null,
    processingRevisions: trial?.processingRevisions || [],
    processingBoundary:
      "平台记录的是浏览器解析后的运动学数据。高度校正只生成派生数据，不改写原始 FBX、CSV 或 TXT 文件。",
  };
}

function trialById(id) {
  return state.trials.find((trial) => trial.id === id) || null;
}

function ensureComparisonSelection() {
  const ids = new Set(state.trials.map((trial) => trial.id));
  if (!ids.has(state.comparison.baselineId)) {
    state.comparison.baselineId = state.trials[0]?.id || "";
  }
  if (
    !ids.has(state.comparison.conditionId) ||
    state.comparison.conditionId === state.comparison.baselineId
  ) {
    state.comparison.conditionId =
      state.trials.find((trial) => trial.id !== state.comparison.baselineId)?.id || "";
  }
}

function resampleSeries(values, points = 300) {
  const validLength = values.length;
  if (!validLength) return [];
  if (validLength === 1) return Array(points).fill(values[0]);
  return Array.from({ length: points }, (_, index) => {
    const sourceIndex = (index / (points - 1)) * (validLength - 1);
    const lower = Math.floor(sourceIndex);
    const upper = Math.ceil(sourceIndex);
    const first = values[lower];
    const second = values[upper];
    if (!Number.isFinite(first) || !Number.isFinite(second)) return NaN;
    if (lower === upper) return first;
    return first + (second - first) * (sourceIndex - lower);
  });
}

function meanPairSeries(first, second) {
  const length = Math.max(first.length, second.length);
  return Array.from({ length }, (_, index) => mean([first[index], second[index]]));
}

function placeholderValue(value) {
  const text = String(value || "").trim();
  return !text || text === "待填写" || text === "演示演员 A";
}

function normalizedBoneKey(value) {
  const normalized = String(value || "")
    .split(":")
    .pop()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  const semanticSuffix = normalized.match(
    /((left|right)?(handmiddle\d*|handthumb\d*|handindex\d*|handring\d*|handpinky\d*|toebaseend|toebase|upleg|forearm|shoulder|arm|leg|foot|hand|toe|hips|pelvis|headend|head|neck\d*|spine\d*|ltoe|rtoe))$/,
  );
  return semanticSuffix ? semanticSuffix[1] : normalized;
}

function diffBoneNames(baselineNames = [], conditionNames = []) {
  const baselineMap = new Map();
  const conditionMap = new Map();
  baselineNames.forEach((name) => {
    const key = normalizedBoneKey(name);
    if (key && !baselineMap.has(key)) baselineMap.set(key, name);
  });
  conditionNames.forEach((name) => {
    const key = normalizedBoneKey(name);
    if (key && !conditionMap.has(key)) conditionMap.set(key, name);
  });
  const baselineOnly = [...baselineMap.entries()]
    .filter(([key]) => !conditionMap.has(key))
    .map(([, name]) => name)
    .sort((a, b) => a.localeCompare(b, "zh-CN"));
  const conditionOnly = [...conditionMap.entries()]
    .filter(([key]) => !baselineMap.has(key))
    .map(([, name]) => name)
    .sort((a, b) => a.localeCompare(b, "zh-CN"));
  return {
    baselineCount: baselineNames.length,
    conditionCount: conditionNames.length,
    baselineOnly,
    conditionOnly,
    hasDifference: baselineOnly.length > 0 || conditionOnly.length > 0,
  };
}

function boneDiffListHtml(title, names) {
  const items = names.length
    ? names.map((name) => `<li>${escapeHtml(name)}</li>`).join("")
    : "<li>未发现仅此数据组存在的骨骼</li>";
  return `<div><strong>${title}</strong><ul>${items}</ul></div>`;
}

function boneDiffDetailsHtml(diff) {
  if (!diff?.hasDifference) return "";
  return `
    <details class="bone-diff-details">
      <summary aria-label="查看不同骨骼名称">!</summary>
      <div class="bone-diff-panel">
        ${boneDiffListHtml("仅基准数据组存在", diff.baselineOnly)}
        ${boneDiffListHtml("仅厚底靴数据组存在", diff.conditionOnly)}
        <p>对应骨骼会在下方 Three.js 对照视窗中以亮色点标出。若页面刷新后视窗未显示，请重新导入两组 FBX。</p>
      </div>
    </details>
  `;
}

function computeLegacyComparison() {
  ensureComparisonSelection();
  const baselineTrial = trialById(state.comparison.baselineId);
  const conditionTrial = trialById(state.comparison.conditionId);
  const baseline = computeMetrics(baselineTrial);
  const condition = computeMetrics(conditionTrial);
  if (!baselineTrial || !conditionTrial || !baseline || !condition) return null;

  const baselineSettings = trialSettings(baselineTrial);
  const conditionSettings = trialSettings(conditionTrial);
  const boneNameDiff = diffBoneNames(
    baselineTrial.fbxInfo?.boneNames || [],
    conditionTrial.fbxInfo?.boneNames || [],
  );
  const metadataPerformerMatch =
    !placeholderValue(baselineTrial.metadata.performer) &&
    baselineTrial.metadata.performer === conditionTrial.metadata.performer;
  const metadataMovementMatch =
    !placeholderValue(baselineTrial.metadata.passage) &&
    baselineTrial.metadata.passage === conditionTrial.metadata.passage;
  const samePerformerPass = metadataPerformerMatch || Boolean(state.comparison.samePerformer);
  const sameMovementPass = metadataMovementMatch || Boolean(state.comparison.sameMovement);
  const checks = [
    {
      label: "同一演员",
      pass: samePerformerPass,
      status: samePerformerPass ? "confirmed" : "pending",
      detail: metadataPerformerMatch
        ? `元数据一致：${baselineTrial.metadata.performer}`
        : state.comparison.samePerformer
          ? "文件元数据未完整记录，已根据实验记录确认"
          : `待人工确认：${baselineTrial.metadata.performer} / ${conditionTrial.metadata.performer}`,
    },
    {
      label: "同一种动作",
      pass: sameMovementPass,
      status: sameMovementPass ? "confirmed" : "pending",
      detail: metadataMovementMatch
        ? `元数据一致：${baselineTrial.metadata.passage}`
        : state.comparison.sameMovement
          ? "文件元数据未完整记录，已根据实验记录确认"
          : `待人工确认：${baselineTrial.metadata.passage} / ${conditionTrial.metadata.passage}`,
    },
    {
      label: "采样率一致",
      pass: baselineSettings.fps === conditionSettings.fps,
      status: baselineSettings.fps === conditionSettings.fps ? "confirmed" : "not-met",
      detail: `${baselineSettings.fps} Hz / ${conditionSettings.fps} Hz`,
    },
    {
      label: "坐标单位一致",
      pass: baselineSettings.unit === conditionSettings.unit,
      status: baselineSettings.unit === conditionSettings.unit ? "confirmed" : "not-met",
      detail: `${baselineSettings.unit} / ${conditionSettings.unit}`,
    },
    {
      label: "垂直轴一致",
      pass: baselineSettings.verticalAxis === conditionSettings.verticalAxis,
      status:
        baselineSettings.verticalAxis === conditionSettings.verticalAxis ? "confirmed" : "not-met",
      detail: `${baselineSettings.verticalAxis} / ${conditionSettings.verticalAxis}`,
    },
    {
      label: "骨骼节点结构一致",
      pass:
        !baselineTrial.fbxInfo ||
        !conditionTrial.fbxInfo ||
        (baselineTrial.fbxInfo.boneCount === conditionTrial.fbxInfo.boneCount &&
          !boneNameDiff.hasDifference),
      detail:
        baselineTrial.fbxInfo && conditionTrial.fbxInfo
          ? boneNameDiff.hasDifference
            ? `${baselineTrial.fbxInfo.boneCount} / ${conditionTrial.fbxInfo.boneCount}，名称存在差异`
            : `${baselineTrial.fbxInfo.boneCount} / ${conditionTrial.fbxInfo.boneCount}`
          : "非 FBX 数据，需人工核对",
      status:
        !baselineTrial.fbxInfo || !conditionTrial.fbxInfo
          ? "unknown"
          : baselineTrial.fbxInfo.boneCount === conditionTrial.fbxInfo.boneCount &&
              !boneNameDiff.hasDifference
            ? "confirmed"
            : "not-met",
      boneDiff: boneNameDiff,
    },
    {
      label: "动作时长接近",
      pass:
        Math.max(baseline.duration, condition.duration) /
          Math.max(0.001, Math.min(baseline.duration, condition.duration)) <=
        1.25,
      detail: `${formatNumber(baseline.duration, 2)} 秒 / ${formatNumber(condition.duration, 2)} 秒`,
      status:
        Math.max(baseline.duration, condition.duration) /
            Math.max(0.001, Math.min(baseline.duration, condition.duration)) <=
          1.25
          ? "confirmed"
          : "not-met",
    },
    {
      label: "同一全局坐标基准",
      pass: Boolean(state.comparison.sameOrigin),
      status: state.comparison.sameOrigin ? "confirmed" : "pending",
      detail: state.comparison.sameOrigin ? "已人工确认" : "待人工确认",
    },
    {
      label: "相同标定与处理流程",
      pass: Boolean(state.comparison.sameProtocol),
      status: state.comparison.sameProtocol ? "confirmed" : "pending",
      detail: state.comparison.sameProtocol ? "已人工确认" : "待人工确认",
    },
  ];

  const bs = baseline.summary;
  const cs = condition.summary;
  const deltas = {
    floorShift: cs.footFloorMean - bs.footFloorMean,
    floorGap: cs.floorGap - bs.floorGap,
    supportHeightVariability:
      cs.supportHeightVariability - bs.supportHeightVariability,
    footPitchVariability: cs.footPitchVariability - bs.footPitchVariability,
    pelvisSupportDistanceVariability:
      cs.pelvisSupportDistanceVariability - bs.pelvisSupportDistanceVariability,
    spikeRate: cs.spikeRate - bs.spikeRate,
      missingRate: cs.missingRate - bs.missingRate,
    footPitchAbsoluteMean: cs.footPitchAbsoluteMean - bs.footPitchAbsoluteMean,
    thighLength: cs.thighLengthMean - bs.thighLengthMean,
    shankLength: cs.shankLengthMean - bs.shankLengthMean,
    footLength: cs.footLengthMean - bs.footLengthMean,
  };
  const relativeDeltas = {
    thighLength: relativeDifference(cs.thighLengthMean, bs.thighLengthMean),
    shankLength: relativeDifference(cs.shankLengthMean, bs.shankLengthMean),
    footLength: relativeDifference(cs.footLengthMean, bs.footLengthMean),
  };

  const signals = [
    {
      label: "脚部低位整体抬升",
      flagged: state.comparison.sameOrigin && Math.abs(deltas.floorShift) >= 15,
      value: `${formatSigned(deltas.floorShift, 1)} mm`,
      note: "需要同一全局坐标原点。该参数包含鞋底真实高度影响，需结合真实足底位置核对。",
    },
    {
      label: "左右低位基准差增大",
      flagged: cs.floorGap > 15 && cs.floorGap > bs.floorGap * 1.35,
      value: `${formatSigned(deltas.floorGap, 1)} mm`,
      note: "同一动作中左右脚低位基准明显分离，提示脚段平面或点位关系可能不稳定。",
    },
    {
      label: "支撑期脚高波动增大",
      flagged:
        cs.supportHeightVariability > bs.supportHeightVariability * 1.4 + 1,
      value: `${formatSigned(deltas.supportHeightVariability, 1)} mm`,
      note: "脚部处于支撑状态时高度应相对稳定，额外波动可作为轨迹变形的检查线索。",
    },
    {
      label: "脚底方向波动增大",
      flagged:
        Number.isFinite(cs.footPitchVariability) &&
        cs.footPitchVariability > bs.footPitchVariability * 1.4 + 0.8,
      value: `${formatSigned(deltas.footPitchVariability, 1)}°`,
      note: "依赖脚趾骨骼识别。持续偏斜或抖动需回查脚底方向和默认脚段模型。",
    },
    {
      label: "支撑期脚底倾角改变",
      flagged:
        Number.isFinite(deltas.footPitchAbsoluteMean) &&
        Math.abs(deltas.footPitchAbsoluteMean) >= 3,
      value: `${formatSigned(deltas.footPitchAbsoluteMean, 1)}°`,
      note: "同一动作支撑期的脚底平均倾角明显变化时，需要核对脚部骨骼方向是否对应真实鞋底。",
    },
    {
      label: "脚段模型长度改变",
      flagged:
        Number.isFinite(relativeDeltas.footLength) &&
        Math.abs(relativeDeltas.footLength) >= 3,
      value: `${formatSigned(relativeDeltas.footLength, 1)}%`,
      note: "同一演员的脚段骨骼长度应保持一致，明显变化提示骨骼模板、缩放或脚段定义不同。",
    },
    {
      label: "下肢骨段比例改变",
      flagged:
        [relativeDeltas.thighLength, relativeDeltas.shankLength].some(
          (value) => Number.isFinite(value) && Math.abs(value) >= 2,
        ),
      value: `大腿 ${formatSigned(relativeDeltas.thighLength, 1)}% / 小腿 ${formatSigned(relativeDeltas.shankLength, 1)}%`,
      note: "同一演员的刚性骨段长度不应随鞋具改变，比例差异需要回查骨骼模板和缩放设置。",
    },
    {
      label: "骨骼节点结构不一致",
      flagged:
        Boolean(baselineTrial.fbxInfo && conditionTrial.fbxInfo) &&
        baselineTrial.fbxInfo.boneCount !== conditionTrial.fbxInfo.boneCount,
      value:
        baselineTrial.fbxInfo && conditionTrial.fbxInfo
          ? `${baselineTrial.fbxInfo.boneCount} / ${conditionTrial.fbxInfo.boneCount}`
          : "待核对",
      note: "两份 FBX 的骨骼节点数量不同，说明导出骨架或模板结构并非完全一致，需要先核对多出或缺少的节点。",
    },
    {
      label: "骨盆与支撑脚距离波动增大",
      flagged:
        cs.pelvisSupportDistanceVariability >
        bs.pelvisSupportDistanceVariability * 1.35 + 1,
      value: `${formatSigned(deltas.pelvisSupportDistanceVariability, 1)} mm`,
      note: "在同一动作条件下，额外波动可能来自脚部坐标异常，也可能来自真实身体策略差异。",
    },
  ];
  const gate = comparisonGateState(checks);
  const comparable = gate.status === "confirmed";
  const flaggedCount = signals.filter((signal) => signal.flagged).length;
  const evidenceLevel = !comparable
    ? "探索性查看，不作为正式对照"
    : flaggedCount >= 3
      ? "多项指标超出当前复核阈值"
      : flaggedCount >= 1
        ? "部分指标超出当前复核阈值"
        : "当前指标未超出设定复核阈值";

  const normalizedTime = Array.from({ length: 300 }, (_, index) => (index / 299) * 100);
  const baselineFootHeight = meanPairSeries(
    baseline.axes.left.vertical.map((value) => value - bs.footFloorMean),
    baseline.axes.right.vertical.map((value) => value - bs.footFloorMean),
  );
  const conditionFootHeight = meanPairSeries(
    condition.axes.left.vertical.map((value) => value - cs.footFloorMean),
    condition.axes.right.vertical.map((value) => value - cs.footFloorMean),
  );
  const baselinePitch = meanPairSeries(baseline.footPitch.left, baseline.footPitch.right);
  const conditionPitch = meanPairSeries(condition.footPitch.left, condition.footPitch.right);

  return {
    baselineTrial,
    conditionTrial,
    baseline,
    condition,
    checks,
    signals,
    deltas,
    relativeDeltas,
    boneNameDiff,
    comparable,
    gate,
    flaggedCount,
    evidenceLevel,
    normalizedTime,
    series: {
      baselineFootHeight: resampleSeries(baselineFootHeight),
      conditionFootHeight: resampleSeries(conditionFootHeight),
      baselinePitch: resampleSeries(baselinePitch),
      conditionPitch: resampleSeries(conditionPitch),
    },
  };
}

function versionSnapshot(version) {
  return version?.snapshot || version || {};
}

function versionTrial(trial, versionId) {
  const version = trial?.processingVersions?.find(v => v.id === versionId);
  if (!version) return trial;
  const snapshot = versionSnapshot(version);
  const copy = {...trial, mapping: {...snapshot.mapping}, sourceSettings: {...snapshot.sourceSettings}, processingSettings: {...snapshot.settings}, heightCalibration: snapshot.heightCalibration || null};
  const old = trial.heightCalibration, next = copy.heightCalibration;
  if (JSON.stringify(old) !== JSON.stringify(next)) {
    copy.rows = trial.rows.map(row => {
      const result = {...row};
      if (old?.applied) (old.translatedColumns || []).forEach(c => {if(Number.isFinite(strictNumeric(result[c]))) result[c] = strictNumeric(result[c]) + old.offsetRaw;});
      if (next?.applied) (next.translatedColumns || []).forEach(c => {if(Number.isFinite(strictNumeric(result[c]))) result[c] = strictNumeric(result[c]) - next.offsetRaw;});
      return result;
    });
  }
  copy.activeProcessingVersionId = version.id;
  return copy;
}

function computeComparison() {
  const revision = state.ui.comparisonMode === 'versions';
  let result;
  if (revision) {
    const trial = activeTrial();
    if (!trial) return null;
    const versions = trial.processingVersions || [];
    if (versions.length < 2) return null;
    if (!versions.some(v=>v.id === state.comparison.versionA)) state.comparison.versionA = versions[0].id;
    if (!versions.some(v=>v.id === state.comparison.versionB)) state.comparison.versionB = versions.at(-1).id;
    const a=versionTrial(trial,state.comparison.versionA), b=versionTrial(trial,state.comparison.versionB);
    result={baselineTrial:a,conditionTrial:b,checks:[{label:'同一采集数据',status:'confirmed',pass:true,detail:trial.name},{label:'处理版本',status:state.comparison.versionA === state.comparison.versionB ? 'not-met':'confirmed',pass:state.comparison.versionA !== state.comparison.versionB,detail:`${state.comparison.versionA} / ${state.comparison.versionB}`}],boneNameDiff:{}};
  } else {
    ensureComparisonSelection();
    const batchIds = new Set(batchRecords(state).map(t=>t.id));
    if (!batchIds.has(state.comparison.baselineId) || !batchIds.has(state.comparison.conditionId)) {
      const loaded = state.trials.filter(t=>batchIds.has(t.id));
      state.comparison.baselineId = loaded[0]?.id || '';
      state.comparison.conditionId = loaded[1]?.id || '';
    }
    result = computeLegacyComparison();
    if (!result) return null;
    const sa=trialSettings(result.baselineTrial), sb=trialSettings(result.conditionTrial);
    result.checks.push({label:'点位方案',status:!isKnown(result.baselineTrial.metadata?.markerPlan)||!isKnown(result.conditionTrial.metadata?.markerPlan)?'unknown':result.baselineTrial.metadata.markerPlan===result.conditionTrial.metadata.markerPlan?'confirmed':'not-met',detail:`${result.baselineTrial.metadata?.markerPlan || '未知'} / ${result.conditionTrial.metadata?.markerPlan || '未知'}`});
    result.checks.push({label:'分析参数',status:['smoothing','supportSpeed','supportHeight','spikeSpeed'].every(k=>sa[k]===sb[k])?'confirmed':'not-met',detail:`平滑 ${sa.smoothing}/${sb.smoothing} 帧 · 支撑速度 ${sa.supportSpeed}/${sb.supportSpeed} mm/s · 支撑高度 ${sa.supportHeight}/${sb.supportHeight} mm`});
  }
  const alignment=state.comparison.alignment || {};
  result.baseline=computeMetrics(result.baselineTrial,{selection:alignment.a,settings:trialSettings(result.baselineTrial)});
  result.condition=computeMetrics(result.conditionTrial,{selection:alignment.b,settings:trialSettings(result.conditionTrial)});
  if (!result.baseline || !result.condition) return null;
  result.checks=result.checks.map(check=>{
    const override=state.comparison.checkOverrides?.[check.label];
    const status=check.status || (check.pass === true?'confirmed':'unknown');
    const effective=status==='not-met' && override?.status==='confirmed' ? status : override?.status || status;
    return {...check,automaticStatus:status,status:effective,detail:check.detail+(override?` · 人工记录 ${override.note || ''}`:''),pass:effective==='confirmed'};
  });
  result.gate=comparisonGateState(result.checks);
  result.comparable=result.gate.status==='confirmed';
  result.evidenceLevel=result.comparable?'可比条件已确认':'探索性查看，不作为正式对照';
  result.mode=revision?'processing-versions':'capture-conditions';
  result.alignment=structuredClone(alignment);
  result.axis=state.comparison.axis || 'seconds';
  result.deltas=Object.fromEntries(Object.keys(result.baseline.summary).filter(k=>typeof result.baseline.summary[k]==='number').map(k=>[k,result.condition.summary[k]-result.baseline.summary[k]]));
  return result;
}

function isKnown(value) {
  return Boolean(value && !/待|未知|未填写|自动解析/.test(value));
}

function formatSigned(value, digits = 1) {
  if (!Number.isFinite(value)) return "未计算";
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}`;
}

function relativeDifference(condition, baseline) {
  if (!Number.isFinite(condition) || !Number.isFinite(baseline) || baseline === 0) return NaN;
  return ((condition - baseline) / Math.abs(baseline)) * 100;
}

function updateTrialSelect() {
  const batchIds = new Set(activeBatch()?.trialIds || []);
  const trials = state.trials.filter(t => batchIds.has(t.id));
  if (!trials.length) {
    trialSelect.innerHTML = '<option value="">尚未导入数据</option>';
    trialSelect.disabled = true;
    return;
  }
  trialSelect.disabled = false;
  trialSelect.innerHTML = trials
    .map(
      (trial) =>
        `<option value="${trial.id}" ${trial.id === state.activeTrialId ? "selected" : ""}>${escapeHtml(trial.name)}</option>`,
    )
    .join("");
}

function updateWorkspaceSelectors() {
  const currentProjectName = state.projects.selectedName || "";
  const projectOptions = state.projects.files
    .map(
      (project) =>
        `<option value="${escapeHtml(project.name)}" ${project.name === currentProjectName ? "selected" : ""}>${escapeHtml(project.title || project.name)}</option>`,
    )
    .join("");
  projectSelect.innerHTML = `<option value="">当前未保存项目</option>${projectOptions}<option value="__new__">＋ 新建研究项目</option>`;
  projectSelect.value = currentProjectName;

  batchSelect.innerHTML = state.project.batches
    .map(
      (batch) =>
        `<option value="${escapeHtml(batch.id)}" ${batch.id === state.project.activeBatchId ? "selected" : ""}>${escapeHtml(batch.name)}</option>`,
    )
    .join("") + '<option value="__new__">＋ 新建采集批次</option>';
  batchSelect.disabled = false;
}

function renderInspector() {
  if (!contextInspector) return;
  const trial = activeTrial();
  const batch = activeBatch();
  const metrics = computeMetrics(trial);
  const workflow = trial ? trialWorkflowState(trial, metrics?.summary || {}) : null;
  const revisions = trial?.processingRevisions || [];
  contextInspector.innerHTML = `
    <div class="inspector-heading"><span>当前上下文</span><strong>${escapeHtml(trial?.name || "未选择采集条目")}</strong></div>
    <dl class="inspector-facts">
      <div><dt>项目</dt><dd>${escapeHtml(state.project.title)}</dd></div>
      <div><dt>批次</dt><dd>${escapeHtml(batch?.name || "未建立")}</dd></div>
      <div><dt>数据状态</dt><dd>${trial ? (trial.heightCalibration?.applied ? "整体平移派生" : "原始解析") : "未载入"}</dd></div>
      <div><dt>文件指纹</dt><dd class="mono">${escapeHtml(shortHash(trial?.sourceFingerprint))}</dd></div>
      <div><dt>处理版本</dt><dd>${revisions.length ? `R${revisions.length}` : "尚无修订"}</dd></div>
      <div><dt>复核事项</dt><dd>${workflow ? workflow.reviewItems.length + workflow.findings.length : 0} 项</dd></div>
    </dl>
    <div class="inspector-boundary"><strong>解释边界</strong><p>${escapeHtml(state.project.researchBoundary)}</p></div>
    ${
      revisions.length
        ? `<div class="inspector-revisions"><strong>最近处理</strong>${revisions
            .slice(-3)
            .reverse()
            .map((item) => `<p><span>${escapeHtml(item.type)}</span>${escapeHtml(item.detail?.label || String(item.detail || ""))}</p>`)
            .join("")}</div>`
        : ""
    }
  `;
}

async function refreshProjects() {
  state.projects.loading = true;
  try {
    const response = await fetch("/api/list-projects");
    const payload = await response.json();
    if (!response.ok || !payload?.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
    state.projects.files = Array.isArray(payload.projects) ? payload.projects : [];
    state.projects.error = "";
  } catch (error) {
    state.projects.error = `无法读取项目列表：${error.message || error}`;
  } finally {
    state.projects.loading = false;
    updateWorkspaceSelectors();
  }
}

async function saveProject() {
  try {for(const trial of state.trials)await saveWorkspace(trial);if(!state.trials.length)await writeProjectManifest();showToast('项目及处理快照已保存。','success');}
  catch(error){showToast(`项目尚未完整保存 ${error.message}`,'error');}
}

async function postJson(url,body){
  const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const value=await response.json();if(!response.ok||!value.ok)throw new Error(value.error || `HTTP ${response.status}`);return value;
}

async function saveWorkspace(trial){
  if(trial._saving)throw new Error('正在保存，请稍候。');
  trial._saving=true;const owner=state.project;
  try{
    const metrics=analyzeTrial(trial,DEFAULT_ANALYSIS_SETTINGS);
    trial.lowReference=metrics?.lowReference || null;
    trial.processingVersions=(trial.processingVersions || []).map(v=>v.id===trial.activeProcessingVersionId&&!v.lowReference&&v.settings?.algorithmVersion===ANALYSIS_VERSION?Object.freeze({...v,lowReference:structuredClone(metrics.lowReference)}):v);
    await commitTrialWorkspace(trial,{
      ensureBase:async record=>{const saved=await postJson('/api/save-trial-archive',trialArchivePayload(record));record.baseArchiveName=saved.filename;return saved.filename;},
      saveSnapshot:snapshot=>postJson('/api/save-trial-workspace',snapshot),
      saveProject:candidate=>{if(state.project!==owner)throw new Error('保存期间项目发生变化，请返回原项目重试。');return writeProjectManifest(state.trials.map(t=>t.id===candidate.id?candidate:t));},
    });
    delete workspaceDrafts[trial.id];
    persist();
  }catch(error){trial.saveState='failed';persist();throw error;}
  finally{delete trial._saving;}
}

async function writeProjectManifest(trials=state.trials){
  const owner=state.project;
  const manifest = buildProjectManifest(state.project, {
    trials,
    comparisons: [...(state.project.comparisonReferences || []).filter(c=>c.id!=='active-comparison'),...(computeComparison()?[{id:'active-comparison',comparisonMode:state.ui.comparisonMode || 'conditions',...state.comparison}]:[])],
    evidence: state.annotations,
  });
  {
    const response = await fetch("/api/save-project", {
      method: "POST",
      headers: { "Content-Type": "application/json;charset=utf-8" },
      body: JSON.stringify(manifest),
    });
    const payload = await response.json();
    if (!response.ok || !payload?.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
    if(state.project!==owner)throw new Error('项目已切换，原项目已另存，请重新载入确认。');
    state.project.trialReferences = buildProjectManifest(state.project,{trials}).trialReferences;
    state.project.archiveVersion = 3;
    state.projects.selectedName = payload.filename;
    await refreshProjects();
    persist();
  }
}

async function loadProject(name) {
  if (!name) return;
  try {
    const response = await fetch(`/api/load-project?name=${encodeURIComponent(name)}`);
    const result = await response.json();
    if (!response.ok || !result?.ok) throw new Error(result?.error || `HTTP ${response.status}`);
    state.project = normalizeResearchProject(result.payload);
    state.projects.selectedName = name;
    state.trials = [];
    state.activeTrialId = "";
    state.annotations = Array.isArray(result.payload.evidence) ? result.payload.evidence : [];
    const comparisons = result.payload.comparisonReferences || [];
    if(comparisons.length){const selected=comparisons.find(c=>c.id==='active-comparison') || comparisons.at(-1);const restored=restoredComparisonConfiguration({comparisonState:selected,comparisonMode:selected.comparisonMode},selected.baselineId,selected.conditionId);state.comparison=restored.state;state.ui.comparisonMode=restored.mode;}
    state.ui.parameterDraft = null;
    persist();
    render();
    showToast("项目清单已载入。请从采集档案载入需要分析的单条数据。", "success");
  } catch (error) {
    showToast(`项目载入失败：${error.message || error}`, "error");
  }
}

function setView(view) {
  if(view!==state.currentView && !confirmLeaveDraft())return;
  if (view === 'annotations') {state.ui.materialsTab='evidence';view='report';}
  if (view === 'quality') view='analysis';
  if (!VIEW_META[view]) view='overview';
  state.currentView = view;
  syncNavigationState(view);
  document.querySelector("#viewEyebrow").textContent = VIEW_META[view].eyebrow;
  document.querySelector("#viewTitle").textContent = VIEW_META[view].title;
  render();
  if (view === "comparison" && !state.comparisonArchives.files.length) {
    refreshComparisonArchives();
  }
  if (["import", "library"].includes(view) && !state.trialArchives.files.length) {
    refreshTrialArchives();
  }
  if(view==='library'&&!state.comparisonArchives.files.length)refreshComparisonArchives().then(()=>{if(state.currentView==='library')render();});
}

function confirmLeaveDraft(){
  if(state.trials.some(t=>t._saving)){showToast('正在保存，请等待完成。');return false;}
  return !state.ui.parameterDraft && !state.ui.parameterFormDraft && !state.trials.some(t=>t.saveState==='dirty'||t.saveState==='failed') || window.confirm('存在未落盘的处理修改。继续离开？请先保存处理版本或项目以便恢复。');
}
window.addEventListener('beforeunload',event=>{if(state.ui.parameterDraft||state.ui.parameterFormDraft||state.trials.some(t=>t.saveState==='dirty'||t.saveState==='failed')){event.preventDefault();event.returnValue='';}});

function syncNavigationState(view = state.currentView) {
  document.querySelectorAll(".nav-item").forEach((button) => {
    const active = button.dataset.view === (view === 'import' ? 'library' : view);
    button.classList.toggle("active", active);
    if (active) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  });
}

function noDataState() {
  return `
    <div class="empty-state">
      <div class="empty-state-inner">
        <div class="empty-symbol">数</div>
        <h2>尚未建立采集数据</h2>
        <p>可先载入平台内置的演示数据了解分析流程，或导入 Vicon/Shogun 导出的 CSV 文件并完成字段映射。</p>
        <button class="button button-primary" data-action="load-demo">载入演示数据</button>
        <button class="button button-quiet" data-action="go-import">前往数据导入</button>
      </div>
    </div>
  `;
}

function metricCard(label, value, unit, note, trend = "") {
  return `
    <article class="metric-card">
      <div class="metric-label">
        <span>${label}</span>
        ${trend ? `<span class="metric-trend">${trend}</span>` : ""}
      </div>
      <div class="metric-value">${value}<span class="metric-unit">${unit}</span></div>
      <div class="metric-note">${note}</div>
    </article>
  `;
}





function renderImport(trial) {
  const step = Math.max(1, Math.min(5, Number(state.ui.importStep) || 1));
  const findings = trialRequiredFindings(trial);
  const workflow = trial ? trialWorkflowState(trial, computeMetrics(trial)?.summary || {}) : null;
  const stepLabels = ["选择来源", "填写条件", "解析核对", "处理派生", "保存归档"];
  let content = "";

  if (step === 1) {
    content = `
      <div class="source-choice-grid">
        <section class="panel source-choice-primary">
          <div class="panel-header"><h3>选择文件 · FBX / CSV / TXT</h3></div>
          <div id="uploadZone" class="upload-zone" role="button" tabindex="0" aria-label="选择或拖入动作捕捉文件">
            <div><div class="upload-icon">+</div><h3>选择或拖入文件</h3></div>
          </div>
        </section>
        ${renderTrialArchiveLoader()}
      </div>
      ${renderDataSourcePanel()}
    `;
  }

  if (step === 2) {
    content = trial
      ? `<section class="panel import-step-panel">
          <div class="panel-header"><h3>采集条件</h3><span class="state-label is-${findings.length ? "warning" : "success"}">${findings.length ? `${findings.length} 项待补` : "条件完整"}</span></div>
          ${findings.length ? `<div class="form-error-summary" role="alert"><strong>归档前还需补充</strong><span>${findings.map((item) => item.label).join("、")}</span></div>` : ""}
          <div class="field-grid metadata-grid">
            ${metadataField("name", "数据名称", trial.name, true)}
            ${metadataField("performer", "采集对象（必填）", trial.metadata.performer)}
            ${metadataField("captureDate", "采集日期", trial.metadata.captureDate)}
            ${metadataField("footwear", "鞋具（必填）", trial.metadata.footwear)}
            ${metadataField("play", "剧目（必填）", trial.metadata.play)}
            ${metadataField("role", "角色（必填）", trial.metadata.role)}
            ${metadataField("passage", "动作段落（必填）", trial.metadata.passage)}
            ${metadataField("markerPlan", "点位与脚部配置（必填）", trial.metadata.markerPlan)}
            ${metadataField("source", "数据来源", trial.source, true)}
          </div>
          <label class="viewer-toggle"><input data-footwear-confirm type="checkbox" ${trial.metadata.footwearConfirmed===true?'checked':''}>已根据采集记录核对穿戴状态</label>
          <div class="field field-wide"><label for="meta-notes">采集备注</label><textarea id="meta-notes" data-meta="notes">${escapeHtml(trial.metadata.notes)}</textarea></div>
        </section>`
      : noDataState();
  }

  if (step === 3) {
    content = trial
      ? `<div class="grid-2 import-review-grid">
          <section class="panel">
            <div class="panel-header"><h3>解析设置</h3></div>
            <div class="field-grid">
              <div class="field"><label for="setting-fps">采样率 Hz</label><input id="setting-fps" data-setting="fps" type="number" min="1" value="${state.settings.fps}" /></div>
              <div class="field"><label for="setting-unit">坐标单位</label><select id="setting-unit" data-setting="unit"><option value="mm" ${state.settings.unit === "mm" ? "selected" : ""}>毫米 mm</option><option value="cm" ${state.settings.unit === "cm" ? "selected" : ""}>厘米 cm</option><option value="m" ${state.settings.unit === "m" ? "selected" : ""}>米 m</option></select></div>
              <div class="field"><label for="setting-vertical">垂直轴</label><select id="setting-vertical" data-setting="verticalAxis">${["X", "Y", "Z"].map((axis) => `<option value="${axis}" ${state.settings.verticalAxis === axis ? "selected" : ""}>${axis} 轴</option>`).join("")}</select></div>
            </div>
          </section>
          <section class="panel file-identity-panel">
            <div class="panel-header"><h3>原始文件</h3></div>
            <dl class="definition-list"><div><dt>文件名</dt><dd>${escapeHtml(trial.sourceFingerprint?.name || trial.source)}</dd></div><div><dt>文件大小</dt><dd>${formatFileSize(trial.sourceFingerprint?.size)}</dd></div><div><dt>SHA-256</dt><dd class="mono" title="${escapeHtml(trial.sourceFingerprint?.sha256 || "")}">${shortHash(trial.sourceFingerprint)}</dd></div></dl>
          </section>
        </div>
        ${renderFbxInfo(trial)}
        ${renderFbxViewer(trial)}`
      : noDataState();
  }

  if (step === 4) {
    content = trial
      ? `${renderHeightCalibrationEnhanced(trial)}
        <section class="panel processing-settings-panel">
          <div class="panel-header"><h3>分析阈值</h3></div>
          <div class="field-grid">
            <div class="field"><label for="setting-smoothing">平滑窗口</label><input id="setting-smoothing" data-setting="smoothing" type="number" min="1" max="51" value="${state.settings.smoothing}" /></div>
            <div class="field"><label for="setting-speed">支撑速度阈值 mm/s</label><input id="setting-speed" data-setting="supportSpeed" type="number" min="1" value="${state.settings.supportSpeed}" /></div>
            <div class="field"><label for="setting-height">支撑高度阈值 mm</label><input id="setting-height" data-setting="supportHeight" type="number" min="1" value="${state.settings.supportHeight}" /></div>
          </div>
        </section>
        <div class="section-heading section-heading-compact"><div><h2>字段映射</h2><p>按研究参数分组展开。自动识别只是起点，正式分析前需核对左右侧、单位和定义。</p></div><span class="state-label is-info">${Object.values(trial.mapping).filter(Boolean).length} 个字段已映射</span></div>
        <div class="mapping-sections">
          ${renderMappingGroup(trial, "基础坐标", ["time", "frame", "pelvisX", "pelvisY", "pelvisZ", "trunkTilt"], true)}
          ${renderMappingGroup(trial, "足部轨迹与方向", ["leftFootX", "leftFootY", "leftFootZ", "rightFootX", "rightFootY", "rightFootZ", "leftFootPitch", "rightFootPitch"])}
          ${renderMappingGroup(trial, "下肢关节角", ["leftHip", "rightHip", "leftKnee", "rightKnee", "leftAnkle", "rightAnkle"])}
          ${renderMappingGroup(trial, "骨段长度", ["leftThighLength", "rightThighLength", "leftShankLength", "rightShankLength", "leftFootLength", "rightFootLength"])}
        </div>`
      : noDataState();
  }

  if (step === 5) {
    content = trial
      ? `<section class="archive-review">
          <div class="archive-review-main">
            <h2>${workflow.readyForArchive ? "可以保存正式采集档案" : "可以保存草稿，但条件尚未完整"}</h2>
            <p>保存内容包括逐帧解析数据、原始文件指纹、字段映射、处理修订和解释边界。原始文件不会写入或覆盖。</p>
            <div class="review-check-list">
              <div><span>采集条件</span><strong>${workflow.findings.length ? `${workflow.findings.length} 项待补` : "完整"}</strong></div>
              <div><span>逐帧数据</span><strong>${trial.rows.length.toLocaleString()} 帧</strong></div>
              <div><span>字段映射</span><strong>${workflow.mappingCount} 个</strong></div>
              <div><span>数据状态</span><strong>${trial.heightCalibration?.applied ? "整体平移派生数据" : "原始解析数据"}</strong></div>
              <div><span>处理修订</span><strong>${trial.processingRevisions?.length || 0} 条</strong></div>
              <div><span>文件指纹</span><strong>${trial.sourceFingerprint?.status === "complete" ? "已生成" : "待补充"}</strong></div>
            </div>
            <div class="archive-actions"><button class="button button-primary" data-action="save-trial-archive">保存当前采集档案</button><button class="button button-quiet" data-action="go-view" data-view-target="analysis">进入单条分析</button></div>
          </div>
          <aside class="archive-review-aside"><h3>归档前复核</h3>${workflow.findings.length ? `<ul>${workflow.findings.map((item) => `<li>${escapeHtml(item.label)}仍为待填写</li>`).join("")}</ul>` : "<p>必填采集条件已完整。</p>"}<p>同步视频、贴点照片与 Vicon/Shogun 工程仍需在实验记录中另行保存。</p></aside>
        </section>
        <details class="data-preview-details"><summary>查看前 8 帧原始数据预览</summary>${renderDataPreview(trial)}</details>`
      : noDataState();
  }

  return `
    <nav class="import-stepper" aria-label="采集档案导入步骤">
      ${stepLabels.map((label, index) => `<button class="import-step ${step === index + 1 ? "is-current" : step > index + 1 ? "is-complete" : ""}" data-import-step="${index + 1}" ${!trial && index > 0 ? "disabled" : ""}><span>${index + 1}</span><strong>${label}</strong></button>`).join("")}
    </nav>
    <div class="import-step-content">${content}</div>
    <div class="import-step-actions">
      <button class="button button-quiet" data-import-step="${Math.max(1, step - 1)}" ${step === 1 ? "disabled" : ""}>上一步</button>
      <span>第 ${step} 步，共 5 步</span>
      <button class="button button-primary" data-import-step="${Math.min(5, step + 1)}" ${step === 5 || (!trial && step === 1) ? "disabled" : ""}>下一步</button>
    </div>
  `;
}

function mappingOptions(trial, key) {
  return ['<option value="">未映射</option>']
    .concat(
      trial.columns.map(
        (column) => `<option value="${escapeHtml(column)}" ${trial.mapping[key] === column ? "selected" : ""}>${escapeHtml(column)}</option>`,
      ),
    )
    .join("");
}

function renderMappingGroup(trial, title, keys, open = false) {
  const mapped = keys.filter((key) => trial.mapping[key]).length;
  return `<details class="mapping-section" ${open ? "open" : ""}><summary><span><strong>${title}</strong><small>${mapped}/${keys.length} 已映射</small></span><b>展开</b></summary><div class="mapping-grid">${keys
    .map((key) => `<div class="field"><label for="map-${key}">${SIGNALS[key].label}</label><select id="map-${key}" data-map-signal="${key}">${mappingOptions(trial, key)}</select></div>`)
    .join("")}</div></details>`;
}

function renderFbxInfo(trial) {
  const info = trial?.fbxInfo;
  if (!info) return "";
  const boneLabels = {
    pelvis: "骨盆",
    chest: "胸廓",
    leftHip: "左髋",
    leftKnee: "左膝",
    leftFoot: "左脚",
    leftToe: "左脚趾",
    rightHip: "右髋",
    rightKnee: "右膝",
    rightFoot: "右脚",
    rightToe: "右脚趾",
  };
  return `
    <section class="panel fbx-summary">
      <div class="panel-header">
        <div>
          <h3>FBX 骨骼动画识别结果</h3>
          <p>请先核对骨骼名称、帧率、坐标单位和垂直轴，再使用自动分析结果。</p>
        </div>
        <span class="pill">${escapeHtml(info.clipName)}</span>
      </div>
      <div class="fbx-stat-grid">
        <div><span>动画时长</span><strong>${formatNumber(info.duration, 2)} 秒</strong></div>
        <div><span>采样帧率</span><strong>${formatNumber(info.fps, 0)} Hz</strong></div>
        <div><span>动画帧数</span><strong>${Number(info.frameCount).toLocaleString()}</strong></div>
        <div><span>骨骼节点</span><strong>${Number(info.boneCount).toLocaleString()}</strong></div>
      </div>
      <div class="fbx-bone-grid">
        ${Object.entries(info.recognizedBones)
          .map(
            ([key, value]) => `
              <div class="${value === "未识别" ? "is-missing" : ""}">
                <span>${boneLabels[key] || key}</span>
                <strong>${escapeHtml(value)}</strong>
              </div>
            `,
          )
          .join("")}
      </div>
      ${
        info.warnings?.length
          ? `<div class="notice warning">${info.warnings.map((warning) => `<p>${escapeHtml(warning)}</p>`).join("")}</div>`
          : `<div class="notice jade">核心骨骼已自动识别。关节角由相邻骨骼的三维几何关系计算，正式使用前仍需与 Vicon 骨骼定义核对。</div>`
      }
    </section>
  `;
}

function renderFbxViewer(trial) {
  if (!trial?.fbxInfo) return "";
  const hasRuntimeAsset = runtimeFbxAssets.has(trial.id);
  return `
    <section class="panel fbx-viewer-panel">
      <div class="panel-header">
        <div>
          <h3>三维动作</h3>
        </div>
        <span class="pill ${hasRuntimeAsset ? "good" : "warn"}">${hasRuntimeAsset ? trial.sourceAssociation?.status==='unverified'?'动画来源待核对':'动画已载入' : "尚未关联原始 FBX"}</span>
      </div>
      ${
        hasRuntimeAsset
          ? '<div id="fbxViewer" class="fbx-viewer"></div>'
          : '<div class="fbx-viewer-empty"><p>数值数据已保留，原始 FBX 尚未关联。</p></div>'
      }
    </section>
  `;
}

function renderHeightCalibrationEnhanced(trial) {
  if (!trial) return "";
  const settings = trialSettings(trial);
  const calibration = trial.heightCalibration || null;
  const estimate = calibration?.applied
    ? {
        available: true,
        offsetMm: calibration.offsetMm,
        supportHeightMm: calibration.referenceHeightMm ?? calibration.supportHeightMm,
        referenceHeightMm: calibration.referenceHeightMm ?? calibration.supportHeightMm,
        referenceLabel: calibration.referenceLabel || "首帧最底端骨骼点",
        referenceNodeName: calibration.referenceNodeName || "",
        referenceSource: calibration.referenceSource || "",
        columns: calibration.supportColumns || [],
      }
    : estimateFirstFrameGroundOffset(trial, settings);
  const canApply = !calibration?.applied && estimate.available;
  const status = calibration?.applied ? "已生成校正数据" : estimate.available ? "可应用" : "待核对字段";
  const offsetText = estimate.available
    ? `${calibrationDirection(estimate.offsetMm)} ${formatNumber(Math.abs(estimate.offsetMm), 1)} mm`
    : "未计算";
  const supportText = estimate.available
    ? `${formatNumber(estimate.referenceHeightMm ?? estimate.supportHeightMm, 1)} mm`
    : estimate.reason || "未计算";
  const affectedColumns = calibration?.applied
    ? calibration.translatedColumns || []
    : calibrationTranslationColumns(trial, settings, estimate);
  const referenceLabel = escapeHtml(estimate.referenceLabel || "第一帧最低骨骼点");
  const referenceNode = estimate.referenceNodeName
    ? `<span class="muted">骨骼点：${escapeHtml(estimate.referenceNodeName)}</span>`
    : "";
  const referenceTime = Number.isFinite(estimate.referenceTime)
    ? `<span class="muted">出现时间：${formatNumber(estimate.referenceTime, 2)} s</span>`
    : "";
  return `
    <section class="panel height-calibration-panel">
      <div class="panel-header">
        <div>
          <h3>高度基准校正</h3>
          <p>用于处理船底靴或高底鞋采集后整段骨骼整体悬空的情况。数据分析平台读取第一帧全部骨骼节点，以最低点与三维地网格 Y=0 的差值做整体平移。</p>
        </div>
        <span class="pill ${calibration?.applied ? "good" : estimate.available ? "" : "warn"}">${status}</span>
      </div>
      <div class="calibration-grid">
        <div><span>垂直轴</span><strong>${estimate.referenceSource === "fbx-info" ? "Y" : escapeHtml(settings.verticalAxis)} 轴</strong></div>
        <div><span>${referenceLabel}</span><strong>${supportText}</strong>${referenceNode}${referenceTime}</div>
        <div><span>平移处理</span><strong>${offsetText}</strong></div>
        <div><span>影响坐标列</span><strong>${affectedColumns.length} 列</strong></div>
      </div>
      <div class="calibration-actions">
        <button class="button button-primary button-small" data-action="apply-ground-calibration" ${canApply ? "" : "disabled"}>应用第一帧最低点校正</button>
        <button class="button button-quiet button-small" data-action="revert-ground-calibration" ${calibration?.applied ? "" : "disabled"}>撤销校正</button>
      </div>
      <div class="notice jade">
        此处理只修正固定的整体高度偏移。原始 FBX 文件不会被改写，当前三维显示会同步更新。贴地依据是第一帧全部骨骼节点中的最低点，不是脚部参考平面，也不是脚底面估计。
      </div>
    </section>
  `;
}

function formatFileSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return "未知";
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${value} B`;
}

function renderDataSourcePanel() {
  const source = state.dataSource;
  const files = Array.isArray(source.files) ? source.files : [];
  return `
    <section class="panel data-source-panel">
      <div class="panel-header">
        <div>
          <h3>从本机路径读取数据</h3>
          <p>用于快速读取固定资料夹中的 FBX、CSV 和 TXT 文件。路径读取依赖当前本地服务，不会上传文件。</p>
        </div>
        <span class="pill ${source.error ? "warn" : files.length ? "good" : ""}">${source.loading ? "读取中" : files.length ? `${files.length} 个文件` : "未读取"}</span>
      </div>
      <div class="data-source-controls">
        <div class="field">
          <label for="data-source-path">数据源路径</label>
          <input id="data-source-path" type="text" value="${escapeHtml(source.path || DEFAULT_DATA_SOURCE_PATH)}" />
        </div>
        <button class="button button-primary" data-action="scan-data-source" ${source.loading ? "disabled" : ""}>读取路径</button>
      </div>
      ${
        source.error
          ? `<div class="notice warning">${escapeHtml(source.error)}</div>`
          : `<div class="notice">默认路径为 ${escapeHtml(DEFAULT_DATA_SOURCE_PATH)}。读取后可直接载入单条动作数据。</div>`
      }
      ${
        files.length
          ? `
            <div class="table-wrap data-source-table">
              <table>
                <thead>
                  <tr><th>文件名</th><th>分组</th><th>类型</th><th>大小</th><th>修改时间</th><th>操作</th></tr>
                </thead>
                <tbody>
                  ${files
                    .map(
                      (file) => `
                        <tr>
                          <td>${escapeHtml(file.name)}</td>
                          <td>${escapeHtml(file.group || "根目录")}</td>
                          <td>${escapeHtml(file.extension || "")}</td>
                          <td>${formatFileSize(file.size)}</td>
                          <td>${escapeHtml(file.modified || "")}</td>
                          <td><button class="button button-quiet button-small" data-action="load-data-source-file" data-source-path="${escapeHtml(file.path)}">载入</button></td>
                        </tr>
                      `,
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          `
          : ""
      }
    </section>
  `;
}

function renderTrialArchiveLoader() {
  const archiveState = state.trialArchives;
  const files = Array.isArray(archiveState.files) ? archiveState.files : [];
  const selectedName = archiveState.selectedName || files[0]?.name || "";
  return `
    <section class="panel archive-source-panel">
      <div class="panel-header">
        <div><h3>载入历史采集档案</h3><p>兼容既有单条档案。载入后会加入当前项目和采集批次，不改写原档案。</p></div>
        <button class="button button-quiet button-small" data-action="refresh-trial-archives" ${archiveState.loading ? "disabled" : ""}>刷新</button>
      </div>
      <div class="archive-source-controls">
        <div class="field"><label for="trialArchiveSelect">历史档案</label><select id="trialArchiveSelect" ${files.length ? "" : "disabled"}>${files.length ? files.map((file) => `<option value="${escapeHtml(file.name)}" ${file.name === selectedName ? "selected" : ""}>${escapeHtml(file.name)}</option>`).join("") : `<option value="">${archiveState.loading ? "正在读取..." : "暂无可用档案"}</option>`}</select></div>
        <button class="button button-primary" data-action="load-trial-archive" ${selectedName && !archiveState.loading ? "" : "disabled"}>载入档案</button>
      </div>
      ${archiveState.error ? `<div class="notice warning" role="alert">${escapeHtml(archiveState.error)}</div>` : ""}
    </section>
  `;
}

function metadataField(key, label, value, topLevel = false) {
  return `
    <div class="field">
      <label for="meta-${key}">${label}</label>
      <input id="meta-${key}" type="text" data-meta="${key}" data-meta-top="${topLevel ? "true" : "false"}" value="${escapeHtml(value)}" />
    </div>
  `;
}

function renderDataPreview(trial) {
  const columns = trial.columns.slice(0, 10);
  return `
    <div class="table-wrap">
      <table>
        <thead><tr>${columns.map((column) => `<th>${escapeHtml(column)}</th>`).join("")}</tr></thead>
        <tbody>
          ${trial.rows
            .slice(0, 8)
            .map(
              (row) =>
                `<tr>${columns.map((column) => `<td>${escapeHtml(row[column])}</td>`).join("")}</tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}


function renderEvidenceTrack(trial, duration) {
  const evidence = state.annotations
    .filter((item) => item.trialId === trial.id)
    .sort((a, b) => a.time - b.time);
  if (!evidence.length) {
    return `<div class="evidence-track-empty"><span>尚无关键帧证据</span><button class="button button-quiet button-small" data-action="go-view" data-view-target="annotations">添加证据标注</button></div>`;
  }
  return `<div class="evidence-track" aria-label="关键帧证据时间轴"><div class="evidence-track-line">${evidence
    .map((item) => {
      const left = Math.max(0, Math.min(100, (Number(item.time) / Math.max(duration, 0.001)) * 100));
      return `<button class="evidence-marker" style="left:${left}%" data-jump-time="${Number(item.time)}" aria-label="${formatNumber(item.time, 2)} 秒：${escapeHtml(item.tag)}"><span></span></button>`;
    })
    .join("")}</div><div class="evidence-track-labels"><span>0 秒</span><strong>${evidence.length} 条证据</strong><span>${formatNumber(duration, 2)} 秒</span></div></div>`;
}

function renderPhaseTrack(phases, duration, detailed = false) {
  if (!phases.length || !duration) return '<div class="notice">当前字段不足，尚未生成支撑阶段。</div>';
  const labels = { left: "左支撑", right: "右支撑", double: "双支撑", flight: "转换" };
  return `
    <div class="phase-track">
      ${phases
        .map((phase) => {
          const width = Math.max(0.4, (phase.count / sum(phases.map((item) => item.count))) * 100);
          return `<div class="phase-segment phase-${phase.label}" style="width:${width}%" title="${labels[phase.label]} ${phase.start.toFixed(2)}–${phase.end.toFixed(2)} 秒">${detailed && width > 5 ? labels[phase.label] : ""}</div>`;
        })
        .join("")}
    </div>
    <div class="legend">
      <span class="legend-item" style="color:#496f87"><i class="legend-swatch"></i>左脚支撑</span>
      <span class="legend-item" style="color:#a65c45"><i class="legend-swatch"></i>右脚支撑</span>
      <span class="legend-item" style="color:#5c675e"><i class="legend-swatch"></i>双脚支撑</span>
      <span class="legend-item" style="color:#d8c9ae"><i class="legend-swatch"></i>转换阶段</span>
    </div>
  `;
}

function comparisonTrialOptions(selectedId, excludedId = "") {
  return state.trials
    .filter((trial) => trial.id !== excludedId)
    .map(
      (trial) =>
        `<option value="${trial.id}" ${trial.id === selectedId ? "selected" : ""}>${escapeHtml(trial.name)} · ${escapeHtml(trial.metadata.footwear)}</option>`,
    )
    .join("");
}



function comparisonArchiveMetricRows(comparison) {
  const bs = comparison.baseline.summary;
  const cs = comparison.condition.summary;
  const rows = [
    ["左右低位基准差", bs.floorGap, cs.floorGap, comparison.deltas.floorGap, "mm", "左右脚低位平面的一致程度"],
    [
      "支撑期脚高波动",
      bs.supportHeightVariability,
      cs.supportHeightVariability,
      comparison.deltas.supportHeightVariability,
      "mm",
      "脚部被判定为支撑时的垂直稳定性",
    ],
    [
      "支撑期脚底平均倾角",
      bs.footPitchAbsoluteMean,
      cs.footPitchAbsoluteMean,
      comparison.deltas.footPitchAbsoluteMean,
      "°",
      "脚底方向相对于水平面的绝对倾角",
    ],
    [
      "脚底俯仰波动",
      bs.footPitchVariability,
      cs.footPitchVariability,
      comparison.deltas.footPitchVariability,
      "°",
      "脚底方向在支撑期的稳定性",
    ],
    [
      "骨盆—支撑脚距离波动",
      bs.pelvisSupportDistanceVariability,
      cs.pelvisSupportDistanceVariability,
      comparison.deltas.pelvisSupportDistanceVariability,
      "mm",
      "同一动作中的身体与支撑脚垂直关系",
    ],
    [
      "大腿骨段平均长度",
      bs.thighLengthMean,
      cs.thighLengthMean,
      comparison.deltas.thighLength,
      "mm",
      "同一演员的刚性骨段长度应保持一致",
    ],
    [
      "小腿骨段平均长度",
      bs.shankLengthMean,
      cs.shankLengthMean,
      comparison.deltas.shankLength,
      "mm",
      "同一演员的刚性骨段长度应保持一致",
    ],
    [
      "脚段平均长度",
      bs.footLengthMean,
      cs.footLengthMean,
      comparison.deltas.footLength,
      "mm",
      `相对变化 ${formatSigned(comparison.relativeDeltas.footLength, 1)}%`,
    ],
    ["异常速度率", bs.spikeRate, cs.spikeRate, comparison.deltas.spikeRate, "%", "脚部轨迹高速度跳变占比"],
    ["缺失率", bs.missingRate, cs.missingRate, comparison.deltas.missingRate, "%", "已映射字段中的非数值或缺失数据"],
  ];

  return rows.map(([label, baselineValue, conditionValue, delta, unit, note]) => ({
    label,
    unit,
    baselineValue,
    conditionValue,
    delta,
    baselineDisplay: `${formatNumber(baselineValue, 2)} ${unit}`,
    conditionDisplay: `${formatNumber(conditionValue, 2)} ${unit}`,
    deltaDisplay: `${formatSigned(delta, 2)} ${unit}`,
    note,
  }));
}

function comparisonArchivePayload() {
  const comparison = computeComparison();
  if (!comparison) return null;
  const { baselineTrial, conditionTrial, baseline, condition } = comparison;
  const generatedAt = new Date().toISOString();
  const payload = {
    archiveType: "jingju-motion-comparison",
    archiveVersion: 2,
    generatedAt,
    title: `${baselineTrial.name} 与 ${conditionTrial.name} 数据对照档案`,
    sourcePurpose:
      "用于留存动作捕捉对照分析结果，辅助后续写入选题说明、开题报告或论文研究说明。",
    comparisonState: { ...state.comparison },
    gate: comparison.gate,
    comparable: comparison.comparable,
    evidenceLevel: comparison.evidenceLevel,
    flaggedCount: comparison.flaggedCount,
    settings: {
      baseline: trialSettings(baselineTrial),
      condition: trialSettings(conditionTrial),
      currentPlatformSettings: { ...state.settings },
    },
    trials: {
      baseline: {
        id: baselineTrial.id,
        name: baselineTrial.name,
        source: baselineTrial.source,
        metadata: baselineTrial.metadata,
        sourceSettings: baselineTrial.sourceSettings,
        fbxInfo: baselineTrial.fbxInfo || null,
        rowCount: baselineTrial.rows.length,
        mapping: baselineTrial.mapping,
      },
      condition: {
        id: conditionTrial.id,
        name: conditionTrial.name,
        source: conditionTrial.source,
        metadata: conditionTrial.metadata,
        sourceSettings: conditionTrial.sourceSettings,
        fbxInfo: conditionTrial.fbxInfo || null,
        rowCount: conditionTrial.rows.length,
        mapping: conditionTrial.mapping,
      },
    },
    checks: comparison.checks,
    signals: comparison.signals,
    boneNameDiff: comparison.boneNameDiff,
    deltas: comparison.deltas,
    relativeDeltas: comparison.relativeDeltas,
    metricsTable: comparisonArchiveMetricRows(comparison),
    summaries: {
      baseline: summaryForExport(baseline.summary),
      condition: summaryForExport(condition.summary),
    },
    processingTrace: {
      baseline: processingTraceForTrial(baselineTrial),
      condition: processingTraceForTrial(conditionTrial),
    },
    normalizedSeries: {
      timePercent: comparison.normalizedTime,
      baselineFootHeight: comparison.series.baselineFootHeight,
      conditionFootHeight: comparison.series.conditionFootHeight,
      baselineFootPitch: comparison.series.baselinePitch,
      conditionFootPitch: comparison.series.conditionPitch,
    },
    interpretationBoundary:
      "该档案记录的是运动学与骨骼模型层面的对照线索。厚底靴真实穿戴导致的动作策略变化、点位配置问题和骨骼模板适配问题需要结合视频、贴点照片、工程文件和教师评价共同判断。",
  };
  return payload;
}



function renderComparisonArchiveLoader() {
  const archiveState = state.comparisonArchives;
  const files = Array.isArray(archiveState.files) ? archiveState.files : [];
  const selectedName = archiveState.selectedName || files[0]?.name || "";
  return `
    <section class="panel comparison-archive-loader">
      <div class="panel-header">
        <div>
          <h3>快速载入历史对照</h3>
          <p>从已保存的对照档案重新读取两条原始数据，并恢复对照设置。</p>
        </div>
        <button class="button button-quiet button-small" data-action="refresh-comparison-archives" ${archiveState.loading ? "disabled" : ""}>刷新列表</button>
      </div>
      <div class="comparison-archive-controls">
        <div class="field">
          <label for="comparisonArchiveSelect">历史对照档案</label>
          <select id="comparisonArchiveSelect" ${files.length ? "" : "disabled"}>
            ${
              files.length
                ? files
                    .map(
                      (file) =>
                        `<option value="${escapeHtml(file.name)}" ${file.name === selectedName ? "selected" : ""}>${escapeHtml(file.name)}</option>`,
                    )
                    .join("")
                : `<option value="">${archiveState.loading ? "正在读取档案..." : "暂无可用档案"}</option>`
            }
          </select>
        </div>
        <button class="button button-primary" data-action="load-comparison-archive" ${!selectedName || archiveState.loading ? "disabled" : ""}>快速载入</button>
      </div>
      <div id="comparisonArchiveLoadFeedback" class="comparison-save-notice ${archiveState.error ? "is-error" : archiveState.message ? "is-success" : ""}" role="status" aria-live="polite" ${archiveState.error || archiveState.message ? "" : "hidden"}>
        ${
          archiveState.error
            ? `<strong>载入失败</strong><span>${escapeHtml(archiveState.error)}</span>`
            : archiveState.message
              ? `<strong>载入完成</strong><span>${escapeHtml(archiveState.message)}</span>`
              : ""
        }
      </div>
    </section>
  `;
}





function mountComparisonFbxViewers(comparison) {
  if (!comparison || state.currentView !== "comparison") return;
  comparisonFbxViewers.length = 0;
  const { baselineTrial, conditionTrial } = comparison;
  const boneNameDiff = comparison.boneNameDiff || {};
  const baselineViewer = mountFbxViewer(
    document.querySelector("#fbxCompareBaseline"),
    runtimeFbxAssets.get(baselineTrial.id),
    viewerInfoWithCalibration(baselineTrial, {
      viewerLabel: "基准数据组",
      highlightBones: boneNameDiff.baselineOnly || [],
    }),
  );
  const conditionViewer = mountFbxViewer(
    document.querySelector("#fbxCompareCondition"),
    runtimeFbxAssets.get(conditionTrial.id),
    viewerInfoWithCalibration(conditionTrial, {
      viewerLabel: "B 数据",
      highlightBones: boneNameDiff.conditionOnly || [],
    }),
  );
  comparisonFbxViewers.push(baselineViewer,conditionViewer);
  baselineViewer?.pause?.();conditionViewer?.pause?.();
  seekComparison(state.ui.comparisonCursor || 0);
}

function controlComparisonFbxViewers(action) {
  comparisonFbxViewers
    .filter((viewer) => viewer && !viewer.isDestroyed?.())
    .forEach((viewer) => {
      if (action === "play") viewer.play?.();
      if (action === "pause") viewer.pause?.();
      if (action === "restart") viewer.restart?.({ play: false });
    });
}

function makeWorkspaceContext(trial, metrics, comparison) {
  const fullMetrics=computeMetrics(trial,{settings:trialSettings(trial)});
  const settings=trialSettings(trial);
  const original=trial?versionTrial(trial,trial.processingVersions?.[0]?.id):null;
  const rawMetrics=original?analyzeTrial(original,DEFAULT_ANALYSIS_SETTINGS,{selection:trial.analysisSelection,settings:{...trialSettings(original),smoothing:1,excludedRanges:[],algorithmVersion:ANALYSIS_VERSION}}):null;
  const rawReference=original?{baselineVersionId:original.activeProcessingVersionId,mapping:original.mapping,parameters:{...trialSettings(original),smoothing:1,excludedRanges:[],algorithmVersion:ANALYSIS_VERSION},heightCalibration:original.heightCalibration || null,lowReference:rawMetrics.lowReference}:null;
  return {state,trial,metrics,comparison,fullMetrics,settings,importQueue,rawMetrics,rawReference,rawState:original?.heightCalibration?.applied?'derived-baseline':'parsed',
    videoHtml:renderVideoPanel(trial,videoFiles.get(trial?.id)),
    comparisonVideoHtml:comparison?`<div class="split-grid">${[comparison.baselineTrial,comparison.conditionTrial].map((t,i)=>renderVideoPanel(t,videoFiles.get(t.id),`${i?'B':'A'} 同步视频`)).join('')}</div>`:'',
    findings: trial ? detectTrialFindings(trial,fullMetrics,settings) : [],
    viewerHtml: trial?.fbxInfo ? renderFbxViewer(trial) : '<div class="empty-state"><p>当前为数值数据，三维动画需关联原始 FBX。</p></div>',
    comparisonViewerHtml: comparison ? `<div class="comparison-viewer-grid">${[['A',comparison.baselineTrial,'fbxCompareBaseline'],['B',comparison.conditionTrial,'fbxCompareCondition']].map(([label,t,id])=>`<section class="comparison-viewer-card"><h3>${label} · ${escapeHtml(t.name)}</h3>${runtimeFbxAssets.has(t.id)?`<div id="${id}" class="fbx-viewer fbx-viewer-compact"></div>`:'<p class="muted">关联原始 FBX 后显示三维动画</p>'}</section>`).join('')}</div>` : '',
    versionDifferences: comparison && state.ui.comparisonMode==='versions' ? processingDifferences(comparison.baselineTrial,comparison.conditionTrial) : [],
    onAction: (action,data,intent)=>Promise.resolve(workspaceAction(action,data,intent)).catch(error=>showToast(error.message || String(error),'error')),
  };
}

function processingDifferences(a,b) {
  const sa=trialSettings(a),sb=trialSettings(b),labels={fps:'采样率 Hz',unit:'坐标单位',verticalAxis:'垂直轴',smoothing:'平滑窗口 帧',supportSpeed:'估计支撑速度阈值 mm/s',supportHeight:'估计支撑高度阈值 mm',spikeSpeed:'速度复核阈值 mm/s'};
  const differences=Object.keys(labels).filter(key=>sa[key]!==sb[key]).map(key=>({label:labels[key],A:sa[key],B:sb[key]}));
  const offset=t=>t.heightCalibration?.applied?t.heightCalibration.offsetMm:0;
  if(offset(a)!==offset(b))differences.push({label:'整体高度平移 mm',A:offset(a),B:offset(b)});
  for(const key of Object.keys({...a.mapping,...b.mapping}))if(a.mapping[key]!==b.mapping[key])differences.push({label:SIGNALS[key]?.label || key,A:a.mapping[key] || '未映射',B:b.mapping[key] || '未映射'});
  return differences;
}

function materialsContext(ctx) {
  return {project:state.project,trial:ctx.trial,metrics:ctx.metrics,comparison:comparisonForMaterials(ctx.comparison),annotations:state.annotations,settings:ctx.settings,tab:state.ui.materialsTab || 'assets',
    onChange:next=>{state.project=next.project;state.annotations=next.annotations;persist();render();writeProjectManifest().catch(error=>showToast(`材料未落盘，可点击保存项目重试 ${error.message}`,'error'));},
    onTab:key=>{state.ui.materialsTab=key;render();},
    onNavigate:()=>setView('analysis'),
    onCaptureAsset:()=>setView('analysis'),
    onExportBundle:()=>exportResearchBundle().catch(error=>showToast(error.message,'error')),
    onPrint:()=>{state.ui.materialsTab='output';render();requestAnimationFrame(()=>window.print());},
    onSeek:async(time,record)=>{if(!record.trialId)return showToast('这条记录尚未关联采集数据。','warning');if(record.trialId!==state.activeTrialId){const found=state.trials.find(t=>t.id===record.trialId);if(!found){const ref=state.project.trialReferences?.find(t=>t.id===record.trialId);if(ref?.archiveName){const restored=await loadTrialArchive(ref.archiveName);if(!restored)return;}else return showToast('请先恢复这条数据的文件关联。','warning');}state.activeTrialId=record.trialId;}if(record.versionId)restoreVersion(activeTrial(),record.versionId);state.ui.cursor=time;state.ui.pendingSeekTime=time;setView('analysis');},
    downloadBlob:(blob,name)=>downloadRawBlob(blob,name),
  };
}

function comparisonForMaterials(comparison) {
  if (!comparison) return null;
  return {mode:comparison.mode,gate:comparison.gate,checks:comparison.checks,alignment:comparison.alignment,axis:comparison.axis,
    baseline:{id:comparison.baselineTrial.id,name:comparison.baselineTrial.name,versionId:comparison.baselineTrial.activeProcessingVersionId,sourceFingerprint:comparison.baselineTrial.sourceFingerprint || null,mapping:comparison.baselineTrial.mapping,parameters:trialSettings(comparison.baselineTrial),heightCalibration:comparison.baselineTrial.heightCalibration || null,selection:state.comparison.alignment?.a || null,summary:comparison.baseline.summary},
    condition:{id:comparison.conditionTrial.id,name:comparison.conditionTrial.name,versionId:comparison.conditionTrial.activeProcessingVersionId,sourceFingerprint:comparison.conditionTrial.sourceFingerprint || null,mapping:comparison.conditionTrial.mapping,parameters:trialSettings(comparison.conditionTrial),heightCalibration:comparison.conditionTrial.heightCalibration || null,selection:state.comparison.alignment?.b || null,summary:comparison.condition.summary}};
}

function restoreVersion(trial,id) {
  if(!trial)return;
  const next=versionTrial(trial,id);
  if(next===trial)return;
  trial.rows=next.rows;
  restoreProcessingVersion(trial,id);
  state.ui.parameterDraft=null;
  state.settings={...DEFAULT_ANALYSIS_SETTINGS,...trialSettings(trial)};
  metricsCache.delete(trial);
}

function updateWorkspaceCursor(time,seekViewer=true) {
  if(!Number.isFinite(time)||state.currentView!=='analysis')return;
  if(!seekViewer && Math.abs(time-(state.ui.cursor || 0))<0.00001)return;
  state.ui.cursor=time;
  delete state.ui.focusSourceFrame;
  timeController.seek(time);
  const slider=viewRoot.querySelector('[data-work-cursor]');
  if(slider)slider.value=String(time);
  const label=viewRoot.querySelector('[data-cursor-label]');
  if(label)label.textContent=time.toFixed(2)+' s';
  if(seekViewer)activeFbxViewer?.seek?.(time);
  if(workspaceContext)paintWorkspaceCharts(viewRoot,workspaceContext);
  if(state.ui.analysisGroup==='table' && workspaceContext){const slot=viewRoot.querySelector('.analysis-plots');if(slot&&Math.floor(time*trialSettings(activeTrial()).fps)!==slot._lastFrame){slot._lastFrame=Math.floor(time*trialSettings(activeTrial()).fps);slot.innerHTML=renderDataRows(workspaceContext);}}
}

function seekComparison(percent) {
  const c=workspaceContext?.comparison;
  if(!c)return;
  state.ui.comparisonCursor=clamp(percent,0,100);
  const normalized=state.comparison.axis==='normalized';
  const align=state.comparison.alignment || {};
  const fullA=computeMetrics(c.baselineTrial),fullB=computeMetrics(c.conditionTrial);
  const limits=(m,key)=>({start:align[key]?.start ?? m.time[0],end:align[key]?.end ?? m.time.at(-1),anchor:align[key]?.anchor});
  const a=limits(fullA,'a'),b=limits(fullB,'b');
  const fromProgress=(range,p)=>range.anchor!=null&&range.anchor>range.start&&range.anchor<range.end ? p<=0.5?range.start+p*2*(range.anchor-range.start):range.anchor+(p-0.5)*2*(range.end-range.anchor) : range.start+p*(range.end-range.start);
  let ta,tb;
  if(normalized){ta=fromProgress(a,percent/100);tb=fromProgress(b,percent/100);}else{const amin=a.start-(a.anchor ?? a.start),bmin=b.start-(b.anchor ?? b.start),low=Math.min(amin,bmin),high=Math.max(a.end-(a.anchor ?? a.start),b.end-(b.anchor ?? b.start)),offset=low+(high-low)*percent/100;ta=offset+(a.anchor ?? a.start);tb=offset+(b.anchor ?? b.start);}
  comparisonFbxViewers[0]?.seek?.(clamp(ta,a.start,a.end));comparisonFbxViewers[1]?.seek?.(clamp(tb,b.start,b.end));
  const inside=(time,range)=>time>=range.start-1e-8&&time<=range.end+1e-8;
  synchronizeVideo(viewRoot,c.baselineTrial,ta,inside(ta,a));synchronizeVideo(viewRoot,c.conditionTrial,tb,inside(tb,b));
  for(const [id,time,range] of [['fbxCompareBaseline',ta,a],['fbxCompareCondition',tb,b]]){
    const stage=document.querySelector(`#${id} .fbx-viewer-stage`);if(!stage)continue;
    let warning=stage.querySelector('.viewer-range-warning');
    if(!warning){warning=document.createElement('p');warning.className='viewer-range-warning';warning.textContent='当前时间超出该数据区间';warning.setAttribute('role','status');stage.append(warning);}
    warning.hidden=inside(time,range);
  }
  const slider=viewRoot.querySelector('[data-comparison-cursor]');if(slider)slider.value=String(percent);
  const clock=viewRoot.querySelector('[data-comparison-clock]');if(clock)clock.textContent=`A ${inside(ta,a)?ta.toFixed(2)+' s':'区间外'} · B ${inside(tb,b)?tb.toFixed(2)+' s':'区间外'}`;
  if(workspaceContext)paintWorkspaceCharts(viewRoot,workspaceContext);
  return {ta,tb};
}

async function workspaceAction(action,data={},intent) {
  if(state.trials.some(t=>t._saving)&&!['seek','video-seek','sync-videos','comparison-seek','noop'].includes(action))throw new Error('正在保存，请等待完成后再修改。');
  if(action==='signal-mode'){state.ui.signalMode=data.key;render();return;}
  if(action==='restore-workspace-draft'){
    const trial=activeTrial(),draft=workspaceDrafts[trial.id];if(!draft)throw new Error('未找到本地处理草稿。');
    Object.assign(trial,applyTrialWorkspace(trial,draft),{saveState:'dirty'});
    if(trial.baseArchiveName==='__unarchived__')delete trial.baseArchiveName;
    state.ui.parameterDraft=null;state.ui.parameterFormDraft=null;state.settings=trialSettings(trial);persist();render();return;
  }
  if(action==='discard-workspace-draft'){const trial=activeTrial();delete workspaceDrafts[trial.id];if(['dirty','failed'].includes(trial.saveState))await loadTrialArchive(trial.archiveName);persist();render();return;}
  if(action==='link-video'){videoTrialId=data.id;videoInput.click();return;}
  if(action==='video-sync'){
    const trial=trialById(data.trialId);if(!trial?.videoAssociation)throw new Error('请先关联本地视频。');
    if(data.data1===''||data.video1==='')throw new Error('请填写第一组同步锚点。');
    const anchors=[{dataTime:Number(data.data1),videoTime:Number(data.video1)}];
    if(data.data2!==''||data.video2!==''){if(data.data2===''||data.video2==='')throw new Error('第二组同步锚点须填写完整。');anchors.push({dataTime:Number(data.data2),videoTime:Number(data.video2)});}
    videoTransform(anchors);if(!data.basis.trim())throw new Error('请记录同步依据。');
    const max=computeMetrics(trial).time.filter(Number.isFinite).at(-1);if(anchors.some(p=>p.dataTime>max))throw new Error('数据锚点超出有效时间范围。');
    const video=Array.from(viewRoot.querySelectorAll('[data-research-video]')).find(v=>v.dataset.researchVideo===trial.id);
    if(video&&Number.isFinite(video.duration)&&anchors.some(p=>p.videoTime>video.duration))throw new Error('视频锚点超出视频有效区间。');
    trial.videoAssociation={...trial.videoAssociation,anchors,basis:data.basis.trim(),status:data.status==='confirmed'?'confirmed':'pending',updatedAt:new Date().toISOString()};trial.saveState='dirty';await saveWorkspace(trial);render();return;
  }
  if(action==='sync-videos'){if(state.currentView==='comparison')seekComparison(state.ui.comparisonCursor||0);else synchronizeVideo(viewRoot,activeTrial(),state.ui.cursor||0);return;}
  if(action==='video-seek'){
    if(state.currentView==='comparison'){
      const c=workspaceContext.comparison,key=c.baselineTrial.id===data.id?'a':'b',range=state.comparison.alignment?.[key] || {start:0,end:computeMetrics(trialById(data.id)).time.at(-1)};
      const anchor=range.anchor;
      if(state.comparison.axis==='normalized'){const p=anchor>range.start&&anchor<range.end?(data.time<=anchor?(data.time-range.start)/(anchor-range.start)*50:50+(data.time-anchor)/(range.end-anchor)*50):(data.time-range.start)/(range.end-range.start)*100;seekComparison(p);}else return workspaceAction('comparison-chart-seek',{time:data.time-(anchor??range.start)});
    }else updateWorkspaceCursor(Math.max(0,Math.min(workspaceContext.fullMetrics.time.at(-1),data.time)));return;
  }
  if(action==='video-play')return workspaceAction(state.currentView==='comparison'?'comparison-play':analysisPlaying?'noop':'toggle-play');
  if(action==='comparison-step'){
    const chart=comparisonCharts(workspaceContext)[0],times=[...new Set(chart.series.flatMap(s=>s.x).filter(Number.isFinite))].sort((a,b)=>a-b),current=times[0]+(times.at(-1)-times[0])*(state.ui.comparisonCursor||0)/100;
    return workspaceAction('comparison-chart-seek',{time:nextTimestamp(times,current,data.direction)});
  }
  if(action==='capture-video'){
    const trial=trialById(data.id),frame=captureVideoFrame(viewRoot,trial),saved=await postJson('/api/save-research-image',{dataUrl:frame.dataUrl});
    const time=dataTime(frame.videoTime,trial.videoAssociation),issue=state.project.researchIssues.find(i=>i.id===state.ui.activeIssueId&&i.trialId===trial.id);
    state.project.thesisAssets.push({id:uid('asset'),title:`${trial.name} 视频关键帧`,chapter:'3',trialId:trial.id,revisionId:trial.activeProcessingVersionId,status:'collected',selection:{start:time,end:time},imageUrl:saved.url,videoTime:frame.videoTime,videoAssociation:structuredClone(trial.videoAssociation),issueIds:issue?[issue.id]:[],sourceFingerprint:structuredClone(trial.sourceFingerprint || null),processingSettings:structuredClone(trialSettings(trial)),mapping:structuredClone(trial.mapping),algorithmVersion:trialSettings(trial).algorithmVersion,dataState:trial.heightCalibration?.applied?'derived':'parsed',reviewStatus:'待复核',createdAt:new Date().toISOString()});
    await writeProjectManifest();persist();showToast('视频关键帧已加入论文材料。','success');return;
  }
  if(action==='library-tab'){state.ui.libraryTab=data.key;render();return;}
  if(action==='plan-template'){
    if(!(state.project.capturePlan || []).some(p=>p.batchId===state.project.activeBatchId))state.project.capturePlan.push(...studentCaptureTemplate(state.project.activeBatchId));
    persist();await writeProjectManifest();render();return;
  }
  if(action==='plan-edit' && !Object.hasOwn(data,'title')){state.ui.planEditor=data.id;render();return;}
  if(action==='plan-close'){delete state.ui.planEditor;render();return;}
  if(action==='plan-retake'){
    const original=state.project.capturePlan.find(p=>p.id===data.id);if(!original)return;
    const record=retakePlan(original,uid('plan'));state.project.capturePlan.push(record);state.ui.planEditor=record.id;persist();render();return;
  }
  if(action==='plan-edit'){
    const record=state.project.capturePlan.find(p=>p.id===data.id);if(!record)return;
    if(!data.title?.trim()||!CATEGORIES[data.category]||!PLAN_STATES[data.status]||!Number.isInteger(Number(data.repeat))||Number(data.repeat)<1)throw new Error('请核对采集内容、类别和重复序号。');
    if((record.replacesId||['retake','stopped'].includes(data.status))&&!data.retakeReason?.trim())throw new Error('请填写补采或停止原因。');
    for(const key of ['title','category','status','order','captureDate','performer','school','performanceVersion','startAction','endAction','retakeReason'])record[key]=data[key] || '';
    record.repeat=Number(data.repeat);record.resources=Object.keys(RESOURCE_KINDS).flatMap(kind=>data['resource_'+kind]?.trim()?[{kind,path:data['resource_'+kind].trim(),recordedAt:new Date().toISOString()}]:[]);
    persist();await writeProjectManifest();showToast('采集清单已落盘。','success');render();return;
  }
  if(action==='batch-import'){batchFileInput.click();return;}
  if(action==='batch-cancel'){importQueue=[];render();return;}
  if(action==='batch-confirm'){
    for(const [index,item] of importQueue.entries()){
      if(['已归档','重复文件，不导入'].includes(item.status))continue;
      try{
        const plan=state.project.capturePlan.find(p=>p.id===data['plan_'+index]);
        if(item.status==='读取中')throw new Error('文件身份仍在读取中');
        if(!item.trial){item.trial=await handleFile(item.file,{stayInView:true});if(!item.trial)throw new Error('文件解析失败，请核对后重试');}
        const trial=item.trial;
        if(plan){trial.planId=plan.id;trial.metadata={...trial.metadata,footwear:plan.footwear,footwearConfirmed:false,performer:plan.performer || '待填写',play:'《四郎探母》',role:'萧太后',passage:plan.title,school:plan.school,captureOrder:plan.order,performanceVersion:plan.performanceVersion};if(!plan.trialIds.includes(trial.id))plan.trialIds.push(trial.id);if(plan.status==='planned')plan.status='imported';}
        await saveWorkspace(trial);item.status='已归档';item.error='';
      }catch(error){item.status='失败';item.error=error.message;}
      render();
    }return;
  }
  if(action==='plan-compare'){
    const pair=suggestPlanPairs(state.project.capturePlan,state.project.activeBatchId).find(p=>p.a.id===data.id);if(!pair)return;
    const ids=[pair.a.trialIds.at(-1),pair.b.trialIds.at(-1)];if(ids.some(id=>!id))throw new Error('两条计划均需先关联采集数据。');
    for(const id of ids)if(!trialById(id)){const ref=state.project.trialReferences.find(t=>t.id===id);if(!ref?.archiveName||!await loadTrialArchive(ref.archiveName))throw new Error('配对数据尚未恢复，请在已采资料中载入。');}
    state.comparison={baselineId:ids[0],conditionId:ids[1],alignment:{},checkOverrides:{}};state.ui.comparisonMode='conditions';persist();return setView('comparison');
  }
  const trial=activeTrial();
  const ctx=workspaceContext;
  const selection=trial?.analysisSelection || {start:0,end:ctx?.fullMetrics?.time.at(-1) || 0,excludedRanges:[]};
  if(action==='library')return setView('library');
  if(action==='new-import'){state.ui.importStep=1;return setView('import');}
  if(action==='materials-preparation'){state.ui.materialsTab='preparation';return setView('report');}
  if(action==='refresh-archives'){await refreshTrialArchives();await refreshComparisonArchives();return render();}
  if(action==='load-comparison-record'){await loadComparisonArchive(data.archive);return setView('comparison');}
  if(action==='load-record'){const loaded=await loadTrialArchive(data.archive);if(loaded)setView('analysis');return;}
  if(action==='recover-record'){rebindTrialId=data.id;fileInput.click();return;}
  if(action==='open-record'){if(!confirmLeaveDraft())return;state.activeTrialId=data.id;state.ui.parameterDraft=null;state.settings=trialSettings(activeTrial());return setView('analysis');}
  if(action==='project'){state.project.title=data.title;state.project.caseStudy=data.caseStudy;Object.assign(activeBatch(),{name:data.batchName,date:data.date,location:data.location,operator:data.operator,protocolVersion:data.protocolVersion,stage:data.stage});persist();render();return;}
  if(action==='search'){state.ui.trialSearch=data.query;state.ui.libraryStatus=data.status;render();return;}
  if(action==='analysis-group'){state.ui.analysisGroup=data.key;render();return;}
  if(action==='rebind-source'){rebindTrialId=trial?.id || '';fileInput.click();return;}
  if(action==='save-trial'){await saveWorkspace(trial);showToast('基础档案与处理快照已保存。','success');render();return;}
  if(action==='edit-mapping'){state.ui.importStep=4;return setView('import');}
  if(action==='parameters'){
    const values={...trialSettings(trial),excludedRanges:trial.processingSettings?.excludedRanges || selection.excludedRanges || [],...state.ui.parameterDraft,...data,algorithmVersion:ANALYSIS_VERSION};delete values.trialId;
    for(const key of ['fps','smoothing','supportSpeed','supportHeight','spikeSpeed'])values[key]=Number(data[key]);
    if(!Object.values(values).every(v=>typeof v!=='number'||Number.isFinite(v)))throw new Error('请核对参数数值。');
    if(values.fps<=0||values.smoothing<1||values.smoothing>51||values.supportSpeed<=0||values.supportHeight<=0||values.spikeSpeed<=0)throw new Error('参数必须在输入框标示的范围内。');
    if(intent==='preview'){state.ui.parameterFormDraft=null;state.ui.parameterDraft={...values,trialId:trial.id};persist();render();return;}
    if(!data.reason?.trim())throw new Error('请填写处理原因。');
    values.excludedRanges=(values.excludedRanges || []).map(r=>({...r,reason:r.reason || data.reason.trim()}));
    const signature=JSON.stringify(values);
    if(state.ui.commitRetry?.trialId!==trial.id || state.ui.commitRetry?.signature!==signature){
      createProcessingVersion(trial,values,data.reason.trim());
      recordProcessingRevision(trial,'processing-version',{label:data.reason,versionId:trial.activeProcessingVersionId});
      state.ui.commitRetry={trialId:trial.id,signature};
    }
    trial.saveState='dirty';persist();
    try{await saveWorkspace(trial);state.ui.parameterDraft=null;state.ui.parameterFormDraft=null;state.ui.commitRetry=null;state.settings=trialSettings(trial);persist();showToast('处理版本已落盘。','success');}
    finally{render();}return;
  }
  if(action==='cancel-preview'){state.ui.parameterDraft=null;state.ui.parameterFormDraft=null;persist();render();return;}
  if(action==='restore-version'){restoreVersion(trial,viewRoot.querySelector('[data-version-choice]').value);trial.saveState='dirty';await saveWorkspace(trial);persist();render();return;}
  if(action==='calibrate'){if(applyGroundCalibration(trial)){trial.saveState='dirty';await saveWorkspace(trial);persist();render();}return;}
  if(action==='revert-calibration'){if(revertGroundCalibration(trial)){trial.saveState='dirty';await saveWorkspace(trial);persist();render();}return;}
  if(action==='selection'){
    const start=Number(data.start),end=Number(data.end),max=ctx.fullMetrics.time.at(-1);
    if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>max+0.001)throw new Error('请填写数据时长内、结束晚于开始的选段。');
    trial.analysisSelection={...selection,start,end};state.ui.cursor=clamp(state.ui.cursor || start,start,end);state.ui.pendingSeekTime=state.ui.cursor;persist();render();return;
  }
  if(action==='reset-selection'){trial.analysisSelection={start:0,end:ctx.fullMetrics.time.at(-1),excludedRanges:selection.excludedRanges || []};persist();render();return;}
  if(action==='exclude-selection'){state.ui.parameterDraft={...trialSettings(trial),trialId:trial.id,algorithmVersion:ANALYSIS_VERSION,excludedRanges:[...(trialSettings(trial).excludedRanges || []),{start:selection.start,end:selection.end}],reason:''};render();return;}
  if(action==='restore-exclusions'){state.ui.parameterDraft={...trialSettings(trial),trialId:trial.id,algorithmVersion:ANALYSIS_VERSION,excludedRanges:[],reason:''};render();return;}
  if(action==='save-selection'){state.project.analysisSelections ||= [];state.project.analysisSelections.push({id:uid('selection'),trialId:trial.id,versionId:trial.activeProcessingVersionId,...structuredClone(selection),createdAt:new Date().toISOString()});persist();showToast('选段已加入项目记录。','success');return;}
  if(action==='restore-selection'){const saved=state.project.analysisSelections?.find(s=>s.id===viewRoot.querySelector('[data-saved-selection]').value);if(!saved)return;restoreVersion(trial,saved.versionId);trial.analysisSelection={start:saved.start,end:saved.end,excludedRanges:structuredClone(saved.excludedRanges || [])};state.ui.cursor=saved.start;state.ui.pendingSeekTime=saved.start;persist();render();return;}
  if(action==='more-findings'){state.ui.findingsLimit=(state.ui.findingsLimit || 100)+100;render();return;}
  if(action==='seek'){updateWorkspaceCursor(data.time);return;}
  if(action==='step-back'||action==='step-forward'){updateWorkspaceCursor(nextTimestamp(ctx.fullMetrics.time,state.ui.cursor||0,action==='step-back'?-1:1));return;}
  if(action==='toggle-play'){
    analysisPlaying=!analysisPlaying;cancelAnimationFrame(analysisPlayFrame);activeFbxViewer?.pause?.();
    let previous=performance.now();const tick=now=>{if(!analysisPlaying)return;const next=(state.ui.cursor||0)+(now-previous)/1000;previous=now;if(next>ctx.fullMetrics.time.at(-1)){analysisPlaying=false;return;}updateWorkspaceCursor(next);analysisPlayFrame=requestAnimationFrame(tick);};if(analysisPlaying)analysisPlayFrame=requestAnimationFrame(tick);return;
  }
  if(action==='finding-seek'||action==='finding-issue'){
    const finding=ctx.findings[Number(data.index)];if(!finding)return;
    const timed=Number.isFinite(finding.timeStart)&&Number.isFinite(finding.timeEnd);
    if(timed){state.ui.cursor=finding.timeStart;trial.analysisSelection={...selection,start:Math.max(0,Math.min(finding.timeStart,finding.timeEnd)-0.1),end:Math.min(ctx.fullMetrics.time.filter(Number.isFinite).at(-1),Math.max(finding.timeStart,finding.timeEnd)+0.1)};state.ui.pendingSeekTime=finding.timeStart;}
    else{trial.analysisSelection=null;state.ui.analysisGroup='table';state.ui.focusSourceFrame=finding.sourceFrameStart-1;}
    if(action==='finding-issue')return createIssue(finding.label,timed?finding.timeStart:null,timed?finding.timeEnd:null,`${finding.detail}\n原始帧 ${finding.sourceFrameStart}–${finding.sourceFrameEnd}`,finding);
    render();return;
  }
  if(action==='new-issue')return createIssue('待复核片段',state.ui.cursor||0,state.ui.cursor||0,'');
  if(action==='issue-seek'){const issue=state.project.researchIssues.find(i=>i.id===data.id);if(issue)return materialsContext(ctx).onSeek(issue.timeStart,issue);return;}
  if(action==='comparison-mode'){state.ui.comparisonMode=data.key;state.comparison.alignment={};state.comparison.checkOverrides={};render();return;}
  if(action==='compare-versions'){state.ui.comparisonMode='versions';state.comparison.alignment={};return setView('comparison');}
  if(action==='comparison'){
    const next=structuredClone(state.comparison),revision=state.ui.comparisonMode==='versions';
    if(revision){next.versionA=data.versionA;next.versionB=data.versionB;}else{if(data.baselineId===data.conditionId)throw new Error('请选择两条不同的采集数据。');next.baselineId=data.baselineId;next.conditionId=data.conditionId;}
    const changed=!revision&&(next.baselineId!==state.comparison.baselineId||next.conditionId!==state.comparison.conditionId);
    next.axis=data.axis;next.alignment={};
    for(const [key,record] of [['a',revision?versionTrial(trial,next.versionA):trialById(next.baselineId)],['b',revision?versionTrial(trial,next.versionB):trialById(next.conditionId)]]){
      if(!record)continue;const full=computeMetrics(record),max=full.time.at(-1);const start=changed?0:Number(data[key+'Start']),end=changed?max:data[key+'End']===''?max:Number(data[key+'End']);const anchor=changed||data[key+'Anchor']===''?null:Number(data[key+'Anchor']);
      if(start<0||end>max+0.001||end<=start||!Number.isFinite(start+end)||anchor!=null&&(!Number.isFinite(anchor)||anchor<start||anchor>end))throw new Error('请核对两条数据的起止时间和区间内对齐点。');
      next.alignment[key]={start,end,anchor};
    }
    if(changed){next.checkOverrides={};Object.assign(next,{samePerformer:false,sameMovement:false,sameOrigin:false,sameProtocol:false});}state.comparison=next;persist();render();return;
  }
  if(action==='reset-alignment'){state.comparison.alignment={};persist();render();return;}
  if(action==='check-state'){const check=ctx.comparison.checks[data.index];if(!check)return;state.comparison.checkOverrides ||= {};state.comparison.checkOverrides[check.label]={status:data.status,note:'人工复核',recordedAt:new Date().toISOString()};persist();render();return;}
  if(action==='comparison-seek'){seekComparison(data.percent);return;}
  if(action==='comparison-chart-seek'){const configs=comparisonCharts(ctx);const values=configs[0]?.series.flatMap(s=>s.x) || [0,1];const [min,max]=finiteExtent(values);seekComparison((data.time-min)/(max-min||1)*100);return;}
  if(action==='comparison-pause'){comparisonPlaying=false;cancelAnimationFrame(comparisonPlayFrame);controlComparisonFbxViewers('pause');return;}
  if(action==='comparison-play'){comparisonPlaying=true;let previous=performance.now();const duration=Math.max(ctx.comparison.baseline.duration,ctx.comparison.condition.duration,0.1);const tick=now=>{if(!comparisonPlaying)return;const percent=(state.ui.comparisonCursor||0)+(now-previous)/1000/duration*100;previous=now;if(percent>100){comparisonPlaying=false;seekComparison(100);return;}seekComparison(percent);comparisonPlayFrame=requestAnimationFrame(tick);};cancelAnimationFrame(comparisonPlayFrame);comparisonPlayFrame=requestAnimationFrame(tick);return;}
  if(action==='save-comparison')return saveResearchComparison();
  if(action==='capture-chart'||action==='capture-viewer'||action==='capture-comparison'){await captureThesisAsset(action,data.key);return;}
  if(action==='export-chart'||action==='export-comparison'){
    const format=viewRoot.querySelector(`[data-figure-format="${data.key || 'comparison'}"]`)?.value.toLowerCase() || 'png';
    const result=await renderWorkspaceFigure(data.key,action==='export-comparison',format);
    showDownload(result.bundleUrl,`${safeFilename(result.request.title)}_${format}_图表及数据.zip`,{url:result.downloadUrl,name:`${safeFilename(result.request.title)}.${format}`});
    return;
  }
}

async function saveResearchComparison() {
  const comparison=computeComparison();
  if(!comparison)throw new Error('请先建立比较。');
  const originals=[...new Map([comparison.baselineTrial,comparison.conditionTrial].map(t=>[t.id,trialById(t.id)])).values()];
  for(const trial of originals)await saveWorkspace(trial);
  const reference=t=>({id:t.id,name:t.name,source:t.source,archiveName:trialById(t.id).archiveName,workspaceName:trialById(t.id).workspaceName,versionId:t.activeProcessingVersionId,sourceFingerprint:t.sourceFingerprint || null});
  const payload={archiveType:'jingju-motion-comparison-archive',archiveVersion:3,title:'研究对照',generatedAt:new Date().toISOString(),projectId:state.project.id,comparisonMode:state.ui.comparisonMode || 'conditions',comparisonState:structuredClone(state.comparison),comparison:comparisonForMaterials(comparison),trials:{baseline:reference(comparison.baselineTrial),condition:reference(comparison.conditionTrial)}};
  const response=await fetch('/api/save-comparison-archive',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const saved=await response.json();if(!response.ok||!saved.ok)throw new Error(saved.error || '对照档案保存失败');
  state.project.comparisonReferences ||= [];
  state.project.comparisonReferences.push({id:uid('comparison'),archiveName:saved.filename,...structuredClone(state.comparison)});
  await writeProjectManifest();persist();await refreshComparisonArchives();showToast('对照已另存，逐帧数据由单条档案独立保存。','success');
}

async function createIssue(title,start,end,notes,finding=null) {
  const trial=activeTrial();state.project.researchIssues ||= [];
  const id=uid('issue');
  state.project.researchIssues.push({id,title,chapter:'3',status:'open',timeStart:start,timeEnd:end,trialId:trial.id,versionId:trial.activeProcessingVersionId,algorithmVersion:trialSettings(trial).algorithmVersion,sourceFingerprint:structuredClone(trial.sourceFingerprint || null),processingSettings:structuredClone(trialSettings(trial)),notes,createdAt:new Date().toISOString()});
  state.ui.focusIssueId=id;state.ui.activeIssueId=id;
  if(finding)Object.assign(state.project.researchIssues.at(-1),{sourceFrameStart:finding.sourceFrameStart,sourceFrameEnd:finding.sourceFrameEnd,findingKind:finding.kind});
  persist();await writeProjectManifest();state.ui.materialsTab='issues';setView('report');
}

async function renderWorkspaceFigure(key,combined=false,format='png') {
  const ctx=workspaceContext,configs=ctx._renderedCharts || (state.currentView==='comparison'?comparisonCharts(ctx):chartDefinitions(ctx));
  const selected=combined?configs:configs.filter(c=>c.key===(key || configs[0]?.key));
  const hidden=new Map(selected.map(c=>[c.key,new Set(Array.from(viewRoot.querySelectorAll(`[data-series^="${c.key}:"]`)).filter(e=>!e.checked).map(e=>+e.dataset.series.split(':')[1]))]));
  const request=buildFigureRequest(ctx,selected,{format,hidden}),body=JSON.stringify(request);
  if(new Blob([body]).size>32*1024*1024)throw new Error('图表数据超过 32 MiB，请缩短分析选段后导出。');
  const buttons=Array.from(viewRoot.querySelectorAll('[data-work-action="export-chart"],[data-work-action="export-comparison"],[data-work-action="capture-chart"],[data-work-action="capture-comparison"]'));
  buttons.forEach(button=>{button.disabled=true;button.setAttribute('aria-busy','true');});
  showToast('正在生成论文图表…');
  try {
    const response=await fetch('/api/render-figure',{method:'POST',headers:{'Content-Type':'application/json'},body});
    if(response.status===404)throw new Error('本地服务尚未载入论文出图组件，请重启服务。');
    const result=await response.json();
    if(!response.ok||!result.ok)throw new Error(result.error || '论文图表生成失败。');
    return {...result,request};
  } catch(error) {
    if(error instanceof TypeError)throw new Error('无法连接本地出图服务。请启动服务后重试，当前数据和选段已保留。');
    throw error;
  } finally {buttons.forEach(button=>{button.disabled=false;button.removeAttribute('aria-busy');});}
}

async function captureThesisAsset(kind,key) {
  const trial=activeTrial(),ctx=workspaceContext,project=state.project;if(!trial)throw new Error('请先选择采集数据。');
  if(state.ui.parameterDraft?.trialId===trial.id)throw new Error('请先保存处理版本或取消预览，再保存论文材料。');
  const capturedSelection=state.currentView==='comparison'?{a:{start:ctx.comparison.baseline.time[0],end:ctx.comparison.baseline.time.at(-1),...ctx.comparison.alignment?.a},b:{start:ctx.comparison.condition.time[0],end:ctx.comparison.condition.time.at(-1),...ctx.comparison.alignment?.b}}:structuredClone(trial.analysisSelection || {start:0,end:ctx.fullMetrics.time.at(-1)});
  const asset={id:uid('asset'),title:kind==='capture-viewer'?`${trial.name} · ${formatNumber(state.ui.cursor,2)} s 关键帧`:kind==='capture-comparison'?'采集数据并排比较':(ctx._renderedCharts || chartDefinitions(ctx)).find(c=>c.key===(key || chartDefinitions(ctx)[0]?.key))?.title || '研究图表',chapter:kind==='capture-comparison'?'5':'3',trialId:trial.id,revisionId:trial.activeProcessingVersionId,selection:capturedSelection,status:'collected',processingSettings:trialSettings(trial),mapping:structuredClone(trial.mapping),sourceFingerprint:structuredClone(trial.sourceFingerprint || null),dataState:trial.heightCalibration?.applied?'derived':'parsed',heightCalibration:structuredClone(trial.heightCalibration || null),comparison:comparisonForMaterials(ctx.comparison),chartKey:key || '',chartGroup:state.ui.analysisGroup || 'foot',issueIds:(project.researchIssues || []).filter(i=>i.trialId===trial.id).map(i=>i.id),reviewStatus:'待复核',note:'',createdAt:new Date().toISOString()};
  asset.issueIds=state.project.researchIssues.some(i=>i.id===state.ui.activeIssueId&&i.trialId===trial.id)?[state.ui.activeIssueId]:[];
  asset.chapter=state.project.researchIssues.find(i=>i.id===asset.issueIds[0])?.chapter || '3';
  asset.algorithmVersion=ctx.metrics.algorithmVersion;asset.videoAssociation=structuredClone(trial.videoAssociation || null);
  if(kind==='capture-viewer'){
    asset.viewerState=activeFbxViewer?.getViewState?.();
    const source=activeFbxViewer?.capture?.();if(!source)throw new Error('请先关联原始 FBX 并载入三维动画。');
    const dataUrl=typeof source==='string'?source:source.toDataURL('image/png');
    const response=await fetch('/api/save-research-image',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({dataUrl})});
    const saved=await response.json();if(!response.ok||!saved.ok)throw new Error(saved.error || '图示保存失败');
    asset.imageUrl=saved.url;
  }else{
    const result=await renderWorkspaceFigure(key,kind==='capture-comparison','png');
    asset.imageUrl=result.imageUrl;asset.figureBundleUrl=result.bundleUrl;asset.renderer=result.renderer;
    asset.figureProvenance=result.request.provenance;
    asset.chartConfiguration=result.request.charts.map(({series,...chart})=>({...chart,series:series.map(({x,y,sourceRows,sourceTime,...s})=>s)}));
  }
  if(state.project!==project)throw new Error('项目已切换，图表已生成但未加入当前项目，请返回原项目重新加入。');
  project.thesisAssets ||= [];project.thesisAssets.push(asset);
  persist();await writeProjectManifest();showToast('图示已保存，可在论文材料中选择章节并填写备注。','success');
}

async function exportResearchBundle() {
  if(state.ui.parameterDraft||state.ui.parameterFormDraft||state.trials.some(t=>t._saving||['dirty','failed'].includes(t.saveState)))throw new Error('请先保存处理版本和资料，再导出材料包。');
  const ctx=workspaceContext,bundle=buildThesisBundle(materialsContext(ctx));
  bundle.selection=activeTrial()?.analysisSelection || null;
  bundle.reviewItems=ctx.findings;
  bundle.projectReferences=state.project.trialReferences || [];
  bundle.generatedAt=new Date().toISOString();
  for(const asset of bundle.assets || [])if(asset.imageUrl&&!asset.removed){const response=await fetch(asset.imageUrl);if(!response.ok)throw new Error(`图示文件缺失 ${asset.title}`);const bytes=new Uint8Array(await response.arrayBuffer());let text='';for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));asset.imageDataUrl='data:image/png;base64,'+btoa(text);}
  const files=getPackageFiles(bundle),entries={};
  for(const file of problemPackageFiles(state.project,state.annotations))entries[file.name]=strToU8(file.content);
  const parameterRows=[['trialId','versionId','algorithmVersion','parameters','lowReference','excludedRanges']];
  for(const [index,ref] of (state.project.trialReferences || []).entries())if(ref.workspaceName){
    const response=await fetch('/api/load-trial-workspace?name='+encodeURIComponent(ref.workspaceName)),saved=await response.json();if(!response.ok||!saved.ok)throw new Error('处理快照缺失，请恢复后导出');
    entries[`processing-workspaces/record-${index+1}.json`]=strToU8(JSON.stringify(saved.payload,null,2));
    for(const v of saved.payload.processingVersions || [])parameterRows.push([ref.id,v.id,v.settings?.algorithmVersion || 'kinematics-v2',JSON.stringify(v.settings),JSON.stringify(v.lowReference || null),JSON.stringify(v.settings?.excludedRanges || [])]);
  }
  entries['processing-parameters.csv']=strToU8(parameterRows.map(row=>row.map(csvEscape).join(',')).join('\r\n'));
  for(const file of files){if(/^image\//.test(file.type)){const data=atob(file.content.split(',')[1]);entries[file.name]=Uint8Array.from(data,c=>c.charCodeAt(0));}else entries[file.name]=strToU8(file.content);}
  for(const [index,asset] of (bundle.assets || []).entries())if(!asset.removed&&asset.figureBundleUrl){
    if(!/^\/api\/download-export\?name=[0-9a-f]{64}\.zip$/.test(asset.figureBundleUrl))throw new Error('论文图表来源包路径无效。');
    const response=await fetch(asset.figureBundleUrl);if(!response.ok)throw new Error(`图表来源包缺失 ${asset.title}`);
    entries[`figure-sources/asset-${index+1}.zip`]=new Uint8Array(await response.arrayBuffer());
  }
  if(ctx.trial && ctx.metrics)entries['selected-frames.csv']=strToU8(selectedFramesCsv(ctx.trial,ctx.metrics,ctx.trial.analysisSelection));
  if(ctx.comparison){
    const c=ctx.comparison;
    entries['comparison-frames-A.csv']=strToU8(selectedFramesCsv(c.baselineTrial,c.baseline,state.comparison.alignment?.a));
    entries['comparison-frames-B.csv']=strToU8(selectedFramesCsv(c.conditionTrial,c.condition,state.comparison.alignment?.b));
    const keys=Object.keys(c.baseline.summary).filter(key=>typeof c.baseline.summary[key]==='number');
    entries['comparison-metrics.csv']=strToU8([['metric','A','B','B-A'].map(csvEscape).join(','),...keys.map(key=>[key,c.baseline.summary[key],c.condition.summary[key],c.condition.summary[key]-c.baseline.summary[key]].map(csvEscape).join(','))].join('\r\n'));
    const rows=[['chart','series','alignedTime','timeUnit','sourceTimeSeconds','value','unit','sourceRow']];
    for(const chart of comparisonCharts(ctx))for(const series of chart.series){const metrics=series.label.startsWith('A')?c.baseline:c.condition;series.values.forEach((value,i)=>rows.push([chart.title,series.label,series.x[i],chart.xUnit,metrics.time[i],Number.isFinite(value)?value:'',chart.unit,(metrics.originalIndices[i] ?? i)+1]));}
    entries['comparison-series.csv']=strToU8(rows.map(row=>row.map(csvEscape).join(',')).join('\r\n'));
  }
  const blob=new Blob([zipSync(entries,{level:0})],{type:'application/zip'});
  const response=await fetch('/api/save-export',{method:'POST',headers:{'Content-Type':'application/zip'},body:blob});
  const saved=await response.json();if(!response.ok||!saved.ok)throw new Error(saved.error || '材料包保存失败');
  showDownload(saved.url,`${safeFilename(state.project.title)}_论文材料.zip`);
}

function selectedFramesCsv(trial,metrics,selection) {
  const columns=[...new Set(Object.values(trial.mapping).filter(Boolean))],excluded=trial.processingSettings?.excludedRanges || selection?.excludedRanges || [];
  return [['sourceRow','timeSeconds','excluded',...columns].map(csvEscape).join(','),...(metrics.originalIndices || []).map((index,i)=>[index+1,metrics.time[i],excluded.some(r=>metrics.time[i]>=r.start&&metrics.time[i]<=r.end),...columns.map(c=>trial.rows[index][c])].map(csvEscape).join(','))].join('\r\n');
}

function render() {
  disposeWorkspaceCharts(viewRoot);
  cancelAnimationFrame(comparisonPlayFrame);
  cancelAnimationFrame(analysisPlayFrame);
  comparisonPlaying=false;
  analysisPlaying=false;
  const slot = document.querySelector('#trialSelectParking');
  if (slot && trialSelect.parentNode !== slot) slot.append(trialSelect);
  comparisonFbxViewers.length = 0;
  activeFbxViewer = null;
  destroyFbxViewer();
  syncNavigationState();
  updateTrialSelect();
  updateWorkspaceSelectors();
  const trial = activeTrial();
  if (trial) ensureProcessingBaseline(trial,DEFAULT_ANALYSIS_SETTINGS);
  const metrics = computeMetrics(trial,{selection:trial?.analysisSelection});
  const comparison = computeComparison();
  workspaceContext = makeWorkspaceContext(trial,metrics,comparison);
  workspaceContext.comparisonViewerHtml+=workspaceContext.comparisonVideoHtml;
  const renderers = {
    overview: () => renderProjectOverview(workspaceContext),
    library: () => renderCaptureLibrary(workspaceContext),
    import: () => renderImport(trial),
    analysis: () => renderProcessingWorkspace(workspaceContext),
    comparison: () => renderResearchComparison(workspaceContext),
    quality: () => renderProcessingWorkspace(workspaceContext),
    annotations: () => renderThesisMaterials(materialsContext(workspaceContext)),
    report: () => renderThesisMaterials(materialsContext(workspaceContext)),
  };
  viewRoot.innerHTML = (renderers[state.currentView] || renderers.overview)();
  if(state.currentView==='analysis'&&workspaceDrafts[trial?.id]){
    const notice=document.createElement('div');notice.className='notice';notice.innerHTML='<p>此数据有本地未提交草稿。恢复后请预览并保存处理版本。</p><button class="button" data-work-action="restore-workspace-draft">恢复草稿</button> <button class="button" data-work-action="discard-workspace-draft">放弃草稿</button>';viewRoot.prepend(notice);
  }
  if(state.ui.parameterDraft && state.currentView==='analysis'){const editor=viewRoot.querySelector('.processing-editor');if(editor)editor.open=true;}
  const selectSlot=viewRoot.querySelector('[data-trial-select-slot]');
  if (selectSlot) {const label=document.createElement('label');label.className='field';label.textContent='采集数据';label.append(trialSelect);selectSlot.append(label);}
  if(selectSlot){
    const label=document.createElement('label');label.className='field';label.textContent='关联研究问题';const select=document.createElement('select');select.setAttribute('aria-label','关联研究问题');
    const empty=document.createElement('option');empty.value='';empty.textContent='未关联';select.append(empty);
    for(const issue of state.project.researchIssues.filter(i=>i.trialId===trial?.id)){const option=document.createElement('option');option.value=issue.id;option.textContent=issue.title;select.append(option);}
    select.value=state.ui.activeIssueId || '';select.addEventListener('change',()=>{state.ui.activeIssueId=select.value;persist();});label.append(select);selectSlot.append(label);
  }
  document.querySelector('.workspace-stage')?.classList.toggle('inspector-open',!!state.ui.inspectorOpen);
  renderInspector();
  refreshIcons();
  bindViewEvents();
  bindResearchWorkspace(viewRoot,workspaceContext);
  viewRoot.querySelector('[data-work-form=parameters]')?.addEventListener('input',event=>{
    if(trial._saving){event.target.value=trialSettings(trial)[event.target.name] ?? '';showToast('正在保存，请等待完成后修改。');return;}
    const values=Object.fromEntries(new FormData(event.currentTarget).entries());state.ui.parameterFormDraft={trialId:trial.id,values};persist();
  });
  viewRoot.querySelectorAll('[data-work-form=batch-confirm] select').forEach(select=>select.addEventListener('change',()=>{const item=importQueue[Number(select.name.slice(5))];if(item)item.planId=select.value;}));
  bindVideos(viewRoot,workspaceContext);
  if (state.currentView==='report') bindThesisMaterials(viewRoot,materialsContext(workspaceContext));
  if(state.currentView==='report'&&state.ui.materialsTab==='issues'&&state.ui.focusIssueId){const index=state.project.researchIssues.findIndex(i=>i.id===state.ui.focusIssueId);viewRoot.querySelector(`[data-tm-action="edit-record"][data-index="${index}"]`)?.click();delete state.ui.focusIssueId;}
  const renderedContext=workspaceContext;
  requestAnimationFrame(() => {
    if(workspaceContext!==renderedContext)return;
    paintWorkspaceCharts(viewRoot,workspaceContext);
    mountComparisonFbxViewers(comparison);
    if (["import", "analysis"].includes(state.currentView) && trial?.fbxInfo) {
      activeFbxViewer = mountFbxViewer(
        document.querySelector("#fbxViewer"),
        runtimeFbxAssets.get(trial.id),
        viewerInfoWithCalibration(trial,{onTime:time=>updateWorkspaceCursor(time,false)}),
      );
      if (Number.isFinite(state.ui.pendingSeekTime)) {
        activeFbxViewer?.seek?.(state.ui.pendingSeekTime);
        updateWorkspaceCursor(state.ui.pendingSeekTime,false);
        state.ui.pendingSeekTime = null;
      } else activeFbxViewer?.seek?.(state.ui.cursor || 0);
      activeFbxViewer?.pause?.();
      if (state.ui.viewerState?.trialId===trial.id) activeFbxViewer?.setViewState?.(state.ui.viewerState);
    }
  });
}

function renderCharts(metrics) {
  if (!metrics) return;
  const trajectoryConfig = [
    { x: metrics.axes.left.h1, y: metrics.axes.left.h2, color: "#496f87" },
    { x: metrics.axes.right.h1, y: metrics.axes.right.h2, color: "#a65c45" },
    { x: metrics.axes.pelvis.h1, y: metrics.axes.pelvis.h2, color: "#2f6858" },
  ];
  drawTrajectory(document.querySelector("#overviewTrajectory"), trajectoryConfig);
  drawTrajectory(document.querySelector("#analysisTrajectory"), trajectoryConfig);

  drawLineChart(document.querySelector("#overviewHeight"), metrics.time, [
    { values: metrics.axes.left.vertical, color: "#496f87", label: "左脚高度" },
    { values: metrics.axes.right.vertical, color: "#a65c45", label: "右脚高度" },
  ]);

  drawLineChart(document.querySelector("#analysisStability"), metrics.time, [
    { values: metrics.axes.pelvis.vertical, color: "#2f6858", label: "骨盆垂直" },
    { values: metrics.trunkTilt, color: "#b4803c", label: "躯干倾角", separateScale: true },
  ]);

  drawLineChart(document.querySelector("#leftJointChart"), metrics.time, [
    { values: metrics.angles.leftHip, color: "#2f6858", label: "左髋" },
    { values: metrics.angles.leftKnee, color: "#a83e2b", label: "左膝" },
    { values: metrics.angles.leftAnkle, color: "#496f87", label: "左踝" },
  ]);
  drawLineChart(document.querySelector("#rightJointChart"), metrics.time, [
    { values: metrics.angles.rightHip, color: "#2f6858", label: "右髋" },
    { values: metrics.angles.rightKnee, color: "#a83e2b", label: "右膝" },
    { values: metrics.angles.rightAnkle, color: "#496f87", label: "右踝" },
  ]);
}

function renderComparisonCharts(comparison) {
  if (!comparison) return;
  drawLineChart(
    document.querySelector("#comparisonFootHeight"),
    comparison.normalizedTime,
    [
      {
        values: comparison.series.baselineFootHeight,
        color: "#496f87",
        label: "薄底基准",
      },
      {
        values: comparison.series.conditionFootHeight,
        color: "#b45b4b",
        label: "厚底靴条件",
      },
    ],
    { xUnit: "%", yUnit: "mm" },
  );
  drawLineChart(
    document.querySelector("#comparisonFootPitch"),
    comparison.normalizedTime,
    [
      {
        values: comparison.series.baselinePitch,
        color: "#496f87",
        label: "薄底基准",
      },
      {
        values: comparison.series.conditionPitch,
        color: "#b45b4b",
        label: "厚底靴条件",
      },
    ],
    { xUnit: "%", yUnit: "°" },
  );
}

function setupCanvas(canvas) {
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.max(300, rect.width * ratio);
  canvas.height = Math.max(200, rect.height * ratio);
  const context = canvas.getContext("2d");
  context.scale(ratio, ratio);
  return { context, width: rect.width, height: rect.height };
}

function drawGrid(context, width, height, padding) {
  context.strokeStyle = "rgba(89, 99, 95, 0.14)";
  context.lineWidth = 1;
  for (let i = 0; i <= 5; i += 1) {
    const y = padding.top + ((height - padding.top - padding.bottom) * i) / 5;
    context.beginPath();
    context.moveTo(padding.left, y);
    context.lineTo(width - padding.right, y);
    context.stroke();
  }
  for (let i = 0; i <= 6; i += 1) {
    const x = padding.left + ((width - padding.left - padding.right) * i) / 6;
    context.beginPath();
    context.moveTo(x, padding.top);
    context.lineTo(x, height - padding.bottom);
    context.stroke();
  }
}

function drawTrajectory(canvas, series) {
  const setup = setupCanvas(canvas);
  if (!setup) return;
  const { context, width, height } = setup;
  const padding = { left: 45, right: 18, top: 18, bottom: 36 };
  context.clearRect(0, 0, width, height);
  drawGrid(context, width, height, padding);
  const xs = series.flatMap((item) => item.x).filter(Number.isFinite);
  const ys = series.flatMap((item) => item.y).filter(Number.isFinite);
  if (!xs.length || !ys.length) {
    drawCanvasEmpty(context, width, height, "缺少足部或骨盆坐标字段");
    return;
  }
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const xSpan = maxX - minX || 1;
  const ySpan = maxY - minY || 1;
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;

  series.forEach((item) => {
    context.strokeStyle = item.color;
    context.lineWidth = 2;
    context.beginPath();
    let started = false;
    const step = Math.max(1, Math.floor(item.x.length / 900));
    for (let i = 0; i < item.x.length; i += step) {
      if (!Number.isFinite(item.x[i]) || !Number.isFinite(item.y[i])) continue;
      const x = padding.left + ((item.x[i] - minX) / xSpan) * plotWidth;
      const y = padding.top + plotHeight - ((item.y[i] - minY) / ySpan) * plotHeight;
      if (!started) {
        context.moveTo(x, y);
        started = true;
      } else {
        context.lineTo(x, y);
      }
    }
    context.stroke();
  });
  drawAxisLabels(context, width, height, padding, minX, maxX, minY, maxY, "mm");
}

function drawLineChart(canvas, xValues, series, options = {}) {
  const setup = setupCanvas(canvas);
  if (!setup) return;
  const { context, width, height } = setup;
  const padding = { left: 48, right: 18, top: 18, bottom: 36 };
  context.clearRect(0, 0, width, height);
  drawGrid(context, width, height, padding);
  const validSeries = series.filter((item) => item.values.some(Number.isFinite));
  if (!validSeries.length || !xValues.length) {
    drawCanvasEmpty(context, width, height, "对应字段尚未映射");
    return;
  }
  const primaryValues = validSeries
    .filter((item) => !item.separateScale)
    .flatMap((item) => item.values)
    .filter(Number.isFinite);
  const fallbackValues = validSeries.flatMap((item) => item.values).filter(Number.isFinite);
  const scaleValues = primaryValues.length ? primaryValues : fallbackValues;
  const minY = Math.min(...scaleValues);
  const maxY = Math.max(...scaleValues);
  const minX = Math.min(...xValues.filter(Number.isFinite));
  const maxX = Math.max(...xValues.filter(Number.isFinite));
  const xSpan = maxX - minX || 1;
  const ySpan = maxY - minY || 1;
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;

  validSeries.forEach((item) => {
    const itemValues = item.values.filter(Number.isFinite);
    const itemMin = item.separateScale ? Math.min(...itemValues) : minY;
    const itemMax = item.separateScale ? Math.max(...itemValues) : maxY;
    const itemSpan = itemMax - itemMin || 1;
    context.strokeStyle = item.color;
    context.lineWidth = 2;
    context.beginPath();
    let started = false;
    const step = Math.max(1, Math.floor(item.values.length / 1000));
    for (let i = 0; i < item.values.length; i += step) {
      if (!Number.isFinite(item.values[i]) || !Number.isFinite(xValues[i])) continue;
      const x = padding.left + ((xValues[i] - minX) / xSpan) * plotWidth;
      const y = padding.top + plotHeight - ((item.values[i] - itemMin) / itemSpan) * plotHeight;
      if (!started) {
        context.moveTo(x, y);
        started = true;
      } else {
        context.lineTo(x, y);
      }
    }
    context.stroke();
  });

  context.fillStyle = "#59635f";
  context.font = "10px Microsoft YaHei";
  context.fillText(`${minY.toFixed(1)}`, 5, height - padding.bottom);
  context.fillText(`${maxY.toFixed(1)}`, 5, padding.top + 4);
  const xUnit = options.xUnit || "s";
  context.fillText(`${minX.toFixed(1)} ${xUnit}`, padding.left, height - 10);
  context.fillText(`${maxX.toFixed(1)} ${xUnit}`, width - padding.right - 42, height - 10);
  validSeries.forEach((item, index) => {
    const x = padding.left + index * 90;
    context.fillStyle = item.color;
    context.fillRect(x, 4, 16, 3);
    context.fillStyle = "#59635f";
    context.fillText(item.label, x + 21, 9);
  });
}

function drawAxisLabels(context, width, height, padding, minX, maxX, minY, maxY, unit) {
  context.fillStyle = "#59635f";
  context.font = "10px Microsoft YaHei";
  context.fillText(`${minX.toFixed(0)}`, padding.left, height - 10);
  context.fillText(`${maxX.toFixed(0)} ${unit}`, width - padding.right - 42, height - 10);
  context.fillText(`${minY.toFixed(0)}`, 5, height - padding.bottom);
  context.fillText(`${maxY.toFixed(0)}`, 5, padding.top + 4);
}

function drawCanvasEmpty(context, width, height, text) {
  context.fillStyle = "#59635f";
  context.font = "13px Microsoft YaHei";
  context.textAlign = "center";
  context.fillText(text, width / 2, height / 2);
  context.textAlign = "left";
}

function bindViewEvents() {
  viewRoot.querySelector('[data-footwear-confirm]')?.addEventListener('change',event=>{const trial=activeTrial();trial.metadata.footwearConfirmed=event.target.checked;persist();render();});
  viewRoot.querySelectorAll('[data-action="go-view"]').forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.viewTarget));
  });
  viewRoot.querySelectorAll("[data-import-step]").forEach((button) => {
    button.addEventListener("click", () => {
      state.ui.importStep = Number(button.dataset.importStep);
      persist();
      render();
    });
  });
  viewRoot.querySelectorAll("[data-project-field]").forEach((element) => {
    element.addEventListener("change", () => {
      state.project[element.dataset.projectField] = element.value.trim();
      state.project.updatedAt = new Date().toISOString();
      persist();
      render();
    });
  });
  viewRoot.querySelectorAll("[data-batch-field]").forEach((element) => {
    element.addEventListener("change", () => {
      const batch = activeBatch();
      if (!batch) return;
      batch[element.dataset.batchField] = element.value.trim();
      state.project.updatedAt = new Date().toISOString();
      persist();
      render();
    });
  });
  const trialSearch = viewRoot.querySelector("#trialSearch");
  if (trialSearch) trialSearch.addEventListener("change", () => {
    state.ui.trialSearch = trialSearch.value;
    render();
  });
  const trialStatusFilter = viewRoot.querySelector("#trialStatusFilter");
  if (trialStatusFilter) trialStatusFilter.addEventListener("change", () => {
    state.ui.trialStatusFilter = trialStatusFilter.value;
    render();
  });
  viewRoot.querySelectorAll('[data-action="open-trial"]').forEach((button) => {
    button.addEventListener("click", () => {
      state.activeTrialId = button.dataset.trialId;
      setView("analysis");
    });
  });
  viewRoot.querySelectorAll('[data-action="load-trial-reference"]').forEach((button) => {
    button.addEventListener("click", () => loadTrialArchive(button.dataset.archiveName));
  });
  viewRoot.querySelectorAll("[data-analysis-group]").forEach((button) => {
    button.addEventListener("click", () => {
      state.ui.analysisGroup = button.dataset.analysisGroup;
      persist();
      render();
    });
  });
  viewRoot.querySelectorAll("[data-jump-time]").forEach((button) => {
    button.addEventListener("click", () => {
      state.ui.pendingSeekTime = Number(button.dataset.jumpTime);
      state.ui.analysisGroup = "foot";
      setView("analysis");
    });
  });
  viewRoot.querySelectorAll('[data-action="load-demo"]').forEach((button) => {
    button.addEventListener("click", loadDemo);
  });
  viewRoot.querySelectorAll('[data-action="go-import"]').forEach((button) => {
    button.addEventListener("click", () => setView("import"));
  });
  viewRoot.querySelectorAll('[data-action="load-comparison-demo"]').forEach((button) => {
    button.addEventListener("click", loadComparisonDemo);
  });
  viewRoot.querySelectorAll('[data-action="comparison-play-together"]').forEach((button) => {
    button.addEventListener("click", () => controlComparisonFbxViewers("play"));
  });
  viewRoot.querySelectorAll('[data-action="comparison-pause-together"]').forEach((button) => {
    button.addEventListener("click", () => controlComparisonFbxViewers("pause"));
  });
  viewRoot.querySelectorAll('[data-action="comparison-restart-together"]').forEach((button) => {
    button.addEventListener("click", () => controlComparisonFbxViewers("restart"));
  });

  viewRoot.querySelectorAll("[data-comparison-select]").forEach((element) => {
    element.addEventListener("change", () => {
      state.comparison[element.dataset.comparisonSelect] = element.value;
      ensureComparisonSelection();
      persist();
      render();
    });
  });
  viewRoot.querySelectorAll("[data-comparison-check]").forEach((element) => {
    element.addEventListener("change", () => {
      state.comparison[element.dataset.comparisonCheck] = element.checked;
      persist();
      render();
    });
  });
  const downloadComparison = viewRoot.querySelector('[data-action="download-comparison"]');
  if (downloadComparison) downloadComparison.addEventListener("click", downloadComparisonSummary);
  const saveComparison = viewRoot.querySelector('[data-action="save-comparison-archive"]');
  if (saveComparison) saveComparison.addEventListener("click", saveComparisonArchive);
  const refreshArchives = viewRoot.querySelector('[data-action="refresh-comparison-archives"]');
  if (refreshArchives) refreshArchives.addEventListener("click", refreshComparisonArchives);
  const archiveSelect = viewRoot.querySelector("#comparisonArchiveSelect");
  if (archiveSelect) {
    archiveSelect.addEventListener("change", () => {
      state.comparisonArchives.selectedName = archiveSelect.value;
    });
  }
  const loadArchive = viewRoot.querySelector('[data-action="load-comparison-archive"]');
  if (loadArchive) {
    loadArchive.addEventListener("click", () => {
      loadComparisonArchive(archiveSelect?.value || state.comparisonArchives.selectedName);
    });
  }
  const trialArchiveSelect = viewRoot.querySelector("#trialArchiveSelect");
  if (trialArchiveSelect) trialArchiveSelect.addEventListener("change", () => {
    state.trialArchives.selectedName = trialArchiveSelect.value;
  });
  const refreshTrialArchiveButton = viewRoot.querySelector('[data-action="refresh-trial-archives"]');
  if (refreshTrialArchiveButton) refreshTrialArchiveButton.addEventListener("click", refreshTrialArchives);
  const loadTrialArchiveButton = viewRoot.querySelector('[data-action="load-trial-archive"]');
  if (loadTrialArchiveButton) loadTrialArchiveButton.addEventListener("click", () => loadTrialArchive(trialArchiveSelect?.value || state.trialArchives.selectedName));
  const saveTrialArchiveButton = viewRoot.querySelector('[data-action="save-trial-archive"]');
  if (saveTrialArchiveButton) saveTrialArchiveButton.addEventListener("click", saveTrialArchive);
  viewRoot.querySelectorAll('[data-action="download-single-summary"]').forEach((button) => {
    button.addEventListener("click", downloadSingleActionSummary);
  });
  const applyCalibration = viewRoot.querySelector('[data-action="apply-ground-calibration"]');
  if (applyCalibration) {
    applyCalibration.addEventListener("click", () => {
      applyGroundCalibration(activeTrial());
    });
  }
  const revertCalibration = viewRoot.querySelector('[data-action="revert-ground-calibration"]');
  if (revertCalibration) {
    revertCalibration.addEventListener("click", () => {
      revertGroundCalibration(activeTrial());
    });
  }
  viewRoot.querySelectorAll('[data-action="apply-trial-ground-calibration"]').forEach((button) => {
    button.addEventListener("click", () => {
      applyGroundCalibration(trialById(button.dataset.trialId));
    });
  });
  viewRoot.querySelectorAll('[data-action="revert-trial-ground-calibration"]').forEach((button) => {
    button.addEventListener("click", () => {
      revertGroundCalibration(trialById(button.dataset.trialId));
    });
  });
  const scanDataSource = viewRoot.querySelector('[data-action="scan-data-source"]');
  if (scanDataSource) {
    scanDataSource.addEventListener("click", scanDataSourcePath);
  }
  viewRoot.querySelectorAll('[data-action="load-data-source-file"]').forEach((button) => {
    button.addEventListener("click", () => loadDataSourceFile(button.dataset.sourcePath));
  });
  const dataSourceInput = viewRoot.querySelector("#data-source-path");
  if (dataSourceInput) {
    dataSourceInput.addEventListener("change", () => {
      state.dataSource.path = dataSourceInput.value.trim() || DEFAULT_DATA_SOURCE_PATH;
      state.dataSource.error = "";
      persist();
      render();
    });
  }

  const uploadZone = viewRoot.querySelector("#uploadZone");
  if (uploadZone) {
    uploadZone.addEventListener("click", () => fileInput.click());
    uploadZone.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") fileInput.click();
    });
    uploadZone.addEventListener("dragover", (event) => {
      event.preventDefault();
      uploadZone.classList.add("dragover");
    });
    uploadZone.addEventListener("dragleave", () => uploadZone.classList.remove("dragover"));
    uploadZone.addEventListener("drop", (event) => {
      event.preventDefault();
      uploadZone.classList.remove("dragover");
      if (event.dataTransfer.files[0]) handleFile(event.dataTransfer.files[0]);
    });
  }

  viewRoot.querySelectorAll("[data-setting]").forEach((element) => {
    element.addEventListener("change", () => {
      const key = element.dataset.setting;
      state.settings[key] = element.type === "number" ? Number(element.value) : element.value;
      const trial=activeTrial();
      if(trial){ensureProcessingBaseline(trial,DEFAULT_ANALYSIS_SETTINGS);createProcessingVersion(trial,{...trialSettings(trial),[key]:state.settings[key]},`修改 ${key}`);}
      recordProcessingRevision(trial, "parameter-change", { label: `修改 ${key}`, value: state.settings[key] });
      if(trial)trial.saveState='dirty';
      persist();
      render();
    });
  });

  viewRoot.querySelectorAll("[data-map-signal]").forEach((element) => {
    element.addEventListener("change", () => {
      const trial = activeTrial();
      if (!trial) return;
      ensureProcessingBaseline(trial,DEFAULT_ANALYSIS_SETTINGS);
      trial.mapping[element.dataset.mapSignal] = element.value;
      createProcessingVersion(trial,trialSettings(trial),`调整字段 ${element.dataset.mapSignal}`);
      recordProcessingRevision(trial, "field-mapping", { label: `映射 ${element.dataset.mapSignal}`, column: element.value });
      trial.saveState='dirty';
      persist();
      render();
    });
  });

  viewRoot.querySelectorAll("[data-meta]").forEach((element) => {
    element.addEventListener("change", () => {
      const trial = activeTrial();
      if (!trial) return;
      const key = element.dataset.meta;
      if (element.dataset.metaTop === "true") {
        trial[key] = element.value;
      } else {
        trial.metadata[key] = element.value;
        if(key==='footwear')trial.metadata.footwearConfirmed=true;
      }
      recordProcessingRevision(trial, "metadata-edit", { label: `更新 ${key}` });
      trial.saveState='dirty';
      persist();
      updateTrialSelect();
      renderInspector();
    });
  });

  const applySettings = viewRoot.querySelector('[data-action="apply-analysis-settings"]');
  if (applySettings) {
    applySettings.addEventListener("click", () => {
      viewRoot.querySelectorAll("[data-setting-live]").forEach((element) => {
        state.settings[element.dataset.settingLive] = Number(element.value);
      });
      recordProcessingRevision(activeTrial(), "analysis-parameters", { label: "更新分析阈值与平滑参数", settings: { ...state.settings } });
      persist();
      render();
    });
  }

  const form = viewRoot.querySelector("#annotationForm");
  if (form) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const timeStart = Number(data.get("timeStart"));
      const rawEnd = String(data.get("timeEnd") || "").trim();
      const existing = state.annotations.find((item) => item.id === state.ui.editingAnnotationId);
      const nextAnnotation = {
        id: existing?.id || uid("annotation"),
        trialId: state.activeTrialId,
        time: timeStart,
        timeStart,
        timeEnd: rawEnd ? Number(rawEnd) : null,
        source: data.get("source"),
        tag: data.get("tag"),
        quote: String(data.get("quote")).trim(),
        interpretation: String(data.get("interpretation") || "").trim(),
        linkedMetric: String(data.get("linkedMetric") || ""),
        mediaRef: String(data.get("mediaRef") || "").trim(),
        createdAt: existing?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      if (existing) Object.assign(existing, nextAnnotation);
      else state.annotations.push(nextAnnotation);
      state.ui.editingAnnotationId = "";
      persist();
      render();
    });
  }

  viewRoot.querySelectorAll("[data-edit-annotation]").forEach((button) => {
    button.addEventListener("click", () => {
      state.ui.editingAnnotationId = button.dataset.editAnnotation;
      render();
    });
  });
  const cancelAnnotationEdit = viewRoot.querySelector('[data-action="cancel-annotation-edit"]');
  if (cancelAnnotationEdit) cancelAnnotationEdit.addEventListener("click", () => {
    state.ui.editingAnnotationId = "";
    render();
  });

  viewRoot.querySelectorAll("[data-delete-annotation]").forEach((button) => {
    button.addEventListener("click", () => {
      state.annotations = state.annotations.filter(
        (item) => item.id !== button.dataset.deleteAnnotation,
      );
      if (state.ui.editingAnnotationId === button.dataset.deleteAnnotation) state.ui.editingAnnotationId = "";
      persist();
      render();
    });
  });

  const exportAnnotations = viewRoot.querySelector('[data-action="export-annotations"]');
  if (exportAnnotations) exportAnnotations.addEventListener("click", downloadAnnotations);
  const resetLocal = viewRoot.querySelector('[data-action="reset-local"]');
  if (resetLocal) {
    resetLocal.addEventListener("click", () => {
      if (!window.confirm("确认清空当前浏览器中保存的全部采集数据和评价记录吗？")) return;
      state.trials = [];
      state.activeTrialId = "";
      state.annotations = [];
      state.comparison = {
        baselineId: "",
        conditionId: "",
        samePerformer: false,
        sameMovement: false,
        sameOrigin: false,
        sameProtocol: false,
      };
      runtimeFbxAssets.clear();
      localStorage.removeItem("jingju-motion-analysis-state");
      render();
    });
  }
  const printReport = viewRoot.querySelector('[data-action="print-report"]');
  if (printReport) printReport.addEventListener("click", () => window.print());
  const downloadJson = viewRoot.querySelector('[data-action="download-json"]');
  if (downloadJson) downloadJson.addEventListener("click", downloadReportJson);
  const downloadCsv = viewRoot.querySelector('[data-action="download-csv"]');
  if (downloadCsv) downloadCsv.addEventListener("click", downloadReportCsv);
  const downloadMarkdown = viewRoot.querySelector('[data-action="download-markdown"]');
  if (downloadMarkdown) downloadMarkdown.addEventListener("click", downloadReportMarkdown);
  viewRoot.querySelectorAll('[data-action="download-chart-png"]').forEach((button) => button.addEventListener("click", downloadAnalysisChartPng));
  viewRoot.querySelectorAll("[data-report-mode]").forEach((button) => button.addEventListener("click", () => {
    state.ui.reportMode = button.dataset.reportMode;
    persist();
    render();
  }));
}

function loadComparisonDemo() {
  document.body.dataset.lastAction = "loading-comparison-demo";
  const [baseline, condition] = createComparisonDemoPair();
  state.trials.push(baseline, condition);
  attachTrialToProject(state.project, baseline.id);
  attachTrialToProject(state.project, condition.id);
  state.activeTrialId = condition.id;
  state.comparison = {
    baselineId: baseline.id,
    conditionId: condition.id,
    samePerformer: true,
    sameMovement: true,
    sameOrigin: true,
    sameProtocol: true,
  };
  state.settings.fps = condition.sourceSettings.fps;
  state.settings.unit = condition.sourceSettings.unit;
  state.settings.verticalAxis = condition.sourceSettings.verticalAxis;
  persist();
  setView("comparison");
  document.body.dataset.lastAction = `loaded-comparison-demo-${state.trials.length}`;
}

function loadDemo() {
  document.body.dataset.lastAction = "loading-demo";
  try {
    const demo = createDemoTrial();
    state.settings.fps = demo.sourceSettings.fps;
    state.settings.unit = demo.sourceSettings.unit;
    state.settings.verticalAxis = demo.sourceSettings.verticalAxis;
    state.trials.push(demo);
    attachTrialToProject(state.project, demo.id);
    state.activeTrialId = demo.id;
    state.annotations.push(
      {
        id: uid("annotation"),
        trialId: demo.id,
        time: 2.35,
        source: "教师评价",
        tag: "下肢支撑",
        text: "演示记录：该时间段可重点核对落脚后的支撑是否稳定，以及胯部处理是否保持人物状态。",
      },
      {
        id: uid("annotation"),
        trialId: demo.id,
        time: 5.1,
        source: "演员自述",
        tag: "重心稳定",
        text: "演示记录：换步时需要提前组织重心，避免上身随脚部动作产生明显晃动。",
      },
    );
    persist();
    setView("overview");
    document.body.dataset.lastAction = `loaded-demo-${state.trials.length}`;
  } catch (error) {
    document.body.dataset.lastAction = `demo-error-${error.message}`;
    console.error("演示数据载入失败", error);
    window.alert(`演示数据载入失败：${error.message}`);
  }
}

function inferFootwearFromFilename(filename) {
  const normalized = String(filename || "").toLowerCase();
  if (normalized.includes("薄") || normalized.includes("thin")) return "薄底状态";
  if (normalized.includes("厚底") || normalized.includes("houdixue")) return "厚底靴";
  return "待填写";
}

async function handleFile(file, options = {}) {
  document.body.classList.add("is-importing");
  const uploadZone = document.querySelector("#uploadZone");
  uploadZone?.setAttribute("aria-busy", "true");
  try {
    const extension = file.name.split(".").pop()?.toLowerCase();
    const isFbx = extension === "fbx";
    const fingerprintPromise = fileFingerprint(file);
    showToast(`正在读取 ${file.name}，文件指纹与数据解析均在本机完成。`);
    const parsed = isFbx ? await parseFbxFile(file,{onProgress:({processed,total})=>showToast(`正在提取动作帧 ${processed.toLocaleString()} / ${total.toLocaleString()}`)}) : parseCsv(await file.text());
    if (isFbx) {
      state.settings.fps = parsed.fps;
      state.settings.unit = parsed.recommendedUnit;
      state.settings.verticalAxis = parsed.recommendedVerticalAxis;
    }
    const sourceFingerprint = await fingerprintPromise;
    if (rebindTrialId) {
      const id=rebindTrialId;rebindTrialId='';
      const existing=trialById(id);
      const reference=(state.project.trialReferences || []).find(t=>t.id===id);
      const expected=existing?.sourceFingerprint?.sha256 || reference?.sourceFingerprint?.sha256;
      if(expected && expected!==sourceFingerprint.sha256)throw new Error('文件指纹不一致，请选择这条档案对应的原始文件。');
      if(existing){
        if(!isFbx)throw new Error('恢复三维动画需要选择原始 FBX。');
        runtimeFbxAssets.set(existing.id,parsed.asset);
        existing.fbxInfo ||= parsed.fbxInfo;
        existing.sourceAssociation={fingerprint:sourceFingerprint,status:expected?'verified':'unverified',linkedAt:new Date().toISOString()};
        state.activeTrialId=existing.id;
        persist();setView('analysis');showToast(expected?'原始 FBX 指纹一致，动画已恢复。':'原档案未保存指纹，动画关联仍待人工复核。',expected?'success':'warning');return existing;
      }
      if(reference){
        const recovered={...reference,id,rows:parsed.rows,columns:parsed.columns,mapping:autoMap(parsed.columns),metadata:{...reference.metadata},sourceFingerprint:expected?sourceFingerprint:null,sourceAssociation:{fingerprint:sourceFingerprint,status:expected?'verified':'unverified'},sourceSettings:{fps:parsed.fps || DEFAULT_ANALYSIS_SETTINGS.fps,unit:parsed.recommendedUnit || DEFAULT_ANALYSIS_SETTINGS.unit,verticalAxis:parsed.recommendedVerticalAxis || DEFAULT_ANALYSIS_SETTINGS.verticalAxis},processingSettings:{...DEFAULT_ANALYSIS_SETTINGS},fbxInfo:parsed.fbxInfo || null,archiveName:'',processingVersions:[],processingRevisions:[]};
        recovered.processingSettings={...DEFAULT_ANALYSIS_SETTINGS,...recovered.sourceSettings};
        state.trials.push(recovered);if(parsed.asset)runtimeFbxAssets.set(id,parsed.asset);state.activeTrialId=id;ensureProcessingBaseline(recovered,DEFAULT_ANALYSIS_SETTINGS);persist();setView('analysis');showToast('已恢复来源，旧处理状态需要重新核对。','warning');return recovered;
      }
    }
    const trial = {
      id: uid("trial"),
      name: file.name.replace(/\.[^.]+$/, ""),
      source: options.sourcePath || file.name,
      sourceSettings: {
        fps: isFbx ? parsed.fps : DEFAULT_ANALYSIS_SETTINGS.fps,
        unit: isFbx ? parsed.recommendedUnit : DEFAULT_ANALYSIS_SETTINGS.unit,
        verticalAxis: isFbx ? parsed.recommendedVerticalAxis : DEFAULT_ANALYSIS_SETTINGS.verticalAxis,
      },
      columns: parsed.columns,
      rows: parsed.rows,
      mapping: autoMap(parsed.columns),
      fbxInfo: parsed.fbxInfo || null,
      sourceFingerprint,
      importedAt: new Date().toISOString(),
      processingSettings: {...DEFAULT_ANALYSIS_SETTINGS,fps:isFbx?parsed.fps:DEFAULT_ANALYSIS_SETTINGS.fps,unit:isFbx?parsed.recommendedUnit:DEFAULT_ANALYSIS_SETTINGS.unit,verticalAxis:isFbx?parsed.recommendedVerticalAxis:DEFAULT_ANALYSIS_SETTINGS.verticalAxis},
      processingRevisions: [
        {
          id: uid("revision"),
          type: "source-import",
          createdAt: new Date().toISOString(),
          detail: {
            label: "解析原始采集文件",
            filename: file.name,
            rowCount: parsed.rows.length,
            columnCount: parsed.columns.length,
          },
        },
      ],
      metadata: {
        performer: "待填写",
        footwear: inferFootwearFromFilename(file.name),
        footwearConfirmed: false,
        play: "待填写",
        role: "待填写",
        passage: "待填写",
        markerPlan: isFbx ? "FBX 骨骼动画自动解析，点位与脚部配置待核对" : "待填写",
        captureDate: '',
        notes: isFbx
          ? `FBX 动画片段：${parsed.fbxInfo.clipName}；自动识别帧率 ${parsed.fps} Hz。`
          : "",
      },
    };
    ensureProcessingBaseline(trial,DEFAULT_ANALYSIS_SETTINGS);
    state.settings=trialSettings(trial);
    if (isFbx && parsed.asset) runtimeFbxAssets.set(trial.id, parsed.asset);
    state.trials.push(trial);
    attachTrialToProject(state.project, trial.id);
    if (trial.metadata.footwear === "薄底状态" && !state.comparison.baselineId) {
      state.comparison.baselineId = trial.id;
    }
    if (trial.metadata.footwear === "厚底靴" && !state.comparison.conditionId) {
      state.comparison.conditionId = trial.id;
    }
    ensureComparisonSelection();
    state.activeTrialId = trial.id;
    state.ui.importStep = 2;
    persist();
    if (!options.stayInView) setView("import");
    showToast(`已解析 ${file.name}，下一步请补全采集条件。`, "success");
    return trial;
  } catch (error) {
    rebindTrialId='';
    showToast(`导入失败：${error.message}。请核对文件或从采集资料恢复档案。`,'error');
  } finally {
    document.body.classList.remove("is-importing");
    uploadZone?.removeAttribute("aria-busy");
    fileInput.value = "";
  }
}

async function scanDataSourcePath() {
  const input = viewRoot.querySelector("#data-source-path");
  const path = input?.value.trim() || state.dataSource.path || DEFAULT_DATA_SOURCE_PATH;
  state.dataSource = {
    ...state.dataSource,
    path,
    loading: true,
    error: "",
  };
  render();
  try {
    const response = await fetch(`/api/list-data-source?path=${encodeURIComponent(path)}`);
    const payload = await response.json();
    if (!response.ok || !payload.ok) {
      throw new Error(payload.error || `HTTP ${response.status}`);
    }
    state.dataSource = {
      ...state.dataSource,
      path: payload.path || path,
      files: Array.isArray(payload.files) ? payload.files : [],
      scannedAt: new Date().toISOString(),
      loading: false,
      error: "",
    };
  } catch (error) {
    state.dataSource = {
      ...state.dataSource,
      files: [],
      loading: false,
      error: `读取路径失败：${error.message || error}`,
    };
  }
  persist();
  render();
}

async function fetchPathFile(sourcePath) {
  const response = await fetch(`/api/load-data-file?path=${encodeURIComponent(sourcePath)}`);
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const payload = await response.json();
      message = payload.error || message;
    } catch {}
    throw new Error(`${sourcePath}：${message}`);
  }
  const blob = await response.blob();
  const filename = sourcePath.split(/[\\/]/).pop() || "motion-data.fbx";
  return new File([blob], filename, {
    type: blob.type || "application/octet-stream",
    lastModified: Date.parse(response.headers.get('Last-Modified') || '') || 0,
  });
}

function trialArchivePayload(trial = activeTrial()) {
  if (!trial) return null;
  const {_saving,...archiveTrial}=trial;
  return {
    archiveType: "jingju-motion-trial-archive",
    archiveVersion: 2,
    title: `${trial.name}_采集档案`,
    generatedAt: new Date().toISOString(),
    project: {
      id: state.project.id,
      title: state.project.title,
      batchId: activeBatch()?.id || "",
      batchName: activeBatch()?.name || "",
    },
    trial:archiveTrial,
    processingTrace: processingTraceForTrial(trial),
    evidence: state.annotations.filter((item) => item.trialId === trial.id),
    interpretationBoundary: state.project.researchBoundary,
  };
}

async function refreshTrialArchives() {
  state.trialArchives.loading = true;
  state.trialArchives.error = "";
  if (["import","library"].includes(state.currentView)) render();
  try {
    const response = await fetch("/api/list-trial-archives");
    const payload = await response.json();
    if (!response.ok || !payload?.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
    state.trialArchives.files = Array.isArray(payload.files) ? payload.files : [];
    if (!state.trialArchives.files.some((file) => file.name === state.trialArchives.selectedName)) {
      state.trialArchives.selectedName = state.trialArchives.files[0]?.name || "";
    }
  } catch (error) {
    state.trialArchives.files = [];
    state.trialArchives.selectedName = "";
    state.trialArchives.error = `无法读取采集档案：${error.message || error}`;
  } finally {
    state.trialArchives.loading = false;
    if (["import","library"].includes(state.currentView)) render();
  }
}

async function loadTrialArchive(name, workspaceReference) {
  if (!name || state.trialArchives.loading) return;
  state.trialArchives.loading = true;
  render();
  try {
    const response = await fetch(`/api/load-trial-archive?name=${encodeURIComponent(name)}`);
    const result = await response.json();
    if (!response.ok || !result?.ok) throw new Error(result?.error || `HTTP ${response.status}`);
    let trial = migrateTrialArchive(result.payload);
    delete trial._saving;
    trial.saveState='saved';
    trial.archiveName = name;
    const reference=workspaceReference || state.project.trialReferences?.find(t=>t.id===trial.id);
    if(reference?.workspaceName){
      const response=await fetch(`/api/load-trial-workspace?name=${encodeURIComponent(reference.workspaceName)}`),saved=await response.json();
      if(!response.ok||!saved.ok)throw new Error(saved.error || '处理快照缺失，请恢复快照文件或选择原档案');
      const restored=applyTrialWorkspace(trial,saved.payload);
      trial={...restored,workspaceName:reference.workspaceName,saveState:'saved'};
    }
    const savedReference=state.project.trialReferences?.find(t=>t.id===trial.id);if(savedReference)delete savedReference.loadError;
    const existingIndex = state.trials.findIndex((item) => item.id === trial.id);
    if (existingIndex >= 0) state.trials.splice(existingIndex, 1, trial);
    else state.trials.push(trial);
    const existingBatch=state.project.batches.find(b=>b.trialIds.includes(trial.id));
    attachTrialToProject(state.project, trial.id,existingBatch?.id || activeBatch()?.id);
    state.annotations = [
      ...state.annotations,
      ...(Array.isArray(result.payload.evidence) ? result.payload.evidence.filter(item=>!state.annotations.some(existing=>existing.id===item.id)) : []),
    ];
    state.activeTrialId = trial.id;
    ensureProcessingBaseline(trial,DEFAULT_ANALYSIS_SETTINGS);
    state.ui.parameterDraft=null;
    state.settings = trialSettings(trial);
    state.trialArchives.selectedName = name;
    state.ui.importStep = 5;
    persist();
    showToast(`已载入档案 ${trial.name}。三维对象需重新载入原始 FBX。`, "success");
    return trial;
  } catch (error) {
    state.trialArchives.error = `载入失败：${error.message || error}`;
    const reference=state.project.trialReferences?.find(t=>t.archiveName===name);if(reference){reference.loadError=state.trialArchives.error;persist();}
    showToast(state.trialArchives.error, "error");
  } finally {
    state.trialArchives.loading = false;
    render();
  }
}

async function saveTrialArchive() {
  const trial = activeTrial();
  if (!trial) return;
  try {
    await saveWorkspace(trial);
    await refreshTrialArchives();
    persist();
    showToast('采集档案与处理快照已保存。', "success");
  } catch (error) {
    showToast(`档案保存失败：${error.message || error}`, "error");
  }
}

async function refreshComparisonArchives() {
  state.comparisonArchives.loading = true;
  state.comparisonArchives.error = "";
  state.comparisonArchives.message = "";
  if (state.currentView === "comparison") render();
  try {
    const response = await fetch("/api/list-comparison-archives");
    const payload = await response.json();
    if (!response.ok || !payload?.ok) {
      throw new Error(payload?.error || `HTTP ${response.status}`);
    }
    const files = Array.isArray(payload.files) ? payload.files : [];
    state.comparisonArchives.files = files;
    if (!files.some((file) => file.name === state.comparisonArchives.selectedName)) {
      state.comparisonArchives.selectedName = files[0]?.name || "";
    }
  } catch (error) {
    state.comparisonArchives.files = [];
    state.comparisonArchives.selectedName = "";
    state.comparisonArchives.error = `无法读取历史档案列表：${error.message || error}`;
  } finally {
    state.comparisonArchives.loading = false;
    if (state.currentView === "comparison") render();
  }
}

async function loadComparisonArchive(archiveName) {
  if (!archiveName || state.comparisonArchives.loading) return;
  state.comparisonArchives.loading = true;
  state.comparisonArchives.error = "";
  state.comparisonArchives.message = "";
  render();
  const feedback = viewRoot.querySelector("#comparisonArchiveLoadFeedback");
  if (feedback) {
    feedback.hidden = false;
    feedback.className = "comparison-save-notice is-progress";
    feedback.innerHTML = "<strong>正在载入</strong><span>读取档案并重新解析两条原始数据...</span>";
  }
  document.body.classList.add("is-importing");
  try {
    const response = await fetch(
      `/api/load-comparison-archive?name=${encodeURIComponent(archiveName)}`,
    );
    const result = await response.json();
    if (!response.ok || !result?.ok) {
      throw new Error(result?.error || `HTTP ${response.status}`);
    }
    const payload = result.payload;
    const baselineRecord = payload?.baselineTrial || payload?.trials?.baseline;
    const conditionRecord = payload?.conditionTrial || payload?.trials?.condition;
    if(payload.archiveVersion>=3 && baselineRecord?.archiveName && conditionRecord?.archiveName){
      const baseline=await loadTrialArchive(baselineRecord.archiveName,baselineRecord);
      const condition=baselineRecord.archiveName===conditionRecord.archiveName?baseline:await loadTrialArchive(conditionRecord.archiveName,conditionRecord);
      if(!baseline || !condition)throw new Error('引用的采集档案未能恢复，请在采集资料中重新关联。');
      const restored=restoredComparisonConfiguration(payload,baseline.id,condition.id);
      state.comparison=restored.state;state.ui.comparisonMode=restored.mode;state.activeTrialId=condition.id;
      if(restored.mode==='versions'&&state.comparison.versionB)restoreVersion(condition,state.comparison.versionB);
      state.comparisonArchives.selectedName=archiveName;persist();showToast('对照设置、版本与复核状态已恢复。','success');return;
    }
    if(baselineRecord?.rows && conditionRecord?.rows){
      const records=[baselineRecord,conditionRecord].map(record=>migrateTrialArchive(record));
      for(const trial of records){const index=state.trials.findIndex(t=>t.id===trial.id);if(index>=0)state.trials.splice(index,1,trial);else state.trials.push(trial);attachTrialToProject(state.project,trial.id);ensureProcessingBaseline(trial,DEFAULT_ANALYSIS_SETTINGS);}
      state.activeTrialId=records[1].id;
      const restored=restoredComparisonConfiguration(payload,records[0].id,records[1].id);
      state.comparison=restored.state;state.ui.comparisonMode=restored.mode;
      if(restored.mode==='versions'){state.comparison.versionA ||= baselineRecord.activeProcessingVersionId;state.comparison.versionB ||= conditionRecord.activeProcessingVersionId;}
      persist();showToast('对照档案的数值数据与处理版本已恢复。','success');return;
    }
    if (!baselineRecord?.source || !conditionRecord?.source) {
      throw new Error("档案中缺少两条原始数据的文件路径。");
    }

    const [baselineFile, conditionFile] = await Promise.all([
      fetchPathFile(baselineRecord.source),
      fetchPathFile(conditionRecord.source),
    ]);
    const baselineTrial = await handleFile(baselineFile, {
      sourcePath: baselineRecord.source,
      stayInView: true,
    });
    const conditionTrial = await handleFile(conditionFile, {
      sourcePath: conditionRecord.source,
      stayInView: true,
    });
    if (!baselineTrial || !conditionTrial) {
      throw new Error("原始数据解析未完成。");
    }

    baselineTrial.name = baselineRecord.name || baselineTrial.name;
    baselineTrial.metadata = { ...baselineTrial.metadata, ...(baselineRecord.metadata || {}) };
    conditionTrial.name = conditionRecord.name || conditionTrial.name;
    conditionTrial.metadata = { ...conditionTrial.metadata, ...(conditionRecord.metadata || {}) };
    for(const [trial,record] of [[baselineTrial,baselineRecord],[conditionTrial,conditionRecord]]){
      if(record.sourceFingerprint?.sha256 && record.sourceFingerprint.sha256!==trial.sourceFingerprint?.sha256)throw new Error('历史对照的原始文件指纹不一致，请重新核对来源。');
      trial.mapping={...trial.mapping,...record.mapping};
      trial.sourceSettings={...trial.sourceSettings,...record.sourceSettings};
      trial.processingSettings={...DEFAULT_ANALYSIS_SETTINGS,...payload.settings?.currentPlatformSettings,...record.processingSettings,...trial.sourceSettings};
      if(record.heightCalibration?.applied){const calibration=record.heightCalibration;shiftTrialVerticalColumns(trial,calibration.translatedColumns || verticalPositionColumns(trial),-calibration.offsetRaw);trial.heightCalibration=structuredClone(calibration);}
      createProcessingVersion(trial,trialSettings(trial),'恢复历史对照档案设置');
    }
    const restored=restoredComparisonConfiguration(payload,baselineTrial.id,conditionTrial.id);
    state.comparison=restored.state;state.ui.comparisonMode=restored.mode;
    state.settings = {
      ...state.settings,
      ...(payload.settings?.currentPlatformSettings || {}),
    };
    state.activeTrialId = conditionTrial.id;
    state.comparisonArchives.selectedName = archiveName;
    state.comparisonArchives.message = `已恢复 ${baselineTrial.name} 与 ${conditionTrial.name}，可以直接查看对照结果。`;
    persist();
    document.body.dataset.lastAction = "loaded-comparison-archive";
  } catch (error) {
    state.comparisonArchives.error = error.message || String(error);
  } finally {
    document.body.classList.remove("is-importing");
    state.comparisonArchives.loading = false;
    render();
  }
}

async function loadDataSourceFile(sourcePath) {
  if (!sourcePath) return;
  const entry = state.dataSource.files.find((item) => item.path === sourcePath) || {};
  document.body.classList.add("is-importing");
  try {
    const response = await fetch(`/api/load-data-file?path=${encodeURIComponent(sourcePath)}`);
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const payload = await response.json();
        message = payload.error || message;
      } catch {}
      throw new Error(message);
    }
    const blob = await response.blob();
    const filename = entry.name || sourcePath.split(/[\\/]/).pop() || "motion-data.fbx";
    const file = new File([blob], filename, {
      type: blob.type || "application/octet-stream",
      lastModified: Date.parse(response.headers.get('Last-Modified') || '') || 0,
    });
    await handleFile(file, { sourcePath });
  } catch (error) {
    showToast(`载入路径文件失败：${error.message || error}。请重新选择路径或从采集资料恢复档案。`,'error');
  } finally {
    document.body.classList.remove("is-importing");
  }
}

function downloadComparisonSummary() {
  const comparison = computeComparison();
  if (!comparison) return;
  const { baselineTrial, conditionTrial, baseline, condition, deltas } = comparison;
  const baselineReview = qualityReview(baseline.summary);
  const conditionReview = qualityReview(condition.summary);
  const text = [
    "厚底靴动作捕捉数据对照摘要",
    "",
    `基准数据组：${baselineTrial.name}`,
    `基准数据组鞋具：${baselineTrial.metadata.footwear}`,
    `厚底靴数据组：${conditionTrial.name}`,
    `厚底靴数据组鞋具：${conditionTrial.metadata.footwear}`,
    "",
    `对照用途：${comparison.comparable ? "正式对照条件已确认" : "探索性查看，不可作为正式对照"}`,
    `数据观察：${comparison.evidenceLevel}`,
    `超出复核阈值：${comparison.flaggedCount} 项`,
    "",
    "核心差异",
    `脚部低位整体变化：${formatSigned(deltas.floorShift, 2)} mm`,
    `左右低位基准差变化：${formatSigned(deltas.floorGap, 2)} mm`,
    `支撑期脚高波动变化：${formatSigned(deltas.supportHeightVariability, 2)} mm`,
    `脚底俯仰波动变化：${formatSigned(deltas.footPitchVariability, 2)}°`,
    `支撑期脚底平均倾角变化：${formatSigned(deltas.footPitchAbsoluteMean, 2)}°`,
    `骨盆与支撑脚距离波动变化：${formatSigned(deltas.pelvisSupportDistanceVariability, 2)} mm`,
    `大腿骨段长度变化：${formatSigned(comparison.relativeDeltas.thighLength, 2)}%`,
    `小腿骨段长度变化：${formatSigned(comparison.relativeDeltas.shankLength, 2)}%`,
    `脚段长度变化：${formatSigned(comparison.relativeDeltas.footLength, 2)}%`,
    `异常速度率变化：${formatSigned(deltas.spikeRate, 3)}%`,
    "",
    "复核提示",
    `基准数据组：${baselineReview.label}（${baselineReview.note}）`,
    `厚底靴数据组：${conditionReview.label}（${conditionReview.note}）`,
    "",
    "解释边界",
    "该比较用于发现默认脚部模板在厚底靴条件下的系统性偏差线索。结论需要同一演员、同一动作、同一坐标基准、相同点位和处理流程，并结合同步视频、贴点照片与 Vicon 工程复核。",
  ].join("\r\n");
  downloadBlob(
    text,
    `${baselineTrial.name}_与_${conditionTrial.name}_比较摘要.txt`,
    "text/plain;charset=utf-8",
  );
}

async function saveComparisonArchive() {
  const payload = comparisonArchivePayload();
  const button = viewRoot.querySelector('[data-action="save-comparison-archive"]');
  const feedback = viewRoot.querySelector("#comparisonArchiveFeedback");
  const setFeedback = (kind, message, detail = "") => {
    if (!feedback) return;
    feedback.hidden = false;
    feedback.className = `comparison-save-notice is-${kind}`;
    feedback.innerHTML = `<strong>${escapeHtml(message)}</strong>${
      detail ? `<span>${escapeHtml(detail)}</span>` : ""
    }`;
  };
  if (!payload) {
    setFeedback("error", "当前对照数据还不完整", "请先选择两条可用于对照的数据。");
    return;
  }
  const filename = `${safeFilename(payload.trials.baseline.name)}_与_${safeFilename(payload.trials.condition.name)}_对照档案.json`;
  if (button) {
    button.disabled = true;
    button.dataset.originalLabel = button.textContent;
    button.textContent = "保存中...";
  }
  setFeedback("progress", "正在保存对照档案");
  let savedToBrowser = false;
  try {
    const archives = JSON.parse(localStorage.getItem(COMPARISON_ARCHIVE_KEY) || "[]");
    const nextArchives = [
      {
        id: uid("comparison-archive"),
        savedAt: payload.generatedAt,
        filename,
        title: payload.title,
        payload,
      },
      ...(Array.isArray(archives) ? archives : []),
    ].slice(0, 20);
    localStorage.setItem(COMPARISON_ARCHIVE_KEY, JSON.stringify(nextArchives));
    savedToBrowser = true;
  } catch (error) {
    console.warn("无法保存对照档案到浏览器本地存储：", error);
  }
  const serialized = JSON.stringify(payload, null, 2);
  try {
    const response = await fetch("/api/save-comparison-archive", {
      method: "POST",
      headers: { "Content-Type": "application/json;charset=utf-8" },
      body: serialized,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const result = await response.json();
    if (!result?.ok) throw new Error(result?.error || "服务器未返回保存成功状态");
    document.body.dataset.savedArchivePath = result.path || "";
    document.body.dataset.savedArchiveFilename = result.filename || filename;
    setFeedback("success", "对照档案已保存", result.path || result.filename || filename);
  } catch (error) {
    console.warn("本地服务未启用档案写入接口，改为浏览器下载：", error);
    downloadBlob(serialized, filename, "application/json;charset=utf-8");
    document.body.dataset.savedArchiveFilename = filename;
    setFeedback(
      "warning",
      "本地档案写入失败，已下载备份文件",
      savedToBrowser ? `${filename}；浏览器内也保留了一份记录。` : filename,
    );
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = button.dataset.originalLabel || "保存对照档案";
      delete button.dataset.originalLabel;
    }
  }
  document.body.dataset.lastAction = "saved-comparison-archive";
}

function csvEscape(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

function downloadAnnotations() {
  const trial = activeTrial();
  if (!trial) return;
  const rows = state.annotations.filter((item) => item.trialId === trial.id);
  const csv = [
    ["采集数据", "开始时间秒", "结束时间秒", "来源", "观察维度", "原话或观察", "研究者解释", "关联指标", "媒体路径"].map(csvEscape).join(","),
    ...rows.map((item) =>
      [trial.name, item.timeStart ?? item.time, item.timeEnd ?? "", item.source, item.tag, item.quote || item.text || "", item.interpretation || "", item.linkedMetric || "", item.mediaRef || ""].map(csvEscape).join(","),
    ),
  ].join("\r\n");
  downloadBlob(csv, `${trial.name}_定性互证记录.csv`, "text/csv;charset=utf-8");
}

function reportPayload() {
  const trial = activeTrial();
  const metrics = computeMetrics(trial);
  if (!trial || !metrics) return null;
  const comparison = computeComparison();
  return {
    generatedAt: new Date().toISOString(),
    exportBundleVersion: 1,
    project: {
      id: state.project.id,
      title: state.project.title,
      caseStudy: state.project.caseStudy,
      batch: activeBatch(),
    },
    researchBoundary:
      "当前平台处理运动学数据。用力感、支撑感和重心意识需要结合教师评价、演员自述和同步视频解释。",
    trial: {
      name: trial.name,
      source: trial.source,
      metadata: trial.metadata,
      mapping: trial.mapping,
      fbxInfo: trial.fbxInfo || null,
      heightCalibration: trial.heightCalibration || null,
      sourceFingerprint: trial.sourceFingerprint || null,
      processingRevisions: trial.processingRevisions || [],
    },
    processingTrace: processingTraceForTrial(trial),
    settings: state.settings,
    metrics: summaryForExport(metrics.summary),
    annotations: state.annotations.filter((item) => item.trialId === trial.id),
    comparison: comparison
      ? {
          gate: comparison.gate,
          checks: comparison.checks.map(({ label, status, detail }) => ({ label, status, detail })),
          observedDeltas: comparison.deltas,
          interpretationBoundary: "差异仅作为待复核观测值，不自动转换为鞋具效果或论文结论。",
        }
      : null,
  };
}

function downloadReportJson() {
  const payload = reportPayload();
  if (!payload) return;
  downloadBlob(
    JSON.stringify(payload, null, 2),
    `${payload.trial.name}_分析摘要.json`,
    "application/json;charset=utf-8",
  );
}

function downloadReportText() {
  const payload = reportPayload();
  if (!payload) return;
  const m = payload.metrics;
  const text = [
    "船底靴穿戴状态下戏曲动作采集数据摘要",
    "",
    `采集数据：${payload.trial.name}`,
    `采集对象：${payload.trial.metadata.performer}`,
    `剧目与角色：${payload.trial.metadata.play} ${payload.trial.metadata.role}`,
    `动作段落：${payload.trial.metadata.passage}`,
    `点位与脚部配置：${payload.trial.metadata.markerPlan}`,
    `高度基准校正：${calibrationStatusText(payload.trial.heightCalibration)}`,
    "",
    "数据基础",
    `数据帧数：${m.samples}`,
    `数据时长：${formatNumber(m.duration, 2)} 秒`,
    `复核提示：${m.qualityReview?.label || "待复核"}`,
    `缺失率：${formatNumber(m.missingRate, 2)}%`,
    `数据状态：${payload.processingTrace.dataState}`,
    "",
    "运动学参数",
    `估计步数：${formatNumber(m.estimatedSteps, 0)} 步`,
    `步法节奏：${formatNumber(m.cadence, 1)} 步/分`,
    `骨盆横向范围：${formatNumber(m.pelvisLateralRange, 1)} mm`,
    `骨盆垂直范围：${formatNumber(m.pelvisVerticalRange, 1)} mm`,
    `躯干倾角标准差：${formatNumber(m.trunkStability, 2)}°`,
    "",
    "解释边界",
    payload.researchBoundary,
  ].join("\r\n");
  downloadBlob(text, `${payload.trial.name}_研究摘要.txt`, "text/plain;charset=utf-8");
}

function downloadReportCsv() {
  const payload = reportPayload();
  const trial = activeTrial();
  if (!payload || !trial) return;
  const metricRows = Object.entries(payload.metrics)
    .filter(([, value]) => typeof value === "number" || typeof value === "string")
    .map(([key, value]) => [key, value].map(csvEscape).join(","));
  downloadBlob(["指标", "值"].map(csvEscape).join(",") + "\r\n" + metricRows.join("\r\n"), `${safeFilename(trial.name)}_指标表.csv`, "text/csv;charset=utf-8");
  window.setTimeout(() => downloadAnnotations(), 120);
  window.setTimeout(() => {
    const mappedColumns = [...new Set([state.settings.timeColumn, ...Object.values(trial.mapping || {})].filter(Boolean))];
    const columns = mappedColumns.length ? mappedColumns : trial.columns;
    const rows = [columns.map(csvEscape).join(","), ...trial.rows.map((row) => columns.map((column) => csvEscape(row[column])).join(","))].join("\r\n");
    downloadBlob(rows, `${safeFilename(trial.name)}_逐帧数据.csv`, "text/csv;charset=utf-8");
  }, 240);
}

function downloadReportMarkdown() {
  const payload = reportPayload();
  if (!payload) return;
  const m = payload.metrics;
  const lines = [
    `# ${payload.project.title}`,
    "",
    `- 项目 ID：${payload.project.id}`,
    `- 批次：${payload.project.batch?.name || "未记录"}`,
    `- 采集条目：${payload.trial.name}`,
    `- 原始文件：${payload.trial.source}`,
    `- SHA-256：${payload.trial.sourceFingerprint?.sha256 || "未生成"}`,
    `- 数据状态：${payload.processingTrace.dataState}`,
    `- 处理版本：R${payload.trial.processingRevisions.length}`,
    `- A/B 可比性：${payload.comparison?.gate?.label || "尚未建立"}`,
    "",
    "## 运动学观测",
    "",
    `- 数据帧数：${m.samples}`,
    `- 时长：${formatNumber(m.duration, 2)} 秒`,
    `- 缺失率：${formatNumber(m.missingRate, 2)}%`,
    `- 左右低位基准差：${formatNumber(m.floorGap, 1)} mm`,
    "",
    "## 证据标注",
    "",
    ...(payload.annotations.length
      ? payload.annotations.map((item) => `- ${formatNumber(item.timeStart ?? item.time, 2)} 秒，${item.source}，${item.tag}：${item.quote || item.text || ""}${item.interpretation ? `；研究者解释：${item.interpretation}` : ""}`)
      : ["- 尚无证据标注。"]),
    "",
    "## 解释边界",
    "",
    payload.researchBoundary,
  ];
  downloadBlob(lines.join("\n"), `${safeFilename(payload.trial.name)}_实验记录.md`, "text/markdown;charset=utf-8");
}

function downloadAnalysisChartPng() {
  const trial = activeTrial();
  const metrics = computeMetrics(trial);
  if (!trial || !metrics) return;
  const holder = document.createElement("div");
  holder.style.cssText = "position:fixed;left:-10000px;top:0;width:1200px;height:700px;background:#fff";
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "width:1200px;height:700px";
  holder.append(canvas);
  document.body.append(holder);
  drawTrajectory(canvas, [
    { x: metrics.axes.left.h1, y: metrics.axes.left.h2, color: "#315f87" },
    { x: metrics.axes.right.h1, y: metrics.axes.right.h2, color: "#a65f35" },
    { x: metrics.axes.pelvis.h1, y: metrics.axes.pelvis.h2, color: "#3d6b57" },
  ]);
  const context = canvas.getContext("2d");
  context.save();
  context.fillStyle = "rgba(255,255,255,.94)";
  context.fillRect(0, 0, 1200, 52);
  context.fillStyle = "#17202a";
  context.font = "600 18px system-ui";
  context.fillText(`${trial.name} · 足部与骨盆俯视轨迹（mm）`, 48, 30);
  context.font = "12px system-ui";
  context.fillStyle = "#5f6b76";
  context.fillText(`处理版本 R${trial.processingRevisions?.length || 0} · ${new Date().toLocaleString("zh-CN")}`, 720, 30);
  context.restore();
  canvas.toBlob((blob) => {
    if (blob) downloadRawBlob(blob, `${safeFilename(trial.name)}_轨迹图_R${trial.processingRevisions?.length || 0}.png`);
    holder.remove();
  }, "image/png");
}

function downloadSingleActionSummary() {
  downloadReportText();
}

function downloadBlob(content, filename, type) {
  const blob = new Blob(["\uFEFF", content], { type });
  downloadRawBlob(blob, filename);
}

function downloadRawBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  showDownload(url,filename);
  window.setTimeout(()=>URL.revokeObjectURL(url),300000);
}

function showDownload(url,filename,figure=null) {
  let tray=document.querySelector('#downloadTray');
  if(!tray){tray=document.createElement('div');tray.id='downloadTray';tray.className='download-tray';tray.setAttribute('role','status');document.body.append(tray);}
  tray.replaceChildren();
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.textContent=`下载 ${filename}`;
  tray.append(anchor);
  if(figure){const direct=document.createElement('a');direct.href=figure.url;direct.download=figure.name;direct.textContent='单独下载图表';tray.append(direct);}
  const close=document.createElement('button');close.type='button';close.className='button button-icon';close.title='关闭下载提示';close.setAttribute('aria-label','关闭下载提示');close.innerHTML='<i data-lucide="x" aria-hidden="true"></i>';close.addEventListener('click',()=>tray.remove());tray.append(close);refreshIcons();
  anchor.click();
}

function persist() {
  try {
    for(const trial of state.trials)if(['dirty','failed'].includes(trial.saveState))workspaceDrafts[trial.id]=buildTrialWorkspace(trial,trial.baseArchiveName || trial.archiveName || '__unarchived__');
    const projectManifest = buildProjectManifest(state.project, {
      trials: state.trials,
      comparisons: state.project.comparisonReferences || [],
      evidence: state.annotations,
    });
    localStorage.setItem(
      "jingju-motion-analysis-state",
      JSON.stringify({
        storageVersion: 3,
        workspaceDrafts,
        project: projectManifest,
        selectedProjectName: state.projects.selectedName,
        activeTrialId: state.activeTrialId,
        settings: state.settings,
        annotations: state.annotations,
        comparison: state.comparison,
        ui: state.ui,
        dataSource: {
          ...state.dataSource,
          loading: false,
        },
      }),
    );
  } catch (error) {
    showToast('浏览器草稿未保存，请保存到服务端后再离开。','error');
  }
}

function restore() {
  try {
    const raw = localStorage.getItem("jingju-motion-analysis-state");
    if (!raw) return;
    const saved = JSON.parse(raw);
    workspaceDrafts=saved.workspaceDrafts && typeof saved.workspaceDrafts==='object'?saved.workspaceDrafts:{};
    // v1/v2 compatibility: restore legacy browser-held trials once, then the next
    // persistence pass writes only project references and UI drafts.
    state.trials = Array.isArray(saved.trials) ? saved.trials : [];
    state.project = normalizeResearchProject(saved.project || state.project, state.trials);
    state.projects.selectedName = saved.selectedProjectName || "";
    state.activeTrialId = saved.activeTrialId || state.trials[0]?.id || "";
    state.settings = { ...state.settings, ...(saved.settings || {}) };
    state.annotations = Array.isArray(saved.annotations) ? saved.annotations : [];
    state.ui = { ...state.ui, ...(saved.ui || {}) };
    state.comparison = {
      ...state.comparison,
      ...(saved.comparison || {}),
    };
    state.dataSource = {
      ...state.dataSource,
      ...(saved.dataSource || {}),
      loading: false,
    };
    ensureComparisonSelection();
  } catch (error) {
    console.warn("无法恢复浏览器本地数据：", error);
  }
}

document.querySelector("#mainNav").addEventListener("click", (event) => {
  const button = event.target.closest("[data-view]");
  if (button) setView(button.dataset.view);
});

trialSelect.addEventListener("change", () => {
  if(!confirmLeaveDraft()){updateTrialSelect();return;}
  state.activeTrialId = trialSelect.value;
  const trial = activeTrial();
  state.ui.parameterDraft=null;
  state.ui.cursor=0;
  state.settings=trialSettings(trial);
  persist();
  render();
});

projectSelect.addEventListener("change", () => {
  if(!confirmLeaveDraft()){updateWorkspaceSelectors();return;}
  if (projectSelect.value === "__new__") {
    state.project = createResearchProject();
    state.projects.selectedName = "";
    state.trials = [];
    state.activeTrialId = "";
    state.annotations = [];
    state.comparison = { baselineId: "", conditionId: "", samePerformer: false, sameMovement: false, sameOrigin: false, sameProtocol: false };
    persist();
    render();
    showToast("已建立新的未保存研究项目。", "success");
    return;
  }
  if (projectSelect.value) loadProject(projectSelect.value);
});

batchSelect.addEventListener("change", () => {
  if(!confirmLeaveDraft()){updateWorkspaceSelectors();return;}
  if (batchSelect.value === "__new__") {
    const batch = {
      id: uid("batch"),
      name: `采集批次 ${state.project.batches.length + 1}`,
      date: "",
      location: "",
      operator: "",
      protocolVersion: "",
      stage: 'planned',
      trialIds: [],
    };
    state.project.batches.push(batch);
    state.project.activeBatchId = batch.id;
  } else {
    state.project.activeBatchId = batchSelect.value;
  }
  state.activeTrialId=state.trials.find(t=>activeBatch().trialIds.includes(t.id))?.id || '';
  state.ui.parameterDraft=null;
  persist();
  render();
});

document.querySelector("#saveProjectButton")?.addEventListener("click", saveProject);
document.querySelector('#toggleInspector')?.addEventListener('click',event=>{
  state.ui.inspectorOpen=!state.ui.inspectorOpen;
  event.currentTarget.setAttribute('aria-expanded',String(state.ui.inspectorOpen));
  document.querySelector('.workspace-stage').classList.toggle('inspector-open',state.ui.inspectorOpen);
  persist();
});

fileInput.addEventListener("change", () => {
  if (fileInput.files[0]) handleFile(fileInput.files[0]);
});

window.motionApp = {
  loadDemo,
  loadComparisonDemo,
  importFile: handleFile,
  scanDataSourcePath,
  loadDataSourceFile,
  setComparison(baselineId, conditionId, options = {}) {
    state.ui.comparisonMode=options.mode || 'conditions';
    state.comparison = {
      baselineId,
      conditionId,
      samePerformer: Boolean(options.samePerformer),
      sameMovement: Boolean(options.sameMovement),
      sameOrigin: Boolean(options.sameOrigin),
      sameProtocol: Boolean(options.sameProtocol),
    };
    persist();
    setView("comparison");
  },
  downloadSingleActionSummary,
  downloadReportText,
};

document.querySelector("#importFileButton")?.addEventListener("click", () => {
  state.ui.importStep = 1;
  setView("import");
});

window.addEventListener("resize", () => {
  const metrics = computeMetrics(activeTrial());
  const comparison = computeComparison();
  requestAnimationFrame(() => {
    if(workspaceContext)paintWorkspaceCharts(viewRoot,workspaceContext);
  });
});

restore();
render();
refreshProjects();
