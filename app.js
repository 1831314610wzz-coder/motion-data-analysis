import { parseFbxFile } from "./fbx-parser.js";
import { destroyFbxViewer, mountFbxViewer } from "./fbx-viewer.js";

const VIEW_META = {
  overview: { eyebrow: "研究总览", title: "船底靴旦角步法分析" },
  import: { eyebrow: "数据工作台", title: "采集档案与数据导入" },
  analysis: { eyebrow: "定量分析", title: "动作轨迹与身体协同" },
  comparison: { eyebrow: "对照分析", title: "穿鞋条件与普通条件数据对照" },
  quality: { eyebrow: "方法条件", title: "点位数据质量检查" },
  annotations: { eyebrow: "定性分析", title: "教师评价与演员访谈互证" },
  report: { eyebrow: "研究输出", title: "数据依据摘要" },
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
  comparison: {
    baselineId: "",
    conditionId: "",
    samePerformer: false,
    sameMovement: false,
    sameOrigin: false,
    sameProtocol: false,
  },
};

const viewRoot = document.querySelector("#viewRoot");
const trialSelect = document.querySelector("#trialSelect");
const fileInput = document.querySelector("#fileInput");
const runtimeFbxAssets = new Map();
const COMPARISON_ARCHIVE_KEY = "jingju-motion-comparison-archives";

