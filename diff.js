const keyed=list=>new Map((list??[]).map(n=>[n.id,n]));
const edgeKey=e=>JSON.stringify([e.type,...(e.type==='excludes'?[e.from,e.to].sort():[e.from,e.to])]);
const entries=g=>new Map((g.records??[]).map(r=>[r.id,r]));
// Record fields are scalar. Snapshot serialization may change their order.
function sameRecord(a,b){
  if(!b)return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&a[k]===b[k]);
}
function delta(a,b,key){
  const keys=new Set(b.map(key));
  return a.filter(v=>!keys.has(key(v)));
}

// Only compare the two endpoints. An edit that was reverted inside the interval
// is still available as a checkpoint but is not a net change.
export function compareGraphs(a,b){
  const left=keyed(a.nodes),right=keyed(b.nodes),changes=new Map();
  const touch=(id,kind)=>{
    if(!changes.has(id))changes.set(id,new Set());
    changes.get(id).add(kind);
  };
  for(const [id,n] of left){
    const r=right.get(id);
    if(!r)touch(id,'removed');
    else for(const key of ['title','parentId','status','note','inferred','due'])if(n[key]!==r[key])touch(id,key);
  }
  for(const id of right.keys())if(!left.has(id))touch(id,'added');
  const edges=[],rules=[],records=[];
  for(const [x,y,sign] of [[a,b,'−'],[b,a,'+']]){
    for(const e of delta(x.edges,y.edges,edgeKey)){
      edges.push({...e,sign});touch(e.from,'edge');touch(e.to,'edge');
    }
    for(const text of delta(x.rules,y.rules,t=>t))rules.push({text,sign});
    const other=entries(y);
    for(const [id,r] of entries(x))if(!sameRecord(r,other.get(id))){
      records.push({...r,sign});touch(r.nodeId,'record');
    }
  }
  return {left,right,changes,edges,rules,records};
}

// Keep path context from each side independently so a move really changes the tree.
export function treeRows(nodes,ids){
  const visible=new Set();
  for(const id of ids){
    for(let n=nodes.get(id);n&&!visible.has(n.id);n=nodes.get(n.parentId))visible.add(n.id);
  }
  const children=Map.groupBy([...nodes.values()].filter(n=>visible.has(n.id)),n=>n.parentId);
  const stack=(children.get(null)??[]).map(n=>({n,depth:0})).reverse(),rows=[];
  while(stack.length){
    const row=stack.pop();
    rows.push(row);
    for(const n of [...children.get(row.n.id)??[]].reverse())stack.push({n,depth:row.depth+1});
  }
  return rows;
}
