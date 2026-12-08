import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFigureRequest} from '../research-figures.mjs';

function fixture() {
  const trial={id:'trial',name:'Capture',source:'capture.fbx',activeProcessingVersionId:'v1',processingVersions:[{id:'v1',settings:{fps:100,unit:'mm',smoothing:1},reason:'baseline'}],mapping:{time:'time'},analysisSelection:{start:0,end:2}};
  return {trial,metrics:{time:[0,1,2],originalIndices:[0,4,5]},state:{currentView:'analysis',ui:{},project:{id:'project',title:'Project',activeBatchId:'batch',batches:[{id:'batch',name:'Batch'}]}}};
}
const config=()=>({key:'height',title:'Height',unit:'mm',x:[0,1,2],series:[{label:'Left',color:'#2c625b',values:[0,NaN,40]},{label:'Right',color:'#9a483c',values:[1,2,3]}]});
test('figure request snapshots complete values, source rows and version parameters without filling gaps',()=>{
  const ctx=fixture(),chart=config();chart._displayRange=[.5,1.5];
  const request=buildFigureRequest(ctx,[chart],{format:'svg'});
  assert.deepEqual(request.charts[0].series[0].y,[0,null,40]);
  assert.deepEqual(request.charts[0].series[0].sourceRows,[1,5,6]);
  assert.deepEqual(request.charts[0].range,[.5,1.5]);assert.equal(request.charts[0].series[0].x.length,3);
  assert.deepEqual(request.provenance.records[0].parameters,{fps:100,unit:'mm',smoothing:1});
  assert.equal(request.provenance.records[0].sourceFingerprint,null);
  assert.equal(request.provenance.records[0].versionId,'v1');
  ctx.trial.mapping.time='changed';chart.series[0].values[0]=999;
  assert.equal(request.provenance.records[0].mapping.time,'time');assert.equal(request.charts[0].series[0].y[0],0);
});
test('hidden series are explicit and empty or unsaved exports are rejected',()=>{
  const ctx=fixture();
  assert.equal(buildFigureRequest(ctx,[config()],{hidden:new Map([['height',new Set([1])]])}).charts[0].series.length,1);
  assert.throws(()=>buildFigureRequest(ctx,[config()],{hidden:new Map([['height',new Set([0,1])]])}));
  assert.throws(()=>buildFigureRequest(ctx,[]));assert.throws(()=>buildFigureRequest(ctx,[config()],{format:'exe'}));
  ctx.state.ui.parameterDraft={trialId:'trial'};assert.throws(()=>buildFigureRequest(ctx,[config()]));
  ctx.state.ui.parameterDraft=null;ctx.trial.activeProcessingVersionId='missing';assert.throws(()=>buildFigureRequest(ctx,[config()]));
});
test('comparison keeps each source clock, row identity and independent processing version',()=>{
  const ctx=fixture();const other=structuredClone(ctx.trial);other.id='other';other.name='B';other.activeProcessingVersionId='v2';other.processingVersions.push({id:'v2',settings:{fps:60,unit:'cm',smoothing:3}});
  ctx.state.currentView='comparison';ctx.state.comparison={axis:'seconds',alignment:{a:{start:0,end:2,anchor:1},b:{start:3,end:7,anchor:5}}};
  ctx.comparison={baselineTrial:ctx.trial,conditionTrial:other,baseline:ctx.metrics,condition:{time:[3,5,7],originalIndices:[10,11,12]},gate:{label:'仅可作探索性查看'},checks:[{label:'演员',status:'unknown'}]};
  const chart=config();chart.series[0].label='A · Left';chart.series[1].label='B · Left';chart.series[1].x=[-2,0,2];
  const request=buildFigureRequest(ctx,[chart]);
  assert.deepEqual(request.charts[0].series[1].sourceTime,[3,5,7]);assert.deepEqual(request.charts[0].series[1].sourceRows,[11,12,13]);
  assert.equal(request.provenance.records[1].versionId,'v2');assert.equal(request.provenance.records[1].parameters.unit,'cm');
  assert.equal(request.provenance.comparison.checks[0].status,'unknown');
  assert.equal(request.provenance.comparison.label,'仅可作探索性查看');
});
