const clone=value=>structuredClone(value);
export function buildTrialWorkspace(trial,baseArchiveName=trial.baseArchiveName || trial.archiveName) {
  if(!baseArchiveName || !trial.id)throw new Error('基础档案尚未保存');
  return {archiveType:'jingju-trial-workspace',archiveVersion:1,trialId:trial.id,baseArchiveName,
    sourceFingerprint:clone(trial.sourceFingerprint || null),metadata:clone(trial.metadata || {}),mapping:clone(trial.mapping || {}),
    sourceSettings:clone(trial.sourceSettings || {}),processingSettings:clone(trial.processingSettings || {}),
    processingVersions:clone(trial.processingVersions || []),processingRevisions:clone(trial.processingRevisions || []),
    activeProcessingVersionId:trial.activeProcessingVersionId,heightCalibration:clone(trial.heightCalibration || null),lowReference:clone(trial.lowReference || null),
    analysisSelection:clone(trial.analysisSelection || null),videoAssociation:clone(trial.videoAssociation || null),resourceLinks:clone(trial.resourceLinks || []),planId:trial.planId || null,
    generatedAt:new Date().toISOString()};
}
export function applyTrialWorkspace(trial,snapshot) {
  if(snapshot.archiveType!=='jingju-trial-workspace'||snapshot.archiveVersion!==1||snapshot.trialId!==trial.id)throw new Error('处理快照与采集数据不一致');
  if(snapshot.sourceFingerprint?.sha256 && snapshot.sourceFingerprint.sha256!==trial.sourceFingerprint?.sha256)throw new Error('处理快照来源指纹不一致');
  if(!snapshot.processingVersions.some(v=>v.id===snapshot.activeProcessingVersionId))throw new Error('处理版本缺失');
  if(snapshot.processingSettings?.algorithmVersion&&!['kinematics-v2','kinematics-v3'].includes(snapshot.processingSettings.algorithmVersion))throw new Error('此处理快照需要对应算法版本的平台，请保留原文件。');
  const target=clone(snapshot);delete target.archiveType;delete target.archiveVersion;delete target.trialId;delete target.generatedAt;
  const restored={...trial,...target},old=trial.heightCalibration ?? null,next=restored.heightCalibration ?? null;
  if(JSON.stringify(old)!==JSON.stringify(next))restored.rows=trial.rows.map(row=>{
    const result={...row};
    const shift=(columns,delta)=>columns.forEach(c=>{const v=result[c];if((typeof v==='number'||typeof v==='string'&&v.trim())&&Number.isFinite(Number(v)))result[c]=Number(v)+delta;});
    if(old?.applied)shift(old.translatedColumns || [],old.offsetRaw);
    if(next?.applied)shift(next.translatedColumns || [],-next.offsetRaw);
    return result;
  });
  return restored;
}
export async function commitTrialWorkspace(trial,{ensureBase,saveSnapshot,saveProject}) {
  const base=trial.baseArchiveName || trial.archiveName || await ensureBase(trial);
  // Orphaned snapshots are harmless; the project's last committed reference changes last.
  const saved=await saveSnapshot(buildTrialWorkspace(trial,base));
  const candidate={...trial,baseArchiveName:base,archiveName:base,workspaceName:saved.filename,saveState:'saved'};
  await saveProject(candidate);
  Object.assign(trial,{baseArchiveName:base,archiveName:base,workspaceName:saved.filename,saveState:'saved'});
  return candidate;
}
