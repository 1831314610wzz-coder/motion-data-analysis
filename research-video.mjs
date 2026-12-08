import {videoTime,dataTime} from './time-controller.mjs';
const esc=(v='')=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const field=(name,label,value)=>`<label class="field"><span>${label}</span><input type="number" min="0" step="0.001" name="${name}" value="${esc(value)}"></label>`;
export function renderVideoPanel(trial,runtime,label='同步视频'){
 if(!trial)return '';
 const a=trial.videoAssociation,anchors=a?.anchors || [];
 return `<details class="video-panel" ${runtime?'open':''}><summary>${label}${a?' · '+esc(a.status==='confirmed'?'同步已复核':'同步待复核'):''}</summary><div class="page-actions"><button type="button" class="button" data-work-action="link-video" data-id="${esc(trial.id)}">${a?'重新关联视频':'关联本地视频'}</button><button type="button" class="button button-icon" title="保存视频关键帧" aria-label="保存视频关键帧" data-work-action="capture-video" data-id="${esc(trial.id)}"><i data-lucide="camera"></i></button></div>
 ${a?`<p>${esc(a.identity?.name)}${!runtime?' · 需要重新关联本地文件':''}</p>`:''}
 ${runtime?`<div class="research-video-stage"><video data-research-video="${esc(trial.id)}" src="${esc(runtime.url)}" controls muted playsinline preload="metadata"></video><p data-video-state="${esc(trial.id)}" role="status"></p></div>`:''}
 <form data-work-form="video-sync"><input type="hidden" name="trialId" value="${esc(trial.id)}"><div class="field-grid">${field('data1','数据锚点1 s',anchors[0]?.dataTime??'')}${field('video1','视频锚点1 s',anchors[0]?.videoTime??'')}${field('data2','数据锚点2 s（可选）',anchors[1]?.dataTime??'')}${field('video2','视频锚点2 s（可选）',anchors[1]?.videoTime??'')}<label class="field"><span>同步依据</span><input name="basis" value="${esc(a?.basis)}"></label><label class="field"><span>同步状态</span><select name="status"><option value="pending">待复核</option><option value="confirmed" ${a?.status==='confirmed'?'selected':''}>人工已复核</option></select></label></div><button class="button" ${a?'':'disabled'}>保存同步关系</button></form></details>`;
}
export function synchronizeVideo(root,trial,time,inDataRange=true){
 const video=Array.from(root.querySelectorAll('[data-research-video]')).find(v=>v.dataset.researchVideo===trial?.id);
 if(!video||!trial.videoAssociation)return;
 const label=Array.from(root.querySelectorAll('[data-video-state]')).find(v=>v.dataset.videoState===trial.id);
 let target;
 try{target=videoTime(time,trial.videoAssociation);}catch{if(label)label.textContent='请先设置并核对同步锚点';return;}
 const outside=!inDataRange||target<0||!Number.isFinite(video.duration)||target>video.duration;
 if(label)label.textContent=video.error?'视频编码不受支持，请在外部转换副本后重新关联':outside?'当前数据时间超出视频区间':`视频 ${target.toFixed(2)} s`;
 video.style.visibility=outside?'hidden':'visible';
 if(!outside&&Math.abs(video.currentTime-target)>.001){video._researchTarget=target;video.currentTime=target;}
}
export function bindVideos(root,ctx){
 root.querySelectorAll('[data-research-video]').forEach(video=>{
   const trial=ctx.state.trials.find(t=>t.id===video.dataset.researchVideo);
   video.addEventListener('error',()=>{const status=Array.from(root.querySelectorAll('[data-video-state]')).find(v=>v.dataset.videoState===trial.id);if(status)status.textContent='视频编码不受支持，请转换副本后重新关联';});
   video.addEventListener('seeked',()=>{if(Number.isFinite(video._researchTarget)&&Math.abs(video.currentTime-video._researchTarget)<.003)return;try{ctx.onAction('video-seek',{id:trial.id,time:dataTime(video.currentTime,trial.videoAssociation)});}catch{}});
   video.addEventListener('play',()=>{video.pause();ctx.onAction('video-play',{id:trial.id});});
   video.addEventListener('loadedmetadata',()=>ctx.onAction('sync-videos',{}));
 });
}
export function captureVideoFrame(root,trial){
 const video=Array.from(root.querySelectorAll('[data-research-video]')).find(v=>v.dataset.researchVideo===trial.id);
 if(!video||video.readyState<2||video.style.visibility==='hidden')throw new Error('请先关联并定位到有效的视频画面。');
 const canvas=document.createElement('canvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;canvas.getContext('2d').drawImage(video,0,0);
 return {dataUrl:canvas.toDataURL('image/png'),videoTime:video.currentTime};
}
