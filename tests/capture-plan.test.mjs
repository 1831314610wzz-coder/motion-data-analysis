import test from 'node:test';import assert from 'node:assert/strict';
import {studentCaptureTemplate,suggestPlanPairs,retakePlan,renderCapturePlan,renderImportQueue} from '../capture-plan.mjs';
test('student template has fourteen dynamic captures and independent static/calibration plans, never completion or dates',()=>{
 const plan=studentCaptureTemplate('b');assert.equal(plan.length,18);assert.equal(plan.filter(p=>!['static','calibration'].includes(p.category)).length,14);
 assert.equal(new Set(plan.map(p=>p.id)).size,18);assert.ok(plan.every(p=>p.status==='planned'&&p.captureDate===''&&p.school==='王派'));
 assert.equal(suggestPlanPairs(plan,'b').length,7);assert.equal(suggestPlanPairs(plan,'other').length,0);
 const next=retakePlan(plan[0],'new');next.resources.push({path:'new'});assert.equal(plan[0].resources.length,0);assert.equal(next.replacesId,plan[0].id);assert.equal(next.trialIds.length,0);
});
test('capture plan escapes untrusted resource paths, titles and filenames',()=>{
 const plan=studentCaptureTemplate('b');plan[0].title='<script>bad</script>';plan[0].resources=[{kind:'video',path:'" onload=alert(1)'}];
 const html=renderCapturePlan({state:{project:{capturePlan:plan,activeBatchId:'b'},ui:{planEditor:plan[0].id}}});assert.ok(!html.includes('<script>'));assert.ok(html.includes('&lt;script&gt;'));
 assert.ok(!renderImportQueue([{name:'<script>',status:'待确认'}],plan).includes('<script>'));
});
