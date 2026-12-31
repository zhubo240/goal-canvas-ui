const hiddenKey = 'canvas.hiddenRoots';
const openKey = 'canvas.directoryPinned';

function readHidden() {
  try {
    const ids = JSON.parse(localStorage.getItem(hiddenKey));
    if (Array.isArray(ids)) return new Set(ids.filter(id => typeof id === 'string'));
  } catch { /* A stale local preference should not prevent loading the canvas. */ }
  return new Set();
}

// Directory paths are presentation only. Each root appears once,
// but counts and visibility changes always operate on unique root IDs.
function folder() {
  return {children:new Map(), roots:new Map(), ids:new Set()};
}

function matchingTree(roots, query) {
  const tree = folder();
  for (const {id, title, paths} of roots) {
    for (const path of paths) {
      if (query && ![title, ...path].some(s => s.toLowerCase().includes(query))) continue;
      let group = tree;
      group.ids.add(id);
      for (const part of path) {
        if (!group.children.has(part)) group.children.set(part, folder());
        group = group.children.get(part);
        group.ids.add(id);
      }
      group.roots.set(id, title);
    }
  }
  return tree;
}

function directoryRoots(nodes,directory) {
  const paths = new Map((directory?.entries ?? []).map(entry => [entry.id, entry.paths]));
  return nodes.filter(n => n.parentId == null).map(({id,title}) => {
    const groups = paths.get(id)?.filter(p => p.length);
    return {id, title, paths:groups?.length ? groups.slice(0,1) : [['未分组']]};
  });
}

// Layout-only folder IDs never enter the saved graph, focus or task counts.
export function folderRoots(nodes,directory,path){
  return directoryRoots(nodes,directory).filter(root=>path.every((part,i)=>root.paths[0][i]===part)).map(root=>root.id);
}

export function folderProjection(nodes,directory,path=[]) {
  const parents=new Map(),folders=[];
  if(!directory?.entries?.some(e=>e.paths?.some(p=>p.length)))return {nodes,parents,folders};
  let tree=matchingTree(directoryRoots(nodes,directory),'');
  for(const part of path)tree=tree.children.get(part);
  const roots=new Map(nodes.filter(n=>n.parentId==null).map(n=>[n.id,n]));
  const display=[];
  function visit(group,path,parentId){
    for(const [title,child] of group.children){
      const next=[...path,title],id='folder:'+JSON.stringify(next);
      const folder={id,parentId,title,path:next,size:child.ids.size};
      display.push(folder);folders.push(folder);parents.set(id,parentId);
      visit(child,next,id);
    }
    for(const id of group.roots.keys()){
      parents.set(id,parentId);
      display.push({...roots.get(id),parentId});
    }
  }
  visit(tree,path,null);
  return {nodes:display.concat(nodes.filter(n=>n.parentId!=null)),parents,folders};
}

