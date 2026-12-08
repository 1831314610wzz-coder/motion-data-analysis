import test from 'node:test';
import assert from 'node:assert/strict';
import {drawResearchChart,renderDataRows,renderProjectOverview} from '../research-workspace.mjs';
import {readFileSync} from 'node:fs';

function overviewContext(issues = []) {
  return {state:{ui:{},project:{title:'Example project',activeBatchId:'batch',batches:[{id:'batch',name:'Example batch',trialIds:['a']}],trialReferences:[],researchIssues:issues},trials:[{id:'a',name:'Capture A',source:'capture-a.fbx',rows:[{}],metadata:{footwear:'船底靴',footwearConfirmed:false}}]}};
}

test('overview removes redundant captions without removing review states or actions',()=>{
  const html=renderProjectOverview(overviewContext());
  assert.ok(!html.includes('<p>Example project'));
  assert.ok(!html.includes('metric-strip'));
  assert.ok(!html.includes('<small>'));
  assert.ok(!html.includes('尚无待复核问题'));
  assert.ok(!html.includes('待复核问题（0）'));
  assert.ok(html.includes('采集资料（1）'));
  assert.ok(html.includes('船底靴（待确认）'));
  assert.ok(html.includes('title="capture-a.fbx"'));
  assert.ok(html.includes('data-work-action="materials-preparation"'));
  assert.ok(html.includes('data-work-action="open-record"'));
  assert.ok(html.includes('data-work-form="project"'));
  const pending=renderProjectOverview(overviewContext([{id:'issue',title:'Review height',status:'pending'},{id:'closed',title:'Resolved item',status:'resolved'}]));
  assert.ok(pending.includes('待复核问题（1）'));
  assert.ok(pending.includes('data-work-action="issue-seek"'));
  assert.ok(!pending.includes('Resolved item'));
});

test('interface typography keeps one body size and one page-title size',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  assert.match(css,/--text-title:\s*20px/);
  assert.match(css,/--text-body:\s*14px/);
  assert.match(css,/--text-small:\s*var\(--text-body\)/);
  const shell=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.match(shell,/id="viewEyebrow" hidden/);
  assert.ok(!shell.includes('sidebar-note'));
});

test('asynchronous display-model readiness never restarts or plays the analysis timeline',()=>{
  const source=readFileSync(new URL('../fbx-viewer.js',import.meta.url),'utf8');
  const callback=source.slice(source.indexOf('onReady({ model, targetRefs, targetHeight })'),source.indexOf('onError(error)',source.indexOf('onReady({ model, targetRefs, targetHeight })')));
  assert.ok(callback.includes('updateDisplaySkins()'));
  assert.ok(!callback.includes('restart('));
  assert.ok(!callback.includes('play: true'));
});

test('seeking reuses the plotted data, while changing series visibility refreshes the plot',()=>{
  const priorWindow=globalThis.window,priorDocument=globalThis.document;
  let visits=0,images=0;
  const texts=[];
  const context=new Proxy({},{get:(_,key)=>key==='fillText'?(text)=>texts.push(text):key==='drawImage'?()=>images++:()=>{},set:()=>true});
  const canvas=()=>({width:0,height:0,getBoundingClientRect:()=>({width:640,height:260}),getContext:()=>context});
  globalThis.window={devicePixelRatio:1};globalThis.document={createElement:()=>canvas()};
  try{
    const data=Array.from({length:50000},(_,i)=>i%100),originalMap=data.map.bind(data);
    data.map=(...args)=>{visits++;return originalMap(...args);};
    const config={title:'test',unit:'mm',x:Array.from({length:data.length},(_,i)=>i/100),series:[{label:'A',color:'#222',values:data}]};
    const target=canvas();drawResearchChart(target,config,{cursor:1});const first=visits;
    for(let cursor=2;cursor<10;cursor++)drawResearchChart(target,config,{cursor});
    assert.equal(visits,first,'cursor movement must not traverse raw data again');
    assert.ok(images>=8,'the static plot remains visible during seeking');
    drawResearchChart(target,config,{cursor:10,hidden:new Set([0])});
    assert.ok(texts.includes('当前区间没有可用数值'),'disabling the last series updates the visible state');
  }finally{globalThis.window=priorWindow;globalThis.document=priorDocument;}
});

test('the tabular view follows the capture-relative cursor and retains original row values',()=>{
  const rows=Array.from({length:200},(_,i)=>({time:i,value:i*10}));
  const ctx={trial:{rows,mapping:{time:'time',leftFootX:'value'}},metrics:{originalIndices:rows.map((_,i)=>i)},fullMetrics:{time:rows.map((_,i)=>i)},state:{ui:{cursor:0}}};
  const first=renderDataRows(ctx);assert.ok(first.includes('<td>390</td>'));assert.ok(!first.includes('<td>1700</td>'));
  ctx.state.ui.cursor=170;const later=renderDataRows(ctx);assert.ok(later.includes('<td>1700</td>'));assert.ok(!later.includes('<td>390</td>'));
  assert.equal(rows[170].value,1700);
});
