import * as THREE from "three";
import { OrbitControls } from "./vendor/controls/OrbitControls.js";
import { GLTFLoader } from "./vendor/loaders/GLTFLoader.js";
import { clone as cloneSkeleton } from './vendor/utils/SkeletonUtils.js';

const activeViewers = new Set();
const STANDARD_HUMAN_MODEL_URL = "./models/standard-xbot.glb";
const STANDARD_HUMAN_SOURCE_HEAD_FACE_SIGN = -1;
const STANDARD_HUMAN_TARGET_HEAD_FACE_SIGN = -1;
const STANDARD_HUMAN_SOURCE_BODY_FACE_SIGN = -1;
const STANDARD_HUMAN_TARGET_BODY_FACE_SIGN = -1;
const STANDARD_HUMAN_ANCHOR_BLEND = 0.62;
const STANDARD_HUMAN_FOOT_ALIGNMENT_BLEND = 0.34;
const STANDARD_HUMAN_ALIGNMENT_ANCHORS = [
  { key: "hips", weight: 0.58 },
  { key: "neck", weight: 0.18 },
  { key: "leftFoot", weight: 0.12 },
  { key: "rightFoot", weight: 0.12 },
];
const STANDARD_HUMAN_FOOT_ALIGNMENT_KEYS = ["leftFoot", "rightFoot", "leftToeBase", "rightToeBase"];
const STANDARD_HUMAN_SOURCE_ROTATION_BLEND_BY_KEY = {
  spine: 0.14,
  spine1: 0.16,
  spine2: 0.18,
  leftArm: 0.18,
  rightArm: 0.18,
  leftForeArm: 0.22,
  rightForeArm: 0.22,
  leftHand: 0.34,
  rightHand: 0.34,
  leftUpLeg: 0.12,
  rightUpLeg: 0.12,
  leftLeg: 0.16,
  rightLeg: 0.16,
  leftFoot: 0.58,
  rightFoot: 0.58,
  leftToeBase: 0.48,
  rightToeBase: 0.48,
};

const SKELETON_COLORS = {
  center: new THREE.Color(0xffd166),
  left: new THREE.Color(0x48c9ff),
  right: new THREE.Color(0xff6b5f),
};
const HIGHLIGHT_COLOR = new THREE.Color(0xfff45f);
const Y_AXIS = new THREE.Vector3(0, 1, 0);