const icon = path => `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const sidebar = icon('M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16');
const arrow = icon('m9 6 6 6-6 6');
const file = icon('M12 3 3 8l9 5 9-5-9-5ZM3 12l9 5 9-5M3 16l9 5 9-5');
export const groupIcon = icon('M3 7V6a2 2 0 0 1 2-2h5l2.5 3H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7ZM3 10h18');

export function createDirectory({onChange, onBrowse}) {
  const host = document.querySelector('#directory');
  const toggle = document.querySelector('#directory-toggle');
  const narrow = matchMedia('(max-width: 1080px)');
  const hidden = readHidden();
  const folded = new Set(), searchFolded = new Set();
  let roots = [], counts = new Map(), signature, rows = [];
  toggle.innerHTML = sidebar + '<span>主题导航</span>';
  host.innerHTML = `
    <header class="dir-heading">
      <h2>主题导航</h2>
      <button type="button" id="directory-pin"></button>
      <button type="button" id="directory-close" title="收起主题导航" aria-label="收起主题导航">
        ${icon('m12 6-6 6 6 6m6-12-6 6 6 6')}
      </button>
    </header>
    <label class="dir-search">
      ${icon('M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0')}
      <input id="directory-search" type="search" placeholder="搜索主题或分组" aria-label="搜索主题或分组" autocomplete="off">
    </label>
    <label class="dir-total">
      <span>全部主题</span><small></small>
      <input type="checkbox" id="directory-all">
    </label>
    <div class="dir-list"></div>
    <div class="dir-status" role="status"></div>`;
  const search = host.querySelector('#directory-search');
  const list = host.querySelector('.dir-list');
  const all = host.querySelector('#directory-all');
  const status = host.querySelector('.dir-status');
  const backdrop = document.createElement('div');
  backdrop.className = 'dir-backdrop';
  host.before(backdrop);

  const pin = host.querySelector('#directory-pin');
  const edge = document.createElement('div');
  edge.className = 'dir-edge';
  host.before(edge);
  let timer;
  const cancel = () => clearTimeout(timer);
  function setPinned(value) {
    localStorage.setItem(openKey, String(value));
    pin.setAttribute('aria-pressed', String(value));
    pin.textContent = value ? '取消固定' : '固定';
  }
  const pinned = () => pin.getAttribute('aria-pressed') === 'true';
  pin.onclick = () => setPinned(!pinned());
  edge.onpointerenter = e => {
    if (e.pointerType === 'mouse' && !e.buttons && !narrow.matches) open(true);
  };
  host.onpointerenter = cancel;
  host.onpointerleave = () => {
    if (!narrow.matches && !pinned()) timer = setTimeout(() => {
      if (!pinned() && document.activeElement !== search) open(false);
    }, 300);
  };
  // A quick pass over the edge can leave before the opened panel ever saw the pointer.
  edge.onpointerleave = host.onpointerleave;
  search.onblur = () => { if (!host.matches(':hover')) host.onpointerleave(); };
  function open(show) {
    cancel();
    host.hidden = !show;
    backdrop.hidden = !show || !narrow.matches;
    toggle.setAttribute('aria-expanded', String(show));
    toggle.title = (show ? '收起' : '打开') + '主题导航';
  }
  function close() {
    open(false);
    if (!narrow.matches) setPinned(false);
    toggle.focus({preventScroll:true});
  }
  function restore() {
    setPinned(localStorage.getItem(openKey) === 'true');
    open(!narrow.matches && pinned());
  }
  restore();
  narrow.addEventListener('change', restore);
  toggle.onclick = () => {
    if (!host.hidden) return close();
    open(true);
    if (narrow.matches) host.querySelector('#directory-close').focus({preventScroll:true});

  };
  host.querySelector('#directory-close').onclick = backdrop.onclick = close;
  document.addEventListener('focusin', e => {
    if (!backdrop.hidden && !host.contains(e.target) && !toggle.contains(e.target)) open(false);
  });
  host.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing) return;
    if (e.target === search && search.value) return;
    e.preventDefault();
    close();
  });

  function check(input, ids) {
    let n = 0;
    for (const id of ids) if (!hidden.has(id)) n++;
    input.indeterminate = n > 0 && n < ids.size;
    input.checked = n > 0 && n === ids.size;
    input.disabled = !ids.size;
    return n;
  }
  function update() {
    for (const {input, ids, id, count} of rows) {
      const selected = check(input, ids);
      const text = id == null ? selected + ' / ' + ids.size : String(counts.get(id) ?? 0);
      if (count.textContent === text) continue;
      count.textContent = text;
      if (id == null) {
        count.title = '已勾选 ' + selected + ' 个主题，共 ' + ids.size + ' 个';
      } else {
        count.title = text === '0' ? '没有符合当前筛选的节点' : '符合当前筛选的节点数';
      }
    }
  }
  function setVisible(ids, visible) {
    for (const root of ids) {
      if (visible) hidden.delete(root);
      else hidden.add(root);
    }
    localStorage.setItem(hiddenKey, JSON.stringify([...hidden]));
    update();
    onChange();
  }
  function showRoot(id) {
    if (hidden.has(id)) setVisible([id], true);
  }
  function bind(row) {
    rows.push(row);
    row.input.onchange = () => setVisible(row.ids, row.input.checked);
  }

  function rebuild() {
    const query = search.value.trim().toLowerCase();
    const tree = matchingTree(roots, query);
    const collapsed = query ? searchFolded : folded;
    const previous = document.activeElement;
    const current = rows.find(row => row.input === previous || row.action === previous);
    const scroll = list.scrollTop;
    const content = document.createDocumentFragment();
    rows = [];
    const label = query ? '搜索结果' : '全部主题';
    all.setAttribute('aria-label', label);
    host.querySelector('.dir-total span').textContent = label;
    bind({input:all, ids:tree.ids, count:host.querySelector('.dir-total small')});

    function addRow(parent, path, name, ids, id) {
      const group = id == null;
      const row = document.createElement('div');
      row.className = group ? 'dir-group' : 'dir-root';
      row.style.setProperty('--level', Math.min(4, path.length));
      if (group) row.dataset.group = name;
      else row.dataset.root = id;
      row.innerHTML = `<button type="button" class="${group ? 'dir-expand' : 'dir-browse'}">
          ${group ? arrow + groupIcon : file}<span></span></button>
        <small></small><label><input type="checkbox"></label>`;
      const action = row.querySelector('button');
      const input = row.querySelector('input');
      action.querySelector('span').textContent = name;
      action.title = [...path, name].join(' / ');
      input.setAttribute('aria-label', (group ? '显示分组 ' : '显示主题 ') + name);
      const key = JSON.stringify([path, id ?? null, group ? name : null]);
      bind({input, ids, count:row.querySelector('small'), id, action, key});
      parent.append(row);
      return action;
    }
    function branch(parent, path, group) {
      for (const [name, child] of group.children) {
        const next = [...path, name], key = JSON.stringify(next);
        const button = addRow(parent, path, name, child.ids);
        const children = document.createElement('div');
        children.setAttribute('role', 'group');
        children.setAttribute('aria-label', name);
        parent.append(children);
        function expand(show) {
          children.hidden = !show;
          button.setAttribute('aria-expanded', String(show));
        }
        expand(!collapsed.has(key));
        button.onclick = () => {
          if (children.hidden) collapsed.delete(key);
          else collapsed.add(key);
          expand(children.hidden);
        };
        branch(children, next, child);
      }
      for (const [id, name] of group.roots) {
        const button = addRow(parent, path, name, new Set([id]), id);
        button.onclick = () => {
          if (narrow.matches) close();
          atlas.close();onBrowse(id);
        };
      }
    }
    branch(content, [], tree);
    if (!tree.ids.size) {
      const empty = document.createElement('p');
      empty.textContent = query ? '没有匹配的主题或分组' : '还没有主题';
      content.append(empty);
    }
    list.replaceChildren(content);
    update();
    if (current?.action) {
      const match = rows.find(row => row.key === current.key)
        ?? (current.id != null && rows.find(row => row.id === current.id));
      const target = match && (previous === current.input ? match.input : match.action);
      (target && !target.closest('[hidden]') ? target : search).focus({preventScroll:true});
    }
    list.scrollTop = scroll;
  }
  search.oninput = () => {
    searchFolded.clear();
    rebuild();
    list.scrollTop = 0;
  };

  const atlas=createAtlas(id=>{atlas.close();onBrowse(id)});
  function render({tasks, graph, directory, counts:nextCounts}) {
    const phase = directory?.status ?? 'idle';
    if (status.dataset.status !== phase) {
      status.dataset.status = phase;
      status.textContent = phase === 'running' ? '助手正在整理分组…'
        : phase === 'error' ? '整理未完成，沿用原分组。新主题暂放在未分组。'
        : '可在对话中让助手调整分组';
    }
    counts = nextCounts;
    roots = directoryRoots(graph.nodes,directory);
    atlas.update(roots.filter(r=>!hidden.has(r.id) && counts.get(r.id)),counts,tasks);
    // Worker activity and preview deltas frequently re-render the same hierarchy.
    const next = JSON.stringify(roots);
    if (signature === next) return update();
    signature = next;
    rebuild();
  }

  return {render, showRoot, closeAtlas:atlas.close, hiddenRoots:() => new Set(hidden)};
}

// The overview shows groups and topics as one tree. Zooming in adds each topic's own tasks.
function createAtlas(browse){
  const storeKey='canvas.atlasOpen';
  const toggle=document.createElement('button');
  toggle.type='button';toggle.id='atlas-toggle';
  toggle.innerHTML=icon('M9 3h6v5H9zM12 8v4M6 16v-4h12v4M3 16h6v5H3zM15 16h6v5h-6z')+'<span>主题总览</span>';
  toggle.title='用一棵树查看全部主题';toggle.setAttribute('aria-label','主题总览');
  document.querySelector('#directory-toggle').after(toggle);
  const panel=document.createElement('section');
  panel.id='atlas';
  panel.setAttribute('aria-label','主题总览');
  panel.innerHTML='<div class="atlas-stage"><div class="atlas-world"></div></div><div class="atlas-bar"><span>点分类收放 · 点主题进入 · 放大查看任务</span><button type="button" aria-label="缩小">−</button><button type="button" aria-label="放大">+</button><button type="button">适配</button><button type="button">返回任务</button></div>';
  document.querySelector('#viewport').append(panel);
  const stage=panel.firstChild, world=stage.firstChild, hint=panel.querySelector('span');
  const fold=new Set(), view={x:0,y:0,k:null,base:1};
  let roots=[],counts=new Map(),tasks=[],bounds,signature;
  function show(open){
    panel.hidden=!open;
    toggle.setAttribute('aria-pressed',String(open));
    localStorage.setItem(storeKey,String(open));
    if(open)draw();
  }
  const close=()=>{if(!panel.hidden)show(false)};
  toggle.onclick=()=>show(panel.hidden);
  function transform(){
    world.style.transform='translate('+view.x+'px,'+view.y+'px) scale('+view.k+')';
    world.classList.toggle('detail',view.k>=Math.min(1.3,view.base*1.2));
  }
  function fit(){
    const [x,y,w,h]=bounds;
    if(!stage.clientWidth)return;
    view.k=Math.max(.01,Math.min(1.15,(stage.clientWidth-40)/w,(stage.clientHeight-90)/h));
    view.base=view.k;
    view.x=(stage.clientWidth-w*view.k)/2-x*view.k;
    view.y=(stage.clientHeight-42-h*view.k)/2-y*view.k;
    transform();
  }
  function zoom(f,x=stage.clientWidth/2,y=stage.clientHeight/2){
    const k=Math.min(8,Math.max(.01,view.k*f));
    view.x=x-(x-view.x)*k/view.k;
    view.y=y-(y-view.y)*k/view.k;
    view.k=k;transform();
  }
  const [minus,plus,reset,back]=panel.querySelectorAll('button');
  minus.onclick=()=>zoom(.8);plus.onclick=()=>zoom(1.25);reset.onclick=fit;back.onclick=close;
  // Same gestures as the task canvas: scroll to pan, pinch or hold ⌘ / Ctrl to zoom.
  stage.onwheel=e=>{
    e.preventDefault();
    if(e.ctrlKey||e.metaKey){
      const r=stage.getBoundingClientRect();
      return zoom(Math.exp(-Math.max(-60,Math.min(60,e.deltaY))*.01),e.clientX-r.left,e.clientY-r.top);
    }
    view.x-=e.shiftKey&&!e.deltaX?e.deltaY:e.deltaX;
    if(!e.shiftKey)view.y-=e.deltaY;
    transform();
  };
  // One finger pans and two pinch, also when they land on a topic. A tap still opens it.
  const touches=new Map();
  let moved=false;
  const gesture=()=>{
    const [a,b=a]=touches.values(),r=stage.getBoundingClientRect();
    return [(a.clientX+b.clientX)/2-r.left,(a.clientY+b.clientY)/2-r.top,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)];
  };
  stage.onpointerdown=e=>{
    if(e.isPrimary)moved=false;
    const button=e.target.closest('button');
    if(e.button || touches.size>=2 || button && (e.pointerType!=='touch' || button.closest('.atlas-tasks')))return;
    if(!button)stage.setPointerCapture(e.pointerId);
    moved=touches.size>0;
    touches.set(e.pointerId,e);
  };
  stage.onpointermove=e=>{
    const from=touches.get(e.pointerId);
    if(!from || !moved && Math.hypot(e.clientX-from.clientX,e.clientY-from.clientY)<4)return;
    moved=true;
    if(!stage.hasPointerCapture(e.pointerId))stage.setPointerCapture(e.pointerId);
    const [x,y,d]=gesture();
    touches.set(e.pointerId,e);
    const [nx,ny,dist]=gesture();
    view.x+=nx-x;view.y+=ny-y;
    if(d>0)zoom(dist/d,nx,ny);else transform();
  };
  stage.addEventListener('click',e=>{if(moved && e.detail){e.preventDefault();e.stopPropagation()}},true);
  stage.onpointerup=stage.onpointercancel=stage.onlostpointercapture=e=>{
    if(e.type!=='lostpointercapture' || e.target===stage)touches.delete(e.pointerId);
  };
  new ResizeObserver(()=>{if(!panel.hidden&&bounds&&(!view.k||view.k===view.base))fit()}).observe(stage);

  function tree(){
    const top={name:'全部主题',key:'',kids:[],size:0};
    for(const r of roots){
      let p=top;
      const size=counts.get(r.id);
      p.size+=size;
      for(const name of r.paths[0]){
        let g=p.kids.find(a=>!a.id && a.name===name);
        if(!g){
          g={name,key:p.key+JSON.stringify([name]),kids:[],size:0,tone:p===top?top.kids.length*67+155:p.tone};
          p.kids.push(g);
        }
        g.size+=size;p=g;
      }
      p.kids.push({name:r.title,id:r.id,size,kids:[],tone:p.tone});
    }
    return top;
  }
  function draw(){
    signature=stamp();
    world.replaceChildren();
    hint.textContent=roots.length?'点分类收放 · 点主题进入 · 放大查看任务':'没有可见主题，请检查筛选';
    const nodes=[], children=Map.groupBy(tasks,t=>t.parentId);
    let row=0;
    function place(n,depth,parent){
      nodes.push(n);
      n.parent=parent;n.x=depth*226;
      const start=row;
      if(!n.kids.length || fold.has(n.key))row++;
      else for(const c of n.kids)place(c,depth+1,n);
      n.y=(start+row-1)/2*76;
    }
    place(tree(),0);
    let right=0,bottom=0;
    for(const n of nodes){
      if(n.parent){
        const line=document.createElement('i'),dx=n.x-n.parent.x,dy=n.y-n.parent.y;
        line.style.cssText='left:'+n.parent.x+'px;top:'+n.parent.y+'px;width:'+Math.hypot(dx,dy)+'px;transform:rotate('+Math.atan2(dy,dx)+'rad)';
        world.prepend(line);
      }
      const b=document.createElement('button');
      b.type='button';
      b.className=n.id?'atlas-topic':'atlas-group';
      b.style.cssText='left:'+(n.x-83)+'px;top:'+(n.y-27)+'px;--tone:'+(n.tone??160);
      b.title=n.name+' · '+n.size+' 个节点';
      b.textContent=(fold.has(n.key)?'＋ ':'')+n.name+' · '+n.size;
      b.onclick=n.id?()=>browse(n.id):()=>{
        if(fold.has(n.key))fold.delete(n.key);else fold.add(n.key);
        view.k=null;draw();
      };
      world.append(b);
      right=Math.max(right,n.x);bottom=Math.max(bottom,n.y);
      const own=n.id?children.get(n.id)??[]:[];
      if(!own.length)continue;
      const list=document.createElement('div');
      list.className='atlas-tasks';
      list.style.cssText='left:'+(n.x+89)+'px;top:'+(n.y-34)+'px';
      for(const t of own){
        const a=document.createElement('button');
        a.type='button';a.textContent=t.title;a.title=t.title;a.onclick=()=>browse(t.id);list.append(a);
      }
      list.onwheel=e=>{if(!e.ctrlKey && !e.metaKey && list.scrollHeight>list.clientHeight)e.stopPropagation()};
      world.append(list);
    }
    bounds=[-83,-27,right+166,bottom+54];
    if(!view.k)fit();else transform();
  }
  const stamp=()=>JSON.stringify([roots,[...counts],tasks.map(t=>[t.id,t.parentId,t.title])]);
  show(localStorage.getItem(storeKey)==='true');
  return {close,update(next,map,items=[]){
    const empty=!roots.length;
    roots=next;counts=map;tasks=items;
    if(panel.hidden||stamp()===signature)return;
    if(empty)view.k=null;
    draw();
  }};
}
