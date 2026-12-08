// Integration: render to root.innerHTML, then bind. onChange receives an immutable
// { project, annotations } snapshot. The parent owns persistence and navigation.
import {problemBundles} from './problem-bundles.mjs';
const array = (value) => Array.isArray(value) ? value : [];
const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const copy = (value) => structuredClone(value);
const known = (value) => value == null || value === "" ? "unknown" : value;
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const chapter = (value) => ["3", "4", "5"].includes(String(value)) ? String(value) : "3";
const status = (value) => ["planned", "collected", "verified"].includes(value) ? value : "planned";
const uid = (prefix) => `${prefix}-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;
const TABS = { assets: "图示材料", issues: "研究问题", evidence: "证据记录", preparation: "采集准备", output: "输出" };
const PREPARATION = {
  captureDate: "采集日期", performer: "演员", footwearConditionNote: "鞋具条件", protocolVersion: "方案版本",
  markerPlan: "点位方案", equipmentCheck: "设备核对", videoPlan: "同步视频计划", referenceMeasurement: "参考测量",
  teacherReviewPlan: "教师评价计划", pendingNotes: "待确认事项",
};
const EVIDENCE = { teacherQuote: "教师原话", performerQuote: "演员自述", videoObservation: "视频观察", researcherInterpretation: "研究者解释" };
const SOURCES = { "教师评价": "教师评价", "演员自述": "演员自述", "视频复核": "视频复核", "研究者记录": "研究者记录" };
const STATES = { planned: "计划", collected: "已收集", verified: "已复核" };
const METRICS = {
  validFrames:['有效坐标帧','帧'],selectedFrames:['选段原始帧','帧'],excludedFrames:['人工排除帧','帧'],missingCells:['缺失单元数','单元'],totalCells:['检查单元总数','单元'],
  samples: ["采样点数", "帧"], duration: ["片段时长", "s"], estimatedSteps: ["估计步数", "步"], cadence: ["估计步频", "步/min"],
  leftPath: ["左足路径长度", "mm"], rightPath: ["右足路径长度", "mm"], pelvisLateralRange: ["骨盆横向范围", "mm"], pelvisVerticalRange: ["骨盆垂直范围", "mm"],
  trunkStability: ["躯干倾角标准差", "°"], leftSupportRatio: ["左足估计支撑占比", "%"], rightSupportRatio: ["右足估计支撑占比", "%"],
  hipKneeCoordination: ["髋膝相关系数", "1"], kneeAnkleCoordination: ["膝踝相关系数", "1"], missingRate: ["缺失率", "%"], spikeRate: ["速度跳变率", "%"], mappingCoverage: ["映射覆盖率", "%"],
  floorGap: ["左右低位参考差", "mm"], footFloorMean: ["足部低位参考均值", "mm"], leftFloor: ["左足低位参考", "mm"], rightFloor: ["右足低位参考", "mm"],
  supportHeightVariability: ["估计支撑高度标准差", "mm"], footPitchMean: ["足部俯仰均值", "°"], footPitchAbsoluteMean: ["足部俯仰绝对值均值", "°"], footPitchVariability: ["足部俯仰标准差", "°"],
  pelvisSupportDistanceMean: ["骨盆至支撑足距离均值", "mm"], pelvisSupportDistanceVariability: ["骨盆至支撑足距离标准差", "mm"], thighLengthMean: ["大腿骨段均长", "mm"], shankLengthMean: ["小腿骨段均长", "mm"], footLengthMean: ["足部骨段均长", "mm"],
};
const ISSUE_HEADERS = ["id", "title", "chapter", "status", "timeStart", "timeEnd", "trialId", "versionId", "notes"];
const EVIDENCE_HEADERS = ["id", "trialId", "versionId", "issueId", "source", "status", "timeStart", "timeEnd", ...Object.keys(EVIDENCE), "quote", "text", "interpretation", "mediaRef"];

export function normalizeThesisAssets(assets) {
  return array(assets).map((value) => {
    const item = object(value);
    return { ...copy(item), id: String(item.id ?? ""), title: String(item.title ?? ""), chapter: chapter(item.chapter),
      trialId: known(item.trialId), revisionId: known(item.revisionId), selection: item.selection == null ? "unknown" : copy(item.selection),
      processingSettings: item.processingSettings == null ? "unknown" : copy(item.processingSettings),
      sourceFingerprint: item.sourceFingerprint == null ? "unknown" : copy(item.sourceFingerprint),
      imageUrl: typeof item.imageUrl === "string" ? item.imageUrl : "",
      imageDataUrl: typeof item.imageDataUrl === "string" ? item.imageDataUrl : "", status: status(item.status), note: String(item.note ?? ""), removed: item.removed === true };
  });
}

// Legacy fields remain in the record; only the view gets independent text slots.
export function adaptThesisAnnotation(value) {
  const item = copy(object(value));
  const legacyField = { "教师评价": "teacherQuote", "演员自述": "performerQuote", "视频复核": "videoObservation", teacher: "teacherQuote", performer: "performerQuote", video: "videoObservation" }[item.source];
  const result = { ...item, teacherQuote: item.teacherQuote ?? "", performerQuote: item.performerQuote ?? "", videoObservation: item.videoObservation ?? "",
    researcherInterpretation: item.researcherInterpretation ?? item.interpretation ?? "", timeStart: item.timeStart ?? item.time ?? "" };
  if (legacyField && item[legacyField] == null) result[legacyField] = item.quote ?? item.text ?? "";
  return result;
}

export function buildThesisBundle(context = {}) {
  const project = object(context.project), trial = object(context.trial);
  const batch = array(project.batches).find((item) => item.id === project.activeBatchId);
  return copy({ schema: "jingju-thesis-materials", schemaVersion: 1,
    project: { id: known(project.id), title: known(project.title), caseStudy: known(project.caseStudy), activeBatchId: known(project.activeBatchId) },
    batch: batch ?? "unknown", trial: { id: known(trial.id), name: known(trial.name), metadata: trial.metadata ?? "unknown" },
    source: known(trial.source), sourceHash: known(trial.sourceFingerprint?.sha256), sourceFingerprint: trial.sourceFingerprint ?? "unknown",
    mapping: trial.mapping ?? "unknown", parameters: context.settings ?? trial.processingSettings ?? "unknown", sourceSettings: trial.sourceSettings ?? "unknown",
    processingVersions: trial.processingVersions ?? "unknown", processingAudit: trial.processingRevisions ?? "unknown", revisionId: known(trial.activeProcessingVersionId), heightCalibration: trial.heightCalibration ?? "unknown",
    comparability: context.comparison ?? "unknown", metrics: context.metrics?.summary ?? context.metrics ?? "unknown", metricUnits: context.metrics?.units ?? {},
    algorithmVersion:context.metrics?.algorithmVersion || trial.processingSettings?.algorithmVersion || 'kinematics-v2',
    lowReference:context.metrics?.lowReference || trial.lowReference || null,exclusions:trial.processingSettings?.excludedRanges || [],
    durationBasis:'原始采集时间中所选区间首末有效时间之差；排除不拼接时间',
    videoAssociation:trial.videoAssociation || null,capturePlan:project.capturePlan || [],problems:problemBundles(project,context.annotations || []),
    preparation: { ...Object.fromEntries(Object.keys(PREPARATION).map((key) => [key, ""])), ...object(project.preparation), technicalStatus: status(project.preparation?.technicalStatus), performanceStatus: status(project.preparation?.performanceStatus) },
    issues: array(project.researchIssues), annotations: array(context.annotations), assets: normalizeThesisAssets(project.thesisAssets),
  });
}

export function csvContent(rows = []) {
  return array(rows).map((row) => array(row).map((value) => `"${String(value == null ? "unknown" : typeof value === "object" ? JSON.stringify(value) : value).replace(/"/g, '""')}"`).join(",")).join("\r\n");
}

