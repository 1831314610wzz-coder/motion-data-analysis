import * as THREE from "three";
import { FBXLoader } from "./vendor/loaders/FBXLoader.js";

const MAX_FRAMES = 60000;

const BONE_CANDIDATES = {
  pelvis: ["hips", "pelvis", "hip", "sacrum", "roothips", "hipcenter"],
  chest: ["spine2", "spine3", "chest", "upperchest", "thorax", "spine1", "spine"],
  leftHip: ["leftupleg", "leftthigh", "lthigh", "lfemur", "hipl", "lefthip"],
  leftKnee: ["leftleg", "leftlowerleg", "leftshin", "lshin", "ltibia", "kneel", "leftknee"],
  leftFoot: ["leftfoot", "lfoot", "leftankle", "lankle", "anklel"],
  leftToe: ["lefttoebase", "lefttoe", "ltoe", "toel", "leftforefoot"],
  rightHip: ["rightupleg", "rightthigh", "rthigh", "rfemur", "hipr", "righthip"],
  rightKnee: ["rightleg", "rightlowerleg", "rightshin", "rshin", "rtibia", "kneer", "rightknee"],
  rightFoot: ["rightfoot", "rfoot", "rightankle", "rankle", "ankler"],
  rightToe: ["righttoebase", "righttoe", "rtoe", "toer", "rightforefoot"],
};