function formatTime(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const remainder = (value % 60).toFixed(2).padStart(5, "0");
  return `${minutes}:${remainder}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function boundsFromBones(root) {
  const points = [];
  root.traverse((node) => {
    if (node.isBone) points.push(node.getWorldPosition(new THREE.Vector3()));
  });
  return points.length ? new THREE.Box3().setFromPoints(points) : new THREE.Box3();
}

function lowestBoneWorldY(root) {
  const point = new THREE.Vector3();
  let minimum = Infinity;
  root.updateMatrixWorld(true);
  root.traverse((node) => {
    if (!node.isBone) return;
    node.getWorldPosition(point);
    if (Number.isFinite(point.y) && point.y < minimum) minimum = point.y;
  });
  return Number.isFinite(minimum) ? minimum : NaN;
}

function getObjectBounds(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return boundsFromBones(root);
  const size = box.getSize(new THREE.Vector3());
  if (Math.max(size.x, size.y, size.z) < 1e-6) return boundsFromBones(root);
  return box;
}

function fitCamera(camera, controls, root) {
  const box = getObjectBounds(root);
  const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
  const size = box.isEmpty()
    ? new THREE.Vector3(1, 1, 1)
    : box.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.y, size.z, 0.01);
  const distance = span * 1.65;

  camera.near = Math.max(span / 1000, 0.001);
  camera.far = Math.max(span * 100, 1000);
  camera.position.set(
    center.x + distance * 0.75,
    center.y + distance * 0.45,
    center.z + distance,
  );
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.minDistance = span * 0.08;
  controls.maxDistance = span * 20;
  controls.update();

  return { box, center, span };
}

function setMeshVisibility(root, visible) {
  root.traverse((node) => {
    if (node.isMesh || node.isSkinnedMesh) node.visible = visible;
  });
}

function boneSide(name) {
  const normalized = String(name || "")
    .split(":")
    .pop()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (normalized.includes("left") || /^(l|lf|lhs)(arm|hand|leg|foot|toe|hip|knee|ankle|shoulder|clavicle|thigh|shin)/.test(normalized)) {
    return "left";
  }
  if (normalized.includes("right") || /^(r|rf|rhs)(arm|hand|leg|foot|toe|hip|knee|ankle|shoulder|clavicle|thigh|shin)/.test(normalized)) {
    return "right";
  }
  return "center";
}

function createColoredSkeleton(root, span, highlightBoneNames = [], includedBones = null) {
  const highlightKeys = new Set(highlightBoneNames.map(normalizedBoneName).filter(Boolean));
  const bones = [];
  root.traverse((node) => {
    if (node.isBone && (!includedBones || includedBones.has(node))) bones.push(node);
  });
  const segments = bones
    .filter((bone) => bone.parent?.isBone && (!includedBones || includedBones.has(bone.parent)))
    .map((bone) => ({
      parent: bone.parent,
      child: bone,
      side: boneSide(bone.name),
      highlighted:
        highlightKeys.has(normalizedBoneName(bone.name)) ||
        highlightKeys.has(normalizedBoneName(bone.parent.name)),
    }));

  const linePositions = new Float32Array(segments.length * 6);
  const lineColors = new Float32Array(segments.length * 6);
  segments.forEach((segment, index) => {
    const color = segment.highlighted ? HIGHLIGHT_COLOR : SKELETON_COLORS[segment.side];
    color.toArray(lineColors, index * 6);
    color.toArray(lineColors, index * 6 + 3);
  });
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute(
    "position",
    new THREE.BufferAttribute(linePositions, 3).setUsage(THREE.DynamicDrawUsage),
  );
  lineGeometry.setAttribute("color", new THREE.BufferAttribute(lineColors, 3));
  const lineMaterial = new THREE.LineBasicMaterial({
    vertexColors: true,
    depthTest: false,
    transparent: true,
    opacity: 1,
  });
  const lines = new THREE.LineSegments(lineGeometry, lineMaterial);
  lines.frustumCulled = false;
  lines.renderOrder = 8;

  const pointPositions = new Float32Array(bones.length * 3);
  const pointColors = new Float32Array(bones.length * 3);
  bones.forEach((bone, index) => {
    const color = highlightKeys.has(normalizedBoneName(bone.name))
      ? HIGHLIGHT_COLOR
      : SKELETON_COLORS[boneSide(bone.name)];
    color.toArray(pointColors, index * 3);
  });
  const pointGeometry = new THREE.BufferGeometry();
  pointGeometry.setAttribute(
    "position",
    new THREE.BufferAttribute(pointPositions, 3).setUsage(THREE.DynamicDrawUsage),
  );
  pointGeometry.setAttribute("color", new THREE.BufferAttribute(pointColors, 3));
  const pointMaterial = new THREE.PointsMaterial({
    size: Math.max(span * 0.012, 0.006),
    sizeAttenuation: true,
    vertexColors: true,
    depthTest: false,
    transparent: true,
    opacity: 0.95,
  });
  const points = new THREE.Points(pointGeometry, pointMaterial);
  points.frustumCulled = false;
  points.renderOrder = 9;

  const group = new THREE.Group();
  group.add(lines, points);

  const parentPosition = new THREE.Vector3();
  const childPosition = new THREE.Vector3();
  function update() {
    root.updateMatrixWorld(true);
    segments.forEach((segment, index) => {
      segment.parent.getWorldPosition(parentPosition);
      segment.child.getWorldPosition(childPosition);
      parentPosition.toArray(linePositions, index * 6);
      childPosition.toArray(linePositions, index * 6 + 3);
    });
    bones.forEach((bone, index) => {
      bone.getWorldPosition(childPosition);
      childPosition.toArray(pointPositions, index * 3);
    });
    lineGeometry.attributes.position.needsUpdate = true;
    pointGeometry.attributes.position.needsUpdate = true;
  }

  update();
  return {
    group,
    update,
    dispose() {
      lineGeometry.dispose();
      lineMaterial.dispose();
      pointGeometry.dispose();
      pointMaterial.dispose();
    },
  };
}

function normalizedBoneName(name) {
  return String(name || "")
    .split(":")
    .pop()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

const HUMAN_BONE_PATTERNS = {
  hips: ["hips", "pelvis"],
  spine: ["spine"],
  spine1: ["spine1"],
  spine2: ["spine3", "spine2", "upperchest", "chest", "thorax"],
  neck: ["neck1", "neck"],
  head: ["head"],
  headEnd: ["headtopend", "headend"],
  leftEye: ["lefteye", "eyeleft"],
  rightEye: ["righteye", "eyeright"],
  leftShoulder: ["leftshoulder", "lshoulder"],
  leftArm: ["leftarm", "larm"],
  leftForeArm: ["leftforearm", "leftlowerarm", "lforearm"],
  leftHand: ["lefthand", "leftwrist", "lhand"],
  rightShoulder: ["rightshoulder", "rshoulder"],
  rightArm: ["rightarm", "rarm"],
  rightForeArm: ["rightforearm", "rightlowerarm", "rforearm"],
  rightHand: ["righthand", "rightwrist", "rhand"],
  leftUpLeg: ["leftupleg", "leftthigh", "lefthip", "lthigh"],
  leftLeg: ["leftleg", "leftlowerleg", "leftshin", "leftknee", "lshin"],
  leftFoot: ["leftfoot", "leftankle", "lfoot", "lankle"],
  leftToeBase: ["lefttoebase", "lefttoe", "ltoe"],
  rightUpLeg: ["rightupleg", "rightthigh", "righthip", "rthigh"],
  rightLeg: ["rightleg", "rightlowerleg", "rightshin", "rightknee", "rshin"],
  rightFoot: ["rightfoot", "rightankle", "rfoot", "rankle"],
  rightToeBase: ["righttoebase", "righttoe", "rtoe"],
};

const STANDARD_HUMAN_BONE_KEYS = [
  "hips",
  "spine",
  "spine1",
  "spine2",
  "neck",
  "head",
  "leftShoulder",
  "leftArm",
  "leftForeArm",
  "leftHand",
  "rightShoulder",
  "rightArm",
  "rightForeArm",
  "rightHand",
  "leftUpLeg",
  "leftLeg",
  "leftFoot",
  "leftToeBase",
  "rightUpLeg",
  "rightLeg",
  "rightFoot",
  "rightToeBase",
];

const STANDARD_HUMAN_PRIMARY_CHILD_KEY = {
  hips: "spine",
  spine: "spine1",
  spine1: "spine2",
  spine2: "neck",
  leftShoulder: "leftArm",
  leftArm: "leftForeArm",
  leftForeArm: "leftHand",
  leftUpLeg: "leftLeg",
  leftLeg: "leftFoot",
  leftFoot: "leftToeBase",
  rightShoulder: "rightArm",
  rightArm: "rightForeArm",
  rightForeArm: "rightHand",
  rightUpLeg: "rightLeg",
  rightLeg: "rightFoot",
  rightFoot: "rightToeBase",
};
const STANDARD_HUMAN_KEEP_REST_LOCAL_ROTATION_KEYS = new Set(["neck"]);

function boneEntries(root) {
  const entries = [];
  root.traverse((node) => {
    if (node.isBone) entries.push({ bone: node, key: normalizedBoneName(node.name) });
  });
  return entries;
}

function findBoneByPatterns(entries, patterns = []) {
  return entries
    .map(({ bone, key }) => {
      const score = patterns.reduce((best, pattern, index) => {
        const normalized = normalizedBoneName(pattern);
        if (!normalized) return best;
        const priority = (patterns.length - index) * 5;
        if (key === normalized) return Math.max(best, 1000 + priority);
        if (key.endsWith(normalized)) return Math.max(best, 800 + priority + normalized.length);
        if (key.startsWith(normalized)) return Math.max(best, 650 + priority + normalized.length);
        if (key.includes(normalized)) return Math.max(best, 450 + priority + normalized.length);
        return best;
      }, 0);
      return { bone, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.bone.name.length - b.bone.name.length)[0]?.bone || null;
}

function createHumanBoneRefs(root) {
  const entries = boneEntries(root);
  return Object.fromEntries(
    Object.entries(HUMAN_BONE_PATTERNS).map(([key, patterns]) => [key, findBoneByPatterns(entries, patterns)]),
  );
}

function estimateSourceHumanHeight(refs, fallbackSpan) {
  const temp = new THREE.Vector3();
  const values = [];
  [
    refs.headEnd,
    refs.head,
    refs.neck,
    refs.hips,
    refs.leftFoot,
    refs.rightFoot,
    refs.leftToeBase,
    refs.rightToeBase,
  ].forEach((bone) => {
    if (!bone) return;
    bone.getWorldPosition(temp);
    if (Number.isFinite(temp.y)) values.push(temp.y);
  });
  if (values.length >= 2) {
    const height = Math.max(...values) - Math.min(...values);
    if (Number.isFinite(height) && height > fallbackSpan * 0.25) return height;
  }
  return Math.max(fallbackSpan * 0.86, fallbackSpan);
}

function cloneDisplayMaterial(material) {
  const next = material?.clone ? material.clone() : new THREE.MeshStandardMaterial();
  if (next.color) next.color.setHex(0xd8c9b5);
  next.transparent = true;
  next.opacity = 0.78;
  next.roughness = 0.86;
  next.metalness = 0;
  next.depthWrite = true;
  return next;
}

function disposeObjectTree(root) {
  root.traverse((node) => {
    if (node.geometry?.dispose) node.geometry.dispose();
    if (Array.isArray(node.material)) {
      node.material.forEach((material) => material?.dispose?.());
    } else {
      node.material?.dispose?.();
    }
  });
}

function objectDepth(object) {
  let depth = 0;
  let parent = object.parent;
  while (parent) {
    depth += 1;
    parent = parent.parent;
  }
  return depth;
}

function restPairDistance(restMap, firstKey, secondKey) {
  const first = restMap.get(firstKey);
  const second = restMap.get(secondKey);
  if (!first || !second) return NaN;
  return first.worldPosition.distanceTo(second.worldPosition);
}

function collectRestPoseData(refs) {
  const rest = new Map();
  Object.entries(refs).forEach(([key, bone]) => {
    if (!bone) return;
    const worldQuaternion = bone.getWorldQuaternion(new THREE.Quaternion());
    rest.set(key, {
      localPosition: bone.position.clone(),
      localQuaternion: bone.quaternion.clone(),
      worldPosition: bone.getWorldPosition(new THREE.Vector3()),
      worldQuaternion,
      inverseWorldQuaternion: worldQuaternion.clone().invert(),
    });
  });
  return rest;
}

function restDirection(restMap, firstKey, secondKey) {
  const first = restMap.get(firstKey)?.worldPosition;
  const second = restMap.get(secondKey)?.worldPosition;
  if (!first || !second) return null;
  const direction = second.clone().sub(first);
  return direction.lengthSq() > 1e-8 ? direction.normalize() : null;
}

function firstAvailableRestDirection(restMap, pairs) {
  for (const [firstKey, secondKey] of pairs) {
    const direction = restDirection(restMap, firstKey, secondKey);
    if (direction) return direction;
  }
  return null;
}

function averageDirections(directions) {
  const valid = directions.filter(Boolean);
  if (!valid.length) return null;
  const reference = valid[0].clone().normalize();
  const sum = new THREE.Vector3();
  valid.forEach((direction) => {
    const next = direction.clone().normalize();
    if (next.dot(reference) < 0) next.multiplyScalar(-1);
    sum.add(next);
  });
  return sum.lengthSq() > 1e-8 ? sum.normalize() : reference;
}

function averageRestDirection(restMap, pairs) {
  return averageDirections(pairs.map(([firstKey, secondKey]) => restDirection(restMap, firstKey, secondKey)));
}

function currentDirection(refs, firstKey, secondKey) {
  const first = refs[firstKey];
  const second = refs[secondKey];
  if (!first || !second) return null;
  const firstPosition = first.getWorldPosition(new THREE.Vector3());
  const secondPosition = second.getWorldPosition(new THREE.Vector3());
  const direction = secondPosition.sub(firstPosition);
  return direction.lengthSq() > 1e-8 ? direction.normalize() : null;
}

function firstAvailableCurrentDirection(refs, pairs) {
  for (const [firstKey, secondKey] of pairs) {
    const direction = currentDirection(refs, firstKey, secondKey);
    if (direction) return direction;
  }
  return null;
}

function averageCurrentDirection(refs, pairs) {
  return averageDirections(pairs.map(([firstKey, secondKey]) => currentDirection(refs, firstKey, secondKey)));
}

function orthonormalBodyAxes(upInput, rightInput) {
  const up = (upInput || new THREE.Vector3(0, 1, 0)).clone();
  const right = (rightInput || new THREE.Vector3(1, 0, 0)).clone();
  if (up.lengthSq() <= 1e-8) up.set(0, 1, 0);
  if (right.lengthSq() <= 1e-8) right.set(1, 0, 0);
  up.normalize();
  right.sub(up.clone().multiplyScalar(right.dot(up)));
  if (right.lengthSq() <= 1e-8) {
    right.set(1, 0, 0).sub(up.clone().multiplyScalar(up.x));
  }
  if (right.lengthSq() <= 1e-8) right.set(0, 0, 1);
  right.normalize();
  const forward = new THREE.Vector3().crossVectors(right, up);
  if (forward.lengthSq() <= 1e-8) forward.set(0, 0, 1);
  forward.normalize();
  const correctedRight = new THREE.Vector3().crossVectors(up, forward);
  if (correctedRight.lengthSq() <= 1e-8) correctedRight.copy(right);
  correctedRight.normalize();
  const correctedUp = new THREE.Vector3().crossVectors(forward, correctedRight).normalize();
  return { forward, up: correctedUp, right: correctedRight };
}

function bodyRestAxes(restMap) {
  const up = firstAvailableRestDirection(restMap, [
    ["hips", "neck"],
    ["hips", "spine2"],
    ["hips", "head"],
    ["spine", "head"],
  ]);
  const right = averageRestDirection(restMap, [
    ["leftShoulder", "rightShoulder"],
    ["leftUpLeg", "rightUpLeg"],
  ]);
  return orthonormalBodyAxes(up, right);
}

function bodyCurrentAxes(refs) {
  const up = firstAvailableCurrentDirection(refs, [
    ["hips", "neck"],
    ["hips", "spine2"],
    ["hips", "head"],
    ["spine", "head"],
  ]);
  const right = averageCurrentDirection(refs, [
    ["leftShoulder", "rightShoulder"],
    ["leftUpLeg", "rightUpLeg"],
  ]);
  if (!up || !right) return null;
  return orthonormalBodyAxes(up, right);
}

function restFaceDirectionFromEyes(restMap, axes) {
  const head = restMap.get("head")?.worldPosition;
  const leftEye = restMap.get("leftEye")?.worldPosition;
  const rightEye = restMap.get("rightEye")?.worldPosition;
  if (!head || !leftEye || !rightEye) return null;
  const eyeCenter = leftEye.clone().add(rightEye).multiplyScalar(0.5);
  const forward = eyeCenter.sub(head);
  forward.sub(axes.up.clone().multiplyScalar(forward.dot(axes.up)));
  return forward.lengthSq() > 1e-8 ? forward.normalize() : null;
}

function basisQuaternionFromForwardUp(forwardInput, upInput) {
  const forward = forwardInput.clone();
  if (forward.lengthSq() <= 1e-8) forward.set(0, 0, 1);
  forward.normalize();
  const up = upInput.clone().sub(forward.clone().multiplyScalar(upInput.dot(forward)));
  if (up.lengthSq() <= 1e-8) {
    up.set(0, 1, 0).sub(forward.clone().multiplyScalar(forward.y));
  }
  if (up.lengthSq() <= 1e-8) up.set(1, 0, 0);
  up.normalize();
  const right = new THREE.Vector3().crossVectors(up, forward).normalize();
  up.crossVectors(forward, right).normalize();
  const matrix = new THREE.Matrix4().makeBasis(right, up, forward);
  return new THREE.Quaternion().setFromRotationMatrix(matrix);
}

function createHeadFaceRetarget(sourceRest, targetRest) {
  const sourceHeadRest = sourceRest.get("head");
  const targetHeadRest = targetRest.get("head");
  if (!sourceHeadRest || !targetHeadRest) return null;

  const sourceAxes = bodyRestAxes(sourceRest);
  const targetAxes = bodyRestAxes(targetRest);
  const sourceRestInverse = sourceHeadRest.worldQuaternion.clone().invert();
  const targetRestInverse = targetHeadRest.worldQuaternion.clone().invert();
  const sourceFaceForward =
    restFaceDirectionFromEyes(sourceRest, sourceAxes) ||
    sourceAxes.forward.clone().multiplyScalar(STANDARD_HUMAN_SOURCE_HEAD_FACE_SIGN);
  const targetFaceForward =
    restFaceDirectionFromEyes(targetRest, targetAxes) ||
    targetAxes.forward.clone().multiplyScalar(STANDARD_HUMAN_TARGET_HEAD_FACE_SIGN);
  const sourceForwardLocal = sourceFaceForward.clone().applyQuaternion(sourceRestInverse).normalize();
  const sourceUpLocal = sourceAxes.up.clone().applyQuaternion(sourceRestInverse).normalize();
  const targetForwardLocal = targetFaceForward.clone().applyQuaternion(targetRestInverse).normalize();
  const targetUpLocal = targetAxes.up.clone().applyQuaternion(targetRestInverse).normalize();
  const targetLocalBasisInverse = basisQuaternionFromForwardUp(targetForwardLocal, targetUpLocal).invert();

  return {
    sourceForwardLocal,
    sourceUpLocal,
    targetForwardLocal,
    targetUpLocal,
    targetLocalBasisInverse,
  };
}

function createBodyOrientationRetarget(sourceRest, targetRest) {
  const sourceHipsRest = sourceRest.get("hips");
  const targetHipsRest = targetRest.get("hips");
  if (!sourceHipsRest || !targetHipsRest) return null;

  const sourceAxes = bodyRestAxes(sourceRest);
  const targetAxes = bodyRestAxes(targetRest);
  const sourceRestInverse = sourceHipsRest.worldQuaternion.clone().invert();
  const targetRestInverse = targetHipsRest.worldQuaternion.clone().invert();
  const sourceForwardLocal = sourceAxes.forward
    .clone()
    .multiplyScalar(STANDARD_HUMAN_SOURCE_BODY_FACE_SIGN)
    .applyQuaternion(sourceRestInverse)
    .normalize();
  const sourceUpLocal = sourceAxes.up.clone().applyQuaternion(sourceRestInverse).normalize();
  const targetForwardLocal = targetAxes.forward
    .clone()
    .multiplyScalar(STANDARD_HUMAN_TARGET_BODY_FACE_SIGN)
    .applyQuaternion(targetRestInverse)
    .normalize();
  const targetUpLocal = targetAxes.up.clone().applyQuaternion(targetRestInverse).normalize();
  const targetLocalBasisInverse = basisQuaternionFromForwardUp(targetForwardLocal, targetUpLocal).invert();

  return {
    sourceForwardLocal,
    sourceUpLocal,
    targetForwardLocal,
    targetUpLocal,
    targetLocalBasisInverse,
  };
}

function createHeadFaceIndicator(targetHeight) {
  const length = Math.max(targetHeight * 0.11, 0.05);
  const radius = Math.max(targetHeight * 0.018, 0.008);
  const geometry = new THREE.ConeGeometry(radius, length, 16);
  const material = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
    depthTest: false,
  });
  const indicator = new THREE.Mesh(geometry, material);
  indicator.name = "HeadFaceDirectionIndicator";
  indicator.castShadow = false;
  indicator.receiveShadow = false;
  indicator.frustumCulled = false;
  indicator.visible = false;
  indicator.renderOrder = 12;
  return indicator;
}

function worldBoneDistance(first, second) {
  if (!first || !second) return NaN;
  return first.getWorldPosition(new THREE.Vector3()).distanceTo(second.getWorldPosition(new THREE.Vector3()));
}

function sourceRotationBlendForKey(key) {
  return STANDARD_HUMAN_SOURCE_ROTATION_BLEND_BY_KEY[key] ?? 0;
}

function retargetedRestLocalPosition(key, targetRest) {
  const targetRestData = targetRest.get(key);
  // Keep the standard model's bind-pose proportions. Different marker layouts can
  // change the source foot-segment length, but that should not stretch the display mesh.
  return targetRestData?.localPosition?.clone?.() || new THREE.Vector3();
}

function createStandardHumanFollower(sourceRoot, span, callbacks = {}) {
  const group = new THREE.Group();
  group.name = "DisplayOnlyRetargetedHumanFollower";
  group.visible = false;

  const sourceRefs = createHumanBoneRefs(sourceRoot);
  sourceRoot.updateMatrixWorld(true);
  const sourceRest = collectRestPoseData(sourceRefs);
  const sourceHeight = estimateSourceHumanHeight(sourceRefs, span);
  const sourcePosition = new THREE.Vector3();
  const sourceChildPosition = new THREE.Vector3();
  const sourceDirection = new THREE.Vector3();
  const sourceAnchorPosition = new THREE.Vector3();
  const targetAnchorPosition = new THREE.Vector3();
  const sourceFootAnchorPosition = new THREE.Vector3();
  const targetFootAnchorPosition = new THREE.Vector3();
  const anchorTempPosition = new THREE.Vector3();
  const bodyForward = new THREE.Vector3();
  const bodyUp = new THREE.Vector3();
  const headForward = new THREE.Vector3();
  const headUp = new THREE.Vector3();
  const headIndicatorPosition = new THREE.Vector3();
  const headIndicatorWorldQuaternion = new THREE.Quaternion();
  const groupWorldInverseQuaternion = new THREE.Quaternion();
  const targetPosition = new THREE.Vector3();
  const sourceWorldQuaternion = new THREE.Quaternion();
  const desiredWorldQuaternion = new THREE.Quaternion();
  const parentWorldQuaternion = new THREE.Quaternion();
  const swingQuaternion = new THREE.Quaternion();
  const swingWorldQuaternion = new THREE.Quaternion();
  const sourceAlignedWorldQuaternion = new THREE.Quaternion();
  let bodyOrientationRetarget = null;
  let headFaceRetarget = null;
  let headFaceIndicator = null;
  let headFaceIndicatorEnabled = true;
  let model = null;
  let targetRefs = null;
  let bonePairs = [];
  let ready = false;
  let disposed = false;

  const loadPromise = new GLTFLoader()
    .loadAsync(STANDARD_HUMAN_MODEL_URL)
    .then((gltf) => {
      if (disposed) return;
      model = gltf.scene;
      model.name = "StandardXbotHumanModel";
      model.traverse((node) => {
        if (node.isMesh || node.isSkinnedMesh) {
          node.castShadow = true;
          node.receiveShadow = true;
          node.frustumCulled = false;
          node.material = Array.isArray(node.material)
            ? node.material.map(cloneDisplayMaterial)
            : cloneDisplayMaterial(node.material);
        }
      });

      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      const targetHeight = Math.max(box.getSize(new THREE.Vector3()).y, 0.001);
      const scale = Math.max(sourceHeight / targetHeight, 0.001);
      group.scale.setScalar(scale);
      group.add(model);
      group.updateMatrixWorld(true);
      model.updateMatrixWorld(true);
      targetRefs = createHumanBoneRefs(model);

      const lateralRatios = [];
      [
        ["leftShoulder", "rightShoulder"],
        ["leftUpLeg", "rightUpLeg"],
      ].forEach(([firstKey, secondKey]) => {
        const sourceDistance = restPairDistance(sourceRest, firstKey, secondKey);
        const targetDistance = worldBoneDistance(targetRefs[firstKey], targetRefs[secondKey]);
        if (Number.isFinite(sourceDistance) && Number.isFinite(targetDistance) && sourceDistance > 0 && targetDistance > 0) {
          lateralRatios.push(sourceDistance / targetDistance);
        }
      });
      if (lateralRatios.length) {
        const lateralFactor = THREE.MathUtils.clamp(
          lateralRatios.reduce((sum, value) => sum + value, 0) / lateralRatios.length,
          0.88,
          1.14,
        );
        group.scale.set(scale * lateralFactor, scale, scale * lateralFactor);
      }
      group.updateMatrixWorld(true);
      model.updateMatrixWorld(true);
      let targetRest = collectRestPoseData(targetRefs);
      bonePairs = STANDARD_HUMAN_BONE_KEYS
        .map((key) => {
          const source = sourceRefs[key];
          const target = targetRefs[key];
          const childKey = STANDARD_HUMAN_PRIMARY_CHILD_KEY[key];
          const sourceChild = childKey ? sourceRefs[childKey] : null;
          const targetRestPosition = targetRest.get(key)?.worldPosition;
          const targetChildRestPosition = childKey ? targetRest.get(childKey)?.worldPosition : null;
          const sourceRestData = sourceRest.get(key);
          const targetRestData = targetRest.get(key);
          if (!source || !target || !sourceRestData || !targetRestData) return null;
          const targetRestDirection =
            targetRestPosition && targetChildRestPosition
              ? targetChildRestPosition.clone().sub(targetRestPosition)
              : null;
          if (targetRestDirection && targetRestDirection.lengthSq() > 1e-8) {
            targetRestDirection.normalize();
          }
          return {
            key,
            source,
            sourceChild,
            target,
            depth: objectDepth(target),
            sourceRestInverseWorldQuaternion: sourceRestData.inverseWorldQuaternion,
            targetRestWorldQuaternion: targetRestData.worldQuaternion,
            targetRestDirection,
            targetRetargetLocalPosition: retargetedRestLocalPosition(key, targetRest),
            targetRestLocalQuaternion: targetRestData.localQuaternion,
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.depth - b.depth);

      bonePairs.forEach((pair) => {
        pair.target.position.copy(pair.targetRetargetLocalPosition);
        pair.target.quaternion.copy(pair.targetRestLocalQuaternion);
      });
      model.updateMatrixWorld(true);
      group.updateMatrixWorld(true);
      targetRest = collectRestPoseData(targetRefs);
      bonePairs.forEach((pair) => {
        const childKey = STANDARD_HUMAN_PRIMARY_CHILD_KEY[pair.key];
        const targetRestData = targetRest.get(pair.key);
        const targetRestPosition = targetRestData?.worldPosition;
        const targetChildRestPosition = childKey ? targetRest.get(childKey)?.worldPosition : null;
        const targetRestDirection =
          targetRestPosition && targetChildRestPosition
            ? targetChildRestPosition.clone().sub(targetRestPosition)
            : null;
        if (targetRestDirection && targetRestDirection.lengthSq() > 1e-8) {
          targetRestDirection.normalize();
        }
        pair.targetRestDirection = targetRestDirection;
        if (targetRestData) {
          pair.targetRestWorldQuaternion = targetRestData.worldQuaternion;
          pair.targetRestLocalQuaternion = targetRestData.localQuaternion;
        }
      });
      bodyOrientationRetarget = createBodyOrientationRetarget(sourceRest, targetRest);
      headFaceRetarget = createHeadFaceRetarget(sourceRest, targetRest);
      if (headFaceRetarget) {
        headFaceIndicator = createHeadFaceIndicator(targetHeight);
        group.add(headFaceIndicator);
      }

      if (!sourceRefs.hips || !targetRefs.hips || bonePairs.length < 8) {
        throw new Error("T-pose 重定向人形模型骨骼映射不足");
      }

      ready = true;
      group.visible = true;
      callbacks.onReady?.({
        model,
        targetRefs,
        targetHeight,
      });
      update();
    })
    .catch((error) => {
      if (!disposed) callbacks.onError?.(error);
    });

  function retargetBonePair(pair) {
    const { source, target } = pair;
    target.position.copy(pair.targetRetargetLocalPosition);

    if (STANDARD_HUMAN_KEEP_REST_LOCAL_ROTATION_KEYS.has(pair.key)) {
      target.quaternion.copy(pair.targetRestLocalQuaternion);
      target.updateMatrixWorld(true);
      return;
    }

    if (pair.key === "hips" && bodyOrientationRetarget) {
      const sourceAxes = bodyCurrentAxes(sourceRefs);
      if (sourceAxes) {
        bodyForward
          .copy(sourceAxes.forward)
          .multiplyScalar(STANDARD_HUMAN_SOURCE_BODY_FACE_SIGN)
          .normalize();
        bodyUp.copy(sourceAxes.up).normalize();
      } else {
        source.getWorldQuaternion(sourceWorldQuaternion);
        bodyForward
          .copy(bodyOrientationRetarget.sourceForwardLocal)
          .applyQuaternion(sourceWorldQuaternion)
          .normalize();
        bodyUp
          .copy(bodyOrientationRetarget.sourceUpLocal)
          .applyQuaternion(sourceWorldQuaternion)
          .normalize();
      }
      desiredWorldQuaternion
        .copy(basisQuaternionFromForwardUp(bodyForward, bodyUp))
        .multiply(bodyOrientationRetarget.targetLocalBasisInverse);
    } else if (pair.key === "head" && headFaceRetarget) {
      source.getWorldQuaternion(sourceWorldQuaternion);
      headForward.copy(headFaceRetarget.sourceForwardLocal).applyQuaternion(sourceWorldQuaternion).normalize();
      headUp.copy(headFaceRetarget.sourceUpLocal).applyQuaternion(sourceWorldQuaternion).normalize();
      desiredWorldQuaternion
        .copy(basisQuaternionFromForwardUp(headForward, headUp))
        .multiply(headFaceRetarget.targetLocalBasisInverse);
    } else if (pair.sourceChild && pair.targetRestDirection) {
      source.getWorldPosition(sourcePosition);
      pair.sourceChild.getWorldPosition(sourceChildPosition);
      sourceDirection.subVectors(sourceChildPosition, sourcePosition);
      if (sourceDirection.lengthSq() > 1e-8) {
        sourceDirection.normalize();
        swingQuaternion.setFromUnitVectors(pair.targetRestDirection, sourceDirection);
        swingWorldQuaternion.copy(swingQuaternion).multiply(pair.targetRestWorldQuaternion);
        desiredWorldQuaternion.copy(swingWorldQuaternion);
        const rotationBlend = sourceRotationBlendForKey(pair.key);
        if (rotationBlend > 0) {
          source.getWorldQuaternion(sourceWorldQuaternion);
          sourceAlignedWorldQuaternion
            .copy(sourceWorldQuaternion)
            .multiply(pair.sourceRestInverseWorldQuaternion)
            .multiply(pair.targetRestWorldQuaternion);
          desiredWorldQuaternion.slerp(sourceAlignedWorldQuaternion, rotationBlend);
        }
      } else {
        source.getWorldQuaternion(sourceWorldQuaternion);
        desiredWorldQuaternion
          .copy(sourceWorldQuaternion)
          .multiply(pair.sourceRestInverseWorldQuaternion)
          .multiply(pair.targetRestWorldQuaternion);
      }
    } else {
      source.getWorldQuaternion(sourceWorldQuaternion);
      desiredWorldQuaternion
        .copy(sourceWorldQuaternion)
        .multiply(pair.sourceRestInverseWorldQuaternion)
        .multiply(pair.targetRestWorldQuaternion);
    }

    if (target.parent) {
      target.parent.updateMatrixWorld(true);
      target.parent.getWorldQuaternion(parentWorldQuaternion).invert();
      target.quaternion.copy(parentWorldQuaternion).multiply(desiredWorldQuaternion);
    } else {
      target.quaternion.copy(desiredWorldQuaternion);
    }
    target.updateMatrixWorld(true);
    if (pair.key === "head") updateHeadFaceIndicator(target, desiredWorldQuaternion);
  }

  function updateHeadFaceIndicator(target, headWorldQuaternion) {
    if (!headFaceIndicator || !headFaceRetarget?.targetForwardLocal || !headFaceRetarget?.targetUpLocal) return;
    if (!headFaceIndicatorEnabled) {
      headFaceIndicator.visible = false;
      return;
    }
    headForward.copy(headFaceRetarget.targetForwardLocal).applyQuaternion(headWorldQuaternion).normalize();
    headUp.copy(headFaceRetarget.targetUpLocal).applyQuaternion(headWorldQuaternion).normalize();
    target.getWorldPosition(headIndicatorPosition);
    headIndicatorPosition
      .add(headForward.clone().multiplyScalar(sourceHeight * 0.082))
      .add(headUp.clone().multiplyScalar(sourceHeight * 0.052));
    group.worldToLocal(headIndicatorPosition);
    headFaceIndicator.position.copy(headIndicatorPosition);
    headIndicatorWorldQuaternion.setFromUnitVectors(Y_AXIS, headForward);
    group.getWorldQuaternion(groupWorldInverseQuaternion).invert();
    headFaceIndicator.quaternion.copy(groupWorldInverseQuaternion).multiply(headIndicatorWorldQuaternion);
    headFaceIndicator.visible = headFaceIndicatorEnabled;
  }

  function weightedAnchorPosition(refs, output) {
    output.set(0, 0, 0);
    let totalWeight = 0;
    STANDARD_HUMAN_ALIGNMENT_ANCHORS.forEach(({ key, weight }) => {
      const bone = refs[key];
      if (!bone) return;
      bone.getWorldPosition(anchorTempPosition);
      output.addScaledVector(anchorTempPosition, weight);
      totalWeight += weight;
    });
    if (totalWeight <= 0) return null;
    return output.multiplyScalar(1 / totalWeight);
  }

  function averageMappedBonePosition(refs, keys, output) {
    output.set(0, 0, 0);
    let count = 0;
    keys.forEach((key) => {
      const bone = refs[key];
      if (!bone) return;
      bone.getWorldPosition(anchorTempPosition);
      output.add(anchorTempPosition);
      count += 1;
    });
    if (!count) return null;
    return output.multiplyScalar(1 / count);
  }

  function alignRetargetRootToSource(mode = "hips") {
    model.updateMatrixWorld(true);
    if (mode === "anchors") {
      const sourceAnchor = weightedAnchorPosition(sourceRefs, sourceAnchorPosition);
      const targetAnchor = weightedAnchorPosition(targetRefs, targetAnchorPosition);
      if (sourceAnchor && targetAnchor) {
        sourcePosition
          .copy(sourceAnchor)
          .sub(targetAnchor)
          .multiplyScalar(STANDARD_HUMAN_ANCHOR_BLEND);
        group.position.add(sourcePosition);
        group.updateMatrixWorld(true);
        return;
      }
    }
    if (mode === "feet") {
      const sourceFootAnchor = averageMappedBonePosition(
        sourceRefs,
        STANDARD_HUMAN_FOOT_ALIGNMENT_KEYS,
        sourceFootAnchorPosition,
      );
      const targetFootAnchor = averageMappedBonePosition(
        targetRefs,
        STANDARD_HUMAN_FOOT_ALIGNMENT_KEYS,
        targetFootAnchorPosition,
      );
      if (sourceFootAnchor && targetFootAnchor) {
        sourcePosition
          .copy(sourceFootAnchor)
          .sub(targetFootAnchor)
          .multiplyScalar(STANDARD_HUMAN_FOOT_ALIGNMENT_BLEND);
        group.position.add(sourcePosition);
        group.updateMatrixWorld(true);
        return;
      }
    }
    sourceRefs.hips.getWorldPosition(sourcePosition);
    targetRefs.hips.getWorldPosition(targetPosition);
    group.position.add(sourcePosition.sub(targetPosition));
    group.updateMatrixWorld(true);
  }

  function update() {
    if (!ready || disposed || !model || !targetRefs?.hips || !sourceRefs.hips) return;
    // Display-only retargeting: the source FBX skeleton stays under its original mixer.
    sourceRoot.updateMatrixWorld(true);
    alignRetargetRootToSource();
    bonePairs.forEach(retargetBonePair);
    alignRetargetRootToSource("anchors");
    alignRetargetRootToSource("feet");
  }

  return {
    group,
    loadPromise,
    update,
    setHeadFaceIndicatorVisible(visible) {
      headFaceIndicatorEnabled = Boolean(visible);
      if (headFaceIndicator && !headFaceIndicatorEnabled) headFaceIndicator.visible = false;
    },
    isReady() {
      return ready;
    },
    dispose() {
      disposed = true;
      if (model) {
        group.remove(model);
        disposeObjectTree(model);
      }
      if (headFaceIndicator) {
        group.remove(headFaceIndicator);
        headFaceIndicator.geometry?.dispose?.();
        headFaceIndicator.material?.dispose?.();
      }
    },
  };
}

function createBoneHighlights(root, span, highlightBoneNames = []) {
  const highlightKeys = new Set(highlightBoneNames.map(normalizedBoneName).filter(Boolean));
  if (!highlightKeys.size) return null;

  const bones = [];
  root.traverse((node) => {
    if (node.isBone && highlightKeys.has(normalizedBoneName(node.name))) bones.push(node);
  });
  if (!bones.length) return null;

  const geometry = new THREE.SphereGeometry(Math.max(span * 0.024, 0.01), 18, 12);
  const material = new THREE.MeshStandardMaterial({
    color: HIGHLIGHT_COLOR,
    emissive: 0x6b4300,
    emissiveIntensity: 0.8,
    roughness: 0.45,
    metalness: 0,
    depthTest: false,
  });
  const group = new THREE.Group();
  group.name = "BoneDifferenceHighlights";
  const position = new THREE.Vector3();
  const markers = bones.map((bone) => {
    const marker = new THREE.Mesh(geometry, material);
    marker.name = `Highlight_${bone.name}`;
    marker.renderOrder = 12;
    marker.frustumCulled = false;
    group.add(marker);
    return { bone, marker };
  });

  function update() {
    root.updateMatrixWorld(true);
    markers.forEach(({ bone, marker }) => {
      bone.getWorldPosition(position);
      marker.position.copy(position);
    });
  }

  update();
  return {
    group,
    update,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

function shouldSkinSegment(parent, child, length, span) {
  const combined = `${normalizedBoneName(parent.name)} ${normalizedBoneName(child.name)}`;
  if (length < span * 0.018) return false;
  if (/finger|thumb|index|middle|ring|pinky|little/.test(combined)) return false;
  if (
    /hip|pelvis|spine|chest|thorax|neck|head|shoulder|clavicle|arm|forearm|hand|thigh|leg|shin|calf|knee|ankle|foot|toe/.test(
      combined,
    )
  ) {
    return true;
  }
  return length > span * 0.055;
}

function skinSegmentRadius(parent, child, span) {
  const combined = `${normalizedBoneName(parent.name)} ${normalizedBoneName(child.name)}`;
  if (/pelvis|hip|spine|chest|thorax/.test(combined)) return span * 0.05;
  if (/head|neck/.test(combined)) return span * 0.035;
  if (/thigh|upleg|leg/.test(combined)) return span * 0.034;
  if (/shin|calf|knee|ankle|lowleg/.test(combined)) return span * 0.026;
  if (/foot|toe/.test(combined)) return span * 0.023;
  if (/shoulder|clavicle|arm|forearm|hand/.test(combined)) return span * 0.021;
  return span * 0.018;
}

function createSurrogateSkin(root, span) {
  const bones = [];
  root.traverse((node) => {
    if (node.isBone) bones.push(node);
  });

  const cylinderGeometry = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true);
  const materials = {
    center: new THREE.MeshStandardMaterial({
      color: 0xd9c8a4,
      transparent: true,
      opacity: 0.24,
      roughness: 0.92,
      metalness: 0,
      depthWrite: false,
    }),
    left: new THREE.MeshStandardMaterial({
      color: 0x88c7d8,
      transparent: true,
      opacity: 0.22,
      roughness: 0.92,
      metalness: 0,
      depthWrite: false,
    }),
    right: new THREE.MeshStandardMaterial({
      color: 0xd89a8a,
      transparent: true,
      opacity: 0.22,
      roughness: 0.92,
      metalness: 0,
      depthWrite: false,
    }),
  };

  const start = new THREE.Vector3();
  const end = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const group = new THREE.Group();
  group.name = "GeneratedScientificSkin";

  const segments = bones
    .filter((bone) => bone.parent?.isBone)
    .map((bone) => {
      bone.parent.getWorldPosition(start);
      bone.getWorldPosition(end);
      return {
        parent: bone.parent,
        child: bone,
        length: start.distanceTo(end),
        radius: skinSegmentRadius(bone.parent, bone, span),
        side: boneSide(bone.name),
      };
    })
    .filter((segment) =>
      shouldSkinSegment(segment.parent, segment.child, segment.length, span),
    )
    .map((segment) => {
      const mesh = new THREE.Mesh(cylinderGeometry, materials[segment.side]);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.renderOrder = 2;
      mesh.frustumCulled = false;
      group.add(mesh);
      return { ...segment, mesh };
    });

  function update() {
    root.updateMatrixWorld(true);
    segments.forEach((segment) => {
      segment.parent.getWorldPosition(start);
      segment.child.getWorldPosition(end);
      const length = start.distanceTo(end);
      if (!Number.isFinite(length) || length < span * 0.005) {
        segment.mesh.visible = false;
        return;
      }
      segment.mesh.visible = true;
      segment.mesh.position.copy(start).lerp(end, 0.5);
      direction.subVectors(end, start).normalize();
      segment.mesh.quaternion.setFromUnitVectors(Y_AXIS, direction);
      segment.mesh.scale.set(segment.radius, length, segment.radius);
    });
  }

  update();
  return {
    group,
    update,
    dispose() {
      cylinderGeometry.dispose();
      Object.values(materials).forEach((material) => material.dispose());
    },
  };
}

export function destroyFbxViewer() {
  activeViewers.forEach((viewer) => viewer.destroy());
  activeViewers.clear();
}

export function mountFbxViewer(container, asset, info = {}) {
  if (!container || !asset?.root || !asset?.clip) return null;

  const root = cloneSkeleton(asset.root);
  const clip = asset.clip;
  const displayVerticalOffsetRaw = Number(info.displayVerticalOffsetRaw);
  const displayHeightCalibrationApplied = Boolean(info.displayHeightCalibrationApplied);
  const displayVerticalOffset = Number.isFinite(displayVerticalOffsetRaw) ? displayVerticalOffsetRaw : 0;
  const groundNoteText = displayHeightCalibrationApplied
    ? "地面网格 = 世界 0 · 显示已跟随高度校正"
    : "地面网格 = 世界 0";
  const groundNoteTitle = displayHeightCalibrationApplied
    ? "当前三维显示已跟随高度基准校正；原始 FBX 文件未被改写。"
    : "三维网格固定在世界坐标 0 平面，不随模型最低点自动贴合。";
  const viewerLabel = escapeHtml(info.viewerLabel || "三维骨骼动画");
  const highlightBones = Array.isArray(info.highlightBones) ? info.highlightBones : [];
  container.innerHTML = `
    <div class="fbx-viewer-stage">
      <canvas class="fbx-viewer-canvas" aria-label="FBX 三维动画视窗"></canvas>
      <div class="fbx-viewer-overlay">
        <span>${viewerLabel}</span>
        <strong>${info.boneCount || 0} 个骨骼节点</strong>
      </div>
      <div class="fbx-skeleton-legend" aria-label="骨骼颜色说明">
        <span><i class="is-center"></i>中轴骨骼</span>
        <span><i class="is-left"></i>左侧骨骼</span>
        <span><i class="is-right"></i>右侧骨骼</span>
      </div>
      <div class="fbx-viewer-help">拖动旋转 · 滚轮缩放 · 中键平移</div>
      ${
        highlightBones.length
          ? `<div class="fbx-bone-highlight-note">已高亮 ${highlightBones.length} 个差异骨骼</div>`
          : ""
      }
    </div>
    <div class="fbx-viewer-controls">
      <button type="button" class="button button-primary button-small" data-viewer-action="play">暂停</button>
      <button type="button" class="button button-quiet button-small" data-viewer-action="restart">回到开头</button>
      <label class="fbx-timeline">
        <span class="sr-only">动画时间</span>
        <input data-viewer-time type="range" min="0" max="${Math.max(clip.duration, 0.001)}" step="0.001" value="0" />
      </label>
      <output data-viewer-clock>0:00.00 / ${formatTime(clip.duration)}</output>
      <label class="viewer-select">
        <span>速度</span>
        <select data-viewer-speed>
          <option value="0.25">0.25×</option>
          <option value="0.5">0.5×</option>
          <option value="1" selected>1×</option>
          <option value="1.5">1.5×</option>
          <option value="2">2×</option>
        </select>
      </label>
      <label class="viewer-toggle"><input data-viewer-skeleton type="checkbox" checked /> 骨骼</label>
      <span class="viewer-ground-note" title="${escapeHtml(groundNoteTitle)}">${escapeHtml(groundNoteText)}</span>
      <label class="viewer-select" data-viewer-skin-wrap>
        <span>蒙皮</span>
        <select data-viewer-skin-mode>
          <option value="source">原始蒙皮</option>
          <option value="off">隐藏蒙皮</option>
        </select>
      </label>
      <label class="viewer-toggle" data-viewer-head-face-wrap title="显示或隐藏黄色头部朝向标记。只影响显示，不改变动作数据。"><input data-viewer-head-face type="checkbox" checked /> 头向</label>
      <button type="button" class="button button-quiet button-small" data-viewer-action="camera">重置视角</button>
    </div>
  `;

  const canvas = container.querySelector(".fbx-viewer-canvas");
  const stage = container.querySelector(".fbx-viewer-stage");
  const playButton = container.querySelector('[data-viewer-action="play"]');
  const restartButton = container.querySelector('[data-viewer-action="restart"]');
  const cameraButton = container.querySelector('[data-viewer-action="camera"]');
  const timeline = container.querySelector("[data-viewer-time]");
  const clockOutput = container.querySelector("[data-viewer-clock]");
  const speedSelect = container.querySelector("[data-viewer-speed]");
  const skeletonToggle = container.querySelector("[data-viewer-skeleton]");
  const skinModeSelect = container.querySelector("[data-viewer-skin-mode]");
  const skinModeWrap = container.querySelector("[data-viewer-skin-wrap]");
  const headFaceToggle = container.querySelector("[data-viewer-head-face]");
  const headFaceToggleWrap = container.querySelector("[data-viewer-head-face-wrap]");

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf2f2f2);
  const displayRoot = new THREE.Group();
  displayRoot.name = "codex-display-root";
  displayRoot.position.set(0, 0, 0);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 10000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.PAN,
  };
  canvas.addEventListener("auxclick", (event) => {
    if (event.button === 1) event.preventDefault();
  });

  scene.add(new THREE.HemisphereLight(0xf3eadb, 0x25332e, 2.4));
  const keyLight = new THREE.DirectionalLight(0xfff4df, 3.2);
  keyLight.position.set(3, 6, 4);
  keyLight.castShadow = true;
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x8fb9aa, 1.4);
  rimLight.position.set(-4, 2, -3);
  scene.add(rimLight);

  root.traverse((node) => {
    if (node.isMesh || node.isSkinnedMesh) {
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });
  displayRoot.add(root);
  scene.add(displayRoot);

  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopRepeat, Infinity);
  action.reset().play();
  mixer.setTime(0);
  root.updateMatrixWorld(true);
  if (displayHeightCalibrationApplied) {
    const actualFirstFrameLowestY = lowestBoneWorldY(root);
    displayRoot.position.y = Number.isFinite(actualFirstFrameLowestY)
      ? -actualFirstFrameLowestY
      : displayVerticalOffset;
  } else {
    displayRoot.position.y = displayVerticalOffset;
  }
  displayRoot.updateMatrixWorld(true);

  const meshCount = (() => {
    let count = 0;
    root.traverse((node) => {
      if (node.isMesh || node.isSkinnedMesh) count += 1;
    });
    return count;
  })();

  const fitted = fitCamera(camera, controls, displayRoot);
  const surrogateSkin = meshCount ? null : createSurrogateSkin(root, fitted.span);
  let standardHuman = null;
  let coloredSkeleton = null;
  let retargetedColoredSkeleton = null;
  let boneHighlights = null;
  let skinMode = meshCount ? "source" : surrogateSkin ? "tpose" : "off";
  function setSkinOptions(options, value) {
    skinModeSelect.innerHTML = options
      .map((option) => `<option value="${option.value}">${option.label}</option>`)
      .join("");
    skinModeSelect.value = value;
    skinMode = value;
  }
  function applySkinMode() {
    const showRetargetedSkeleton =
      skeletonToggle.checked &&
      skinMode === "tpose" &&
      standardHuman?.isReady() &&
      retargetedColoredSkeleton;
    container.dataset.skinMode = skinMode;
    container.dataset.motionRetargeting =
      skinMode === "tpose" ? (standardHuman?.isReady() ? "display-only" : "fallback") : "none";
    setMeshVisibility(root, skinMode === "source");
    if (standardHuman) standardHuman.group.visible = skinMode === "tpose" && standardHuman.isReady();
    if (standardHuman) {
      standardHuman.setHeadFaceIndicatorVisible(
        skinMode === "tpose" && standardHuman.isReady() && headFaceToggle.checked,
      );
    }
    if (headFaceToggle) {
      headFaceToggle.disabled = !(skinMode === "tpose" && standardHuman?.isReady());
    }
    if (headFaceToggleWrap) {
      headFaceToggleWrap.classList.toggle("is-disabled", Boolean(headFaceToggle?.disabled));
    }
    if (surrogateSkin) {
      surrogateSkin.group.visible =
        skinMode === "scientific" || (skinMode === "tpose" && !standardHuman?.isReady());
    }
    if (coloredSkeleton) {
      coloredSkeleton.group.visible = skeletonToggle.checked && !showRetargetedSkeleton;
    }
    if (retargetedColoredSkeleton) {
      retargetedColoredSkeleton.group.visible = Boolean(showRetargetedSkeleton);
    }
    if (boneHighlights) {
      boneHighlights.group.visible = skeletonToggle.checked && skinMode !== "tpose";
    }
    skinModeWrap.title =
      skinMode === "tpose"
        ? "以第 1 帧 T-pose 为基准，只传递关节旋转、身体朝向和根节点位移，并保留标准人形自身比例。原始动捕数据、科研蒙皮和定量分析不受影响。"
        : skinMode === "scientific"
          ? "按关键骨骼点生成的科研蒙皮，优先保证和骨骼位置对齐。"
          : skinMode === "source"
            ? "显示 FBX 文件自带的真实网格或蒙皮。"
            : "隐藏网格、标准人形和科研蒙皮，只保留骨骼与轨迹辅助。";
  }

  function updateDisplaySkins() {
    surrogateSkin?.update();
    if (skinMode === "tpose") {
      standardHuman?.setHeadFaceIndicatorVisible(headFaceToggle.checked && standardHuman?.isReady());
      standardHuman?.update();
      retargetedColoredSkeleton?.update();
    }
  }

  if (surrogateSkin) {
    scene.add(surrogateSkin.group);
    setSkinOptions(
      [
        { value: "tpose", label: "T-pose比例保持人形" },
        { value: "scientific", label: "科研蒙皮" },
        { value: "off", label: "隐藏蒙皮" },
      ],
      "tpose",
    );
    standardHuman = createStandardHumanFollower(root, fitted.span, {
      onReady({ model, targetRefs, targetHeight }) {
        if (!retargetedColoredSkeleton) {
          const includedBones = new Set(Object.values(targetRefs || {}).filter(Boolean));
          retargetedColoredSkeleton = createColoredSkeleton(
            model,
            Math.max(targetHeight, fitted.span),
            [],
            includedBones,
          );
          retargetedColoredSkeleton.group.name = "RetargetedHumanColoredSkeleton";
          scene.add(retargetedColoredSkeleton.group);
        }
        applySkinMode();
        // Loading a display model must not change the shared analysis time or playback.
        updateDisplaySkins();
      },
      onError(error) {
        console.warn("T-pose 重定向人形模型加载或映射失败，已退回科研蒙皮。", error);
        if (skinMode === "tpose") {
          skinMode = "scientific";
          skinModeSelect.value = "scientific";
        }
        applySkinMode();
      },
    });
    scene.add(standardHuman.group);
    applySkinMode();
  } else if (meshCount) {
    setSkinOptions(
      [
        { value: "source", label: "原始蒙皮" },
        { value: "off", label: "隐藏蒙皮" },
      ],
      "source",
    );
    applySkinMode();
  } else {
    setSkinOptions([{ value: "off", label: "无蒙皮" }], "off");
    skinModeSelect.disabled = true;
    applySkinMode();
  }
  coloredSkeleton = createColoredSkeleton(root, fitted.span, highlightBones);
  boneHighlights = createBoneHighlights(root, fitted.span, highlightBones);
  scene.add(coloredSkeleton.group);
  if (boneHighlights) scene.add(boneHighlights.group);
  const gridSize = fitted.span * 2.6;
  const grid = new THREE.GridHelper(gridSize, 20, 0x909090, 0xc7c7c7);
  grid.material.transparent = true;
  grid.material.opacity = 0.52;
  grid.position.y = 0;
  scene.add(grid);

  let playing = false;
  let playbackSpeed = 1;
  let frameRequest = 0;
  let destroyed = false;
  let lastTime = performance.now();

  function resize() {
    const width = Math.max(1, stage.clientWidth);
    const height = Math.max(1, stage.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function updateTimeline() {
    const time = Math.min(action.time || 0, clip.duration);
    timeline.value = String(time);
    clockOutput.value = `${formatTime(time)} / ${formatTime(clip.duration)}`;
    const fps = Number(info.fps) || 0;
    const frame = fps ? Math.floor(time * fps) + 1 : 0;
    container.dataset.currentFrame = String(frame);
    info.onTime?.(time);
  }

  function renderPlaybackState() {
    playButton.textContent = playing ? "暂停" : "播放";
    container.dataset.playing = playing ? "true" : "false";
  }

  function seekTo(time) {
    mixer.setTime(Math.max(0, Math.min(Number(time) || 0, clip.duration)));
    root.updateMatrixWorld(true);
    updateDisplaySkins();
    boneHighlights?.update();
    coloredSkeleton.update();
    updateTimeline();
  }

  function setPlaying(value) {
    playing = Boolean(value);
    if (playing) action.play();
    lastTime = performance.now();
    renderPlaybackState();
  }

  function restart(options = {}) {
    seekTo(0);
    setPlaying(Boolean(options.play));
  }

  function animate(now) {
    if (destroyed) return;
    const delta = Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;
    if (playing) mixer.update(delta * playbackSpeed);
    updateDisplaySkins();
    applySkinMode();
    boneHighlights?.update();
    coloredSkeleton.update();
    controls.update();
    updateTimeline();
    renderer.render(scene, camera);
    frameRequest = requestAnimationFrame(animate);
  }

  playButton.addEventListener("click", () => {
    setPlaying(!playing);
  });
  restartButton.addEventListener("click", () => {
    restart({ play: false });
  });
  cameraButton.addEventListener("click", () => fitCamera(camera, controls, displayRoot));
  timeline.addEventListener("input", () => {
    seekTo(Number(timeline.value));
  });
  speedSelect.addEventListener("change", () => {
    playbackSpeed = Number(speedSelect.value) || 1;
  });
  skeletonToggle.addEventListener("change", () => {
    applySkinMode();
  });
  skinModeSelect.addEventListener("change", () => {
    skinMode = skinModeSelect.value;
    updateDisplaySkins();
    applySkinMode();
  });
  headFaceToggle.addEventListener("change", () => {
    standardHuman?.setHeadFaceIndicatorVisible(
      skinMode === "tpose" && standardHuman?.isReady() && headFaceToggle.checked,
    );
    updateDisplaySkins();
  });

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(stage);
  resize();
  renderPlaybackState();
  frameRequest = requestAnimationFrame(animate);

  const viewer = {
    getViewState() {
      return {position:camera.position.toArray(),target:controls.target.toArray(),time:action.time,skinMode,headFace:headFaceToggle.checked};
    },
    setViewState(value) {
      if(value?.position?.length===3)camera.position.fromArray(value.position);
      if(value?.target?.length===3)controls.target.fromArray(value.target);
      if(value?.skinMode){skinMode=value.skinMode;skinModeSelect.value=skinMode;}
      controls.update();
    },
    capture() {
      renderer.render(scene,camera);
      return renderer.domElement.toDataURL('image/png');
    },
    play() {
      setPlaying(true);
    },
    pause() {
      setPlaying(false);
    },
    restart(options = {}) {
      restart(options);
    },
    seek(time) {
      seekTo(time);
      setPlaying(false);
    },
    isDestroyed() {
      return destroyed;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(frameRequest);
      resizeObserver.disconnect();
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      controls.dispose();
      scene.remove(root, coloredSkeleton.group, grid);
      if (boneHighlights) scene.remove(boneHighlights.group);
      if (surrogateSkin) scene.remove(surrogateSkin.group);
      if (standardHuman) scene.remove(standardHuman.group);
      if (retargetedColoredSkeleton) scene.remove(retargetedColoredSkeleton.group);
      boneHighlights?.dispose();
      standardHuman?.dispose();
      surrogateSkin?.dispose();
      coloredSkeleton.dispose();
      retargetedColoredSkeleton?.dispose();
      grid.geometry.dispose();
      grid.material.dispose();
      renderer.dispose();
      activeViewers.delete(viewer);
    },
  };
  activeViewers.add(viewer);
  return viewer;
}
