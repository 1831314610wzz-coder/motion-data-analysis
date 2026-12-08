const number = value => Number.isFinite(value) ? value : null;
const snapshot = value => JSON.parse(JSON.stringify(value));

export function buildFigureRequest(ctx, configs, {format = 'png', hidden = new Map()} = {}) {
  const {state, trial} = ctx;
  const comparison = state.currentView === 'comparison' ? ctx.comparison : null;
  const trials = comparison ? [comparison.baselineTrial, comparison.conditionTrial] : [trial];
  if (trials.some(t=>!t?.activeProcessingVersionId)) throw new Error('请先载入数据并保存处理版本。');
  if (trials.some(t=>state.ui.parameterDraft?.trialId===t.id)) throw new Error('请先保存处理版本或取消预览，再导出图表。');
  if (!['png','svg','pdf'].includes(format)) throw new Error('不支持的图表格式。');
  const records = trials.map((t,i)=>{
    const version = (t.processingVersions || []).find(v=>v.id===t.activeProcessingVersionId);
    if(!version)throw new Error('处理版本记录缺失，请重新载入档案后重试。');
    const selection = comparison ? state.comparison.alignment?.[i?'b':'a'] : t.analysisSelection;
    const recordMetrics=comparison?comparison[i?'condition':'baseline']:ctx.metrics;
    return {id:t.id,name:t.name,source:t.source,sourceFingerprint:t.sourceFingerprint || null,
      metadata:t.metadata || {},dataState:t.heightCalibration?.applied?'derived':'parsed',
      versionId:t.activeProcessingVersionId,versionLabel:`R${(t.processingVersions || []).findIndex(v=>v.id===t.activeProcessingVersionId)+1}`,
      processingReason:version?.reason || null,parameters:{...version?.settings,...t.sourceSettings,...t.processingSettings},
      mapping:t.mapping || {},heightCalibration:t.heightCalibration || null,selection:selection || null,
      reviewItems:t.reviewItems || [],processingHistory:t.processingRevisions || [],algorithmVersion:t.processingSettings?.algorithmVersion || 'kinematics-v2',
      videoAssociation:t.videoAssociation || null,workspaceName:t.workspaceName || null,lowReference:recordMetrics?.lowReference || null,rawReference:!comparison&&configs.some(c=>c.signalMode==='raw'||c.signalMode==='overlay')?ctx.rawReference || null:null};
  });
  const charts = configs.map(config=>({key:config.key,title:config.title,unit:config.unit,xUnit:config.xUnit || 's',interpolation:config.interpolation || 'linear',
    range:config._displayRange || null,signalMode:config.signalMode || 'processed',rawState:config.rawState || null,
    series:config.series.flatMap((series,i)=>{
      if(hidden.get(config.key)?.has(i))return [];
      const metrics = comparison ? (series.label.startsWith('A')?comparison.baseline:comparison.condition) : ctx.metrics;
      return [{label:series.label,color:series.color,dash:series.dash || [],x:(series.x || config.x || []).map(number),y:series.values.map(number),
        sourceTime:metrics.time.map(number),sourceRows:(metrics.originalIndices || metrics.time.map((_,j)=>j)).map(index=>index+1)}];
    })}));
  if(!charts.length || charts.some(c=>!c.series.length))throw new Error('请至少保留一个可见数据系列。');
  return snapshot({schemaVersion:1,format,title:charts.length===1?charts[0].title:comparison?'采集数据比较':'处理分析图表',charts,
    provenance:{project:{id:state.project.id,title:state.project.title},batch:state.project.batches.find(b=>b.id===state.project.activeBatchId) || {id:state.project.activeBatchId},
      records,preview:false,reviewItems:ctx.findings || [],statistics:ctx.metrics?.summary || null,
      comparison:comparison?{mode:comparison.mode,label:comparison.gate.label,gate:comparison.gate,checks:comparison.checks,alignment:state.comparison.alignment,axis:state.comparison.axis,parameterDifferences:ctx.versionDifferences || []}:{label:'单条数据'},
      interpretationBoundary:state.project.researchBoundary || '平台展示和处理结果不能单独证明测量准确度或艺术表演真实性。'}});
}
