import test from "node:test";
import assert from "node:assert/strict";
import { adaptThesisAnnotation, bindThesisMaterials, buildThesisBundle, createThesisMarkdown, csvContent, getPackageFiles, normalizeThesisAssets, renderThesisMaterials } from "../thesis-materials.mjs";

const png = "data:image/png;base64,aGVsbG8=";
function fixture() {
  return { project: { id: "p", activeBatchId: "b", batches: [{ id: "b", date: "" }], researchIssues: [{ id: "i", title: "脚部遮挡", chapter: "3", status: "open" }], thesisAssets: [{ id: "a", title: "足部轨迹", chapter: "4", trialId: "old-trial", revisionId: "old-revision", selection: { start: 0, end: 2 }, processingSettings: { smoothing: 3 }, sourceFingerprint: { sha256: "old-hash" }, imageDataUrl: png }] },
    trial: { id: "t", source: "capture.fbx", sourceFingerprint: { sha256: "hash" }, mapping: { x: "foot_x" }, activeProcessingVersionId: "r", processingVersions: [{ id: "r", name: "滤波版本", settings: { smoothing: 5 } }], processingRevisions: [{ id: "audit", type: "filter" }], rows: [{ privateFrame: 1 }] },
    metrics: { summary: { missingRate: 0, label: 'a,"b"\nc' }, curves: [1, 2] }, comparison: { checks: [{ status: "pending" }] }, settings: { smoothing: 5 }, annotations: [{ id: "e", source: "教师评价", quote: "原话", interpretation: "待验证", time: 0, extra: "保留" }] };
}
function freeze(value) {
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test("empty context has unknown provenance, empty arrays and an unplanned date", () => {
  const bundle = buildThesisBundle();
  for (const key of ["source", "sourceHash", "sourceFingerprint", "mapping", "parameters", "processingVersions", "comparability"]) assert.equal(bundle[key], "unknown");
  assert.equal(bundle.preparation.captureDate, "");
  assert.equal(bundle.preparation.technicalStatus, "planned");
  assert.equal(bundle.preparation.performanceStatus, "planned");
  assert.deepEqual(bundle.issues, []);
  assert.deepEqual(bundle.annotations, []);
  assert.deepEqual(bundle.assets, []);
  assert.match(renderThesisMaterials(), /尚无图示材料/);
  assert.doesNotThrow(() => buildThesisBundle({ project: { researchIssues: {}, thesisAssets: null } }));
});

test("figure packages retain frozen configuration and expose only local content-addressed source links", () => {
  const context=fixture(),asset=context.project.thesisAssets[0];
  asset.figureBundleUrl='/api/download-export?name='+ 'a'.repeat(64)+'.zip';
  asset.renderer={name:'Matplotlib',version:'3.11.2'};
  asset.chartConfiguration=[{key:'height',range:[1,2],series:[{label:'Left'}]}];
  const html=renderThesisMaterials(context);
  assert.ok(html.includes('下载图表与完整来源'));
  assert.ok(html.includes('Matplotlib'));
  const bundle=buildThesisBundle(context);
  assert.deepEqual(bundle.assets[0].chartConfiguration,asset.chartConfiguration);
  asset.chartConfiguration[0].range[0]=9;
  assert.equal(bundle.assets[0].chartConfiguration[0].range[0],1);
  asset.figureBundleUrl='javascript:alert(1)';
  assert.ok(!renderThesisMaterials(context).includes('href="javascript:'));
});

test("bundle snapshots provenance, independent asset versions and raw evidence without modifying inputs", () => {
  const context = freeze(fixture()), bundle = buildThesisBundle(context);
  assert.equal(bundle.project.id, "p");
  assert.equal(bundle.batch.id, "b");
  assert.equal(bundle.sourceHash, "hash");
  assert.deepEqual(bundle.mapping, { x: "foot_x" });
  assert.deepEqual(bundle.parameters, { smoothing: 5 });
  assert.equal(bundle.processingVersions[0].id, "r");
  assert.equal(bundle.processingAudit[0].id, "audit");
  assert.equal(bundle.revisionId, "r");
  assert.equal(bundle.comparability.checks[0].status, "pending");
  assert.equal(bundle.assets[0].revisionId, "old-revision");
  assert.equal(bundle.assets[0].trialId, "old-trial");
  assert.equal(bundle.assets[0].processingSettings.smoothing, 3);
  assert.equal(bundle.annotations[0].quote, "原话");
  assert.equal("rows" in bundle.trial, false);
  bundle.assets[0].processingSettings.smoothing = 99;
  bundle.annotations[0].quote = "changed";
  assert.equal(context.project.thesisAssets[0].processingSettings.smoothing, 3);
  assert.equal(context.annotations[0].quote, "原话");
});

test("asset normalization is deterministic, preserves extensions and never borrows current provenance", () => {
  const source = freeze([{ title: "图", extra: { x: 1 } }, { chapter: 5, removed: true }]);
  const assets = normalizeThesisAssets(source);
  assert.deepEqual(assets, normalizeThesisAssets(source));
  assert.equal(assets[0].revisionId, "unknown");
  assert.equal(assets[0].sourceFingerprint, "unknown");
  assert.equal(assets[0].chapter, "3");
  assert.equal(assets[1].chapter, "5");
  assert.equal(assets[1].removed, true);
  assert.deepEqual(assets[0].extra, { x: 1 });
});

test("legacy adaptation respects source categories, explicit empty fields and independent interpretation", () => {
  for (const [source, key] of [["教师评价", "teacherQuote"], ["演员自述", "performerQuote"], ["视频复核", "videoObservation"]]) {
    const original = freeze({ source, quote: "原文", interpretation: "解释", time: 0 });
    const adapted = adaptThesisAnnotation(original);
    assert.equal(adapted[key], "原文");
    assert.equal(adapted.researcherInterpretation, "解释");
    assert.equal(adapted.timeStart, 0);
    assert.equal(original[key], undefined);
  }
  assert.equal(adaptThesisAnnotation({ source: "教师评价", quote: "旧", teacherQuote: "" }).teacherQuote, "");
  const unknown = adaptThesisAnnotation({ source: "其他", quote: "不可自动归类" });
  assert.equal(unknown.teacherQuote, "");
  assert.equal(unknown.videoObservation, "");
});

test("all rendered tabs escape untrusted content and print is callback-only", () => {
  const context = fixture();
  context.project.researchIssues[0].title = '<script>alert("x")</script>';
  context.project.thesisAssets[0].imageDataUrl = "javascript:alert(1)";
  context.annotations[0].quote = "<img onerror=attack()>";
  for (const tab of ["assets", "issues", "evidence", "preparation", "output"]) {
    const html = renderThesisMaterials({ ...context, tab });
    assert.doesNotMatch(html, /<script>|<img onerror|src="javascript:/);
    assert.doesNotMatch(html, /window\.print|onclick=/);
    assert.match(html, /aria-pressed="true"/);
  }
  const output = renderThesisMaterials({ tab: "output" });
  assert.match(output, /data-tm-action="print"[^>]* disabled/);
  assert.match(renderThesisMaterials({ tab: "invalid" }), /尚无图示材料/);
});

test("CSV quotes every header and value and retains zero, quotes, commas and line breaks", () => {
  assert.equal(csvContent([["a", "b"], [0, 'x,"y"\nz'], [null, { pending: true }]]), '"a","b"\r\n"0","x,""y""\nz"\r\n"unknown","{""pending"":true}"');
  assert.equal(csvContent([]), "");
});

test("package names are safe, manifest references images, and original evidence remains archived", () => {
  const context = fixture();
  context.project.thesisAssets[0].id = "../../evil";
  context.project.thesisAssets.push({ imageDataUrl: "data:image/svg+xml;base64,PHN2Zz4=" });
  const bundle = freeze(buildThesisBundle(context));
  const files = getPackageFiles(bundle);
  assert.deepEqual(files.map((file) => file.name), ["manifest.json", "metrics.csv", "evidence.csv", "issues.csv", "experiment-record.md", "images/asset-1.png"]);
  assert.ok(files.every((file) => typeof file.content === "string" && typeof file.type === "string"));
  const manifest = JSON.parse(files[0].content);
  assert.equal(manifest.assets[0].imageFile, "images/asset-1.png");
  assert.equal("imageDataUrl" in manifest.assets[0], false);
  assert.equal(manifest.assets[1].imageFile, "unknown");
  assert.equal(manifest.annotations[0].quote, "原话");
  assert.equal(manifest.annotations[0].teacherQuote, undefined);
  assert.equal(files.at(-1).content, png);
  assert.match(files[2].content, /"teacherQuote"/);
  assert.match(files[2].content, /原话/);
  assert.equal(bundle.assets[0].imageDataUrl, png);
});

test("Markdown records supplied material without claiming accuracy or completed collection", () => {
  const markdown = createThesisMarkdown(buildThesisBundle());
  assert.match(markdown, /科学层面的动作数据精准/);
  assert.match(markdown, /动作捕捉中艺术表演数据的真实性/);
  assert.match(markdown, /unknown/);
  assert.match(markdown, /planned/);
  assert.doesNotMatch(markdown, /已验证|证明准确|采集完成|试次|对照鞋具/);
});

// A small event surface tests the callback contract using only Node's standard
// library; real browser layout and controls can also consume the same HTML.
function harness(context) {
  const listeners = new Map();
  const controls = [];
  const error = { textContent: "" };
  const form = { dataset: { tmForm: "issues" }, elements: controls, reset() {}, matches: () => true, querySelector: (s) => s === "[data-tm-error]" ? error : null };
  controls.namedItem = (key) => controls.find((item) => item.name === key);
  const root = { innerHTML: "", contains: () => true, addEventListener: (key, fn) => listeners.set(key, fn), removeEventListener: (key, fn) => { if (listeners.get(key) === fn) listeners.delete(key); }, querySelector: (s) => s === "[data-tm-form]" ? form : s === "[data-tm-body]" ? { insertAdjacentHTML() {} } : null };
  const dispose = bindThesisMaterials(root, context);
  return { root, listeners, error, dispose,
    click(action, extras = {}) { const target = { dataset: { tmAction: action, ...extras } }; listeners.get("click")({ target: { closest: () => target } }); },
    submit(kind, values) { form.dataset.tmForm = kind; controls.splice(0, controls.length, ...Object.entries(values).map(([name, value]) => ({ name, value }))); listeners.get("submit")({ target: form, preventDefault() {} }); },
    change(name, value, index = "0") { listeners.get("change")({ target: { name, value, closest: () => ({ dataset: { tmAsset: index } }) } }); },
  };
}

test("issue CRUD validates times, preserves unknown fields and supports undo", () => {
  const original = freeze(fixture());
  let saved;
  const h = harness({ ...original, onChange: (snapshot) => { saved = snapshot; } });
  h.submit("issues", { recordIndex: "", title: "", timeStart: "", timeEnd: "" });
  assert.equal(saved, undefined);
  h.submit("issues", { recordIndex: "", title: "问题", timeStart: "2", timeEnd: "1" });
  assert.match(h.error.textContent, /起止时间/);
  h.submit("issues", { recordIndex: "", title: "问题", chapter: "5", status: "open", trialId: "t", versionId: "r", timeStart: "0", timeEnd: "1", notes: "note" });
  assert.equal(saved.project.researchIssues.length, 2);
  assert.equal(saved.project.researchIssues[1].timeStart, 0);
  const id = saved.project.researchIssues[1].id;
  h.submit("issues", { recordIndex: "1", title: "复核问题", chapter: "4", status: "reviewed", timeStart: "", timeEnd: "" });
  assert.equal(saved.project.researchIssues[1].id, id);
  assert.equal(saved.project.researchIssues[1].versionId, "r");
  h.click("remove-issue", { index: "1" });
  assert.equal(saved.project.researchIssues.length, 1);
  h.click("undo-issue");
  assert.equal(saved.project.researchIssues[1].id, id);
  assert.equal(original.project.researchIssues.length, 1);
});

test("evidence edits save independent fields while retaining legacy source records", () => {
  const original = freeze(fixture()); let saved;
  const h = harness({ ...original, onChange: (value) => { saved = value; } });
  h.submit("evidence", { recordIndex: "0", source: "教师评价", timeStart: "0", timeEnd: "", teacherQuote: "原话", performerQuote: "演员", videoObservation: "观察", researcherInterpretation: "解释", issueId: "i", versionId: "r" });
  assert.equal(saved.annotations[0].quote, "原话");
  assert.equal(saved.annotations[0].interpretation, "待验证");
  assert.equal(saved.annotations[0].extra, "保留");
  assert.equal(saved.annotations[0].performerQuote, "演员");
  assert.equal(original.annotations[0].performerQuote, undefined);
  h.submit("evidence", { recordIndex: "", source: "记录", timeStart: "", timeEnd: "", teacherQuote: "", performerQuote: "", videoObservation: "", researcherInterpretation: "" });
  assert.equal(saved.annotations.length, 2);
});

test("asset edits and removal are immutable and reversible without losing provenance or image", () => {
  const original = freeze(fixture()); let saved;
  const h = harness({ ...original, onChange: (value) => { saved = value; } });
  h.change("assetChapter", "5"); h.change("assetNote", "复核");
  h.click("remove-asset", { index: "0" });
  assert.equal(saved.project.thesisAssets[0].removed, true);
  h.click("restore-asset", { index: "0" });
  assert.equal(saved.project.thesisAssets[0].removed, false);
  assert.equal(saved.project.thesisAssets[0].imageDataUrl, png);
  assert.equal(saved.project.thesisAssets[0].revisionId, "old-revision");
  assert.equal(saved.project.thesisAssets[0].chapter, "5");
  assert.equal(saved.project.thesisAssets[0].note, "复核");
  assert.equal(original.project.thesisAssets[0].chapter, "4");
});

test("preparation saves only entered values and independently selected states", () => {
  let saved; const h = harness({ project: { preparation: { custom: 1 } }, onChange: (value) => { saved = value; } });
  h.submit("preparation", { captureDate: "", performer: "", technicalStatus: "verified", performanceStatus: "planned" });
  assert.deepEqual(saved.project.preparation, { custom: 1, captureDate: "", performer: "", technicalStatus: "verified", performanceStatus: "planned" });
});

test("actions call parent contracts, rebinding and disposal never duplicate listeners", () => {
  const calls = [], context = { ...fixture(), onTab: (v) => calls.push(["tab", v]), onNavigate: (v) => calls.push(["navigate", v]), onCaptureAsset: () => calls.push(["capture"]), onExportBundle: (v) => calls.push(["export", v.schema]), onPrint: (v) => calls.push(["print", v.schema]), onSeek: (time, record) => calls.push(["seek", time, record.id]), downloadBlob: (blob, name) => calls.push(["download", blob.type, name]) };
  const h = harness(context);
  h.click("tab", { tab: "evidence" }); h.click("analysis"); h.click("capture"); h.click("export"); h.click("print"); h.click("markdown"); h.click("seek", { kind: "evidence", index: "0" });
  assert.deepEqual(calls, [["tab", "evidence"], ["navigate", "analysis"], ["capture"], ["export", "jingju-thesis-materials"], ["print", "jingju-thesis-materials"], ["download", "text/markdown;charset=utf-8", "experiment-record.md"], ["seek", 0, "e"]]);
  const dispose = bindThesisMaterials(h.root, context);
  h.dispose();
  assert.equal(h.listeners.size, 3);
  dispose(); assert.equal(h.listeners.size, 0);
});

test("persisted local image URLs render only for the exact server route and hashed PNG filename", () => {
  const imageUrl = `/api/research-image?name=${"a".repeat(64)}.png`;
  for (const tab of ["assets", "output"]) {
    assert.ok(renderThesisMaterials({ project: { thesisAssets: [{ imageUrl }] }, tab }).includes(`src="${imageUrl}"`));
    for (const bad of ["https://evil.test/image.png", "//evil.test/image.png", "javascript:alert(1)", "/api/research-image?name=../secret.png", imageUrl + "&extra=x", imageUrl + "#fragment"]) {
      assert.doesNotMatch(renderThesisMaterials({ project: { thesisAssets: [{ imageUrl: bad }] }, tab }), /<img /);
    }
  }
  const bundle = buildThesisBundle({ project: { thesisAssets: [{ imageUrl }] } });
  assert.equal(getPackageFiles(bundle).length, 5);
  assert.equal(JSON.parse(getPackageFiles(bundle)[0].content).assets[0].imageUrl, imageUrl);
  bundle.assets[0].imageDataUrl = png; // Parent fetch/encode step.
  assert.equal(getPackageFiles(bundle)[5].content, png);
});

test("output is read-only and preserves independent evidence and human metric units", () => {
  const context = fixture();
  context.annotations[0] = { teacherQuote: "教师材料", performerQuote: "演员材料", videoObservation: "视频材料", researcherInterpretation: "解释材料", status: "collected" };
  const html = renderThesisMaterials({ ...context, tab: "output" });
  for (const text of ["采集条件", "缺失率", "%", "教师材料", "演员材料", "视频材料", "解释材料", "图示材料", "足部轨迹", "来源与处理信息"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /<form|<textarea|<input|<select/);
  assert.match(html, /class="tm-report"/);
  const csv = getPackageFiles(buildThesisBundle(context))[1].content;
  assert.match(csv, /"metric","value","unit","key"/);
  assert.match(csv, /"缺失率","0","%","missingRate"/);
});

test("version provenance uses processing versions only and never treats audit entries as versions", () => {
  const context = { trial: { activeProcessingVersionId: "version-current", processingVersions: [{ id: "version-current", name: "处理版本甲" }], processingRevisions: [{ id: "audit" }] } };
  const html = renderThesisMaterials({ ...context, tab: "issues" });
  assert.match(html, /value="version-current" selected>处理版本甲/);
  assert.equal(buildThesisBundle({ trial: { processingRevisions: [{ id: "audit" }] } }).processingVersions, "unknown");
  assert.equal(buildThesisBundle({ trial: { revisionId: "old" } }).revisionId, "unknown");
});

test("evidence source selector and material state are explicit, asset status changes only on edit", () => {
  const html = renderThesisMaterials({ tab: "evidence" });
  assert.match(html, /<select name="source"/);
  for (const source of ["教师评价", "演员自述", "视频复核", "研究者记录"]) assert.ok(html.includes(`<option value="${source}"`));
  assert.match(html, /value="planned" selected/);
  let saved;
  const h = harness({ ...fixture(), onChange: (value) => { saved = value; } });
  h.change("assetStatus", "collected");
  assert.equal(saved.project.thesisAssets[0].status, "collected");
  h.change("assetNote", "复核计划");
  assert.equal(saved.project.thesisAssets[0].status, "collected");
});
