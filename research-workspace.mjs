import { minMaxDownsample } from './workspace-model.mjs';
import { finiteExtent } from './research-session.mjs';
import { mountInteractiveChart } from './interactive-charts.mjs';
import { renderCapturePlan,renderImportQueue } from './capture-plan.mjs';

const esc = (value = '') => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = (value, digits = 2) => Number.isFinite(value) ? value.toFixed(digits) : '未提供';
const toolIcons = {'capture-chart':'image-plus','export-chart':'download','capture-viewer':'camera','rebind-source':'file-input','save-trial':'save','save-selection':'bookmark-plus','exclude-selection':'scissors','restore-exclusions':'undo-2','reset-selection':'maximize','new-issue':'flag','toggle-play':'play','capture-comparison':'image-plus','export-comparison':'download'};
const figureFormat = (key,label) => `<select data-figure-format="${key}" aria-label="${label}"><option>PNG</option><option>SVG</option><option>PDF</option></select>`;
const button = (action, text, attrs = '') => `${action==='export-comparison'?figureFormat('comparison','并排图导出格式'):''}<button type="button" class="button button-quiet${toolIcons[action]?' button-icon':''}" data-work-action="${action}" title="${esc(text)}" aria-label="${esc(text)}" ${attrs}>${toolIcons[action]?`<i data-lucide="${toolIcons[action]}" aria-hidden="true"></i>`:text}</button>`;
const versionLabel = (trial,id) => {const index=(trial?.processingVersions || []).findIndex(v=>v.id===id);return index<0?'版本待核对':`R${index+1}`;};
const extent = values => values.reduce(([lo,hi],v)=>Number.isFinite(v)?[Math.min(lo,v),Math.max(hi,v)]:[lo,hi],[Infinity,-Infinity]);
const field = (name, label, value, attrs = '') => `<label class="field"><span>${label}</span><input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const options = (items, value) => items.map(([id, label]) => `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(label)}</option>`).join('');
export function batchRecords(state) {
  const references = new Map((state.project.trialReferences || []).map(t => [t.id, t]));
  state.trials.forEach(t => references.set(t.id, t));
  const batch = state.project.batches.find(b => b.id === state.project.activeBatchId);
  return (batch?.trialIds || []).map(id => references.get(id)).filter(Boolean);
}
function recordTable(ctx, compact = false) {
  const {state} = ctx;
  const query = (state.ui.trialSearch || '').toLowerCase();
  const records = batchRecords(state).filter(t => `${t.name} ${t.metadata?.performer} ${t.metadata?.footwear}`.toLowerCase().includes(query)).filter(t => !state.ui.libraryStatus || state.ui.libraryStatus === 'all' || (state.ui.libraryStatus === 'loaded' ? !!t.rows : !t.rows));
  if (!records.length) return `<div class="empty-state"><p>当前批次没有符合条件的采集数据。</p>${button('new-import','导入数据')}</div>`;
  return `<div class="table-wrap"><table class="data-table library-table"><thead><tr><th>采集数据</th><th>采集对象</th><th>穿戴状态</th><th>资料状态</th>${compact ? '' : '<th>采集日期</th>'}<th>操作</th></tr></thead><tbody>${records.map(t => `<tr><td><span title="${esc(t.source || t.name)}">${esc(t.name)}</span></td><td>${esc(t.metadata?.performer || '待填写')}</td><td><span${t.metadata?.footwearConfirmed === false ? ' title="由文件名推断，尚未人工确认"' : ''}>${esc(t.metadata?.footwear || '待确认')}${t.metadata?.footwear && t.metadata?.footwearConfirmed === false ? '（待确认）' : ''}</span></td><td>${t.rows ? t.archiveName ? '已载入 · 已归档' : '已载入 · 未保存' : t.loadError ? '档案需恢复' : t.archiveName ? '已归档 · 未载入' : '待重新关联来源'}</td>${compact ? '' : `<td>${esc(t.metadata?.captureDate || '未确认')}</td>`}<td>${button(t.rows ? 'open-record' : t.archiveName && !t.loadError ? 'load-record' : 'recover-record',t.rows ? '分析' : t.archiveName && !t.loadError ? '载入' : '关联文件',`data-id="${esc(t.id)}" data-archive="${esc(t.archiveName || '')}"`)}</td></tr>`).join('')}</tbody></table></div>`;
}
export function renderProjectOverview(ctx) {
  const {state} = ctx;
  const batch = state.project.batches.find(b => b.id === state.project.activeBatchId);
  const records = batchRecords(state);
  const pending = (state.project.researchIssues || []).filter(i => i.status !== 'reviewed' && i.status !== 'resolved');
  return `<section class="overview-records"><div class="section-heading"><h3>采集资料（${records.length}）</h3><div class="page-actions">${button('materials-preparation','采集准备')}${button('library','全部资料')}</div></div>${recordTable(ctx, true)}</section>
  ${pending.length ? `<section><div class="section-heading"><h3>待复核问题（${pending.length}）</h3></div><ul class="compact-list">${pending.slice(0,5).map(i => `<li><span>${esc(i.title)}</span>${button('issue-seek','定位片段',`data-id="${esc(i.id)}"`)}</li>`).join('')}</ul></section>` : ''}
  <details class="project-editor"><summary>编辑项目与批次</summary><form data-work-form="project"><div class="field-grid">${field('title','项目名称',state.project.title)}${field('caseStudy','案例',state.project.caseStudy)}${field('batchName','批次名称',batch?.name)}${field('date','采集日期',batch?.date,'type="date"')}${field('location','地点',batch?.location)}${field('operator','操作者',batch?.operator)}${field('protocolVersion','采集方案版本',batch?.protocolVersion)}<label class="field"><span>材料阶段</span><select name="stage">${options([['planned','计划采集'],['preliminary','预实验材料'],['formal','正式采集材料']],batch?.stage || 'planned')}</select></label></div><button class="button button-primary" type="submit">保存修改</button></form></details>`;
}
export function renderCaptureLibrary(ctx) {
  const {state} = ctx;
  const tabs=`<div class="tab-bar" role="tablist" aria-label="采集资料视图">${[['plan','计划清单'],['records','已采资料']].map(([key,label])=>`<button role="tab" aria-selected="${(state.ui.libraryTab || 'records')===key}" data-work-action="library-tab" data-key="${key}">${label}</button>`).join('')}</div>`;
  if(state.ui.libraryTab==='plan')return tabs+renderCapturePlan(ctx)+renderImportQueue(ctx.importQueue || [],(state.project.capturePlan || []).filter(p=>p.batchId===state.project.activeBatchId));
  return tabs+renderLibraryRecords(ctx);
}
function renderLibraryRecords(ctx){
  const {state}=ctx;
  return `<header class="page-header"><div><h2>采集资料</h2><p>${esc(state.project.batches.find(b => b.id === state.project.activeBatchId)?.name)}</p></div>${button('new-import','新增采集数据')}</header><form class="workspace-toolbar" data-work-form="search">${field('query','搜索',state.ui.trialSearch || '', 'type="search" placeholder="名称、采集对象或穿戴状态"')}<label class="field"><span>资料状态</span><select name="status">${options([['all','全部'],['loaded','已载入'],['unloaded','未载入']],state.ui.libraryStatus || 'all')}</select></label><button class="button button-quiet">筛选</button>${button('refresh-archives','刷新本地档案')}</form>${recordTable(ctx)}<details><summary>尚未关联到项目的本地档案</summary><div class="table-wrap"><table><thead><tr><th>档案</th><th>大小</th><th>操作</th></tr></thead><tbody>${state.trialArchives.files.map(f => `<tr><td>${esc(f.name)}</td><td>${num((f.size || 0)/1048576,1)} MB</td><td>${button('load-record','载入当前批次',`data-archive="${esc(f.name)}"`)}</td></tr>`).join('')}</tbody></table></div>${state.trialArchives.error ? `<p role="alert">${esc(state.trialArchives.error)}</p>` : ''}</details><details><summary>历史对照档案</summary><ul class="compact-list">${state.comparisonArchives.files.map(f=>`<li><span>${esc(f.name)}</span>${button('load-comparison-record','载入对照',`data-archive="${esc(f.name)}"`)}</li>`).join('')}</ul>${state.comparisonArchives.error ? `<p role="alert">${esc(state.comparisonArchives.error)}。可重新关联原始文件后建立对照。</p>` : ''}</details>`;
}
export function chartDefinitions(ctx) {
  const mode=ctx.state.ui.signalMode || 'processed';
  if(mode==='raw' && ctx.rawMetrics)return processedChartDefinitions({...ctx,metrics:ctx.rawMetrics}).map(c=>({...c,signalMode:'raw',rawState:ctx.rawState,series:c.series.map(s=>({...s,label:s.label+' · 原始参考'}))}));
  const processed=processedChartDefinitions(ctx);
  if(mode!=='overlay'||!ctx.rawMetrics)return processed;
  const raw=processedChartDefinitions({...ctx,metrics:ctx.rawMetrics});
  return processed.map((c,i)=>({...c,signalMode:'overlay',rawState:ctx.rawState,series:[...c.series.map(s=>({...s,label:s.label+' · 当前处理'})),...raw[i].series.map(s=>({...s,x:s.x || raw[i].x,label:s.label+' · 原始参考',dash:[4,3]}))]}));
}
function processedChartDefinitions(ctx){
  const m = ctx.metrics;
  if (!m) return [];
  const group = ctx.state.ui.analysisGroup || 'foot';
  const line = (key, title, unit, series) => ({key,title,unit,x:m.time,series,interpolation:key==='support'?'step':'linear'});
  const colors = ['#2c625b','#9a483c','#625b91'];
  const series = (label, values, index) => ({label,values,color:colors[index]});
  if (group === 'joints') return ['left','right'].map(side => line(side+'Joint',side === 'left' ? '左侧下肢角度' : '右侧下肢角度','°',['Hip','Knee','Ankle'].map((key,i) => series(['髋','膝','踝'][i],m.angles[side+key],i))));
  if (group === 'body') return [line('pelvisHeight','骨盆垂直位置','mm',[series('骨盆',m.axes.pelvis.vertical,0)]),line('trunk','躯干倾角','°',[series('躯干',m.trunkTilt,1)])];
  if (group === 'support') return [line('speed','足部速度','mm/s',[series('左脚',m.speeds.left,0),series('右脚',m.speeds.right,1)]),line('support','估计支撑状态','状态',[series('左脚',m.support.left.map(v => v == null ? NaN : +v),0),series('右脚',m.support.right.map(v => v == null ? NaN : +v),1)])];
  return [line('height','足部垂直位置','mm',[series('左脚',m.axes.left.vertical,0),series('右脚',m.axes.right.vertical,1)]),{key:'trajectory',title:'足部俯视轨迹',unit:'mm',xUnit:'mm',series:[{...series('左脚',m.axes.left.h2,0),x:m.axes.left.h1,time:m.time},{...series('右脚',m.axes.right.h2,1),x:m.axes.right.h1,time:m.time}]}];
}
function chartHtml(config) {
  const timeChart = config.xUnit !== 'mm';
  const modes = [['cursor','mouse-pointer-2','定位'],['zoom','zoom-in','缩放'],...(!config.gate ? [['select','scan-line','分析选段']] : [])];
  return `<section class="chart-panel"><div class="panel-header"><h3>${config.title}</h3><div class="chart-tools"><select data-figure-format="${config.key}" aria-label="${config.title}导出格式"><option>PNG</option><option>SVG</option><option>PDF</option></select>${button('capture-chart','加入论文材料',`data-key="${config.key}"`)}${button('export-chart','导出论文图表及数据包',`data-key="${config.key}"`)}</div></div>
  ${timeChart ? `<div class="plot-modes" role="group" aria-label="${config.title}操作">${modes.map(([mode,icon,label])=>`<button type="button" class="button button-icon" data-plot-mode="${mode}" data-plot-key="${config.key}" aria-pressed="${mode==='cursor'}" title="${label}" aria-label="${label}"><i data-lucide="${icon}" aria-hidden="true"></i></button>`).join('')}<button type="button" class="button button-icon" data-plot-reset="${config.key}" title="重置显示范围" aria-label="重置显示范围"><i data-lucide="maximize" aria-hidden="true"></i></button></div>` : ''}
  <div class="series-toggles">${config.series.map((s,i) => `<label><input type="checkbox" data-series="${config.key}:${i}" checked><span style="color:${s.color}">${esc(s.label)}</span>${timeChart ? `<output data-series-value="${config.key}:${i}" aria-live="off"></output>` : ''}</label>`).join('')}</div><div class="chart-wrap">${timeChart ? `<p class="chart-empty" hidden>当前区间没有可用数值</p><div class="interactive-chart" data-interactive-chart="${config.key}"></div>` : `<canvas class="chart" data-work-chart="${config.key}" role="img" aria-label="${esc(config.title)}"></canvas>`}</div></section>`;
}
export function renderProcessingWorkspace(ctx) {
  const {trial,metrics:m,state} = ctx;
  if (!trial || !m) return `<div class="empty-state"><p>选择一条采集数据开始处理。</p>${button('library','打开采集资料')}</div>`;
  const time = ctx.fullMetrics?.time || m.time;
  const duration = time[time.length-1] || 0;
  const selection = trial.analysisSelection || {start:0,end:duration,excludedRanges:[]};
  const settings = ctx.settings;
  const draft = state.ui.parameterDraft?.trialId === trial.id ? state.ui.parameterDraft : state.ui.parameterFormDraft?.trialId===trial.id?state.ui.parameterFormDraft.values:settings;
  const versions = trial.processingVersions || [];
  return `<header class="page-header"><div><h2>处理分析</h2><p>${esc(trial.name)} · ${versionLabel(trial,trial.activeProcessingVersionId)} · ${esc(trial.saveState==='failed'?'保存失败，可重试':trial.saveState==='saved'?'已落盘':'未保存')} · ${esc(settings.algorithmVersion || 'kinematics-v3')}</p></div><div class="page-actions">${button('rebind-source','关联原始 FBX')}${button('save-trial','保存档案')}</div></header><div data-trial-select-slot class="workspace-toolbar"></div>
  <form class="selection-toolbar" data-work-form="selection">${field('start','开始 s',selection.start,'type="number" step="0.001" min="0"')}${field('end','结束 s',selection.end,'type="number" step="0.001" min="0" max="'+duration+'"')}<button class="button button-quiet">应用选段</button>${button('reset-selection','全段')}${button('exclude-selection','排除当前区间')}${button('restore-exclusions','恢复排除区间')}${button('save-selection','保存选段')}</form>
  <div class="workspace-toolbar"><button class="button button-icon" data-work-action="step-back" title="上一帧" aria-label="上一帧"><i data-lucide="skip-back"></i></button>${button('toggle-play','播放 / 暂停')}<button class="button button-icon" data-work-action="step-forward" title="下一帧" aria-label="下一帧"><i data-lucide="skip-forward"></i></button><label class="timeline-label">时间 <input data-work-cursor type="range" min="0" max="${duration}" step="${1/settings.fps}" value="${state.ui.cursor || 0}"></label><output data-cursor-label>${num(state.ui.cursor || 0)} s</output>${button('new-issue','记录问题')}</div>
  <div class="tab-bar" role="tablist" aria-label="分析分组">${[['foot','足部轨迹'],['support','支撑阶段'],['joints','下肢角度'],['body','骨盆与躯干'],['table','数据表']].map(([key,label])=>`<button role="tab" aria-selected="${(state.ui.analysisGroup || 'foot')===key}" data-work-action="analysis-group" data-key="${key}">${label}</button>`).join('')}</div>
  <div class="segmented-control" role="group" aria-label="数据呈现">${[['raw','原始'],['processed','当前处理'],['overlay','叠加']].map(([key,label])=>`<button data-work-action="signal-mode" data-key="${key}" aria-pressed="${(state.ui.signalMode || 'processed')===key}">${label}</button>`).join('')}</div>${ctx.rawState==='derived-baseline'&&state.ui.signalMode!=='processed'?'<p role="status">此旧档案载入时已是派生数据，原始参考不代表未经处理的原始采集数据。</p>':''}
  <div class="analysis-layout"><div class="analysis-viewer">${ctx.viewerHtml}${button('capture-viewer','保存当前关键帧')}${ctx.videoHtml || ''}</div><div class="analysis-plots">${state.ui.analysisGroup === 'table' ? renderDataRows(ctx) : chartDefinitions(ctx).map(chartHtml).join('')}</div></div>
  <div class="metric-strip"><span>选段 ${num(m.duration)} s</span><span>有效坐标 ${m.summary.validFrames ?? m.summary.samples} 帧</span><span>人工排除 ${m.summary.excludedFrames || 0} 帧</span><span>缺失 ${m.summary.missingCells ?? '未知'} / ${m.summary.totalCells ?? '未知'} 单元</span><span>左右低位参考差 ${num(m.summary.floorGap)} mm</span></div>
  ${state.ui.parameterDraft?`<section class="notice"><strong>参数预览，尚未落盘</strong><p>排除区间 ${(draft.excludedRanges || []).map(r=>`${num(r.start)}–${num(r.end)} s`).join('、') || '无'}。请在处理参数中填写原因后保存版本。</p><dl>${Object.keys(draft).filter(k=>k!=='trialId'&&k!=='excludedRanges'&&JSON.stringify(draft[k])!==JSON.stringify(settings[k])).map(k=>`<div><dt>${esc(k)}</dt><dd>${esc(settings[k])} → ${esc(draft[k])}</dd></div>`).join('')}</dl></section>`:''}
  <details class="processing-editor"><summary>处理参数与版本</summary><form data-work-form="parameters"><div class="field-grid">${field('fps','采样率 Hz',draft.fps,'type="number" min="1" max="1000"')}<label class="field"><span>坐标单位</span><select name="unit">${options([['mm','mm'],['cm','cm'],['m','m']],draft.unit)}</select></label><label class="field"><span>垂直轴</span><select name="verticalAxis">${options([['X','X'],['Y','Y'],['Z','Z']],draft.verticalAxis)}</select></label>${field('smoothing','平滑窗口 帧',draft.smoothing,'type="number" min="1" max="51"')}${field('supportSpeed','估计支撑速度阈值 mm/s',draft.supportSpeed,'type="number" min="1"')}${field('supportHeight','估计支撑高度阈值 mm',draft.supportHeight,'type="number" min="1"')}${field('spikeSpeed','速度复核阈值 mm/s',draft.spikeSpeed,'type="number" min="1"')}${field('reason','处理原因',draft.reason || '')}</div><div class="page-actions"><button class="button button-quiet" type="submit" name="intent" value="preview">预览</button><button class="button button-primary" type="submit" name="intent" value="commit">保存处理版本</button>${button('cancel-preview','取消预览')}${button('calibrate','整体高度平移')}${button('revert-calibration','撤销高度平移')}${button('edit-mapping','字段映射')}</div><p class="muted">${state.ui.parameterDraft ? '当前为参数预览，尚未保存。' : '当前显示已保存的处理参数。'} 支撑阶段为阈值估计。</p></form><div class="version-controls"><label class="field"><span>恢复处理版本</span><select data-version-choice>${options(versions.map(v => [v.id,`${versionLabel(trial,v.id)} · ${v.reason === 'baseline' ? '载入时状态' : v.reason || ''}`]),trial.activeProcessingVersionId)}</select></label>${button('restore-version','切换版本')}${button('compare-versions','比较处理前后')}</div></details>
  <details><summary>已保存选段</summary><div class="version-controls"><label class="field"><span>选段</span><select data-saved-selection>${options((state.project.analysisSelections || []).filter(s=>s.trialId===trial.id).map(s=>[s.id,`${num(s.start)}–${num(s.end)} s · ${versionLabel(trial,s.versionId)}`]),'')}</select></label>${button('restore-selection','恢复选段')}</div></details>
  <details><summary>需要复核的片段 (${ctx.findings.length})</summary><ul class="compact-list">${ctx.findings.slice(0,state.ui.findingsLimit || 100).map((f,i) => `<li><span>${esc(f.label)} · ${num(f.timeStart)}–${num(f.timeEnd)} s</span>${button('finding-seek','定位',`data-index="${i}"`)}${button('finding-issue','记录问题',`data-index="${i}"`)}</li>`).join('') || '<li>当前检查没有新增提示</li>'}</ul>${ctx.findings.length>(state.ui.findingsLimit || 100)?button('more-findings','显示更多'):''}</details>`;
}
export function renderDataRows(ctx) {
  const {trial,metrics} = ctx;
  const indices = metrics.originalIndices || trial.rows.map((_,i)=>i);
  const cursor = ctx.state.ui.cursor || 0;
  let center = ctx.fullMetrics.time.findIndex(t => t >= cursor);
  if(Number.isInteger(ctx.state.ui.focusSourceFrame))center=ctx.state.ui.focusSourceFrame;
  if (center < 0) center = 0;
  const visible = indices.filter(i => i >= center-10 && i <= center+39);
  const cols = [...new Set(Object.values(trial.mapping || {}).filter(Boolean))];
  return `<section class="chart-panel"><h3>游标附近数据</h3><div class="table-wrap"><table><thead><tr><th>原始帧</th>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${visible.map(i=>`<tr><td>${i+1}</td>${cols.map(c=>`<td>${trial.rows[i][c] == null ? '缺失' : esc(trial.rows[i][c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`;
}
export function renderResearchComparison(ctx) {
  const {state,comparison:c} = ctx;
  const revision = state.ui.comparisonMode === 'versions';
  const trials = state.trials.filter(t => batchRecords(state).some(r=>r.id===t.id));
  const choices = trials.map(t => [t.id,`${t.name} · ${t.metadata?.footwear || '状态待确认'}`]);
  const a = c?.baselineTrial, b = c?.conditionTrial;
  const aligns = state.comparison.alignment || {};
  const selector = revision ? `<label class="field"><span>处理版本 A</span><select name="versionA">${options((ctx.trial?.processingVersions || []).map(v=>[v.id,versionLabel(ctx.trial,v.id)]),state.comparison.versionA)}</select></label><label class="field"><span>处理版本 B</span><select name="versionB">${options((ctx.trial?.processingVersions || []).map(v=>[v.id,versionLabel(ctx.trial,v.id)]),state.comparison.versionB)}</select></label>` : `<label class="field"><span>A 数据</span><select name="baselineId">${options(choices,state.comparison.baselineId)}</select></label><label class="field"><span>B 数据</span><select name="conditionId">${options(choices,state.comparison.conditionId)}</select></label>`;
  return `<header class="page-header"><div><h2>对照研究</h2><p>${revision ? '同一采集数据的处理版本比较' : '穿船底靴与不穿船底靴的采集条件比较'}</p></div>${button('save-comparison','保存对照档案')}</header><div class="tab-bar" role="tablist">${[['conditions','采集条件比较'],['versions','处理版本比较']].map(([key,label])=>`<button role="tab" aria-selected="${(state.ui.comparisonMode || 'conditions')===key}" data-work-action="comparison-mode" data-key="${key}">${label}</button>`).join('')}</div><form data-work-form="comparison" class="comparison-form"><div class="field-grid">${selector}</div><details class="alignment-settings" ${aligns.a ? '' : 'open'}><summary>动作区间与对齐${aligns.a ? ` · A ${num(aligns.a.start)}–${num(aligns.a.end)} s / B ${num(aligns.b?.start)}–${num(aligns.b?.end)} s` : ''}</summary><div class="split-grid">${['a','b'].map((key,i)=>`<fieldset><legend>${key.toUpperCase()} 动作区间</legend><div class="inline-fields">${field(key+'Start','开始 s',aligns[key]?.start ?? 0,'type="number" step="0.001" min="0"')}${field(key+'End','结束 s',aligns[key]?.end ?? (i ? c?.condition?.time.at(-1) : c?.baseline?.time.at(-1)) ?? '','type="number" step="0.001" min="0"')}${field(key+'Anchor','对齐点 s',aligns[key]?.anchor ?? '', 'type="number" step="0.001" min="0" placeholder="可选"')}</div></fieldset>`).join('')}</div><div class="workspace-toolbar"><label class="field"><span>时间轴</span><select name="axis">${options([['seconds','相对对齐点时间 s'],['normalized','归一化动作进度 %']],state.comparison.axis || 'seconds')}</select></label><button class="button button-primary">应用对齐</button>${button('reset-alignment','重置区间')}</div></details></form>
  ${!c ? `<div class="empty-state"><p>${revision ? '先载入数据并保存两个处理版本。' : '从当前批次载入两条采集数据。'}</p>${button('library','打开采集资料')}</div>` : `<section class="comparison-gate"><h3>${esc(c.gate.label)}</h3><details><summary>核对条件 (${c.checks.filter(item=>item.status!=='confirmed').length} 项待处理)</summary><p>${revision ? '版本差异仅反映处理变化。' : '条件未确认时，图表和导出均标为探索性查看。'}</p><div class="table-wrap"><table><thead><tr><th>核对项</th><th>状态</th><th>记录</th></tr></thead><tbody>${c.checks.map((check,i)=>`<tr><td>${esc(check.label)}</td><td><select data-check-index="${i}" aria-label="${esc(check.label)}状态">${options([['confirmed','已确认'],['pending','待确认'],['not-met','不满足'],['unknown','未知']],check.status || 'unknown')}</select></td><td>${esc(check.detail)}</td></tr>`).join('')}</tbody></table></div></details></section><div class="metric-strip"><span>A ${esc(a.name)} · ${num(c.baseline.duration)} s</span><span>B ${esc(b.name)} · ${num(c.condition.duration)} s</span></div><div class="workspace-toolbar">${button('comparison-play','同步播放')}${button('comparison-pause','暂停')}<label class="timeline-label">定位 <input data-comparison-cursor type="range" min="0" max="100" value="${state.ui.comparisonCursor || 0}" step="0.1"></label><output data-comparison-clock>${num(state.ui.comparisonCursor || 0,1)}%</output>${button('capture-comparison','加入论文材料')}${button('export-comparison','导出并排图')}</div>${ctx.comparisonViewerHtml || ''}<div class="analysis-plots">${comparisonCharts(ctx).map(chartHtml).join('')}</div><h3>所选区间的观察值</h3><div class="table-wrap"><table><thead><tr><th>指标</th><th>A</th><th>B</th><th>B − A</th><th>单位</th></tr></thead><tbody>${[['footFloorMean','足部低位基准均值','mm'],['floorGap','左右低位基准差','mm'],['missingRate','缺失率','%'],['spikeRate','速度超阈值比例','%'],['pelvisVerticalRange','骨盆垂直范围','mm'],['footPitchAbsoluteMean','支撑期足部俯仰角绝对值均值','°']].map(([key,label,unit])=>`<tr><td>${label}</td><td>${num(c.baseline.summary[key])}</td><td>${num(c.condition.summary[key])}</td><td>${num(c.condition.summary[key]-c.baseline.summary[key])}</td><td>${unit}</td></tr>`).join('')}</tbody></table></div>${revision ? `<details><summary>参数差异</summary><div class="table-wrap"><table><thead><tr><th>参数</th><th>A</th><th>B</th></tr></thead><tbody>${(ctx.versionDifferences || []).map(item=>`<tr><td>${esc(item.label)}</td><td>${esc(item.A)}</td><td>${esc(item.B)}</td></tr>`).join('') || '<tr><td colspan="3">处理参数相同</td></tr>'}</tbody></table></div></details>` : ''}`}`;
}
export function comparisonCharts(ctx) {
  const c = ctx.comparison;
  if (!c) return [];
  const align = ctx.state.comparison.alignment || {};
  const normalized = ctx.state.comparison.axis === 'normalized';
  const xValues = (m, key) => {
    const spec = align[key] || {};
    const start = spec.start ?? m.time[0], end = spec.end ?? m.time.at(-1);
    const anchor = spec.anchor ?? start;
    return m.time.map(t => !normalized ? t-anchor : spec.anchor != null && anchor>start && anchor<end ? t <= anchor ? (t-start)/(anchor-start)*50 : 50+(t-anchor)/(end-anchor)*50 : (t-start)/(end-start || 1)*100);
  };
  return [['compareHeight','足部垂直位置','mm',(m,side)=>m.axes[side].vertical],['comparePitch','足部俯仰角','°',(m,side)=>m.footPitch[side]]].map(([key,title,unit,get])=>({key,title,unit,xUnit:normalized ? '%' : 's',series:['left','right'].flatMap(side=>[{label:`A · ${side==='left'?'左脚':'右脚'} · ${c.baselineTrial.name}`,color:'#2c625b',dash:side==='right'?[5,3]:[],x:xValues(c.baseline,'a'),values:get(c.baseline,side)},{label:`B · ${side==='left'?'左脚':'右脚'} · ${c.conditionTrial.name}`,color:'#9a483c',dash:side==='right'?[5,3]:[],x:xValues(c.condition,'b'),values:get(c.condition,side)}]),gate:c.gate.label}));
}
export function drawResearchChart(canvas, config, {cursor, hidden = new Set(), exporting = false, subtitle = ''} = {}) {
  const rect = canvas.getBoundingClientRect();
  const width = exporting ? 1400 : Math.max(280,rect.width || 640), height = exporting ? 700 : Math.max(220,rect.height || 260);
  const ratio = exporting ? 1 : Math.min(window.devicePixelRatio || 1,2);
  const cached=canvas._researchBase,hiddenKey=[...hidden].join(',');
  if(!exporting&&cached?.config===config&&cached.width===width&&cached.height===height&&cached.ratio===ratio&&cached.hiddenKey===hiddenKey){
    const g=canvas.getContext('2d');g.setTransform(1,0,0,1,0,0);g.drawImage(cached.canvas,0,0);g.scale(ratio,ratio);
    drawCursorOverlay(g,config,cursor,cached.bounds,hidden);return;
  }
  canvas.width = width*ratio; canvas.height = height*ratio;
  const g=canvas.getContext('2d'); g.scale(ratio,ratio); g.fillStyle='#ffffff'; g.fillRect(0,0,width,height);
  const p={left:70,right:24,top:exporting?132:26,bottom:exporting?80:46};
  const series=config.series.filter((_,i)=>!hidden.has(i)).map(s=>({...s,points:s.values.map((y,i)=>({x:(s.x || config.x || [])[i],y}))}));
  const xs=series.flatMap(s=>s.points.map(p=>p.x)).filter(Number.isFinite), ys=series.flatMap(s=>s.points.map(p=>p.y)).filter(Number.isFinite);
  const [xlo,xhi]=extent(xs),[ylo,yhi]=extent(ys);
  const xmin=xs.length?xlo:0,xmax=xs.length?xhi:1,ymin=ys.length?ylo:0,ymax=ys.length?yhi:1;
  const ypad=(ymax-ymin || 1)*0.06, lo=ymin-ypad,hi=ymax+ypad;
  const xp=x=>p.left+(x-xmin)/(xmax-xmin || 1)*(width-p.left-p.right),yp=y=>height-p.bottom-(y-lo)/(hi-lo)*(height-p.top-p.bottom);
  g.font=exporting?'14px sans-serif':'12px sans-serif';g.lineWidth=1;
  for(let i=0;i<=4;i++){const y=lo+(hi-lo)*i/4;g.strokeStyle='#e5e5e5';g.beginPath();g.moveTo(p.left,yp(y));g.lineTo(width-p.right,yp(y));g.stroke();g.fillStyle='#525252';g.fillText(num(y,1),5,yp(y)+4);const x=xmin+(xmax-xmin)*i/4;g.fillText(num(x,2),xp(x)-10,height-p.bottom+23);}
  g.fillStyle='#404040';g.fillText(config.unit,p.left,p.top-9);g.fillText(config.xUnit || 's',width-p.right-12,height-p.bottom+23);
  series.forEach(s=>{g.strokeStyle=s.color;g.lineWidth=exporting?2.5:1.7;g.setLineDash(s.dash || []);g.beginPath();let started=false;const points=minMaxDownsample(s.points,Math.max(300,Math.floor(width*1.5)));points.forEach(point=>{if(!Number.isFinite(point.x)||!Number.isFinite(point.y)){started=false;return;}if(!started)g.moveTo(xp(point.x),yp(point.y));else g.lineTo(xp(point.x),yp(point.y));started=true;});g.stroke();g.setLineDash([]);});
  const bounds={xmin,xmax,ymin:lo,ymax:hi,left:p.left,right:width-p.right,top:p.top,bottom:height-p.bottom,width};
  if(!ys.length){g.fillStyle='#525252';g.fillText('当前区间没有可用数值',p.left+20,p.top+45);}
  if(!exporting){const base=document.createElement('canvas');base.width=canvas.width;base.height=canvas.height;base.getContext('2d').drawImage(canvas,0,0);canvas._researchBase={canvas:base,config,width,height,ratio,hiddenKey,bounds};drawCursorOverlay(g,config,cursor,bounds,hidden);}
  if(exporting){g.fillStyle='#171717';g.font='600 20px sans-serif';g.fillText(config.title,70,35);g.font='14px sans-serif';g.fillText(subtitle,70,63);g.fillText(config.gate || '',70,height-22);series.forEach((s,i)=>{g.fillStyle=s.color;const x=70+(i%2)*650,y=88+Math.floor(i/2)*20;g.fillText(s.label,x,y,610);});}
  canvas._researchConfig=config;
  canvas._researchBounds={xmin,xmax,left:p.left,right:width-p.right,width};
}
function drawCursorOverlay(g,config,cursor,bounds,hidden) {
  if(!Number.isFinite(cursor))return;
  const xp=x=>bounds.left+(x-bounds.xmin)/(bounds.xmax-bounds.xmin || 1)*(bounds.right-bounds.left);
  if(config.xUnit!=='mm'){if(cursor<bounds.xmin||cursor>bounds.xmax)return;g.strokeStyle='#737373';g.setLineDash([3,3]);g.beginPath();g.moveTo(xp(cursor),bounds.top);g.lineTo(xp(cursor),bounds.bottom);g.stroke();g.setLineDash([]);return;}
  config.series.forEach((series,i)=>{if(hidden.has(i)||!series.time)return;let low=0,high=series.time.length-1;while(low<high){const middle=Math.floor((low+high)/2);if(series.time[middle]<cursor)low=middle+1;else high=middle;}const x=series.x[low],y=series.values[low];if(!Number.isFinite(x)||!Number.isFinite(y))return;g.fillStyle=series.color;g.beginPath();g.arc(xp(x),bounds.bottom-(y-bounds.ymin)/(bounds.ymax-bounds.ymin || 1)*(bounds.bottom-bounds.top),4,0,Math.PI*2);g.fill();});
}
export function paintWorkspaceCharts(root, ctx) {
  const configs=ctx._renderedCharts ||= ctx.state.currentView === 'comparison' ? comparisonCharts(ctx) : chartDefinitions(ctx);
  const hosts = Array.from(root.querySelectorAll('[data-interactive-chart]'));
  const synchronize = (source, time) => hosts.forEach(host => { if (host._interactive?.config.xUnit === source.xUnit) host._interactive.cursor(time); });
  const range = (source, values) => hosts.forEach(host => { if (host._interactive?.config.xUnit === source.xUnit) host._interactive.range(values); });
  for (const config of configs) {
    const host = hosts.find(h=>h.dataset.interactiveChart===config.key);
    if (!host) continue;
    const api = host._interactive || mountInteractiveChart(host, config, {
      cursor: ctx.state.ui.cursor || 0, step: 1 / (ctx.settings?.fps || 100),
      onHover: time => synchronize(config,time),
      onSeek: time => ctx.onAction(ctx.state.currentView==='comparison'?'comparison-chart-seek':'seek',{time}),
      onStep: direction => ctx.state.currentView==='analysis'?ctx.onAction(direction>0?'step-forward':'step-back',{}):ctx.onAction('comparison-step',{direction}),
      onSelect: (start,end) => ctx.onAction('selection',{start,end}),
      onRange: values => range(config,values),
    });
    const hidden = new Set(Array.from(root.querySelectorAll(`[data-series^="${config.key}:"]`)).filter(e=>!e.checked).map(e=>+e.dataset.series.split(':')[1]));
    config.series.forEach((_,i)=>{if(api.plot.series[i+1].show===hidden.has(i))api.series(i,!hidden.has(i));});
    const [lo,hi] = api.full;
    api.cursor(ctx.state.currentView==='comparison'?lo+(hi-lo)*(ctx.state.ui.comparisonCursor || 0)/100:ctx.state.ui.cursor || 0);
  }
  configs.forEach(config=>{const canvas=root.querySelector(`[data-work-chart="${config.key}"]`);if(canvas){const hidden=new Set(Array.from(root.querySelectorAll(`[data-series^="${config.key}:"]`)).filter(e=>!e.checked).map(e=>+e.dataset.series.split(':')[1]));const [xlo,xhi]=config._extent ||= finiteExtent(config.series.flatMap(s=>s.x || config.x || []));const cursor=ctx.state.currentView==='comparison' ? xlo+(xhi-xlo)*(ctx.state.ui.comparisonCursor || 0)/100 : ctx.state.ui.cursor;drawResearchChart(canvas,config,{cursor,hidden});}});
}
export function bindResearchWorkspace(root, ctx) {
  root.querySelectorAll('.tab-bar').forEach(bar=>bar.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;const tabs=Array.from(bar.querySelectorAll('[role="tab"]'));const current=tabs.indexOf(event.target);if(current<0)return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(current+(event.key==='ArrowLeft'?-1:1)+tabs.length)%tabs.length;tabs[next].click();requestAnimationFrame(()=>root.querySelector('.tab-bar [aria-selected="true"]')?.focus());}));
  root.querySelectorAll('[data-work-action]').forEach(el=>el.addEventListener('click',()=>ctx.onAction(el.dataset.workAction,{...el.dataset})));
  root.querySelectorAll('[data-work-form]').forEach(form=>form.addEventListener('submit',event=>{event.preventDefault();ctx.onAction(form.dataset.workForm,Object.fromEntries(new FormData(form).entries()),event.submitter?.value);}));
  root.querySelector('[data-work-cursor]')?.addEventListener('input',e=>ctx.onAction('seek',{time:+e.target.value}));
  root.querySelector('[data-comparison-cursor]')?.addEventListener('input',e=>ctx.onAction('comparison-seek',{percent:+e.target.value}));
  root.querySelectorAll('[data-check-index]').forEach(el=>el.addEventListener('change',()=>ctx.onAction('check-state',{index:+el.dataset.checkIndex,status:el.value})));
  root.querySelectorAll('[data-series]').forEach(el=>el.addEventListener('change',()=>paintWorkspaceCharts(root,ctx)));
  root.querySelectorAll('[data-plot-mode]').forEach(el=>el.addEventListener('click',()=>{
    const host=Array.from(root.querySelectorAll('[data-interactive-chart]')).find(h=>h.dataset.interactiveChart===el.dataset.plotKey);
    host?._interactive?.setMode(el.dataset.plotMode);
    el.parentElement.querySelectorAll('[data-plot-mode]').forEach(button=>button.setAttribute('aria-pressed',String(button===el)));
    host?.focus();
  }));
  root.querySelectorAll('[data-plot-reset]').forEach(el=>el.addEventListener('click',()=>{
    const api=Array.from(root.querySelectorAll('[data-interactive-chart]')).find(h=>h.dataset.interactiveChart===el.dataset.plotReset)?._interactive;
    if(api)root.querySelectorAll('[data-interactive-chart]').forEach(host=>{if(host._interactive?.config.xUnit===api.config.xUnit)host._interactive.range(api.full);});
  }));
  root.querySelectorAll('[data-work-chart]').forEach(canvas=>{
    canvas.addEventListener('click',event=>{const b=canvas._researchBounds;if(!b||canvas._researchConfig?.xUnit==='mm')return;const x=(event.clientX-canvas.getBoundingClientRect().left);const time=b.xmin+(Math.max(b.left,Math.min(b.right,x))-b.left)/(b.right-b.left)*(b.xmax-b.xmin);if(ctx.state.currentView==='comparison')ctx.onAction('comparison-chart-seek',{time});else ctx.onAction('seek',{time});});
  });
}
