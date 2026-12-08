import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareFacets, nearestIndex, boundedZoom, mountInteractiveChart, disposeWorkspaceCharts} from '../interactive-charts.mjs';

test('faceted charts preserve independent A/B timestamps, zero and missing intervals',()=>{
  const config={series:[{x:[0,.1,.2,.3],values:[0,10,NaN,20]},{x:[0,.15,.31],values:[30,null,40]}]};
  const before=structuredClone(config);
  const result=prepareFacets(config);
  assert.deepEqual(result.data,[null,[[0,.1,.2,.3],[0,10,null,20]],[[0,.15,.31],[30,null,40]]]);
  assert.deepEqual(result.range,[0,.31]);assert.deepEqual(config,before);
});
test('display reduction retains spikes, gaps and their finite neighbours',()=>{
  const values=Array.from({length:12000},(_,i)=>i===4567?900:i===6000?NaN:1);
  const config={x:values.map((_,i)=>i/100),series:[{values}]};
  const output=prepareFacets(config,600).data[1];
  assert.ok(output[1].includes(900));assert.ok(output[1].includes(null));
  assert.ok(output[0].includes(59.99));assert.ok(output[0].includes(60.01));
  const zoomed=prepareFacets(config,600,[45,46]).data[1];
  assert.equal(zoomed[0].length,101);assert.equal(zoomed[1][67],900);
  assert.equal(values.length,12000);
});
test('missing timestamps break paths without synthesizing a usable observation',()=>{
  assert.deepEqual(prepareFacets({x:[NaN,1,NaN,3],series:[{values:[8,0,9,10]}]}).data[1],[[1,1,1,3],[null,0,null,10]]);
  assert.deepEqual(prepareFacets({x:[NaN,NaN],series:[{values:[8,9]}]}).range,[0,1]);
});
test('nearest lookup handles edges, ties, empty input and actual source sampling',()=>{
  assert.equal(nearestIndex([],1),-1);assert.equal(nearestIndex([0,.1,.3],.21),2);
  assert.equal(nearestIndex([0,2],1),0);assert.equal(nearestIndex([0,2],-10),0);assert.equal(nearestIndex([0,2],10),1);
});
test('view zoom is bounded and never mutates the statistical selection',()=>{
  const selection={start:1,end:9};const before=structuredClone(selection);
  assert.deepEqual(boundedZoom([0,10],[0,10],.5,5),[2.5,7.5]);
  assert.deepEqual(boundedZoom([2.5,7.5],[0,10],5,5),[0,10]);
  assert.deepEqual(boundedZoom([0,10],[0,10],.5,0),[0,5]);
  assert.deepEqual(selection,before);
});

test('plot lifecycle releases observers, preserves raw data and separates range and seek callbacks',()=>{
  const savedWindow=globalThis.window,savedObserver=globalThis.ResizeObserver;
  const events={},overEvents={},ranges=[],seeks=[],empty={hidden:true};let disconnected=0,destroyed=0;
  const host={clientWidth:640,setAttribute:()=>{},addEventListener:(name,fn)=>events[name]=fn,removeEventListener:name=>delete events[name],parentElement:{querySelector:()=>empty},closest:()=>null};
  class Plot {
    static paths={linear:()=>()=>{},stepped:()=>()=>{}};
    constructor(options,data){this.data=data;this.series=options.series.map(s=>({show:true,...s}));this.scales={x:{min:0,max:10}};this.cursor=options.cursor;this.over={addEventListener:(n,fn)=>overEvents[n]=fn,getBoundingClientRect:()=>({left:0})};this.select={width:0};}
    setCursor(){} setScale(_,range){this.scales.x={...range};} valToPos(v){return v;} posToVal(v){return v;}
    setData(data){this.data=data;} setSeries(index,values){Object.assign(this.series[index],values);} setSize(){} destroy(){destroyed++;}
  }
  globalThis.window={uPlot:Plot};globalThis.ResizeObserver=class{observe(){}disconnect(){disconnected++;}};
  try{
    const raw=Array.from({length:10000},(_,i)=>i/1000),config={key:'a',title:'Height',unit:'mm',x:raw,series:[{label:'A',color:'#222222',values:raw}]};
    const api=mountInteractiveChart(host,config,{onRange:r=>ranges.push(r),onSeek:t=>seeks.push(t),step:.01});
    api.cursor(3);events.keydown({target:host,key:'ArrowRight',preventDefault(){}});assert.equal(seeks[0],3.01);
    events.keydown({target:host,key:'+',preventDefault(){}});assert.equal(ranges.length,1);assert.equal(raw.length,10000);
    api.range([3,3.1]);assert.equal(api.plot.data[1][0].length,101);assert.equal(config.series[0].values.length,10000);
    api.series(0,false);assert.equal(empty.hidden,false);api.series(0,true);assert.equal(empty.hidden,true);
    disposeWorkspaceCharts({querySelectorAll:()=>[host]});
    assert.equal(disconnected,1);assert.equal(destroyed,1);assert.equal(host._interactive,undefined);assert.equal(events.keydown,undefined);
  }finally{globalThis.window=savedWindow;globalThis.ResizeObserver=savedObserver;}
});
