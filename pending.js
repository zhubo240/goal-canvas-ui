// Resolutions are append-only. Undoing a recovery makes its group available again.
export function pendingGroups(turns){
  const withdrawn=new Set(turns.filter(t=>t.undoOf).map(t=>t.undoOf));
  const resolved=new Set(turns.filter(t=>t.resolutionOf&&!withdrawn.has(t.id)).map(t=>JSON.stringify([t.resolutionOf,t.groupIndex])));
  return turns.flatMap(t=>(t.held??[]).flatMap((_,index)=>
    resolved.has(JSON.stringify([t.id,index]))?[]:[{turn:t,index}]));
}

// A changed target takes precedence over later progress on the same plan.
const ended={done:'已完成',dropped:'已放弃',review:'待确认完成'};
export function targetChange(was,node){
  if(ended[node.status]&&node.status!==was?.status)
    return {summary:'目标'+ended[node.status],text:'目标「'+node.title+'」现在是'+ended[node.status]+'，执行这份计划可能重复已有工作。'};
  if(was&&was.title!==node.title)
    return {summary:'目标已改名',text:'目标已从「'+was.title+'」改为「'+node.title+'」，请核对计划是否仍然适用。'};
  return null;
}

export const progressChange='进展或范围已变化';
