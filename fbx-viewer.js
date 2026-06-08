import * as THREE from "three";
import { OrbitControls } from "./vendor/controls/OrbitControls.js";

const activeViewers = new Set();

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

function createColoredSkeleton(root, span, highlightBoneNames = []) {
  const highlightKeys = new Set(highlightBoneNames.map(normalizedBoneName).filter(Boolean));
  const bones = [];
  root.traverse((node) => {
    if (node.isBone) bones.push(node);
  });
  const segments = bones
    .filter((bone) => bone.parent?.isBone)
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

  const { root, clip } = asset;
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
      <div class="fbx-viewer-help">拖动旋转 · 滚轮缩放 · 右键平移</div>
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
      <label class="viewer-toggle"><input data-viewer-mesh type="checkbox" checked /> <span data-viewer-mesh-label>蒙皮</span></label>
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
  const meshToggle = container.querySelector("[data-viewer-mesh]");
  const meshToggleLabel = container.querySelector("[data-viewer-mesh-label]");

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x17211e);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 10000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;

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
  scene.add(root);

  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopRepeat, Infinity);
  action.reset().play();
  mixer.setTime(0);
  root.updateMatrixWorld(true);

  const meshCount = (() => {
    let count = 0;
    root.traverse((node) => {
      if (node.isMesh || node.isSkinnedMesh) count += 1;
    });
    return count;
  })();

  const fitted = fitCamera(camera, controls, root);
  const surrogateSkin = meshCount ? null : createSurrogateSkin(root, fitted.span);
  if (surrogateSkin) {
    scene.add(surrogateSkin.group);
    meshToggle.checked = true;
    meshToggleLabel.textContent = "科研蒙皮";
    meshToggle.parentElement.title = "当前 FBX 未包含真实蒙皮，平台按骨骼生成半透明科研示意蒙皮";
  }
  const coloredSkeleton = createColoredSkeleton(root, fitted.span, highlightBones);
  const boneHighlights = createBoneHighlights(root, fitted.span, highlightBones);
  scene.add(coloredSkeleton.group);
  if (boneHighlights) scene.add(boneHighlights.group);
  const gridSize = fitted.span * 2.6;
  const grid = new THREE.GridHelper(gridSize, 20, 0x53645d, 0x293732);
  grid.material.transparent = true;
  grid.material.opacity = 0.52;
  grid.position.y = fitted.box.isEmpty() ? 0 : fitted.box.min.y;
  scene.add(grid);

  let playing = true;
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
  }

  function animate(now) {
    if (destroyed) return;
    const delta = Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;
    if (playing) mixer.update(delta * playbackSpeed);
    surrogateSkin?.update();
    boneHighlights?.update();
    coloredSkeleton.update();
    controls.update();
    updateTimeline();
    renderer.render(scene, camera);
    frameRequest = requestAnimationFrame(animate);
  }

  playButton.addEventListener("click", () => {
    playing = !playing;
    playButton.textContent = playing ? "暂停" : "播放";
  });
  restartButton.addEventListener("click", () => {
    mixer.setTime(0);
    action.play();
    playing = true;
    playButton.textContent = "暂停";
    updateTimeline();
  });
  cameraButton.addEventListener("click", () => fitCamera(camera, controls, root));
  timeline.addEventListener("input", () => {
    mixer.setTime(Number(timeline.value));
    root.updateMatrixWorld(true);
    surrogateSkin?.update();
    boneHighlights?.update();
    coloredSkeleton.update();
    updateTimeline();
  });
  speedSelect.addEventListener("change", () => {
    playbackSpeed = Number(speedSelect.value) || 1;
  });
  skeletonToggle.addEventListener("change", () => {
    coloredSkeleton.group.visible = skeletonToggle.checked;
  });
  meshToggle.addEventListener("change", () => {
    setMeshVisibility(root, meshToggle.checked);
    if (surrogateSkin) surrogateSkin.group.visible = meshToggle.checked;
  });

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(stage);
  resize();
  frameRequest = requestAnimationFrame(animate);

  const viewer = {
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
      boneHighlights?.dispose();
      surrogateSkin?.dispose();
      coloredSkeleton.dispose();
      grid.geometry.dispose();
      grid.material.dispose();
      renderer.dispose();
      activeViewers.delete(viewer);
    },
  };
  activeViewers.add(viewer);
  return viewer;
}
