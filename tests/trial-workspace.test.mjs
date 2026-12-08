import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTrialWorkspace,commitTrialWorkspace,applyTrialWorkspace} from '../trial-workspace.mjs';
import {analyzeTrial} from '../analysis-engine.mjs';
const trial=()=>({id:'t',rows:[0,10,20,30,40].map((x,t)=>({t,x,y:0,z:t*10})),columns:['t','x','y','z'],mapping:{time:'t',leftFootX:'x',leftFootY:'y',leftFootZ:'z',rightFootX:'x',rightFootY:'y',rightFootZ:'z'},processingSettings:{smoothing:3},processingVersions:[{id:'v'}],activeProcessingVersionId:'v'});
test('selection slices fixed processing without resetting speed or low reference',()=>{
 const t=trial(),full=analyzeTrial(t),cut=analyzeTrial(t,{}, {selection:{start:2,end:4}});
 assert.equal(cut.left.x[0],full.left.x[2]);assert.equal(cut.speeds.left[0],full.speeds.left[2]);assert.deepEqual(cut.lowReference,full.lowReference);
 const legacy=analyzeTrial(t,{}, {settings:{algorithmVersion:'kinematics-v2'},selection:{start:2,end:4}});assert.equal(legacy.left.x[0],20);assert.equal(legacy.speeds.left[0],0);
});

test('cached complete processing is reused across selections while version settings invalidate it',()=>{
 const t=trial(),full=analyzeTrial(t,{}, {cacheKey:'v'});
 const cut=analyzeTrial(t,{}, {cacheKey:'v',selection:{start:1,end:3}});
 assert.deepEqual(cut.left.x,full.left.x.slice(1,4));assert.equal(cut.speeds.left[0],full.speeds.left[1]);
 const excluded=analyzeTrial(t,{}, {cacheKey:'new',settings:{excludedRanges:[{start:1,end:2,reason:'人工复核'}]}});
 assert.ok(Number.isNaN(excluded.left.x[1]));assert.ok(Number.isNaN(excluded.speeds.left[3]));
 assert.equal(excluded.summary.excludedFrames,2);assert.equal(t.rows[1].x,10);
 assert.throws(()=>analyzeTrial(t,{}, {settings:{algorithmVersion:'future-unknown'}}));
});
test('snapshot references frame archive without embedding data; mismatch fails',()=>{
 const t=trial(),snap=buildTrialWorkspace(t,'base.json');assert.equal(snap.rows,undefined);assert.equal(snap.baseArchiveName,'base.json');
 assert.equal(applyTrialWorkspace(t,snap).rows,t.rows);assert.throws(()=>applyTrialWorkspace({...t,id:'other'},snap));
});

test('workspace restoration applies height translation once and can restore the baseline without filling missing cells',()=>{
 const t=trial();t.rows[2].z=null;const original=structuredClone(t.rows),snap=buildTrialWorkspace(t,'base.json');
 snap.heightCalibration={applied:true,offsetRaw:10,translatedColumns:['z']};
 const derived=applyTrialWorkspace(t,snap);assert.equal(derived.rows[0].z,-10);assert.equal(derived.rows[2].z,null);assert.deepEqual(t.rows,original);
 assert.equal(applyTrialWorkspace(derived,snap).rows,derived.rows);
 const restored=applyTrialWorkspace(derived,{...snap,heightCalibration:null});assert.deepEqual(restored.rows,original);
});
test('commit publishes base, snapshot, project in order and changes reference only on complete success',async()=>{
 const t=trial(),order=[];
 await assert.rejects(commitTrialWorkspace(t,{ensureBase:async()=>{order.push('base');return 'base.json';},saveSnapshot:async()=>{order.push('snapshot');return {filename:'ws.json'};},saveProject:async()=>{order.push('project');throw new Error('offline');}}));
 assert.deepEqual(order,['base','snapshot','project']);assert.equal(t.workspaceName,undefined);
 t.archiveName='base.json';await commitTrialWorkspace(t,{ensureBase:()=>assert.fail(),saveSnapshot:async()=>({filename:'ws.json'}),saveProject:async c=>assert.equal(c.workspaceName,'ws.json')});assert.equal(t.saveState,'saved');
});