function table(headers, records) {
  return csvContent([headers, ...records.map((record) => headers.map((key) => record[key]))]);
}

export function createThesisMarkdown(bundle) {
  // Text is a record of supplied material, never a generated experiment finding.
  const text = (value) => String(known(value)).replace(/([\\`*_[\]<>#|])/g, "\\$1").replace(/\r?\n/g, "  \n");
  const json = (value) => JSON.stringify(value ?? "unknown", null, 2).replace(/`/g, "\\u0060");
  const sections = ["# 实验材料记录", `项目 ${text(bundle.project?.title)} (${text(bundle.project?.id)})`,
    `采集条目 ${text(bundle.trial?.id)}`, `来源 ${text(bundle.source)}`, `SHA-256 ${text(bundle.sourceHash)}`,
    "## 采集准备", ...Object.entries(PREPARATION).map(([key, label]) => `${label} ${text(bundle.preparation?.[key])}`),
    `技术材料状态 ${text(bundle.preparation?.technicalStatus ?? "planned")}`,
    `表演材料状态 ${text(bundle.preparation?.performanceStatus ?? "planned")}`];
  sections.push('## 指标记录',['| 指标 | 数值 | 单位 |','| --- | --- | --- |',...metricRows(bundle).map(([label,value,unit])=>`| ${text(label)} | ${text(value)} | ${text(unit)} |`)].join('\n'));
  sections.push('## 章节材料索引',...(bundle.assets || []).filter(asset=>!asset.removed).map(asset=>`- 第${chapter(asset.chapter)}章 · ${text(asset.title)} · ${text(asset.revisionId)}${asset.imageFile ? ` · ${text(asset.imageFile)}` : ''}`));
  for (const [label, value] of [["批次", bundle.batch], ["字段映射", bundle.mapping], ["处理参数", bundle.parameters], ["处理版本", bundle.processingVersions], ["处理审计", bundle.processingAudit], ["可比条件记录", bundle.comparability], ["第三至五章研究问题", bundle.issues], ["证据原始记录", bundle.annotations], ["图示材料索引", bundle.assets?.map(({ imageDataUrl, ...asset }) => asset)]]) {
    sections.push(`## ${label}`, `\n\u0060\u0060\u0060json\n${json(value)}\n\u0060\u0060\u0060`);
  }
  sections.push("## 待核实", "科学层面的动作数据精准需要参考测量和技术复核材料支持。动作捕捉中艺术表演数据的真实性需要演员、教师与同步视频材料分别支持。记录状态由人工填写，平台显示、对齐与导出仅供材料核对。");
  return sections.join("\n\n") + "\n";
}

function imageInfo(dataUrl) {
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([a-z0-9+/\r\n]+={0,2})$/i.exec(dataUrl);
  return match ? { type: `image/${match[1].toLowerCase()}`, extension: match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase() } : null;
}

function safeImageUrl(url) {
  return typeof url === "string" && /^\/api\/research-image\?name=[a-f0-9]{64}\.png$/i.test(url) ? url : "";
}
function imageSource(asset) {
  return imageInfo(asset.imageDataUrl || "") ? asset.imageDataUrl : safeImageUrl(asset.imageUrl);
}
function metricRows(bundle) {
  return Object.entries(object(bundle.metrics)).map(([key, raw]) => {
    const item = object(raw), value = Object.hasOwn(item, "value") ? item.value : raw;
    return [METRICS[key]?.[0] ?? key, typeof value === "number" && !Number.isFinite(value) ? "unknown" : value, item.unit ?? bundle.metricUnits?.[key] ?? METRICS[key]?.[1] ?? "unknown", key];
  });
}

// Parent fetches local imageUrl assets and adds imageDataUrl to a bundle copy
// before calling this helper. Image content remains a data URL for ZIP decoding.
export function getPackageFiles(bundle) {
  const manifest = copy(bundle);
  const images = [];
  manifest.assets = array(manifest.assets).map((asset, index) => {
    const { imageDataUrl, ...record } = asset;
    const info = imageInfo(imageDataUrl || "");
    if (!info) return { ...record, imageFile: "unknown" };
    const name = `images/asset-${index + 1}.${info.extension}`;
    images.push({ name, content: imageDataUrl, type: info.type });
    return { ...record, imageFile: name };
  });
  return [
    { name: "manifest.json", content: JSON.stringify(manifest, null, 2), type: "application/json" },
    { name: "metrics.csv", content: csvContent([["metric", "value", "unit", "key"], ...metricRows(bundle)]), type: "text/csv;charset=utf-8" },
    { name: "evidence.csv", content: table(EVIDENCE_HEADERS, array(bundle.annotations).map(adaptThesisAnnotation)), type: "text/csv;charset=utf-8" },
    { name: "issues.csv", content: table(ISSUE_HEADERS, array(bundle.issues)), type: "text/csv;charset=utf-8" },
    { name: "experiment-record.md", content: createThesisMarkdown(manifest), type: "text/markdown;charset=utf-8" }, ...images,
  ];
}

function options(values, selected) {
  return Object.entries(values).map(([key, label]) => `<option value="${esc(key)}"${String(selected) === key ? " selected" : ""}>${esc(label)}</option>`).join("");
}
function field(name, label, value = "", type = "text") {
  const attrs = `name="${esc(name)}" aria-label="${esc(label)}"`;
  return `<label class="field">${esc(label)}${type === "textarea" ? `<textarea ${attrs}>${esc(value)}</textarea>` : `<input ${attrs} type="${type}" value="${esc(value)}"${type === "number" ? ' min="0" step="any"' : ""}>`}</label>`;
}
function select(name, label, values, value) {
  return `<label class="field">${esc(label)}<select name="${esc(name)}" aria-label="${esc(label)}">${options(values, value)}</select></label>`;
}
function button(action, label, extra = "", disabled = false) {
  return `<button type="button" class="button button-quiet button-small" data-tm-action="${action}" ${extra}${disabled ? " disabled" : ""}>${label}</button>`;
}
const chapters = { 3: "第三章", 4: "第四章", 5: "第五章" };
const display = value => value == null || value === '' || value === 'unknown' ? '未记录' : typeof value === 'number' ? Number.isFinite(value) ? Number.isInteger(value) ? String(value) : value.toFixed(2) : '未计算' : typeof value === 'boolean' ? value ? '已确认':'待确认' : String(value);
const details = (value) => esc(value && typeof value === "object" ? JSON.stringify(value) : display(value));
const short = (value) => value == null || value === "" || value === "unknown" ? "未记录" : String(value).length > 20 ? `${String(value).slice(0, 12)}…` : String(value);
function versionName(trial, id) {
  const index=array(trial?.processingVersions).findIndex(item=>item.id===id);
  return index<0?short(id):`R${index+1}`;
}
function provenance(asset) {
  const source = /^\/api\/download-export\?name=[0-9a-f]{64}\.zip$/.test(asset.figureBundleUrl || '') ? `<a href="${esc(asset.figureBundleUrl)}" download>下载图表与完整来源</a>` : '';
  return `<details class="tm-provenance"><summary>来源与处理信息</summary><dl>${Object.entries({ trialId: "采集条目", revisionId: "处理版本", selection: "选取区间", processingSettings: "处理参数", sourceFingerprint: "来源指纹", renderer: "出图组件", chartConfiguration: "图表配置" }).filter(([key])=>asset[key]!=null || !['renderer','chartConfiguration'].includes(key)).map(([key, label]) => `<div><dt>${label}</dt><dd>${details(asset[key])}</dd></div>`).join("")}</dl>${source}</details>`;
}
function assetSummary(asset, trial) {
  const selection = object(asset.selection);
  const start=selection.start ?? selection.timeStart,end=selection.end ?? selection.timeEnd;
  const time = selection.a && selection.b ? `A ${display(selection.a.start)}–${display(selection.a.end)} 秒 / B ${display(selection.b.start)}–${display(selection.b.end)} 秒` : start != null ? `${Number(start).toFixed(2)}–${Number(end ?? start).toFixed(2)} 秒` : "区间见来源记录";
  return `<p class="tm-meta">${esc(chapters[asset.chapter])} · ${esc(time)} · ${esc(versionName(trial, asset.revisionId))} · ${esc(STATES[status(asset.status)])}</p>`;
}
function reportPreview(context) {
  const bundle = buildThesisBundle(context), prep = bundle.preparation;
  const metadataLabels = { performer: "演员", footwear: "鞋具条件", play: "剧目", role: "角色", passage: "动作段落", markerPlan: "点位方案", captureDate: "采集日期", notes: "采集备注" };
  const definitions = (entries) => `<dl>${entries.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${details(value)}</dd></div>`).join("")}</dl>`;
  const evidence = array(bundle.annotations).map(adaptThesisAnnotation);
  const evidenceSection = (title, fields) => `<section><h3>${title}</h3>${evidence.filter((item) => fields.some((key) => item[key])).map((item) => `<article><p class="tm-meta">${esc(known(item.source))} · ${esc(item.timeStart ?? "未记录")} 秒 · ${esc(versionName(context.trial, item.versionId))} · ${esc(STATES[status(item.status)])}</p>${fields.filter((key) => item[key]).map((key) => `<p><strong>${EVIDENCE[key]}</strong> ${esc(item[key])}</p>`).join("")}</article>`).join("") || "<p>尚无材料</p>"}</section>`;
  return `<article class="tm-report" aria-label="实验材料记录预览"><h2>实验材料记录</h2><p>${esc(known(bundle.project.title))} · ${esc(known(bundle.trial.name))}</p>
    <section><h3>采集条件</h3>${definitions(Object.entries(metadataLabels).map(([key,label])=>[label,object(bundle.trial.metadata)[key] || prep[key] || (key==='footwear'?prep.footwearConditionNote:'')]))}</section>
    <section><h3>来源与处理记录</h3>${definitions([['项目标识',bundle.project.id],['批次标识',bundle.batch?.id],['采集条目标识',bundle.trial.id],['原始文件',bundle.source],['SHA-256',bundle.sourceHash],['数据状态',bundle.heightCalibration?.applied?'整体平移派生':'原始解析'],['处理版本',versionName(context.trial,bundle.revisionId)],['采样率 Hz',bundle.parameters?.fps],['坐标单位',bundle.parameters?.unit],['垂直轴',bundle.parameters?.verticalAxis],['平滑窗口 帧',bundle.parameters?.smoothing],['估计支撑速度阈值 mm/s',bundle.parameters?.supportSpeed],['估计支撑高度阈值 mm',bundle.parameters?.supportHeight],['A/B 可比性',bundle.comparability?.gate?.label]])}<details class="tm-provenance"><summary>完整字段映射与处理版本</summary><pre>${details({mapping:bundle.mapping,versions:bundle.processingVersions,comparability:bundle.comparability})}</pre></details></section>
    <section><h3>已有指标</h3><div class="table-wrap"><table><thead><tr><th>指标</th><th>数值</th><th>单位</th></tr></thead><tbody>${metricRows(bundle).map(([label, value, unit]) => `<tr><th scope="row">${esc(label)}</th><td>${details(value)}</td><td>${esc(unit)}</td></tr>`).join("") || '<tr><td colspan="3">尚无指标</td></tr>'}</tbody></table></div></section>
    <section><h3>科学层面的动作数据精准</h3>${definitions([["技术材料状态", STATES[status(prep.technicalStatus)]], ["点位方案", prep.markerPlan], ["设备核对", prep.equipmentCheck], ["参考测量", prep.referenceMeasurement]])}</section>
    ${evidenceSection("技术观察与研究者解释", ["videoObservation", "researcherInterpretation"])}
    <section><h3>动作捕捉中艺术表演数据的真实性</h3>${definitions([["表演材料状态", STATES[status(prep.performanceStatus)]], ["同步视频计划", prep.videoPlan], ["教师评价计划", prep.teacherReviewPlan]])}</section>
    ${evidenceSection("教师原话与演员自述", ["teacherQuote", "performerQuote"])}
    ${evidence.filter((item) => (item.quote || item.text) && !Object.keys(EVIDENCE).some((key) => item[key])).map((item) => `<blockquote>${esc(item.quote ?? item.text)}</blockquote>`).join("")}
    <section><h3>研究问题</h3>${bundle.issues.map((item) => `<p><strong>${esc(item.title)}</strong> · ${esc(chapters[chapter(item.chapter)])} · ${esc(item.status === "reviewed" ? "已复核" : "待核对")}<br>${esc(item.notes)}</p>`).join("") || "<p>尚无问题记录</p>"}</section>
    <section><h3>图示材料</h3>${bundle.assets.filter((asset) => !asset.removed).map((asset) => `<figure>${imageSource(asset) ? `<img src="${esc(imageSource(asset))}" alt="${esc(asset.title)}">` : "<p>图像待补充</p>"}<figcaption>${esc(asset.title)}${assetSummary(asset, context.trial)}${esc(asset.note)}</figcaption>${provenance(asset)}</figure>`).join("") || "<p>尚无图示材料</p>"}</section></article>`;
}

export function renderThesisMaterials(context = {}) {
  const project = object(context.project), tab = Object.hasOwn(TABS, context.tab) ? context.tab : "assets";
  const issues = array(project.researchIssues), evidence = array(context.annotations);
  let body = "";
  if (tab === "assets") {
    const assets = normalizeThesisAssets(project.thesisAssets);
    body = `<div class="form-actions">${select("chapterFilter", "章节筛选", { all: "全部章节", ...chapters }, "all")}${button("analysis", "前往单条分析", "", !context.onNavigate)}${button("capture", "保存当前图示", "", !context.onCaptureAsset)}</div>
      <p data-tm-empty${assets.length ? " hidden" : ""}>尚无图示材料</p>
      ${assets.map((asset, index) => `<article class="annotation-card" data-tm-asset="${index}" data-chapter="${asset.chapter}">
        <h3>${esc(asset.title || "未命名图示")}</h3>${asset.removed ? '<span role="status">已移除</span>' : ""}
        ${assetSummary(asset, context.trial)}${imageSource(asset) ? `<img src="${esc(imageSource(asset))}" alt="${esc(asset.title || "图示")}" loading="lazy">` : ""}
        ${provenance(asset)}
        ${select("assetChapter", "章节", chapters, asset.chapter)}${select("assetStatus", "材料状态", STATES, asset.status)}${field("assetNote", "备注", asset.note, "textarea")}
        ${button(asset.removed ? "restore-asset" : "remove-asset", asset.removed ? "恢复材料" : "移除材料", `data-index="${index}"`)}
      </article>`).join("")}`;
  } else if (tab === "issues" || tab === "evidence") {
    const isIssue = tab === "issues";
    body = `${isIssue?`<details><summary>问题证据索引</summary><div class="table-wrap"><table><thead><tr><th>问题</th><th>章节</th><th>图示</th><th>证据</th><th>待补材料</th></tr></thead><tbody>${problemBundles(project,context.annotations || []).map(p=>`<tr><td>${esc(p.issue.title)}</td><td>${esc(p.chapter)}</td><td>${p.assets.length}</td><td>${p.evidence.length}</td><td>${esc(p.pending.join('、'))}</td></tr>`).join('')}</tbody></table></div></details>`:''}<form data-tm-form="${tab}"><input type="hidden" name="recordIndex" value="">
      <div class="field-grid">${isIssue ? field("title", "问题标题") + select("chapter", "章节", chapters, "3") + select("status", "状态", { open: "待核对", reviewed: "已复核" }, "open") : select("source", "来源", SOURCES, "研究者记录") + select("status", "材料状态", STATES, "planned") + select("issueId", "关联问题", { "": "未关联", ...Object.fromEntries(issues.map((item, index) => [item.id || `index-${index}`, item.title || "未命名问题"])) }, "")}
      ${select("versionId", "处理版本", { "": "未记录", ...Object.fromEntries(array(context.trial?.processingVersions).map((item) => [item.id, item.name || short(item.id)])) }, context.trial?.activeProcessingVersionId ?? "")}${field("timeStart", "开始时间 秒", "", "number")}${field("timeEnd", "结束时间 秒", "", "number")}</div>
      <details class="tm-provenance"><summary>来源与处理信息</summary>${field("trialId", "采集条目", context.trial?.id)}</details>
      ${isIssue ? field("notes", "记录", "", "textarea") : field("mediaRef", "媒体来源或关键帧") + Object.entries(EVIDENCE).map(([key, label]) => field(key, label, "", "textarea")).join("")}
      <p data-tm-error role="alert"></p><div class="form-actions"><button class="button button-primary" type="submit">保存</button>${button("reset-editor", "清空编辑")}</div></form>
      ${(isIssue ? issues : evidence).map((raw, index) => { const item = isIssue ? raw : adaptThesisAnnotation(raw); return `<article class="annotation-card">
        <h3>${esc(isIssue ? item.title : known(item.source))}</h3><p>${isIssue ? `${esc(chapters[chapter(item.chapter)])} · ${esc(item.status || "open")}` : Object.entries(EVIDENCE).map(([key, label]) => `<strong>${label}</strong> ${esc(item[key])}`).join("<br>")}</p>
        ${!isIssue && (item.quote || item.text) ? `<blockquote>${esc(item.quote ?? item.text)}</blockquote>` : ""}
        ${isIssue ? `<p>${esc(item.notes)}</p>` : ""}<p class="tm-meta">${esc(item.timeStart ?? "未记录")} / ${esc(item.timeEnd ?? "未记录")} 秒 · ${esc(versionName(context.trial, item.versionId))}${isIssue ? "" : ` · ${esc(STATES[status(item.status)])}`}</p>
        ${button("edit-record", "编辑", `data-index="${index}"`)}${isIssue ? button("remove-issue", "删除问题", `data-index="${index}"`) : ""}${button("seek", "定位", `data-kind="${tab}" data-index="${index}"`, !context.onSeek || item.timeStart === "" || item.timeStart == null || !Number.isFinite(Number(item.timeStart)))}
      </article>`; }).join("") || "<p>尚无记录</p>"}`;
  } else if (tab === "preparation") {
    const prep = object(project.preparation);
    const group = (label, keys, stateKey) => `<fieldset><legend>${label}</legend>${stateKey ? select(stateKey, "材料状态", { planned: "计划", collected: "已收集", verified: "已复核" }, status(prep[stateKey])) : ""}<div class="field-grid">${keys.map((key) => field(key, PREPARATION[key], prep[key] ?? "", key === "captureDate" ? "date" : "textarea")).join("")}</div></fieldset>`;
    body = `<form data-tm-form="preparation">${group("采集安排", ["captureDate", "performer", "footwearConditionNote", "protocolVersion"])}${group("科学层面的动作数据精准", ["markerPlan", "equipmentCheck", "referenceMeasurement"], "technicalStatus")}${group("动作捕捉中艺术表演数据的真实性", ["videoPlan", "teacherReviewPlan"], "performanceStatus")}${field("pendingNotes", PREPARATION.pendingNotes, prep.pendingNotes, "textarea")}<button type="submit" class="button button-primary">保存准备记录</button></form>`;
  } else {
    body = `<div class="form-actions tm-output-actions">${button("export", "导出材料包", "", !context.onExportBundle)}${button("markdown", "下载实验记录", "", !context.downloadBlob)}${button("print", '打印', "", !context.onPrint)}</div>${reportPreview(context)}`;
  }
  return `<section class="thesis-materials" aria-label="论文材料"><nav aria-label="论文材料视图" class="form-actions">${Object.entries(TABS).map(([key, label]) => button("tab", label, `data-tab="${key}" aria-pressed="${tab === key}"`)).join("")}</nav><div data-tm-body>${body}</div></section>`;
}

const bindings = new WeakMap();

// Rebinding replaces this module's listeners only. The returned function disposes them.
// onTab(key); onNavigate('analysis'); onSeek(seconds, record);
// onCaptureAsset(); onExportBundle(bundle); onPrint(bundle);
// downloadBlob(blob, filename). Creation of screenshots and ZIPs stays with parent.
export function bindThesisMaterials(root, context = {}) {
  bindings.get(root)?.();
  let current = { ...context, project: copy(object(context.project)), annotations: copy(array(context.annotations)) };
  let undoIssue = null;
  function redraw() { root.innerHTML = renderThesisMaterials(current); }
  function save(project = current.project, annotations = current.annotations) {
    current = { ...current, project, annotations };
    redraw();
    context.onChange?.(copy({ project, annotations }));
  }
  function click(event) {
    const target = event.target.closest?.("[data-tm-action]");
    if (!target || !root.contains(target) || target.disabled) return;
    const action = target.dataset.tmAction, index = Number(target.dataset.index);
    const form = root.querySelector("[data-tm-form]");
    const isIssue = form?.dataset.tmForm === "issues";
    if (action === "tab") {
      current.tab = target.dataset.tab;
      redraw();
      context.onTab?.(current.tab);
    } else if (action === "analysis") context.onNavigate?.("analysis");
    else if (action === "capture") context.onCaptureAsset?.();
    else if (action === "export") context.onExportBundle?.(buildThesisBundle(current));
    else if (action === "print") context.onPrint?.(buildThesisBundle(current));
    else if (action === "markdown") context.downloadBlob?.(new Blob([createThesisMarkdown(buildThesisBundle(current))], { type: "text/markdown;charset=utf-8" }), "experiment-record.md");
    else if (action === "reset-editor") { form?.reset(); if (form) form.elements.namedItem("recordIndex").value = ""; }
    else if (action === "edit-record") {
      const record = isIssue ? array(current.project.researchIssues)[index] : adaptThesisAnnotation(current.annotations[index]);
      if (!record || !form) return;
      form.reset();
      for (const control of form.elements) {
        if (!control.name || control.name === "recordIndex") continue;
        const value = record[control.name] ?? (control.name === "status" ? (isIssue ? "open" : "planned") : "");
        // Imported sources and versions can be absent from today's option lists.
        if (control.tagName === "SELECT" && !Array.from(control.options).some((option) => option.value === String(value))) {
          const option = control.ownerDocument.createElement("option");
          option.value = value; option.textContent = short(value); control.add(option);
        }
        control.value = value;
      }
      form.elements.namedItem("recordIndex").value = String(index);
      form.querySelector("input:not([type=hidden]),textarea,select")?.focus();
    } else if (action === "remove-issue") {
      const records = [...array(current.project.researchIssues)];
      if (!records[index]) return;
      undoIssue = { record: records.splice(index, 1)[0], index };
      save({ ...current.project, researchIssues: records });
      root.querySelector("[data-tm-body]")?.insertAdjacentHTML("afterbegin", button("undo-issue", "撤销删除问题"));
    } else if (action === "undo-issue" && undoIssue) {
      const records = [...array(current.project.researchIssues)];
      records.splice(undoIssue.index, 0, undoIssue.record); undoIssue = null;
      save({ ...current.project, researchIssues: records });
    } else if (action === "remove-asset" || action === "restore-asset") {
      const assets = normalizeThesisAssets(current.project.thesisAssets);
      if (!assets[index]) return;
      assets[index].removed = action === "remove-asset";
      save({ ...current.project, thesisAssets: assets });
    } else if (action === "seek") {
      const record = target.dataset.kind === "issues" ? array(current.project.researchIssues)[index] : adaptThesisAnnotation(current.annotations[index]);
      if (record && record.timeStart !== "" && record.timeStart != null && Number.isFinite(Number(record.timeStart))) context.onSeek?.(Number(record.timeStart), copy(record));
    }
  }
  function change(event) {
    const control = event.target;
    if (control.name === "chapterFilter") {
      let visible = 0;
      root.querySelectorAll("[data-tm-asset]").forEach((node) => { node.hidden = control.value !== "all" && node.dataset.chapter !== control.value; if (!node.hidden) visible++; });
      root.querySelector("[data-tm-empty]").hidden = visible > 0;
      return;
    }
    const row = control.closest?.("[data-tm-asset]");
    if (!row || !["assetChapter", "assetNote", "assetStatus"].includes(control.name)) return;
    const assets = normalizeThesisAssets(current.project.thesisAssets), index = Number(row.dataset.tmAsset);
    if (!assets[index]) return;
    const key = { assetChapter: "chapter", assetNote: "note", assetStatus: "status" }[control.name];
    assets[index][key] = key === "chapter" ? chapter(control.value) : key === "status" ? status(control.value) : control.value;
    save({ ...current.project, thesisAssets: assets });
  }
  function submit(event) {
    const form = event.target;
    if (!form.matches?.("[data-tm-form]")) return;
    event.preventDefault();
    const values = Object.fromEntries(Array.from(form.elements).filter((el) => el.name && !el.disabled).map((el) => [el.name, el.value]));
    if (form.dataset.tmForm === "preparation") {
      save({ ...current.project, preparation: { ...object(current.project.preparation), ...values } }); return;
    }
    const isIssue = form.dataset.tmForm === "issues";
    const error = form.querySelector("[data-tm-error]");
    if (isIssue && !values.title.trim()) { error.textContent = "请填写问题标题"; return; }
    const start = values.timeStart === "" ? null : Number(values.timeStart), end = values.timeEnd === "" ? null : Number(values.timeEnd);
    if ((start != null && (!Number.isFinite(start) || start < 0)) || (end != null && (!Number.isFinite(end) || end < 0)) || (end != null && (start == null || end < start))) { error.textContent = "请核对起止时间"; return; }
    const records = [...(isIssue ? array(current.project.researchIssues) : current.annotations)];
    const index = values.recordIndex === "" ? -1 : Number(values.recordIndex);
    delete values.recordIndex;
    const record = { ...(records[index] || {}), ...values, id: records[index]?.id || uid(isIssue ? "issue" : "evidence"), timeStart: start, timeEnd: end,
      videoAssociation:copy(index<0?context.trial?.videoAssociation || null:records[index]?.videoAssociation || null),algorithmVersion:index<0?context.trial?.processingSettings?.algorithmVersion || 'kinematics-v2':records[index]?.algorithmVersion || 'kinematics-v2' };
    if (index < 0) records.push(record); else records[index] = record;
    if (isIssue) save({ ...current.project, researchIssues: records }); else save(current.project, records);
  }
  root.addEventListener("click", click); root.addEventListener("change", change); root.addEventListener("submit", submit);
  const dispose = () => { root.removeEventListener("click", click); root.removeEventListener("change", change); root.removeEventListener("submit", submit); if (bindings.get(root) === dispose) bindings.delete(root); };
  bindings.set(root, dispose);
  return dispose;
}