function normalizeName(name) {
  return String(name || "")
    .split(":")
    .pop()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function scoreName(name, candidates) {
  const normalized = normalizeName(name);
  let best = 0;
  candidates.forEach((candidate) => {
    const target = normalizeName(candidate);
    if (normalized === target) best = Math.max(best, 100);
    else if (normalized.endsWith(target)) best = Math.max(best, 85);
    else if (normalized.startsWith(target)) best = Math.max(best, 75);
    else if (normalized.includes(target)) best = Math.max(best, 55);
  });
  return best;
}

function findNode(nodes, candidates) {
  return nodes
    .map((node) => ({ node, score: scoreName(node.name, candidates) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.node.name.length - b.node.name.length)[0]?.node;
}

function inferFps(clip) {
  const deltas = [];
  clip.tracks.forEach((track) => {
    const times = track.times || [];
    const limit = Math.min(times.length, 500);
    for (let index = 1; index < limit; index += 1) {
      const delta = times[index] - times[index - 1];
      if (delta > 0.0001 && Number.isFinite(delta)) deltas.push(delta);
    }
  });
  if (!deltas.length) return 100;
  deltas.sort((a, b) => a - b);
  const median = deltas[Math.floor(deltas.length / 2)];
  return Math.min(1000, Math.max(1, Math.round(1 / median)));
}

function inferUnit(root, nodes) {
  const factor = Number(root.userData?.unitScaleFactor);
  if (Number.isFinite(factor)) {
    if (factor <= 0.2) return { unit: "mm", unitScaleFactor: factor };
    if (factor < 10) return { unit: "cm", unitScaleFactor: factor };
    if (factor >= 50) return { unit: "m", unitScaleFactor: factor };
  }

  root.updateMatrixWorld(true);
  const values = nodes.map((node) => node.getWorldPosition(new THREE.Vector3()).y);
  const span = Math.max(...values) - Math.min(...values);
  if (span > 500) return { unit: "mm", unitScaleFactor: null };
  if (span > 5) return { unit: "cm", unitScaleFactor: null };
  return { unit: "m", unitScaleFactor: null };
}

function worldPosition(node, target) {
  if (!node) {
    target.set(NaN, NaN, NaN);
    return target;
  }
  return node.getWorldPosition(target);
}

function angleBetween(first, second) {
  if (![first.x, first.y, first.z, second.x, second.y, second.z].every(Number.isFinite)) {
    return NaN;
  }
  if (first.lengthSq() === 0 || second.lengthSq() === 0) return NaN;
  return THREE.MathUtils.radToDeg(first.angleTo(second));
}

function jointAngles(points) {
  const trunk = points.chest.clone().sub(points.pelvis);
  const leftThigh = points.leftKnee.clone().sub(points.leftHip);
  const rightThigh = points.rightKnee.clone().sub(points.rightHip);
  const leftKneeToHip = points.leftHip.clone().sub(points.leftKnee);
  const leftKneeToAnkle = points.leftFoot.clone().sub(points.leftKnee);
  const rightKneeToHip = points.rightHip.clone().sub(points.rightKnee);
  const rightKneeToAnkle = points.rightFoot.clone().sub(points.rightKnee);
  const leftAnkleToKnee = points.leftKnee.clone().sub(points.leftFoot);
  const leftAnkleToToe = points.leftToe.clone().sub(points.leftFoot);
  const rightAnkleToKnee = points.rightKnee.clone().sub(points.rightFoot);
  const rightAnkleToToe = points.rightToe.clone().sub(points.rightFoot);

  const hipAngle = (thigh) => {
    const value = angleBetween(thigh, trunk);
    return Number.isFinite(value) ? 180 - value : NaN;
  };
  const kneeAngle = (toHip, toAnkle) => {
    const value = angleBetween(toHip, toAnkle);
    return Number.isFinite(value) ? 180 - value : NaN;
  };
  const ankleAngle = (toKnee, toToe) => {
    const value = angleBetween(toKnee, toToe);
    return Number.isFinite(value) ? 90 - value : NaN;
  };

  return {
    trunkTilt: angleBetween(trunk, new THREE.Vector3(0, 1, 0)),
    leftHip: hipAngle(leftThigh),
    rightHip: hipAngle(rightThigh),
    leftKnee: kneeAngle(leftKneeToHip, leftKneeToAnkle),
    rightKnee: kneeAngle(rightKneeToHip, rightKneeToAnkle),
    leftAnkle: ankleAngle(leftAnkleToKnee, leftAnkleToToe),
    rightAnkle: ankleAngle(rightAnkleToKnee, rightAnkleToToe),
  };
}

function footPitch(foot, toe) {
  if (![foot.x, foot.y, foot.z, toe.x, toe.y, toe.z].every(Number.isFinite)) return NaN;
  const vector = toe.clone().sub(foot);
  const horizontal = Math.hypot(vector.x, vector.z);
  return THREE.MathUtils.radToDeg(Math.atan2(vector.y, horizontal));
}

function vectorColumns(row, prefix, vector) {
  row[`${prefix}_X`] = vector.x;
  row[`${prefix}_Y`] = vector.y;
  row[`${prefix}_Z`] = vector.z;
}

function segmentLength(first, second) {
  if (![first.x, first.y, first.z, second.x, second.y, second.z].every(Number.isFinite)) {
    return NaN;
  }
  return first.distanceTo(second);
}

function firstFrameLowestBonePoint(nodes, axis = "y") {
  const point = new THREE.Vector3();
  let minValue = Infinity;
  let minNodeName = "";
  nodes.forEach((node) => {
    if (!node?.isBone) return;
    node.getWorldPosition(point);
    const value = point[axis];
    if (Number.isFinite(value) && value < minValue) {
      minValue = value;
      minNodeName = node.name || "";
    }
  });
  return {
    value: Number.isFinite(minValue) ? minValue : NaN,
    nodeName: minNodeName,
  };
}

export async function parseFbxFile(file, options = {}) {
  const buffer = await file.arrayBuffer();
  const loader = new FBXLoader();
  let root;
  try {
    root = loader.parse(buffer, "");
  } catch (error) {
    throw new Error(`FBX 文件无法解析。请确认导出时包含骨骼动画。${error.message || ""}`);
  }

  const clip = root.animations?.[0];
  if (!clip) {
    throw new Error("FBX 中没有发现动画片段。请从 Vicon/Shogun 导出包含 Skeleton Animation 的 FBX。");
  }

  const nodes = [];
  root.traverse((node) => {
    if (node.name) nodes.push(node);
  });
  const boneNodes = nodes.filter((node) => node.isBone);
  const boneCount = boneNodes.length;
  if (!nodes.length) throw new Error("FBX 中没有可识别的骨骼或命名节点。");

  const bones = Object.fromEntries(
    Object.entries(BONE_CANDIDATES).map(([key, candidates]) => [key, findNode(nodes, candidates)]),
  );
  const criticalMissing = ["pelvis", "leftFoot", "rightFoot"].filter((key) => !bones[key]);
  if (criticalMissing.length) {
    const labels = { pelvis: "骨盆", leftFoot: "左脚", rightFoot: "右脚" };
    throw new Error(
      `未能自动识别${criticalMissing.map((key) => labels[key]).join("、")}骨骼。当前版本支持 Vicon 常见 Hips / LeftFoot / RightFoot 命名。`,
    );
  }

  const fps = inferFps(clip);
  const duration = Math.max(0, clip.duration);
  const requestedFrames = Math.floor(duration * fps) + 1;
  if (requestedFrames > MAX_FRAMES) {
    throw new Error(
      `FBX 动画约有 ${requestedFrames.toLocaleString()} 帧，超过当前单次导入上限 ${MAX_FRAMES.toLocaleString()} 帧。请在 Vicon 中裁切动作段落后再导出。`,
    );
  }

  const unitInfo = inferUnit(root, nodes);
  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 0);
  action.clampWhenFinished = true;
  action.play();

  const points = Object.fromEntries(
    Object.keys(BONE_CANDIDATES).map((key) => [key, new THREE.Vector3()]),
  );
  const rows = [];
  let firstFrameLowestPoint = { value: NaN, nodeName: "" };
  for (let frame = 0; frame < requestedFrames; frame += 1) {
    if(frame % 500 === 0){options.onProgress?.({processed:frame,total:requestedFrames});await new Promise(resolve=>setTimeout(resolve,0));}
    const time = Math.min(duration, frame / fps);
    mixer.setTime(time);
    root.updateMatrixWorld(true);
    if (frame === 0) firstFrameLowestPoint = firstFrameLowestBonePoint(boneNodes, "y");
    Object.entries(bones).forEach(([key, node]) => worldPosition(node, points[key]));
    const angles = jointAngles(points);
    const row = { Frame: frame + 1, Time: time };
    vectorColumns(row, "Pelvis", points.pelvis);
    vectorColumns(row, "LFoot", points.leftFoot);
    vectorColumns(row, "RFoot", points.rightFoot);
    row.Trunk_Tilt = angles.trunkTilt;
    row.LHip_Angle = angles.leftHip;
    row.RHip_Angle = angles.rightHip;
    row.LKnee_Angle = angles.leftKnee;
    row.RKnee_Angle = angles.rightKnee;
    row.LAnkle_Angle = angles.leftAnkle;
    row.RAnkle_Angle = angles.rightAnkle;
    row.LFoot_Pitch = footPitch(points.leftFoot, points.leftToe);
    row.RFoot_Pitch = footPitch(points.rightFoot, points.rightToe);
    row.LThigh_Length = segmentLength(points.leftHip, points.leftKnee);
    row.RThigh_Length = segmentLength(points.rightHip, points.rightKnee);
    row.LShank_Length = segmentLength(points.leftKnee, points.leftFoot);
    row.RShank_Length = segmentLength(points.rightKnee, points.rightFoot);
    row.LFoot_Length = segmentLength(points.leftFoot, points.leftToe);
    row.RFoot_Length = segmentLength(points.rightFoot, points.rightToe);
    rows.push(row);
  }
  mixer.stopAllAction();
  options.onProgress?.({processed:requestedFrames,total:requestedFrames});
  mixer.uncacheRoot(root);

  const warnings = [];
  if (!bones.chest) warnings.push("未识别胸廓或脊柱节点，躯干倾角将无法计算。");
  if (!bones.leftHip || !bones.leftKnee || !bones.rightHip || !bones.rightKnee) {
    warnings.push("部分髋或膝节点未识别，对应下肢关节角将无法计算。");
  }
  if (!bones.leftToe || !bones.rightToe) {
    warnings.push("脚趾节点未完整识别，踝关节角将无法计算。");
  }
  if (!boneCount) warnings.push("文件中未发现 Bone 类型节点，当前结果来自同名动画节点，请重点核对。");

  return {
    columns: Object.keys(rows[0]),
    rows,
    fps,
    recommendedUnit: unitInfo.unit,
    recommendedVerticalAxis: "Y",
    asset: { root, clip },
    fbxInfo: {
      format: "FBX",
      clipName: clip.name || "未命名动画",
      duration,
      fps,
      frameCount: rows.length,
      boneCount,
      boneNames: boneNodes.map((node) => node.name),
      nodeCount: nodes.length,
      unitScaleFactor: unitInfo.unitScaleFactor,
      firstFrameLowestPointRaw: firstFrameLowestPoint.value,
      firstFrameLowestPointNodeName: firstFrameLowestPoint.nodeName,
      recognizedBones: Object.fromEntries(
        Object.entries(bones).map(([key, node]) => [key, node?.name || "未识别"]),
      ),
      warnings,
    },
  };
}
