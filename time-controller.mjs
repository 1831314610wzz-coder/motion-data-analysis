export function nextTimestamp(times,current,direction=1){
 const valid=[...new Set(times.filter(Number.isFinite))].sort((a,b)=>a-b);
 if(!valid.length)return 0;
 return direction>0?valid.find(t=>t>current+1e-8)??valid.at(-1):valid.findLast(t=>t<current-1e-8)??valid[0];
}
export function videoTransform(anchors=[]){
 if(!Array.isArray(anchors)||anchors.length<1||anchors.length>2)throw new Error('请填写一组或两组同步锚点。');
 if(anchors.some(p=>typeof p.dataTime!=='number'||typeof p.videoTime!=='number'||!Number.isFinite(p.dataTime+p.videoTime)||p.dataTime<0||p.videoTime<0))throw new Error('同步锚点必须是非负时间。');
 if(anchors.length===2&&(anchors[1].dataTime<=anchors[0].dataTime||anchors[1].videoTime<=anchors[0].videoTime))throw new Error('两组锚点须在数据和视频中按时间递增。');
 const scale=anchors.length===2?(anchors[1].videoTime-anchors[0].videoTime)/(anchors[1].dataTime-anchors[0].dataTime):1;
 if(!Number.isFinite(scale)||scale<=0)throw new Error('两组锚点须在数据和视频中按时间递增。');
 return {scale,offset:anchors[0].videoTime-scale*anchors[0].dataTime};
}
export function videoTime(dataTime,association){const {scale,offset}=videoTransform(association?.anchors);return dataTime*scale+offset;}
export function dataTime(video,association){const {scale,offset}=videoTransform(association?.anchors);return (video-offset)/scale;}
export function createTimeController(){let time=0;const listeners=new Set();return {get time(){return time;},seek(value){if(!Number.isFinite(value))return;time=value;listeners.forEach(fn=>fn(time));},subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);}};}
