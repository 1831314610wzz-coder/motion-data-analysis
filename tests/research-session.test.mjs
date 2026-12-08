import test from 'node:test';
import assert from 'node:assert/strict';
import { translateCoordinateRows, restoredComparisonConfiguration, finiteExtent } from '../research-session.mjs';
test('height translation preserves missing coordinates and source row objects',()=>{
  const rows=[{z:null},{z:''},{z:' '},{z:NaN},{z:0},{z:'12'}];
  const shifted=translateCoordinateRows(rows,['z'],-5);
  assert.deepEqual(shifted.map(r=>r.z),[null,'',' ',NaN,-5,7]);
  assert.equal(rows[4].z,0);assert.notEqual(rows[0],shifted[0]);
});
test('restoring a new pair starts without confirmations from a previous pair',()=>{
  const restored=restoredComparisonConfiguration({},'a','b');
  assert.equal(restored.state.sameOrigin,false);assert.deepEqual(restored.state.checkOverrides,{});
});
test('version comparisons retain their mode, shared trial id, both version ids and saved review states',()=>{
  const saved={comparisonMode:'versions',comparisonState:{versionA:'v1',versionB:'v2',alignment:{a:{start:1,end:3}},checkOverrides:{review:{status:'pending'}}}};
  const restored=restoredComparisonConfiguration(saved,'same','same');
  assert.equal(restored.mode,'versions');assert.equal(restored.state.versionA,'v1');assert.equal(restored.state.versionB,'v2');
  assert.equal(restored.state.baselineId,restored.state.conditionId);assert.equal(restored.state.checkOverrides.review.status,'pending');
  restored.state.alignment.a.start=2;assert.equal(saved.comparisonState.alignment.a.start,1);
});
test('extents support four 47411-point series and preserve zero',()=>{
  const values=Array.from({length:47411*4},(_,i)=>i);values.push(NaN);
  assert.deepEqual(finiteExtent(values),[0,47411*4-1]);
});