function uid(prefix = "id") {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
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
    const value = Number(row[column]);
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
  return {
    fps: Number(trial?.sourceSettings?.fps) || state.settings.fps,
    unit: trial?.sourceSettings?.unit || state.settings.unit,
    verticalAxis: trial?.sourceSettings?.verticalAxis || state.settings.verticalAxis,
  };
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

function computeMetrics(trial) {
  if (!trial || !trial.rows.length) return null;
  const settings = trialSettings(trial);
  const time = getTime(trial);
  const duration = time.length ? time[time.length - 1] - time[0] : 0;
  const left = coordinateSet(trial, "leftFoot", settings);
  const right = coordinateSet(trial, "rightFoot", settings);
  const pelvis = coordinateSet(trial, "pelvis", settings);
  const leftAxes = coordinateAxes(left, settings);
  const rightAxes = coordinateAxes(right, settings);
  const pelvisAxes = coordinateAxes(pelvis, settings);
  const leftSpeed = speeds(left, time);
  const rightSpeed = speeds(right, time);
  const leftFloor = percentile(leftAxes.vertical, 0.05);
  const rightFloor = percentile(rightAxes.vertical, 0.05);
  const leftSupport = leftSpeed.map(
    (speed, index) =>
      Number.isFinite(speed) &&
      speed <= state.settings.supportSpeed &&
      leftAxes.vertical[index] <= leftFloor + state.settings.supportHeight,
  );
  const rightSupport = rightSpeed.map(
    (speed, index) =>
      Number.isFinite(speed) &&
      speed <= state.settings.supportSpeed &&
      rightAxes.vertical[index] <= rightFloor + state.settings.supportHeight,
  );
  const phases = buildPhases(leftSupport, rightSupport, time);
  const stepTransitions = Math.max(
    countTransitions(leftSupport),
    countTransitions(rightSupport),
  );
  const estimatedSteps = Math.max(0, Math.round(stepTransitions / 2));

  const trunkTilt = movingAverage(getValues(trial, "trunkTilt"), state.settings.smoothing);
  const angles = {
    leftHip: movingAverage(getValues(trial, "leftHip"), state.settings.smoothing),
    rightHip: movingAverage(getValues(trial, "rightHip"), state.settings.smoothing),
    leftKnee: movingAverage(getValues(trial, "leftKnee"), state.settings.smoothing),
    rightKnee: movingAverage(getValues(trial, "rightKnee"), state.settings.smoothing),
    leftAnkle: movingAverage(getValues(trial, "leftAnkle"), state.settings.smoothing),
    rightAnkle: movingAverage(getValues(trial, "rightAnkle"), state.settings.smoothing),
  };
  const footPitch = {
    left: movingAverage(getValues(trial, "leftFootPitch"), state.settings.smoothing),
    right: movingAverage(getValues(trial, "rightFootPitch"), state.settings.smoothing),
  };
  const unitFactor = settings.unit === "m" ? 1000 : settings.unit === "cm" ? 10 : 1;
  const segmentLengths = {
    leftThigh: getValues(trial, "leftThighLength").map((value) => value * unitFactor),
    rightThigh: getValues(trial, "rightThighLength").map((value) => value * unitFactor),
    leftShank: getValues(trial, "leftShankLength").map((value) => value * unitFactor),
    rightShank: getValues(trial, "rightShankLength").map((value) => value * unitFactor),
    leftFoot: getValues(trial, "leftFootLength").map((value) => value * unitFactor),
    rightFoot: getValues(trial, "rightFootLength").map((value) => value * unitFactor),
  };
  const leftSupportHeight = leftAxes.vertical.filter((_, index) => leftSupport[index]);
  const rightSupportHeight = rightAxes.vertical.filter((_, index) => rightSupport[index]);
  const leftSupportPitch = footPitch.left.filter((_, index) => leftSupport[index]);
  const rightSupportPitch = footPitch.right.filter((_, index) => rightSupport[index]);
  const pelvisSupportDistances = pelvisAxes.vertical
    .map((value, index) => {
      const supportFeet = [];
      if (leftSupport[index] && Number.isFinite(leftAxes.vertical[index])) {
        supportFeet.push(leftAxes.vertical[index]);
      }
      if (rightSupport[index] && Number.isFinite(rightAxes.vertical[index])) {
        supportFeet.push(rightAxes.vertical[index]);
      }
      const supportHeight = mean(supportFeet);
      return Number.isFinite(value) && Number.isFinite(supportHeight)
        ? value - supportHeight
        : NaN;
    })
    .filter(Number.isFinite);

  const mappedColumns = Object.values(trial.mapping).filter(Boolean);
  let totalCells = 0;
  let missingCells = 0;
  trial.rows.forEach((row) => {
    mappedColumns.forEach((column) => {
      totalCells += 1;
      if (!Number.isFinite(Number(row[column]))) missingCells += 1;
    });
  });
  const spikes =
    leftSpeed.filter((value) => value > state.settings.spikeSpeed).length +
    rightSpeed.filter((value) => value > state.settings.spikeSpeed).length;
  const floorGap = Math.abs(leftFloor - rightFloor);
  const mappedSignals = Object.values(trial.mapping).filter(Boolean).length;
  const requiredSignals = 11;
  const mappingCoverage = Math.min(1, mappedSignals / requiredSignals);
  const missingRate = totalCells ? missingCells / totalCells : 1;
  const spikeRate = time.length ? spikes / (time.length * 2) : 1;
  const qualityScore = clamp(
    100 - missingRate * 160 - spikeRate * 500 - Math.min(20, floorGap / 3) - (1 - mappingCoverage) * 25,
    0,
    100,
  );

  return {
    time,
    duration,
    left,
    right,
    pelvis,
    axes: {
      left: leftAxes,
      right: rightAxes,
      pelvis: pelvisAxes,
    },
    speeds: { left: leftSpeed, right: rightSpeed },
    support: { left: leftSupport, right: rightSupport },
    phases,
    angles,
    footPitch,
    segmentLengths,
    trunkTilt,
    summary: {
      samples: trial.rows.length,
      duration,
      estimatedSteps,
      cadence: duration > 0 ? (estimatedSteps / duration) * 60 : NaN,
      leftPath: pathLength(left.x, left.y, left.z),
      rightPath: pathLength(right.x, right.y, right.z),
      pelvisLateralRange: range(pelvisAxes.h2),
      pelvisVerticalRange: range(pelvisAxes.vertical),
      trunkStability: standardDeviation(trunkTilt),
      leftSupportRatio: mean(leftSupport.map(Number)) * 100,
      rightSupportRatio: mean(rightSupport.map(Number)) * 100,
      hipKneeCoordination: mean([
        correlation(angles.leftHip, angles.leftKnee),
        correlation(angles.rightHip, angles.rightKnee),
      ]),
      kneeAnkleCoordination: mean([
        correlation(angles.leftKnee, angles.leftAnkle),
        correlation(angles.rightKnee, angles.rightAnkle),
      ]),
      qualityScore,
      missingRate: missingRate * 100,
      spikeRate: spikeRate * 100,
      floorGap,
      footFloorMean: mean([leftFloor, rightFloor]),
      supportHeightVariability: mean([
        standardDeviation(leftSupportHeight),
        standardDeviation(rightSupportHeight),
      ]),
      footPitchMean: mean([...leftSupportPitch, ...rightSupportPitch]),
      footPitchAbsoluteMean: mean(
        [...leftSupportPitch, ...rightSupportPitch].map((value) => Math.abs(value)),
      ),
      footPitchVariability: mean([
        standardDeviation(leftSupportPitch),
        standardDeviation(rightSupportPitch),
      ]),
      pelvisSupportDistanceMean: mean(pelvisSupportDistances),
      pelvisSupportDistanceVariability: standardDeviation(pelvisSupportDistances),
      thighLengthMean: mean([
        mean(segmentLengths.leftThigh),
        mean(segmentLengths.rightThigh),
      ]),
      shankLengthMean: mean([
        mean(segmentLengths.leftShank),
        mean(segmentLengths.rightShank),
      ]),
      footLengthMean: mean([
        mean(segmentLengths.leftFoot),
        mean(segmentLengths.rightFoot),
      ]),
      mappingCoverage: mappingCoverage * 100,
      leftFloor,
      rightFloor,
    },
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

function computeComparison() {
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
      detail: metadataPerformerMatch
        ? `元数据一致：${baselineTrial.metadata.performer}`
        : state.comparison.samePerformer
          ? "文件元数据未完整记录，已根据实验记录确认"
          : `待人工确认：${baselineTrial.metadata.performer} / ${conditionTrial.metadata.performer}`,
    },
    {
      label: "同一种动作",
      pass: sameMovementPass,
      detail: metadataMovementMatch
        ? `元数据一致：${baselineTrial.metadata.passage}`
        : state.comparison.sameMovement
          ? "文件元数据未完整记录，已根据实验记录确认"
          : `待人工确认：${baselineTrial.metadata.passage} / ${conditionTrial.metadata.passage}`,
    },
    {
      label: "采样率一致",
      pass: baselineSettings.fps === conditionSettings.fps,
      detail: `${baselineSettings.fps} Hz / ${conditionSettings.fps} Hz`,
    },
    {
      label: "坐标单位一致",
      pass: baselineSettings.unit === conditionSettings.unit,
      detail: `${baselineSettings.unit} / ${conditionSettings.unit}`,
    },
    {
      label: "垂直轴一致",
      pass: baselineSettings.verticalAxis === conditionSettings.verticalAxis,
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
      boneDiff: boneNameDiff,
    },
    {
      label: "动作时长接近",
      pass:
        Math.max(baseline.duration, condition.duration) /
          Math.max(0.001, Math.min(baseline.duration, condition.duration)) <=
        1.25,
      detail: `${formatNumber(baseline.duration, 2)} 秒 / ${formatNumber(condition.duration, 2)} 秒`,
    },
    {
      label: "同一全局坐标基准",
      pass: Boolean(state.comparison.sameOrigin),
      detail: state.comparison.sameOrigin ? "已人工确认" : "待人工确认",
    },
    {
      label: "相同标定与处理流程",
      pass: Boolean(state.comparison.sameProtocol),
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
    qualityScore: cs.qualityScore - bs.qualityScore,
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
  const comparable = checks.every((check) => check.pass);
  const flaggedCount = signals.filter((signal) => signal.flagged).length;
  const evidenceLevel = !comparable
    ? "对照条件尚未完整确认"
    : flaggedCount >= 3
      ? "发现多项系统性偏差线索"
      : flaggedCount >= 1
        ? "发现局部偏差线索"
        : "当前参数未显示明显系统偏差";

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

function formatSigned(value, digits = 1) {
  if (!Number.isFinite(value)) return "未计算";
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}`;
}

function relativeDifference(condition, baseline) {
  if (!Number.isFinite(condition) || !Number.isFinite(baseline) || baseline === 0) return NaN;
  return ((condition - baseline) / Math.abs(baseline)) * 100;
}

function updateTrialSelect() {
  if (!state.trials.length) {
    trialSelect.innerHTML = '<option value="">尚未导入数据</option>';
    trialSelect.disabled = true;
    return;
  }
  trialSelect.disabled = false;
  trialSelect.innerHTML = state.trials
    .map(
      (trial) =>
        `<option value="${trial.id}" ${trial.id === state.activeTrialId ? "selected" : ""}>${escapeHtml(trial.name)}</option>`,
    )
    .join("");
}

function setView(view) {
  state.currentView = view;
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  document.querySelector("#viewEyebrow").textContent = VIEW_META[view].eyebrow;
  document.querySelector("#viewTitle").textContent = VIEW_META[view].title;
  render();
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

function renderOverview(trial, metrics) {
  if (!trial || !metrics) return noDataState();
  const summary = metrics.summary;
  const qualityLabel = summary.qualityScore >= 80 ? "可进入分析" : summary.qualityScore >= 60 ? "需复核" : "暂不建议解释";
  return `
    <section class="hero">
      <div class="hero-copy">
        <span class="eyebrow">当前研究对象</span>
        <h2>以有效动作数据解释船底靴穿戴状态下的旦角步法</h2>
        <p>平台将点位质量、运动学参数与教师评价放在同一条证据链中。当前结果只用于描述动作轨迹、支撑关系与身体协同，不直接替代动力学发力测量。</p>
      </div>
      <div class="hero-status">
        <div class="status-line"><span>剧目与角色</span><strong>${escapeHtml(trial.metadata.play)} ${escapeHtml(trial.metadata.role)}</strong></div>
        <div class="status-line"><span>鞋具</span><strong>${escapeHtml(trial.metadata.footwear)}</strong></div>
        <div class="status-line"><span>数据质量</span><strong>${qualityLabel} · ${formatNumber(summary.qualityScore, 0)} 分</strong></div>
        <div class="status-line"><span>数据时长</span><strong>${formatNumber(summary.duration, 2)} 秒</strong></div>
      </div>
    </section>

    <div class="section-heading">
      <div>
        <span class="eyebrow">量化参数</span>
        <h2>当前采集数据概况</h2>
      </div>
      <p>量化参数用于快速定位值得深入观察的时间段，正式论文仍需结合多段采集数据、演员背景和表演评价进行解释。</p>
    </div>
    <div class="metric-grid">
      ${metricCard("有效数据帧", summary.samples.toLocaleString(), "帧", `按 ${state.settings.fps} Hz 采样率解释`, "数据基础")}
      ${metricCard("估计步数", formatNumber(summary.estimatedSteps, 0), "步", "依据左右脚支撑状态转换估计", "自动分段")}
      ${metricCard("步法节奏", formatNumber(summary.cadence, 1), "步/分", "用于单段采集数据内部节奏描述，不等同表演质量", "运动学")}
      ${metricCard("躯干稳定波动", formatNumber(summary.trunkStability, 2), "°", "躯干倾角标准差，数值需结合动作段落解释", "身体协同")}
    </div>

    <div class="section-heading">
      <div>
        <span class="eyebrow">分析预览</span>
        <h2>轨迹与支撑关系</h2>
      </div>
    </div>
    <div class="grid-2">
      <article class="panel">
        <div class="panel-header">
          <div>
            <h3>足部移动轨迹</h3>
            <p>俯视平面中的左右脚与骨盆路径，用于检查行进方向和路径稳定性。</p>
          </div>
          <span class="panel-badge">俯视投影</span>
        </div>
        <div class="chart-wrap"><canvas id="overviewTrajectory" class="chart"></canvas></div>
        <div class="legend">
          <span class="legend-item" style="color:#496f87"><i class="legend-swatch"></i>左脚</span>
          <span class="legend-item" style="color:#a65c45"><i class="legend-swatch"></i>右脚</span>
          <span class="legend-item" style="color:#2f6858"><i class="legend-swatch"></i>骨盆</span>
        </div>
      </article>
      <article class="panel">
        <div class="panel-header">
          <div>
            <h3>垂直方向与支撑状态</h3>
            <p>脚部高度曲线和系统估计的支撑阶段，用于定位落脚、停顿和换步。</p>
          </div>
          <span class="panel-badge">${state.settings.verticalAxis} 轴为垂直轴</span>
        </div>
        <div class="chart-wrap"><canvas id="overviewHeight" class="chart"></canvas></div>
        ${renderPhaseTrack(metrics.phases, metrics.duration)}
      </article>
    </div>

    <div class="section-heading">
      <div>
        <span class="eyebrow">证据链</span>
        <h2>下一步需要完成的解释</h2>
      </div>
    </div>
    <div class="grid-3">
      <article class="panel">
        <div class="panel-header"><div><h3>点位可信</h3><p>确认脚部方向、外部支撑面、真实足底估计与踝关节关系。</p></div></div>
        <span class="pill ${summary.qualityScore >= 80 ? "good" : "warn"}">${qualityLabel}</span>
      </article>
      <article class="panel">
        <div class="panel-header"><div><h3>定量分析</h3><p>围绕足部轨迹、支撑时长、重心代理、下肢协同和躯干稳定展开。</p></div></div>
        <span class="pill">${Object.values(trial.mapping).filter(Boolean).length} 个字段已映射</span>
      </article>
      <article class="panel">
        <div class="panel-header"><div><h3>定性互证</h3><p>把教师对台步、胯部处理和人物状态的判断对应到具体时间段。</p></div></div>
        <span class="pill">${state.annotations.filter((item) => item.trialId === trial.id).length} 条评价记录</span>
      </article>
    </div>
  `;
}

function renderImport(trial) {
  const mappingHtml = trial
    ? Object.entries(SIGNALS)
        .map(([key, definition]) => {
          const options = ['<option value="">未映射</option>']
            .concat(
              trial.columns.map(
                (column) =>
                  `<option value="${escapeHtml(column)}" ${trial.mapping[key] === column ? "selected" : ""}>${escapeHtml(column)}</option>`,
              ),
            )
            .join("");
          return `
            <div class="field">
              <label for="map-${key}">${definition.label}</label>
              <select id="map-${key}" data-map-signal="${key}">${options}</select>
            </div>
          `;
        })
        .join("")
    : "";

  return `
    <div class="grid-2">
      <section class="panel">
        <div class="panel-header">
          <div>
            <h3>导入动作捕捉数据</h3>
            <p>支持 Vicon/Shogun 导出的 FBX、CSV 和 TXT。文件仅在当前浏览器中处理，不会上传。</p>
          </div>
          <button class="button button-quiet button-small" data-action="reset-local">清空本地数据</button>
        </div>
        <div id="uploadZone" class="upload-zone" role="button" tabindex="0">
          <div>
            <div class="upload-icon">+</div>
            <h3>选择或拖入 FBX、CSV、TXT 文件</h3>
            <p>FBX 将自动提取骨骼动画、帧率、骨盆和左右下肢节点；CSV/TXT 可在导入后手动映射字段。</p>
          </div>
        </div>
      </section>
      <section class="panel">
        <div class="panel-header">
          <div>
            <h3>采集参数</h3>
            <p>这些参数会直接影响速度、支撑阶段和数据质量判断。</p>
          </div>
        </div>
        <div class="field-grid">
          <div class="field">
            <label for="setting-fps">采样率 Hz</label>
            <input id="setting-fps" data-setting="fps" type="number" min="1" value="${state.settings.fps}" />
          </div>
          <div class="field">
            <label for="setting-unit">坐标单位</label>
            <select id="setting-unit" data-setting="unit">
              <option value="mm" ${state.settings.unit === "mm" ? "selected" : ""}>毫米 mm</option>
              <option value="cm" ${state.settings.unit === "cm" ? "selected" : ""}>厘米 cm</option>
              <option value="m" ${state.settings.unit === "m" ? "selected" : ""}>米 m</option>
            </select>
          </div>
          <div class="field">
            <label for="setting-vertical">垂直轴</label>
            <select id="setting-vertical" data-setting="verticalAxis">
              ${["X", "Y", "Z"].map((axis) => `<option value="${axis}" ${state.settings.verticalAxis === axis ? "selected" : ""}>${axis} 轴</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="setting-smoothing">平滑窗口</label>
            <input id="setting-smoothing" data-setting="smoothing" type="number" min="1" max="51" value="${state.settings.smoothing}" />
          </div>
          <div class="field">
            <label for="setting-speed">支撑速度阈值 mm/s</label>
            <input id="setting-speed" data-setting="supportSpeed" type="number" min="1" value="${state.settings.supportSpeed}" />
          </div>
          <div class="field">
            <label for="setting-height">支撑高度阈值 mm</label>
            <input id="setting-height" data-setting="supportHeight" type="number" min="1" value="${state.settings.supportHeight}" />
          </div>
        </div>
        <div class="notice" style="margin-top:16px">支撑阶段为运动学估计结果。阈值需要依据船底靴尺寸、坐标单位和正式采集数据校准。</div>
      </section>
    </div>

    ${
      trial
        ? `
      <div class="section-heading">
        <div><span class="eyebrow">采集档案</span><h2>研究对象与采集条件</h2></div>
        <p>档案信息会进入导出的研究摘要，用于避免数据脱离鞋具、角色和动作段落。</p>
      </div>
      ${renderFbxInfo(trial)}
      ${renderFbxViewer(trial)}
      <section class="panel">
        <div class="field-grid">
          ${metadataField("name", "数据名称", trial.name, true)}
          ${metadataField("performer", "采集对象", trial.metadata.performer)}
          ${metadataField("captureDate", "采集日期", trial.metadata.captureDate)}
          ${metadataField("footwear", "鞋具", trial.metadata.footwear)}
          ${metadataField("play", "剧目", trial.metadata.play)}
          ${metadataField("role", "角色", trial.metadata.role)}
          ${metadataField("passage", "动作段落", trial.metadata.passage)}
          ${metadataField("markerPlan", "点位与脚部配置", trial.metadata.markerPlan)}
          ${metadataField("source", "数据来源", trial.source, true)}
        </div>
        <div class="field" style="margin-top:14px">
          <label for="meta-notes">采集备注</label>
          <textarea id="meta-notes" data-meta="notes">${escapeHtml(trial.metadata.notes)}</textarea>
        </div>
      </section>

      <div class="section-heading">
        <div><span class="eyebrow">字段映射</span><h2>将导出列对应到研究参数</h2></div>
        <p>自动识别仅作为起点。正式分析前应核对左右侧、坐标轴、单位和角度定义。</p>
      </div>
      <section class="panel">
        <div class="mapping-grid">${mappingHtml}</div>
      </section>

      <div class="section-heading">
        <div><span class="eyebrow">原始数据</span><h2>前 8 帧预览</h2></div>
        <span class="pill">${trial.rows.length.toLocaleString()} 行 × ${trial.columns.length} 列</span>
      </div>
      ${renderDataPreview(trial)}
      `
        : `
      <div class="section-heading">
        <div><span class="eyebrow">开始使用</span><h2>建立第一份采集数据</h2></div>
      </div>
      ${noDataState()}
    `
    }
  `;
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
          <h3>FBX 三维动画查看</h3>
          <p>可在窗口中直接核对骨骼动作、蒙皮状态与时间位置，无需先经过 Blender。</p>
        </div>
        <span class="pill ${hasRuntimeAsset ? "good" : "warn"}">${hasRuntimeAsset ? "动画已载入" : "需要重新导入"}</span>
      </div>
      ${
        hasRuntimeAsset
          ? '<div id="fbxViewer" class="fbx-viewer"></div>'
          : '<div class="fbx-viewer-empty"><strong>分析数据仍然保留</strong><p>浏览器刷新后不会保存原始三维对象。请重新导入对应的 FBX 文件，即可恢复动画查看。</p></div>'
      }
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

function renderAnalysis(trial, metrics) {
  if (!trial || !metrics) return noDataState();
  const s = metrics.summary;
  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <h3>分析设置</h3>
          <p>阈值只影响平台的自动分段和质量提示，不会修改原始数据。</p>
        </div>
        <div class="toolbar">
          <div class="field">
            <label>平滑窗口</label>
            <input data-setting-live="smoothing" type="number" min="1" max="51" value="${state.settings.smoothing}" />
          </div>
          <div class="field">
            <label>支撑速度阈值</label>
            <input data-setting-live="supportSpeed" type="number" min="1" value="${state.settings.supportSpeed}" />
          </div>
          <div class="field">
            <label>支撑高度阈值</label>
            <input data-setting-live="supportHeight" type="number" min="1" value="${state.settings.supportHeight}" />
          </div>
          <button class="button button-jade" data-action="apply-analysis-settings">重新计算</button>
        </div>
      </div>
    <div class="notice jade">当前分析以动作捕捉运动学参数描述台步、支撑和身体协同。若后续加入测力台或压力鞋垫，可在此基础上扩展动力学模块。</div>
    </section>

    <div class="section-heading">
      <div><span class="eyebrow">动作路径</span><h2>脚部与骨盆的空间变化</h2></div>
    </div>
    <div class="grid-2">
      <article class="panel">
        <div class="panel-header">
          <div><h3>足部和骨盆俯视轨迹</h3><p>用于观察脚下路线、行进方向、左右脚关系和骨盆横向摆动。</p></div>
          <span class="panel-badge">坐标单位 mm</span>
        </div>
        <div class="chart-wrap"><canvas id="analysisTrajectory" class="chart"></canvas></div>
        <div class="legend">
          <span class="legend-item" style="color:#496f87"><i class="legend-swatch"></i>左脚</span>
          <span class="legend-item" style="color:#a65c45"><i class="legend-swatch"></i>右脚</span>
          <span class="legend-item" style="color:#2f6858"><i class="legend-swatch"></i>骨盆</span>
        </div>
      </article>
      <article class="panel">
        <div class="panel-header">
          <div><h3>骨盆移动和躯干稳定</h3><p>骨盆高度和躯干倾角采用各自量纲独立缩放，用于比较变化时序，不直接比较曲线幅值。</p></div>
          <span class="panel-badge">双量纲独立缩放</span>
        </div>
        <div class="chart-wrap"><canvas id="analysisStability" class="chart"></canvas></div>
      </article>
    </div>

    <div class="section-heading">
      <div><span class="eyebrow">支撑阶段</span><h2>落脚、换步与停顿</h2></div>
      <p>系统依据脚部速度和接近地面的程度估计支撑状态，正式使用前需要人工复核关键帧。</p>
    </div>
    <section class="panel">
      ${renderPhaseTrack(metrics.phases, metrics.duration, true)}
      <div class="metric-grid" style="margin-top:18px">
        ${metricCard("左脚支撑比例", formatNumber(s.leftSupportRatio, 1), "%", "左脚处于估计支撑状态的帧比例")}
        ${metricCard("右脚支撑比例", formatNumber(s.rightSupportRatio, 1), "%", "右脚处于估计支撑状态的帧比例")}
        ${metricCard("骨盆横向范围", formatNumber(s.pelvisLateralRange, 1), "mm", "用于描述横向移动幅度")}
        ${metricCard("骨盆垂直范围", formatNumber(s.pelvisVerticalRange, 1), "mm", "用于描述身体上下起伏")}
      </div>
    </section>

    <div class="section-heading">
      <div><span class="eyebrow">身体协同</span><h2>髋膝踝角度与躯干稳定</h2></div>
      <p>只有完成相应关节角字段映射后才计算。相关性表示同步变化程度，不直接代表动作优劣。</p>
    </div>
    <div class="grid-2">
      <article class="panel">
        <div class="panel-header"><div><h3>左侧髋膝踝角度</h3><p>观察同侧下肢关节在动作周期中的变化关系。</p></div></div>
        <div class="chart-wrap"><canvas id="leftJointChart" class="chart"></canvas></div>
      </article>
      <article class="panel">
        <div class="panel-header"><div><h3>右侧髋膝踝角度</h3><p>与左侧曲线结合判断动作的交替、同步和稳定特征。</p></div></div>
        <div class="chart-wrap"><canvas id="rightJointChart" class="chart"></canvas></div>
      </article>
    </div>
    <div class="metric-grid" style="margin-top:16px">
      ${metricCard("髋膝协同相关", formatNumber(s.hipKneeCoordination, 2), "r", "左右侧髋膝角度相关系数的平均值")}
      ${metricCard("膝踝协同相关", formatNumber(s.kneeAnkleCoordination, 2), "r", "左右侧膝踝角度相关系数的平均值")}
      ${metricCard("左脚路径长度", formatNumber(s.leftPath / 1000, 2), "m", "三维轨迹累计长度")}
      ${metricCard("右脚路径长度", formatNumber(s.rightPath / 1000, 2), "m", "三维轨迹累计长度")}
    </div>
  `;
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

function comparisonMetricRow(label, baselineValue, conditionValue, delta, unit, note) {
  return `
    <tr>
      <td><strong>${label}</strong><span class="comparison-note">${note}</span></td>
      <td>${formatNumber(baselineValue, 2)} ${unit}</td>
      <td>${formatNumber(conditionValue, 2)} ${unit}</td>
      <td class="${Number(delta) > 0 ? "delta-up" : Number(delta) < 0 ? "delta-down" : ""}">${formatSigned(delta, 2)} ${unit}</td>
    </tr>
  `;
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
    ["自动质量评分", bs.qualityScore, cs.qualityScore, comparison.deltas.qualityScore, "分", "平台自动质量检查结果"],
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

function comparisonArchiveDraft(payload) {
  const flagged = payload.signals.filter((signal) => signal.flagged);
  const signalText = flagged.length
    ? flagged.map((signal) => `${signal.label}${signal.value}`).join("、")
    : "当前量化参数未触发明显系统性偏差线索";
  const confirmationText = payload.comparable
    ? "本次对照的演员、动作、采样率、坐标单位、垂直轴和处理流程已具备基本可比条件。"
    : "本次对照仍有部分可比条件需要继续核对，相关结果适合作为前期观察和问题线索。";

  return [
    "本次数据对照以普通薄底或未穿厚底靴状态作为基准数据组，以厚底靴状态作为条件数据组。平台从脚部低位、左右低位基准、支撑期脚高波动、脚底方向、骨盆与支撑脚关系、骨段长度和数据质量等方面进行初步比较。",
    confirmationText,
    `自动检查结果显示，${payload.evidenceLevel}。其中需要重点关注的线索为${signalText}。这些结果提示，厚底靴条件下默认脚部骨骼模板可能出现与真实足底、鞋底支撑面和脚段定义不完全一致的情况。`,
    "该档案可作为后续研究说明中的数据线索。正式写入论文或选题说明时，需要继续结合原始 FBX 文件、同步视频、贴点照片、Vicon/Shogun 工程文件以及教师或演员评价，对数据偏差的来源和戏曲动作意义进行复核。",
  ].join("\n");
}

function comparisonArchivePayload() {
  const comparison = computeComparison();
  if (!comparison) return null;
  const { baselineTrial, conditionTrial, baseline, condition } = comparison;
  const generatedAt = new Date().toISOString();
  const payload = {
    archiveType: "jingju-motion-comparison",
    archiveVersion: 1,
    generatedAt,
    title: `${baselineTrial.name} 与 ${conditionTrial.name} 数据对照档案`,
    sourcePurpose:
      "用于留存动作捕捉对照分析结果，辅助后续写入选题说明、开题报告或论文研究说明。",
    comparisonState: { ...state.comparison },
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
      baseline: baseline.summary,
      condition: condition.summary,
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
  payload.researchDraft = comparisonArchiveDraft(payload);
  return payload;
}

function renderComparisonFbxViewers(comparison) {
  const { baselineTrial, conditionTrial } = comparison;
  const hasBaselineAsset = runtimeFbxAssets.has(baselineTrial.id);
  const hasConditionAsset = runtimeFbxAssets.has(conditionTrial.id);
  const canShowBoth = hasBaselineAsset && hasConditionAsset;

  return `
    <section class="panel comparison-viewer-panel">
      <div class="panel-header">
        <div>
          <h3>动作三维对照</h3>
          <p>左右并列查看两组 FBX 骨骼动画，便于观察脚部抬升、脚底方向、下肢支撑和整体姿态差异。</p>
        </div>
      </div>
      ${
        canShowBoth
          ? `
            <div class="comparison-viewer-grid">
              <article class="comparison-viewer-card">
                <div class="comparison-viewer-title">
                  <span>基准数据组</span>
                  <strong>${escapeHtml(baselineTrial.name)}</strong>
                </div>
                <div id="fbxCompareBaseline" class="fbx-viewer fbx-viewer-compact"></div>
              </article>
              <article class="comparison-viewer-card">
                <div class="comparison-viewer-title">
                  <span>厚底靴数据组</span>
                  <strong>${escapeHtml(conditionTrial.name)}</strong>
                </div>
                <div id="fbxCompareCondition" class="fbx-viewer fbx-viewer-compact"></div>
              </article>
            </div>
          `
          : `
            <div class="fbx-viewer-empty">
              <strong>需要重新载入两组 FBX 三维对象</strong>
              <p>当前浏览器会保留量化分析数据。三维动画对象只在本次导入后存在，请重新导入基准数据组和厚底靴数据组的 FBX 文件，即可在这里并排查看。</p>
            </div>
          `
      }
    </section>
  `;
}

function renderComparison(comparison) {
  if (state.trials.length < 2) {
    return `
      <section class="panel comparison-start">
        <div class="panel-header">
          <div>
          <h3>需要两组可比较数据</h3>
          <p>请分别导入薄底状态和厚底靴状态的数据，再回到本页选择基准数据组与厚底靴数据组。</p>
          </div>
          <button class="button button-quiet" data-action="load-comparison-demo">载入对比演示数据</button>
        </div>
        <div class="notice">正式比较建议使用同一演员、同一动作段落、相同采样率、相同场地坐标系和相同处理流程。</div>
      </section>
    `;
  }
  if (!comparison) return noDataState();

  const { baselineTrial, conditionTrial, baseline, condition } = comparison;
  const bs = baseline.summary;
  const cs = condition.summary;
  return `
    <section class="panel comparison-controls">
      <div class="panel-header">
        <div>
          <h3>选择对照数据</h3>
          <p>基准数据组用于表示普通薄底或未穿厚底靴状态，厚底靴数据组用于表示厚底靴状态。</p>
        </div>
        <div class="panel-actions">
          <button class="button button-quiet button-small" data-action="save-comparison-archive">保存对照档案</button>
          <button class="button button-quiet button-small" data-action="download-comparison">导出比较摘要</button>
        </div>
      </div>
      <div class="comparison-select-grid">
        <div class="field">
          <label for="comparison-baseline">基准数据组</label>
          <select id="comparison-baseline" data-comparison-select="baselineId">
            ${comparisonTrialOptions(state.comparison.baselineId, state.comparison.conditionId)}
          </select>
        </div>
        <div class="comparison-arrow" aria-hidden="true">对照</div>
        <div class="field">
          <label for="comparison-condition">厚底靴数据组</label>
          <select id="comparison-condition" data-comparison-select="conditionId">
            ${comparisonTrialOptions(state.comparison.conditionId, state.comparison.baselineId)}
          </select>
        </div>
      </div>
      <div class="comparison-confirmations">
        <label><input type="checkbox" data-comparison-check="samePerformer" ${state.comparison.samePerformer ? "checked" : ""} /> 两次采集为同一演员</label>
        <label><input type="checkbox" data-comparison-check="sameMovement" ${state.comparison.sameMovement ? "checked" : ""} /> 两次采集为同一种动作段落</label>
        <label><input type="checkbox" data-comparison-check="sameOrigin" ${state.comparison.sameOrigin ? "checked" : ""} /> 两次采集使用同一全局坐标原点和地面标定</label>
        <label><input type="checkbox" data-comparison-check="sameProtocol" ${state.comparison.sameProtocol ? "checked" : ""} /> 两次采集使用相同点位定义、骨骼模板和处理流程</label>
      </div>
    </section>

    <div class="section-heading">
      <div><span class="eyebrow">可比性检查</span><h2>对照条件是否成立</h2></div>
      <span class="pill ${comparison.comparable ? "good" : "warn"}">${comparison.comparable ? "条件已确认" : "仍有条件待确认"}</span>
    </div>
    <div class="comparison-check-grid">
      ${comparison.checks
        .map(
          (check) => `
            <div class="comparison-check ${check.pass ? "is-pass" : "is-pending"}">
              <div class="comparison-check-top">
                <span>${check.pass ? "通过" : "待核对"}</span>
                ${boneDiffDetailsHtml(check.boneDiff)}
              </div>
              <strong>${check.label}</strong>
              <small>${escapeHtml(check.detail)}</small>
            </div>
          `,
        )
        .join("")}
    </div>

    ${renderComparisonFbxViewers(comparison)}

    <div class="section-heading">
      <div><span class="eyebrow">偏差线索</span><h2>${comparison.evidenceLevel}</h2></div>
      <p>以下结果用于判断厚底靴条件下的数据是否出现系统性偏差，不能单独替代同步视频、贴点照片和 Vicon 工程复核。</p>
    </div>
    <div class="comparison-signal-grid">
      ${comparison.signals
        .map(
          (signal) => `
            <article class="comparison-signal ${signal.flagged ? "is-flagged" : ""}">
              <span>${signal.flagged ? "发现差异" : "未触发"}</span>
              <strong>${signal.label}</strong>
              <b>${signal.value}</b>
              <p>${signal.note}</p>
            </article>
          `,
        )
        .join("")}
    </div>

    <div class="section-heading">
      <div><span class="eyebrow">曲线对照</span><h2>按动作完成度归一化比较</h2></div>
      <p>两次动作时长可能不同，因此横轴统一为动作完成度 0% 至 100%。</p>
    </div>
    <div class="grid-2">
      <article class="panel">
        <div class="panel-header">
          <div><h3>脚部垂直轨迹</h3><p>左右脚平均高度减去各自低位基准，用于比较抬脚和落脚波形。</p></div>
        </div>
        <div class="chart-wrap"><canvas id="comparisonFootHeight" class="chart"></canvas></div>
      </article>
      <article class="panel">
        <div class="panel-header">
          <div><h3>脚底俯仰角</h3><p>左右脚底方向平均值。脚趾节点未识别时该图不会计算。</p></div>
        </div>
        <div class="chart-wrap"><canvas id="comparisonFootPitch" class="chart"></canvas></div>
      </article>
    </div>

    <div class="section-heading">
       <div><span class="eyebrow">参数表</span><h2>基准数据组与厚底靴数据组差异</h2></div>
    </div>
    <div class="table-wrap">
      <table class="comparison-table">
        <thead>
          <tr>
            <th>参数</th>
            <th>${escapeHtml(baselineTrial.name)}</th>
            <th>${escapeHtml(conditionTrial.name)}</th>
            <th>厚底靴数据组减基准数据组</th>
          </tr>
        </thead>
        <tbody>
          ${comparisonMetricRow("左右低位基准差", bs.floorGap, cs.floorGap, comparison.deltas.floorGap, "mm", "左右脚低位平面的一致程度")}
          ${comparisonMetricRow("支撑期脚高波动", bs.supportHeightVariability, cs.supportHeightVariability, comparison.deltas.supportHeightVariability, "mm", "脚部被判定为支撑时的垂直稳定性")}
          ${comparisonMetricRow("支撑期脚底平均倾角", bs.footPitchAbsoluteMean, cs.footPitchAbsoluteMean, comparison.deltas.footPitchAbsoluteMean, "°", "脚底方向相对于水平面的绝对倾角")}
          ${comparisonMetricRow("脚底俯仰波动", bs.footPitchVariability, cs.footPitchVariability, comparison.deltas.footPitchVariability, "°", "脚底方向在支撑期的稳定性")}
          ${comparisonMetricRow("骨盆—支撑脚距离波动", bs.pelvisSupportDistanceVariability, cs.pelvisSupportDistanceVariability, comparison.deltas.pelvisSupportDistanceVariability, "mm", "同一动作中的身体与支撑脚垂直关系")}
          ${comparisonMetricRow("大腿骨段平均长度", bs.thighLengthMean, cs.thighLengthMean, comparison.deltas.thighLength, "mm", "同一演员的刚性骨段长度应保持一致")}
          ${comparisonMetricRow("小腿骨段平均长度", bs.shankLengthMean, cs.shankLengthMean, comparison.deltas.shankLength, "mm", "同一演员的刚性骨段长度应保持一致")}
          ${comparisonMetricRow("脚段平均长度", bs.footLengthMean, cs.footLengthMean, comparison.deltas.footLength, "mm", `相对变化 ${formatSigned(comparison.relativeDeltas.footLength, 1)}%`)}
          ${comparisonMetricRow("异常速度率", bs.spikeRate, cs.spikeRate, comparison.deltas.spikeRate, "%", "脚部轨迹高速度跳变占比")}
          ${comparisonMetricRow("缺失率", bs.missingRate, cs.missingRate, comparison.deltas.missingRate, "%", "已映射字段中的非数值或缺失数据")}
          ${comparisonMetricRow("自动质量评分", bs.qualityScore, cs.qualityScore, comparison.deltas.qualityScore, "分", "平台自动质量检查结果")}
        </tbody>
      </table>
    </div>

    <div class="notice warning comparison-boundary">
      <p><strong>解释边界</strong></p>
      <p>穿厚底靴后真实足底高度、动作策略和下肢姿态本来就可能变化。只有在同一演员、同一动作、同一坐标基准和相同处理流程下，同时出现脚部整体抬升、左右基准失衡、支撑期抖动或脚底方向异常，才能形成“默认模板对厚底靴适配不足”的量化证据链。</p>
    </div>
  `;
}

function renderQuality(trial, metrics) {
  if (!trial || !metrics) return noDataState();
  const s = metrics.summary;
  const checks = [
    {
      name: "字段映射完整度",
      note: "时间、骨盆、左右脚和关节角字段",
      value: s.mappingCoverage,
      warn: s.mappingCoverage < 75,
    },
    {
      name: "数值数据完整度",
      note: "已映射字段中的非缺失数据比例",
      value: 100 - s.missingRate,
      warn: s.missingRate > 2,
    },
    {
      name: "异常速度控制",
      note: `高于 ${state.settings.spikeSpeed} mm/s 的脚部速度`,
      value: 100 - Math.min(100, s.spikeRate * 25),
      warn: s.spikeRate > 0.2,
    },
    {
      name: "左右地面基准接近度",
      note: `左右脚低位基准差 ${formatNumber(s.floorGap, 1)} mm`,
      value: 100 - Math.min(100, s.floorGap * 2),
      warn: s.floorGap > 15,
    },
  ];
  const issues = [];
  if (s.mappingCoverage < 75) issues.push(["字段不足", "部分核心坐标或关节角未映射，相关参数将显示为未计算。"]);
  if (s.missingRate > 2) issues.push(["缺失数据", `已映射字段缺失率为 ${formatNumber(s.missingRate, 2)}%，建议检查遮挡和轨迹补点。`]);
  if (s.spikeRate > 0.2) issues.push(["轨迹跳变", `检测到 ${formatNumber(s.spikeRate, 2)}% 的脚部速度异常点，建议回查标记交换或补点。`]);
  if (s.floorGap > 15) issues.push(["支撑面偏差", `左右脚低位基准相差 ${formatNumber(s.floorGap, 1)} mm，需要核对点位平面和坐标轴。`]);
  if (!issues.length) issues.push(["未发现明显阻断项", "当前自动检查未发现严重缺失或轨迹跳变，仍需结合视频和关键帧人工复核。"]);

  return `
    <section class="hero" style="min-height:190px">
      <div class="hero-copy">
        <span class="eyebrow">自动质量评分</span>
        <h2>${formatNumber(s.qualityScore, 0)} / 100</h2>
        <p>评分用于决定数据是否适合进入后续解释，不代表点位方案已经通过学术验证。正式研究应报告阈值、补点规则和人工复核过程。</p>
      </div>
      <div class="hero-status">
        <div class="status-line"><span>缺失率</span><strong>${formatNumber(s.missingRate, 2)}%</strong></div>
        <div class="status-line"><span>异常速度率</span><strong>${formatNumber(s.spikeRate, 2)}%</strong></div>
        <div class="status-line"><span>左右低位基准差</span><strong>${formatNumber(s.floorGap, 1)} mm</strong></div>
      </div>
    </section>

    <div class="section-heading">
      <div><span class="eyebrow">数据可信度</span><h2>进入分析前的四项检查</h2></div>
    </div>
    <section class="panel">
      ${checks
        .map(
          (check) => `
          <div class="quality-row">
            <div class="quality-name"><strong>${check.name}</strong><span>${check.note}</span></div>
            <div class="quality-bar"><div class="quality-fill ${check.warn ? "warn" : ""}" style="width:${clamp(check.value, 0, 100)}%"></div></div>
            <div class="quality-value">${formatNumber(check.value, 0)}%</div>
          </div>
        `,
        )
        .join("")}
    </section>

    <div class="section-heading">
        <div><span class="eyebrow">复核清单</span><h2>当前采集数据需要注意的问题</h2></div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>检查结果</th><th>建议处理</th></tr></thead>
        <tbody>
          ${issues.map(([title, detail]) => `<tr><td>${title}</td><td style="white-space:normal;line-height:1.6">${detail}</td></tr>`).join("")}
        </tbody>
      </table>
    </div>

    <div class="section-heading">
      <div><span class="eyebrow">人工复核</span><h2>正式研究建议保留的记录</h2></div>
    </div>
    <div class="grid-3">
      <article class="panel"><div class="panel-header"><div><h3>贴点与鞋具照片</h3><p>正面、侧面、后面和鞋底视角，标明真实足底、外部支撑面和踝关节。</p></div></div></article>
      <article class="panel"><div class="panel-header"><div><h3>同步视频与关键帧</h3><p>对照落脚、停顿、转身和大幅移动中的标记遮挡、交换与骨骼显示。</p></div></div></article>
      <article class="panel"><div class="panel-header"><div><h3>处理日志</h3><p>记录补点、滤波、删除区间、脚部配置版本和阈值调整，保证分析可复现。</p></div></div></article>
    </div>
  `;
}

function renderAnnotations(trial) {
  if (!trial) return noDataState();
  const annotations = state.annotations
    .filter((item) => item.trialId === trial.id)
    .sort((a, b) => a.time - b.time);
  return `
    <div class="grid-2">
      <section class="panel">
        <div class="panel-header">
          <div><h3>添加时间段评价</h3><p>将教师或演员的判断对应到具体秒数，便于与曲线和视频关键帧互证。</p></div>
        </div>
        <form id="annotationForm">
          <div class="field-grid">
            <div class="field">
              <label for="annotationTime">时间点 秒</label>
              <input id="annotationTime" name="time" type="number" min="0" step="0.01" value="0" required />
            </div>
            <div class="field">
              <label for="annotationSource">来源</label>
              <select id="annotationSource" name="source">
                <option>教师评价</option>
                <option>演员自述</option>
                <option>研究者观察</option>
                <option>视频复核</option>
              </select>
            </div>
            <div class="field">
              <label for="annotationTag">观察维度</label>
              <select id="annotationTag" name="tag">
                <option>台步执行</option>
                <option>脚下路线</option>
                <option>下肢支撑</option>
                <option>重心稳定</option>
                <option>胯部处理</option>
                <option>躯干稳定</option>
                <option>人物状态</option>
                <option>数据质量</option>
              </select>
            </div>
          </div>
          <div class="field" style="margin-top:14px">
            <label for="annotationText">评价内容</label>
            <textarea id="annotationText" name="text" placeholder="记录教师原话或经过核对的访谈摘要，并说明该判断对应的动作现象。" required></textarea>
          </div>
          <button class="button button-primary" type="submit" style="margin-top:12px">加入互证记录</button>
        </form>
      </section>
      <section class="panel">
        <div class="panel-header">
          <div><h3>定性材料使用原则</h3><p>避免把一句访谈意见直接写成普遍规律。</p></div>
        </div>
        <div class="notice jade">优先保留教师原话、演员感受、视频对应时间和研究者解释四个层次。正式结论应说明哪些判断获得了数据支持，哪些仍属于表演经验。</div>
        <div style="margin-top:18px">
          <div class="status-line" style="border-color:var(--line)"><span style="color:var(--ink-soft)">当前记录</span><strong style="color:var(--ink)">${annotations.length} 条</strong></div>
          <div class="status-line" style="border-color:var(--line)"><span style="color:var(--ink-soft)">教师评价</span><strong style="color:var(--ink)">${annotations.filter((item) => item.source === "教师评价").length} 条</strong></div>
          <div class="status-line" style="border-color:var(--line)"><span style="color:var(--ink-soft)">演员自述</span><strong style="color:var(--ink)">${annotations.filter((item) => item.source === "演员自述").length} 条</strong></div>
        </div>
      </section>
    </div>

    <div class="section-heading">
      <div><span class="eyebrow">时间轴记录</span><h2>当前采集数据的定性证据</h2></div>
      <button class="button button-quiet button-small" data-action="export-annotations">导出标注 CSV</button>
    </div>
    ${
      annotations.length
        ? `<div class="annotation-list">${annotations
            .map(
              (item) => `
                <article class="annotation-card">
                  <div class="annotation-meta">
                    <span>${formatNumber(item.time, 2)} 秒</span>
                    <span>${escapeHtml(item.source)}</span>
                    <span class="annotation-tag">${escapeHtml(item.tag)}</span>
                  </div>
                  <p>${escapeHtml(item.text)}</p>
                  <button class="annotation-delete" data-delete-annotation="${item.id}" aria-label="删除">×</button>
                </article>
              `,
            )
            .join("")}</div>`
        : `<div class="empty-state"><div class="empty-state-inner"><div class="empty-symbol">评</div><h2>尚无定性记录</h2><p>从教师评价、演员自述或同步视频中选择一个明确时间点，开始建立数据与表演判断之间的联系。</p></div></div>`
    }
  `;
}

function renderReport(trial, metrics) {
  if (!trial || !metrics) return noDataState();
  const s = metrics.summary;
  const trialAnnotations = state.annotations.filter((item) => item.trialId === trial.id);
  const strongest = trialAnnotations.slice(0, 3);
  return `
    <div class="section-heading no-print">
      <div><span class="eyebrow">可导出材料</span><h2>采集数据分析摘要预览</h2></div>
      <div class="toolbar">
        <button class="button button-quiet" data-action="print-report">打印或另存 PDF</button>
        <button class="button button-primary" data-action="download-json">导出 JSON</button>
      </div>
    </div>
    <article class="report-sheet">
      <h2>船底靴穿戴状态下旦角步法动作数据分析摘要</h2>
      <p class="report-subtitle">${escapeHtml(trial.name)} · 生成时间 ${new Date().toLocaleString("zh-CN")}</p>

      <section class="report-section">
        <h3>一、采集对象与材料</h3>
        <p>本段采集数据的对象为${escapeHtml(trial.metadata.performer)}，使用${escapeHtml(trial.metadata.footwear)}，剧目与角色记录为${escapeHtml(trial.metadata.play)}${escapeHtml(trial.metadata.role)}。动作段落为${escapeHtml(trial.metadata.passage)}。点位及脚部配置记录为${escapeHtml(trial.metadata.markerPlan)}。</p>
      </section>

      <section class="report-section">
        <h3>二、数据基础</h3>
        <div class="report-metrics">
          ${reportMetric("数据帧数", `${s.samples} 帧`)}
          ${reportMetric("数据时长", `${formatNumber(s.duration, 2)} 秒`)}
          ${reportMetric("质量评分", `${formatNumber(s.qualityScore, 0)} / 100`)}
          ${reportMetric("缺失率", `${formatNumber(s.missingRate, 2)}%`)}
          ${reportMetric("左右低位基准差", `${formatNumber(s.floorGap, 1)} mm`)}
          ${reportMetric("已映射字段", `${Object.values(trial.mapping).filter(Boolean).length} 个`)}
        </div>
        <p>质量评分为平台自动检查结果，依据字段完整度、缺失数据、脚部异常速度和左右低位基准差计算。该评分需要结合贴点照片、同步视频和关键帧人工复核。</p>
      </section>

      <section class="report-section">
        <h3>三、运动学描述</h3>
        <ul>
          <li>系统估计步数为 ${formatNumber(s.estimatedSteps, 0)} 步，步法节奏约为 ${formatNumber(s.cadence, 1)} 步/分。</li>
          <li>左脚和右脚的三维轨迹累计长度分别为 ${formatNumber(s.leftPath / 1000, 2)} m 和 ${formatNumber(s.rightPath / 1000, 2)} m。</li>
          <li>骨盆横向移动范围为 ${formatNumber(s.pelvisLateralRange, 1)} mm，垂直移动范围为 ${formatNumber(s.pelvisVerticalRange, 1)} mm。</li>
          <li>躯干倾角标准差为 ${formatNumber(s.trunkStability, 2)}°，该数值用于描述当前动作段落中的躯干波动。</li>
          <li>髋膝和膝踝角度相关系数分别为 ${formatNumber(s.hipKneeCoordination, 2)} 和 ${formatNumber(s.kneeAnkleCoordination, 2)}，仅用于描述关节角度同步变化程度。</li>
        </ul>
      </section>

      <section class="report-section">
        <h3>四、教师评价与演员自述</h3>
        ${
          strongest.length
            ? `<ul>${strongest.map((item) => `<li>${formatNumber(item.time, 2)} 秒，${escapeHtml(item.source)}关于“${escapeHtml(item.tag)}”的记录为：${escapeHtml(item.text)}</li>`).join("")}</ul>`
            : "<p>当前尚未添加与时间轴对应的教师评价或演员自述。运动学参数暂不进入表演意义判断。</p>"
        }
      </section>

      <section class="report-section">
        <h3>五、解释边界</h3>
        <p>本摘要呈现动作捕捉运动学结果。平台当前没有测力台、压力鞋垫或动力学模型数据，因此不直接报告地面反作用力、关节力矩或力学意义上的发力。关于用力感、支撑感、重心意识和人物状态的讨论，应由运动学数据、教师评价、演员自述与同步视频共同支持。</p>
      </section>
    </article>
  `;
}

function reportMetric(label, value) {
  return `<div class="report-metric"><span>${label}</span><strong>${value}</strong></div>`;
}

function mountComparisonFbxViewers(comparison) {
  if (!comparison || state.currentView !== "comparison") return;
  const { baselineTrial, conditionTrial } = comparison;
  const boneNameDiff = comparison.boneNameDiff || {};
  mountFbxViewer(
    document.querySelector("#fbxCompareBaseline"),
    runtimeFbxAssets.get(baselineTrial.id),
    {
      ...(baselineTrial.fbxInfo || {}),
      viewerLabel: "基准数据组",
      highlightBones: boneNameDiff.baselineOnly || [],
    },
  );
  mountFbxViewer(
    document.querySelector("#fbxCompareCondition"),
    runtimeFbxAssets.get(conditionTrial.id),
    {
      ...(conditionTrial.fbxInfo || {}),
      viewerLabel: "厚底靴数据组",
      highlightBones: boneNameDiff.conditionOnly || [],
    },
  );
}

function render() {
  destroyFbxViewer();
  updateTrialSelect();
  const trial = activeTrial();
  const metrics = computeMetrics(trial);
  const comparison = computeComparison();
  const renderers = {
    overview: () => renderOverview(trial, metrics),
    import: () => renderImport(trial),
    analysis: () => renderAnalysis(trial, metrics),
    comparison: () => renderComparison(comparison),
    quality: () => renderQuality(trial, metrics),
    annotations: () => renderAnnotations(trial),
    report: () => renderReport(trial, metrics),
  };
  viewRoot.innerHTML = renderers[state.currentView]();
  bindViewEvents();
  requestAnimationFrame(() => {
    renderCharts(metrics);
    renderComparisonCharts(comparison);
    mountComparisonFbxViewers(comparison);
    if (state.currentView === "import" && trial?.fbxInfo) {
      mountFbxViewer(
        document.querySelector("#fbxViewer"),
        runtimeFbxAssets.get(trial.id),
        trial.fbxInfo,
      );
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
  viewRoot.querySelectorAll('[data-action="load-demo"]').forEach((button) => {
    button.addEventListener("click", loadDemo);
  });
  viewRoot.querySelectorAll('[data-action="go-import"]').forEach((button) => {
    button.addEventListener("click", () => setView("import"));
  });
  viewRoot.querySelectorAll('[data-action="load-comparison-demo"]').forEach((button) => {
    button.addEventListener("click", loadComparisonDemo);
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
      render();
    });
  });

  viewRoot.querySelectorAll("[data-map-signal]").forEach((element) => {
    element.addEventListener("change", () => {
      const trial = activeTrial();
      if (!trial) return;
      trial.mapping[element.dataset.mapSignal] = element.value;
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
      }
      persist();
      updateTrialSelect();
    });
  });

  const applySettings = viewRoot.querySelector('[data-action="apply-analysis-settings"]');
  if (applySettings) {
    applySettings.addEventListener("click", () => {
      viewRoot.querySelectorAll("[data-setting-live]").forEach((element) => {
        state.settings[element.dataset.settingLive] = Number(element.value);
      });
      persist();
      render();
    });
  }

  const form = viewRoot.querySelector("#annotationForm");
  if (form) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(form);
      state.annotations.push({
        id: uid("annotation"),
        trialId: state.activeTrialId,
        time: Number(data.get("time")),
        source: data.get("source"),
        tag: data.get("tag"),
        text: String(data.get("text")).trim(),
      });
      persist();
      render();
    });
  }

  viewRoot.querySelectorAll("[data-delete-annotation]").forEach((button) => {
    button.addEventListener("click", () => {
      state.annotations = state.annotations.filter(
        (item) => item.id !== button.dataset.deleteAnnotation,
      );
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
}

function loadComparisonDemo() {
  document.body.dataset.lastAction = "loading-comparison-demo";
  const [baseline, condition] = createComparisonDemoPair();
  state.trials.push(baseline, condition);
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

async function handleFile(file) {
  document.body.classList.add("is-importing");
  const uploadZone = document.querySelector("#uploadZone");
  uploadZone?.setAttribute("aria-busy", "true");
  try {
    const extension = file.name.split(".").pop()?.toLowerCase();
    const isFbx = extension === "fbx";
    const parsed = isFbx ? await parseFbxFile(file) : parseCsv(await file.text());
    if (isFbx) {
      state.settings.fps = parsed.fps;
      state.settings.unit = parsed.recommendedUnit;
      state.settings.verticalAxis = parsed.recommendedVerticalAxis;
      if (parsed.rows.length > 5000) {
        parsed.fbxInfo.warnings.push(
          "当前页面会话保留完整数据；为避免浏览器存储超限，刷新页面后最多恢复前 5000 帧。请保留原始 FBX 文件。",
        );
      }
    }
    const trial = {
      id: uid("trial"),
      name: file.name.replace(/\.[^.]+$/, ""),
      source: file.name,
      sourceSettings: {
        fps: isFbx ? parsed.fps : state.settings.fps,
        unit: isFbx ? parsed.recommendedUnit : state.settings.unit,
        verticalAxis: isFbx ? parsed.recommendedVerticalAxis : state.settings.verticalAxis,
      },
      columns: parsed.columns,
      rows: parsed.rows,
      mapping: autoMap(parsed.columns),
      fbxInfo: parsed.fbxInfo || null,
      metadata: {
        performer: "待填写",
        footwear: inferFootwearFromFilename(file.name),
        play: "待填写",
        role: "待填写",
        passage: "待填写",
        markerPlan: isFbx ? "FBX 骨骼动画自动解析，点位与脚部配置待核对" : "待填写",
        captureDate: new Date().toISOString().slice(0, 10),
        notes: isFbx
          ? `FBX 动画片段：${parsed.fbxInfo.clipName}；自动识别帧率 ${parsed.fps} Hz。`
          : "",
      },
    };
    if (isFbx && parsed.asset) runtimeFbxAssets.set(trial.id, parsed.asset);
    state.trials.push(trial);
    if (trial.metadata.footwear === "薄底状态" && !state.comparison.baselineId) {
      state.comparison.baselineId = trial.id;
    }
    if (trial.metadata.footwear === "厚底靴" && !state.comparison.conditionId) {
      state.comparison.conditionId = trial.id;
    }
    ensureComparisonSelection();
    state.activeTrialId = trial.id;
    persist();
    setView("import");
    return trial;
  } catch (error) {
    window.alert(`导入失败：${error.message}`);
  } finally {
    document.body.classList.remove("is-importing");
    uploadZone?.removeAttribute("aria-busy");
    fileInput.value = "";
  }
}

function downloadComparisonSummary() {
  const comparison = computeComparison();
  if (!comparison) return;
  const { baselineTrial, conditionTrial, baseline, condition, deltas } = comparison;
  const text = [
    "厚底靴动作捕捉数据对照摘要",
    "",
    `基准数据组：${baselineTrial.name}`,
    `基准数据组鞋具：${baselineTrial.metadata.footwear}`,
    `厚底靴数据组：${conditionTrial.name}`,
    `厚底靴数据组鞋具：${conditionTrial.metadata.footwear}`,
    "",
    `对照条件：${comparison.comparable ? "已确认" : "尚未完整确认"}`,
    `自动判断：${comparison.evidenceLevel}`,
    `触发偏差线索：${comparison.flaggedCount} 项`,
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
    `质量评分变化：${formatSigned(deltas.qualityScore, 1)} 分`,
    "",
    "解释边界",
    "该比较用于发现默认脚部模板在厚底靴条件下的系统性偏差线索。结论需要同一演员、同一动作、同一坐标基准、相同点位和处理流程，并结合同步视频、贴点照片与 Vicon 工程复核。",
    "",
    `基准数据组质量评分：${formatNumber(baseline.summary.qualityScore, 1)} 分`,
    `厚底靴数据组质量评分：${formatNumber(condition.summary.qualityScore, 1)} 分`,
  ].join("\r\n");
  downloadBlob(
    text,
    `${baselineTrial.name}_与_${conditionTrial.name}_比较摘要.txt`,
    "text/plain;charset=utf-8",
  );
}

async function saveComparisonArchive() {
  const payload = comparisonArchivePayload();
  if (!payload) return;
  const filename = `${safeFilename(payload.trials.baseline.name)}_与_${safeFilename(payload.trials.condition.name)}_对照档案.json`;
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
    document.body.dataset.savedArchivePath = result.path || "";
    document.body.dataset.savedArchiveFilename = result.filename || filename;
  } catch (error) {
    console.warn("本地服务未启用档案写入接口，改为浏览器下载：", error);
    downloadBlob(serialized, filename, "application/json;charset=utf-8");
    document.body.dataset.savedArchiveFilename = filename;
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
    ["采集数据", "时间秒", "来源", "观察维度", "评价内容"].map(csvEscape).join(","),
    ...rows.map((item) =>
      [trial.name, item.time, item.source, item.tag, item.text].map(csvEscape).join(","),
    ),
  ].join("\r\n");
  downloadBlob(csv, `${trial.name}_定性互证记录.csv`, "text/csv;charset=utf-8");
}

function reportPayload() {
  const trial = activeTrial();
  const metrics = computeMetrics(trial);
  if (!trial || !metrics) return null;
  return {
    generatedAt: new Date().toISOString(),
    researchBoundary:
      "当前平台处理运动学数据。用力感、支撑感和重心意识需要结合教师评价、演员自述和同步视频解释。",
    trial: {
      name: trial.name,
      source: trial.source,
      metadata: trial.metadata,
      mapping: trial.mapping,
      fbxInfo: trial.fbxInfo || null,
    },
    settings: state.settings,
    metrics: metrics.summary,
    annotations: state.annotations.filter((item) => item.trialId === trial.id),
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
    "船底靴穿戴状态下旦角步法动作数据分析摘要",
    "",
    `采集数据：${payload.trial.name}`,
    `采集对象：${payload.trial.metadata.performer}`,
    `剧目与角色：${payload.trial.metadata.play} ${payload.trial.metadata.role}`,
    `动作段落：${payload.trial.metadata.passage}`,
    `点位与脚部配置：${payload.trial.metadata.markerPlan}`,
    "",
    "数据基础",
    `数据帧数：${m.samples}`,
    `数据时长：${formatNumber(m.duration, 2)} 秒`,
    `数据质量评分：${formatNumber(m.qualityScore, 0)} / 100`,
    `缺失率：${formatNumber(m.missingRate, 2)}%`,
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

function downloadBlob(content, filename, type) {
  const blob = new Blob(["\uFEFF", content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function persist() {
  try {
    const lightweightTrials = state.trials.map((trial) => {
      if (trial.rows.length > 5000) return { ...trial, rows: trial.rows.slice(0, 5000) };
      return trial;
    });
    localStorage.setItem(
      "jingju-motion-analysis-state",
      JSON.stringify({
        trials: lightweightTrials,
        activeTrialId: state.activeTrialId,
        settings: state.settings,
        annotations: state.annotations,
        comparison: state.comparison,
      }),
    );
  } catch (error) {
    console.warn("无法保存到浏览器本地存储：", error);
  }
}

function restore() {
  try {
    const raw = localStorage.getItem("jingju-motion-analysis-state");
    if (!raw) return;
    const saved = JSON.parse(raw);
    state.trials = Array.isArray(saved.trials) ? saved.trials : [];
    state.activeTrialId = saved.activeTrialId || state.trials[0]?.id || "";
    state.settings = { ...state.settings, ...(saved.settings || {}) };
    state.annotations = Array.isArray(saved.annotations) ? saved.annotations : [];
    state.comparison = {
      ...state.comparison,
      ...(saved.comparison || {}),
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
  state.activeTrialId = trialSelect.value;
  const trial = activeTrial();
  if (trial?.sourceSettings) {
    state.settings.fps = trial.sourceSettings.fps;
    state.settings.unit = trial.sourceSettings.unit;
    state.settings.verticalAxis = trial.sourceSettings.verticalAxis;
  }
  persist();
  render();
});

fileInput.addEventListener("change", () => {
  if (fileInput.files[0]) handleFile(fileInput.files[0]);
});

window.motionApp = {
  loadDemo,
  loadComparisonDemo,
  importFile: handleFile,
  setComparison(baselineId, conditionId, options = {}) {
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
  downloadReportText,
};

document.querySelector("#importFileButton")?.addEventListener("click", () => {
  setView("import");
  fileInput.click();
});

window.addEventListener("resize", () => {
  const metrics = computeMetrics(activeTrial());
  const comparison = computeComparison();
  requestAnimationFrame(() => {
    renderCharts(metrics);
    renderComparisonCharts(comparison);
  });
});

restore();
render();
