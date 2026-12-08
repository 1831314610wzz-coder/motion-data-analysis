import { strictNumeric } from './workspace-model.mjs';

export function translateCoordinateRows(rows, columns, delta) {
  if (!Number.isFinite(delta)) throw new Error('高度偏移必须是有限数值');
  return rows.map(row => {
    const next={...row};
    columns.forEach(column=>{const value=strictNumeric(row[column]);if(Number.isFinite(value))next[column]=value+delta;});
    return next;
  });
}

export function restoredComparisonConfiguration(payload, baselineId, conditionId) {
  const saved=payload.comparisonState || {};
  const comparison=payload.comparison || {};
  const checks=comparison.checks || [];
  return {
    mode:payload.comparisonMode || (comparison.mode==='processing-versions'?'versions':'conditions'),
    state:{samePerformer:false,sameMovement:false,sameOrigin:false,sameProtocol:false,
      ...structuredClone(saved),baselineId,conditionId,
      alignment:structuredClone(saved.alignment || comparison.alignment || {}),axis:saved.axis || comparison.axis || 'seconds',
      checkOverrides:structuredClone(saved.checkOverrides || Object.fromEntries(checks.map(check=>[check.label,{status:check.status,note:check.detail || '历史复核记录'}]))),
    },
  };
}

export function finiteExtent(values) {
  let min=Infinity,max=-Infinity;
  for(const value of values)if(Number.isFinite(value)){min=Math.min(min,value);max=Math.max(max,value);}
  return min===Infinity?[0,1]:[min,max];
}
