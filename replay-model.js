// Pure pieces of the replay, shared by the page and its tests.
// The latest known parent of every goal that ever existed, in order of appearance.
export function everyGoal(steps){
  const goals=new Map();
  for(const s of steps)for(const n of s.set)goals.set(n.id,{id:n.id,parentId:n.parentId});
  return goals;
}

// The state after step i. Moving forward continues from the previous state.
export function createState(steps){
  let at=-1,nodes=new Map();
  return i=>{
    if(i<at){at=-1;nodes=new Map()}
    while(at<i){
      const s=steps[++at];
      for(const n of s.set)nodes.set(n.id,n);
      for(const id of s.drop)nodes.delete(id);
      for(const n of s.fix?.set??[])nodes.set(n.id,n);
      for(const id of s.fix?.drop??[])nodes.delete(id);
    }
    return nodes;
  };
}

export const QUIET=180_000;
// Where each update falls on the timeline. Quiet stretches are shortened unless turned off.
// Updates outside the shown part lie before the start or after the end.
export function timeline(steps,compress=true,from=0,to=steps.length-1){
  const pos=steps.map((_,i)=>i<from?-1:i>to?Infinity:0);
  for(let i=from+1;i<=to;i++){
    const gap=Math.max(0,steps[i].at-steps[i-1].at);
    pos[i]=pos[i-1]+Math.max(1,compress?Math.min(gap,QUIET):gap);
  }
  return {pos,total:pos[to]||1};
}
// The days that have updates, each with its first and last one.
export function daysOf(steps){
  const days=[];
  steps.forEach((s,i)=>{
    const start=new Date(s.at).setHours(0,0,0,0),day=days.at(-1);
    if(day&&start<=day.start)day.to=i;else days.push({start,from:i,to:i});
  });
  return days;
}
// The last millisecond of a day. Days are not always 24 hours long.
export const endOf=start=>new Date(start).setHours(23,59,59,999);
// How much timeline to play through before the next update. Updates saved together
// still get a second each, long enough to see what changed.
export const MOMENT=60_000;
// Shortened quiet stretches pass in little over a second, so playing never seems stuck.
export const PAUSE=75_000;
export const playDelay=(gap,compress)=>Math.max(MOMENT,compress?Math.min(gap,PAUSE):gap);
// The last update at or before a position.
export function stepAt(pos,value){
  let low=0,high=pos.length-1;
  while(low<high){const mid=Math.ceil((low+high)/2);if(pos[mid]<=value)low=mid;else high=mid-1}
  return low;
}
// The clock time at a position, between the updates on either side of it.
export function timeAt(steps,pos,value){
  const i=stepAt(pos,value),from=steps[i].at,to=steps[i+1]?.at??from;
  return i+1<pos.length?from+(to-from)*Math.min(1,Math.max(0,(value-pos[i])/(pos[i+1]-pos[i]))):from;
}
export function below(goals,id){
  const ids=new Set([id]);
  for(let size=0;size!==ids.size;){size=ids.size;for(const n of goals.values())if(ids.has(n.parentId))ids.add(n.id)}
  return ids;
}
// The latest goal each writer had touched by step i.
export function writersAt(steps,i){
  const seen=new Map();
  for(let k=i;k>=0;k--){
    const s=steps[k];
    if(s.actor&&s.targets.length&&!seen.has(s.actor))seen.set(s.actor,{id:s.targets[0],at:s.at,step:k});
  }
  return seen;
}
