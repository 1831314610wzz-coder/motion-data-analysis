import test from 'node:test';import assert from 'node:assert/strict';
import {nextTimestamp,videoTransform,videoTime,dataTime,createTimeController} from '../time-controller.mjs';
import {problemBundles,problemPackageFiles} from '../problem-bundles.mjs';
test('single and double anchors map clocks independently and reject invalid or reversed anchors',()=>{
 const a={anchors:[{dataTime:2,videoTime:3}]};assert.equal(videoTime(5,a),6);assert.equal(dataTime(6,a),5);
 const b={anchors:[{dataTime:0,videoTime:1},{dataTime:10,videoTime:12}]};assert.equal(videoTime(10,b),12);assert.equal(dataTime(12,b),10);
 for(const anchors of [[],[{dataTime:0,videoTime:-1}],[{dataTime:1,videoTime:2},{dataTime:1,videoTime:3}],[{dataTime:0,videoTime:10},{dataTime:2,videoTime:1}]])assert.throws(()=>videoTransform(anchors));
});
test('frame navigation uses real irregular timestamps and safely skips missing duplicates',()=>{
 const times=[0,.03,NaN,.12,.12,.21];assert.equal(nextTimestamp(times,.03,1),.12);assert.equal(nextTimestamp(times,.12,-1),.03);assert.equal(nextTimestamp(times,.21,1),.21);
 const clock=createTimeController();let seen;const off=clock.subscribe(t=>seen=t);clock.seek(0);assert.equal(seen,0);off();clock.seek(1);assert.equal(seen,0);
});
test('problem packages preserve explicit evidence links, independent quotations and unresolved states',()=>{
 const project={researchIssues:[{id:'i',title:'遮挡',chapter:'3',trialId:'t',versionId:'v',status:'open'}],thesisAssets:[{id:'a',issueIds:['i'],revisionId:'v',videoTime:2}]};
 const evidence=[{issueId:'i',teacherQuote:'原话',performerQuote:'感受',researcherInterpretation:'待验证'}];const result=problemBundles(project,evidence);assert.equal(result[0].assets.length,1);assert.ok(result[0].pending.includes('视频观察'));assert.equal(result[0].issue.status,'open');
 const files=problemPackageFiles(project,evidence);assert.ok(files[0].content.includes('原话'));assert.ok(files[1].content.includes('"videoTime": 2'));result[0].assets[0].revisionId='changed';assert.equal(project.thesisAssets[0].revisionId,'v');
});
