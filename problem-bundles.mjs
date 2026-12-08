import {RESOURCE_KINDS} from './capture-plan.mjs';
export function problemBundles(project,annotations=[]){
 const array=value=>Array.isArray(value)?value:[];
 return array(project.researchIssues).map(issue=>{
  const assets=array(project.thesisAssets).filter(a=>!a.removed&&array(a.issueIds).includes(issue.id));
  const evidence=array(annotations).filter(e=>e.issueId===issue.id);
  const reference=array(project.trialReferences).find(t=>t.id===issue.trialId),plan=array(project.capturePlan).find(p=>p.id===reference?.planId);
  const pending=[];
  if(!issue.trialId)pending.push('采集数据关联');if(!issue.versionId)pending.push('处理版本');
  if(!assets.length)pending.push('图表或关键帧');if(!evidence.some(e=>e.videoObservation))pending.push('视频观察');
  if(!evidence.some(e=>e.performerQuote))pending.push('演员自述');
  if(!evidence.some(e=>e.teacherQuote))pending.push('教师评价');
  if(plan)for(const [kind,label] of Object.entries(RESOURCE_KINDS))if(!array(plan.resources).some(r=>r.kind===kind&&r.path)&&!(kind==='video'&&reference?.videoAssociation?.identity)&&!(kind==='feedback'&&evidence.some(e=>e.teacherQuote||e.performerQuote)))pending.push(label);
  return structuredClone({issue,assets,evidence,pending,resources:array(plan?.resources),chapter:String(issue.chapter || '3'),interpretationBoundary:'资料关联不表示问题归因或优化效果已证实。'});
 });
}
export function problemPackageFiles(project,annotations=[]){
 return problemBundles(project,annotations).flatMap((bundle,index)=>{
  const root=`problems/problem-${index+1}`;
  bundle.assets=bundle.assets.map(({imageDataUrl,...asset})=>{
    const position=project.thesisAssets.findIndex(a=>a.id===asset.id)+1;
    return {...asset,imageFile:asset.imageUrl||imageDataUrl?`../../images/asset-${position}.png`:null,figureSourceFile:asset.figureBundleUrl?`../../figure-sources/asset-${position}.zip`:null};
  });
  const lines=[`# ${bundle.issue.title || '未命名问题'}`,`章节 ${bundle.chapter}`,`采集数据 ${bundle.issue.trialId || '未关联'}`,`处理版本 ${bundle.issue.versionId || '未记录'}`,
   `时间 ${bundle.issue.timeStart ?? '未记录'}–${bundle.issue.timeEnd ?? '未记录'} s`,`状态 ${bundle.issue.status || 'open'}`,
   '',bundle.issue.notes || '',...bundle.evidence.flatMap(e=>Object.entries({teacherQuote:'教师原话',performerQuote:'演员自述',videoObservation:'视频观察',researcherInterpretation:'研究者解释'}).filter(([k])=>e[k]).map(([k,label])=>`${label}\n${e[k]}`)),
   '',...bundle.assets.flatMap(a=>[`${a.title || '图示'} · ${a.revisionId || '未记录版本'}`,a.imageFile?`[查看图示](${a.imageFile})`:'图示待补',a.figureSourceFile?`[完整数值与出图来源](${a.figureSourceFile})`:'']),
   '',`待补材料 ${bundle.pending.join('、') || '按人工复核记录确认'}`,bundle.interpretationBoundary];
  return [{name:root+'/record.md',content:lines.join('\n')},{name:root+'/manifest.json',content:JSON.stringify(bundle,null,2)}];
 });
}
