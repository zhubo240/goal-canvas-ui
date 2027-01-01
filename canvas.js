import {authorName,pendingAsks} from './talks.js';
import {folderProjection,folderRoots,groupIcon} from './directory.js';
import {residentStatus,residentPending,residentReviewLink} from './resident-card.js';
import {reporterName} from './actors.js';
import {dueInfo} from './due.js';
const WIDTH = 200, HEIGHT = 92, STEP = 270, ROW = 182;
const LABELS = {todo: '待处理', doing: '进行中', blocked: '受阻', waiting: '等待中', review: '待确认完成', done: '已完成', dropped: '已放弃'};
const RELATIONS = {depends: '依赖', blocks: '阻塞', excludes: '互斥'};
export const recordKinds = {plan:'计划', discussion:'讨论', decision:'决策'};
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));

// Use commit order: a long-running turn can have an earlier start time.
// Saved decisions and execution evidence have different meanings. Never
// turn a note, a plan or a reply about a sibling into a decision.
export function latestFindings({graph,turns},id) {
  const undone=new Set(turns.filter(t=>t.status==='saved').map(t=>t.undoOf).filter(Boolean));
  const decisions=new Map();
  for (const r of graph.records??[]) {
    if (r.nodeId===id && r.kind==='decision') decisions.set(r.turnId,r);
  }
  const result=[];
  let hasEvidence=false, hasDecision=false;
  for (let i=turns.length-1;i>=0 && !(hasEvidence && hasDecision);i--) {
    const turn=turns[i];
    if (!['saved','partial'].includes(turn.status) || undone.has(turn.id) || !turn.nodeIds?.includes(id)) continue;
    const record=decisions.get(turn.id);
    if (!hasDecision && record && (turn.resolutionOf||record.source===(turn.source??'canvas'))) {
      result.push({turn,record});
      hasDecision=true;
    }
    if (!hasEvidence) {
      const op=turn.changes?.findLast(c=>c.type==='upsert' && c.id===id && c.evidence?.trim());
      if (op) {
        result.push({turn,evidence:op.evidence});
        hasEvidence=true;
      }
    }
  }
  return result;
}

// What happened to a goal, newest first. It lives in the turns, so undoing one takes its entry along.
export function progressLog(turns,id) {
  const undone=new Set(turns.filter(t=>t.status==='saved').map(t=>t.undoOf).filter(Boolean));
  return turns.filter(t=>['saved','partial'].includes(t.status)&&!undone.has(t.id)).flatMap(turn=>
    (turn.changes??[]).filter(c=>c.type==='upsert'&&c.id===id&&c.progress?.trim()).map(c=>({turn,text:c.progress,detail:c.detail}))).reverse();
}

// Reserve a column per visible leaf. Post-order iteration keeps deep trees stack-safe.
export function layoutTree(nodes, folded = new Set()) {
  const children = new Map(nodes.map(n => [n.id, []]));
  const roots = [];
  for (const n of nodes) (children.get(n.parentId) ?? roots).push(n);
  const points = new Map();
  let columns = 0, depth = 0;
  const stack = roots.map(n => ({n, row: 0})).reverse();
  while (stack.length) {
    const {n, row, visited} = stack.pop();
    const branch = children.get(n.id);
    const visible = branch.length && !folded.has(n.id);
    if (visible && !visited) {
      stack.push({n, row, visited: true});
      for (let i = branch.length - 1; i >= 0; i--) stack.push({n: branch[i], row: row + 1});
      continue;
    }
    const x = visible
      ? (points.get(branch[0].id).x + points.get(branch.at(-1).id).x) / 2
      : columns++ * STEP;
    points.set(n.id, {x, y: row * ROW, n, count: branch.length});
    depth = Math.max(depth, row);
  }
  return {points, width: columns ? (columns - 1) * STEP + WIDTH : 0, height: columns ? depth * ROW + HEIGHT : 0};
}

// Lay out each topic on its own, then wrap the topics into rows that suit the window.
export function layoutForest(nodes, folded = new Set(), aspect = 1.6) {
  const byId = new Map(nodes.map(n => [n.id, n])), rootOf = new Map();
  for (const n of nodes) {
    const path = [];
    let p = n;
    while (p && !rootOf.has(p.id)) { path.push(p.id); if (!byId.has(p.parentId)) break; p = byId.get(p.parentId); }
    const root = rootOf.get(p.id) ?? p.id;
    for (const id of path) rootOf.set(id, root);
  }
  const blocks = [...Map.groupBy(nodes, n => rootOf.get(n.id))].map(([id, tree]) => ({id, ...layoutTree(tree, folded)}));
  const gapX = STEP - WIDTH + 20, gapY = ROW - HEIGHT + 20;
  const widest = blocks.reduce((max, b) => Math.max(max, b.width), 0);
  const area = blocks.reduce((sum, b) => sum + (b.width + gapX) * (b.height + gapY), 0);
  let best = null;
  for (let step = 5; step <= 30; step++) {
    const limit = Math.max(widest, Math.sqrt(area * aspect) * step / 10);
    const places = [];
    let x = 0, y = 0, row = 0, width = 0;
    for (const b of blocks) {
      if (x && x + b.width > limit) { x = 0; y += row + gapY; row = 0; }
      places.push([x, y]);
      x += b.width + gapX;
      row = Math.max(row, b.height);
      width = Math.max(width, x - gapX);
    }
    const height = y + row, size = Math.max(width / aspect, height);
    if (!best || size < best.size) best = {places, width, height, size};
  }
  const points = new Map(), topics = new Map();
  blocks.forEach((b, i) => {
    const [dx, dy] = best.places[i];
    topics.set(b.id, {x: dx, y: dy, width: b.width, height: b.height});
    for (const [id, p] of b.points) points.set(id, {...p, x: p.x + dx, y: p.y + dy});
  });
  return {points, topics, width: best?.width ?? 0, height: best?.height ?? 0};
}

// Fold every branch below the given level. Level 0 leaves only the topics themselves.
export function foldsAtLevel(nodes, level) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const children = Map.groupBy(nodes, n => byId.has(n.parentId) ? n.parentId : null);
  const folds = new Set();
  let row = children.get(null) ?? [];
  for (let depth = 0; row.length; depth++) {
    const next = [];
    for (const n of row) {
      const branch = children.get(n.id);
      if (!branch) continue;
      if (depth >= level) folds.add(n.id);
      for (const child of branch) next.push(child);
    }
    row = next;
  }
  return folds;
}

function branchPath(parent, child) {
  const start = parent.y + HEIGHT / 2, end = child.y - HEIGHT / 2;
  const bend = (start + end) / 2;
  if (child.x === parent.x) return 'M' + parent.x + ' ' + start + 'V' + end;
  const sign = Math.sign(child.x - parent.x);
  return [
    'M',parent.x,start, 'V',bend-16, 'Q',parent.x,bend,parent.x+16*sign,bend,
    'H',child.x-16*sign, 'Q',child.x,bend,child.x,bend+16, 'V',end,
  ].join(' ');
}

// Link neighboring siblings directly. Longer routes run between rows and outside the cards.
function relationPath(a, b, points) {
  const sign = b.x >= a.x ? 1 : -1;
  if (a.y === b.y && a.y > 0 && Math.abs(a.x - b.x) <= STEP) {
    const start = a.x + sign * (WIDTH/2 + 3), end = b.x - sign * (WIDTH/2 + 5);
    return {d: 'M'+start+' '+a.y+'H'+end, x:(a.x+b.x)/2, y:a.y-16};
  }
  const x1 = a.x + 44 * sign, x2 = b.x - 44 * sign;
  if (a.y === b.y) {
    const y = a.y + HEIGHT/2 + 32;
    return {
      d:['M',x1,a.y+HEIGHT/2,'V',y-12,'Q',x1,y,x1+12*sign,y,'H',x2-12*sign,'Q',x2,y,x2,y-12,'V',b.y+HEIGHT/2+4].join(' '),
      x:(x1+x2)/2, y,
    };
  }
  const vertical = Math.sign(b.y-a.y);
  const y1 = a.y + vertical * (HEIGHT/2+29), y2 = b.y - vertical * (HEIGHT/2+29);
  // Try the nearer side first. Retreat to the outer gutter if necessary.
  let gutter = b.x + sign * STEP/2;
  const between = [...points.values()].filter(p => (p.y-a.y)*(p.y-b.y) < 0);
  for (const p of between.sort((p,q) => (p.x-q.x)*sign)) {
    if (Math.abs(p.x - gutter) < WIDTH/2 + 17) gutter = p.x + sign * STEP/2;
  }
  const v = vertical * 10, u = sign * 10;
  return {
    d:['M',x1,a.y+vertical*HEIGHT/2,'V',y1-v,'Q',x1,y1,x1+u,y1,'H',gutter-u,
       'Q',gutter,y1,gutter,y1+v,'V',y2-v,'Q',gutter,y2,gutter-u,y2,'H',x2+u,
       'Q',x2,y2,x2,y2+v,'V',b.y-vertical*(HEIGHT/2+4)].join(' '),
    x:(x2+gutter)/2, y:y2,
  };
}

const icons = {
  minus:'M5 12h14', plus:'M5 12h14 M12 5v14',
  fit:'M8 4H4v4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9h6v6H9z',
  inspect:'M5 4h14v16H5z M9 9h6M9 13h4',
  plan:'M5 3h14v18H5z M9 8h6M9 12h6M9 16h3',
  discussion:'M3 4h18v13H10l-5 4v-4H3z M8 9h8M8 12h4',
  decision:'M12 2l10 10-10 10L2 12z M8 12l3 3 5-6',
  fold:'M6 9l6 6 6-6',
};
function icon(name) {
  return '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[name]+'"/></svg>';
}

function svg(tag, attrs, parent) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
  parent.append(el);
  return el;
}

let nextCanvas = 1;
export function withoutInferred(nodes) {
  return visibleNodes(nodes,false,new Set());
}

// A topic is one parent tree. Hidden topics only contribute counts, never
// layout nodes. Neither cross-links nor later folding affect these counts.
// Pinned nodes pass the filters, but never reopen a hidden topic.
export function projectTopics(nodes,showInferred,excluded,hiddenRoots = new Set(),pinned = new Set()) {
  const byId = new Map(nodes.map(n => [n.id,n]));
  const children = Map.groupBy(nodes,n => n.parentId);
  const included = new Map(), counts = new Map();
  for (const root of nodes) {
    if (byId.has(root.parentId)) continue;
    const hidden = hiddenRoots.has(root.id);
    const keep = new Set(), stack = [root];
    while (stack.length) {
      const node = stack.pop();
      for (const child of children.get(node.id) ?? []) stack.push(child);
      if (!pinned.has(node.id) && ((!showInferred && node.inferred) || excluded.has(node.status))) continue;
      // A retained ancestor is visited at most once, even in a deep chain.
      for (let n = node; n && !keep.has(n.id); n = byId.get(n.parentId)) {
        keep.add(n.id);
        if (!hidden) included.set(n.id,n);
      }
    }
    counts.set(root.id,keep.size);
  }
  return {nodes:nodes.filter(n => included.has(n.id)), byId:included, counts};
}

// Apply the scope after shared filtering. The new root is only a layout copy.
export function branchTopics(all,id) {
  const root = all.byId.get(id);
  if (!root) return null;
  const children = Map.groupBy(all.nodes,n=>n.parentId);
  const byId = new Map(), stack = [{...root,parentId:null}];
  while (stack.length) {
    const n = stack.pop();
    byId.set(n.id,n);
    for (const child of children.get(n.id) ?? []) stack.push(child);
  }
  return {nodes:all.nodes.filter(n=>byId.has(n.id)).map(n=>byId.get(n.id)),byId};
}

export function visibleNodes(nodes,showInferred,excluded,hiddenRoots,pinned) {
  return projectTopics(nodes,showInferred,excluded,hiddenRoots,pinned).nodes;
}

// Attribute each guess hidden by default to its nearest visible ancestor, so the
// card can say what is missing. Nodes hidden by a status filter are not counted.
export function hiddenGuesses(nodes,visible,excluded) {
  const byId = new Map(nodes.map(n => [n.id,n]));
  const shown = new Set(visible.map(n => n.id));
  const owners = new Map();
  const result = new Map();
  for (const node of nodes) {
    if (shown.has(node.id)) continue;
    const path = [];
    let id = node.id;
    while (id != null && !shown.has(id) && !owners.has(id)) {
      path.push(id);
      id = byId.get(id)?.parentId;
    }
    const owner = owners.has(id) ? owners.get(id) : id ?? null;
    for (const step of path) owners.set(step,owner);
    if (owner !== null && node.inferred && !excluded.has(node.status)) result.set(owner,(result.get(owner) ?? 0)+1);
  }
  return result;
}

function readStored(key, storage = localStorage) {
  try { return JSON.parse(storage.getItem(key)); } catch { return null; }
}

export function createCanvas(el, {onFocus, onInspect, onLocate, onRecords, onApprovals, onRun, onQuestion, onSettings, onVisibility, onScopeLost, onFolder, onLayout}, {local = localStorage, session = sessionStorage} = {}) {
  const arrow = 'gc-arrow-' + nextCanvas++;
  el.classList.add('gc-board');
  el.tabIndex = 0;
  el.setAttribute('aria-label','目标画布，拖动空白处或滚轮平移，按住 ⌘ 或 Ctrl 滚动缩放，Home 键查看全图');
  el.innerHTML = `
    <div class="gc-plane">
      <svg class="gc-lines" width="1" height="1" aria-hidden="true">
        <defs><marker id="${arrow}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#40897e"/></marker></defs>
        <g></g>
      </svg>
    </div>
    <div class="gc-tools" hidden>
      <div class="gc-cluster">
        <button type="button" title="缩小（双指捏合，或 ⌘ / Ctrl + 滚轮）" aria-label="缩小">${icon('minus')}</button>
        <button type="button" class="gc-percent" title="恢复原始比例" aria-label="恢复原始比例">100%</button>
        <button type="button" title="放大（双指张开，或 ⌘ / Ctrl + 滚轮）" aria-label="放大">${icon('plus')}</button>
        <span class="gc-divider"></span>
        <button type="button" title="适应画布" aria-label="适应画布">${icon('fit')}</button>
      </div>
      <select class="gc-links gc-level" aria-label="展开层级" title="把可见主题展开到同一层级">
        <option value="">层级</option><option value="folders" hidden>只看文件夹</option>
        <option value="0">只看主题</option><option value="flat" hidden>平铺主题</option><option value="1">展开第 1 层</option>
        <option value="2">展开第 2 层</option><option value="all">全部展开</option>
      </select>
      <button type="button" class="gc-links gc-filter" title="设置节点和关联的显示方式">显示设置</button>
    </div>`;
  const plane = el.querySelector('.gc-plane'), lines = el.querySelector('.gc-lines g');
  const tools = el.querySelector('.gc-tools');
  const [minus, percent, plus, reset, filter] = tools.querySelectorAll('button');
  const foldKey = 'canvas.folded', viewKey = 'canvas.view', shownKey = 'canvas.shownGuesses';
  const list = value => Array.isArray(value) ? value : [];
  const folded = new Set(list(readStored(foldKey,local))), cards = new Map(), touches = new Map();
  // Browsing state of this tab. New work and search results stay visible until the
  // filters change; opened branches show all their guesses.
  const shown = readStored(shownKey,session);
  const revealed = new Set(list(shown?.revealed)), opened = new Set(list(shown?.opened));
  let known = null, restore = readStored(viewKey,local), saving;
  const history = [];
  let temporaryTarget = null;
  let centered = null, hiddenRoots = new Set();
  let workers = [], parents = new Map();
  let graph = {nodes:[], edges:[]}, focus = null, previews = new Set();
  const filterKey = 'canvas.showInferred';
  let showInferred = local.getItem(filterKey) === 'true';
  const statusKey = 'canvas.hiddenStatuses';
  const excluded = new Set((local.getItem(statusKey)||'').split(',').filter(k=>Object.hasOwn(LABELS,k)));
  let topics = projectTopics([],showInferred,excluded);
  let all = topics, scope = null, directory, groups=folderProjection([]);
  const flatKey='canvas.flatTopics';
  let flat=local.getItem(flatKey)==='true';
  const grouped=()=>!flat&&groups.folders.length>0;
  const displayNodes=()=>grouped()?groups.nodes:topics.nodes;
  const topicCounts = () => new Map(all.counts);
  const canBack = () => history.length > 0;
  let savedRecords = new Set();
  let layout = layoutForest([]), aspect = 1.6, firstVisit = readStored(foldKey,local) === null, showLinks = local.getItem('canvas.showLinks') === 'true', autoFit = true;
  let x = 0, y = 0, scale = 1;
  const viewCenter = () => [el.clientWidth / 2, Math.max(1, el.clientHeight-10) / 2];

  function applyView() {
    plane.style.transform = 'translate('+x+'px,'+y+'px) scale('+scale+')';
    const spacing = 19 * Math.pow(2, Math.log2(scale) % 1);
    el.style.backgroundSize = spacing+'px '+spacing+'px';
    el.style.backgroundPosition = x+'px '+y+'px';
    plane.style.setProperty('--gc-scale',scale);
    // From afar only the titles matter, so they take over the card.
    el.classList.toggle('gc-far', scale < .6);
    percent.textContent = Math.round(scale * 100) + '%';
    minus.disabled = scale <= .08;
    plus.disabled = scale >= 2.8;
    clearTimeout(saving);
    saving = setTimeout(saveView,250);
  }
  // Anchor the saved view to a node, so it still makes sense after the tree has grown.
  function saveView() {
    clearTimeout(saving);
    if (scope || temporaryTarget || !layout.width || restore) return;
    let view = null;
    if (!autoFit) {
      const [cx,cy] = viewCenter();
      const wx = (cx-x)/scale, wy = (cy-y)/scale;
      let best = Infinity;
      // Temporarily shown guesses may be gone next time. Prefer cards that will remain.
      const lasting = new Set(visibleNodes(graph.nodes,showInferred,excluded,hiddenRoots).map(n => n.id));
      const points = [...layout.points].filter(([id]) => lasting.has(id));
      for (const [id,p] of points.length ? points : layout.points) {
        const distance = Math.hypot(p.x-wx,p.y-wy);
        if (distance < best) { best = distance; view = {id,dx:wx-p.x,dy:wy-p.y,scale}; }
      }
    }
    local.setItem(viewKey,JSON.stringify(view));
  }
  function restoreView() {
    const {id,dx,dy,scale:size} = restore;
    restore = null;
    const p = layout.points.get(id);
    if (!p || ![dx,dy,size].every(Number.isFinite)) return fit();
    autoFit = false;
    scale = clamp(size,.08,2.8);
    const [cx,cy] = viewCenter();
    x = cx - scale*(p.x+dx);
    y = cy - scale*(p.y+dy);
    oldCenter = [cx,cy];
    applyView();
  }
  function saveFolds() {
    if (scope || temporaryTarget) return;
    local.setItem(foldKey,JSON.stringify([...folded]));
  }
  const readable = .3;
  function room() {
    const [cx,cy] = viewCenter(), narrow = el.clientWidth < 550;
    return [2*cx-(narrow ? 32 : 84), 2*cy-(narrow ? 100 : 132)];
  }
  const fitScale = ({width,height}) => {
    const [w,h] = room();
    return clamp(Math.min(w/Math.max(248,width), h/height), .08, 1.08);
  };
  // Rows only change while the whole map is in view. Resizing never shuffles topics under the reader.
  function measure() {
    if (fixedAspect) { aspect = fixedAspect; return; }
    const [w,h] = room();
    if (w > 0 && h > 0) aspect = clamp(w/h,.4,4);
  }
  // Start a large map with an overview that can be read. Later folding is the reader's own.
  function foldOverview() {
    // A returning reader keeps their folds unless the whole map has become unreadable.
    const enough = firstVisit ? .45 : readable;
    firstVisit = false;
    if (!el.clientWidth || fitScale(layoutForest(displayNodes(),folded,aspect)) >= enough) return;
    let folds = foldsAtLevel(topics.nodes,1);
    // On a first visit the titles themselves must be legible, not only the shape of the map.
    if (fitScale(layoutForest(displayNodes(),folds,aspect)) < enough) folds = foldsAtLevel(topics.nodes,0);
    for (const id of folds) folded.add(id);
    if(grouped()&&fitScale(layoutForest(groups.nodes,folded,aspect))<readable){
      for(const f of groups.folders)folded.add(f.id);
    }
    saveFolds();
  }
  function showLevel(level) {
    for (const {expanded} of peeks.values()) expanded.clear();
    if((!scope||scope.path)&&groups.folders.length){
      flat=level==='flat';
      if(!scope&&!temporaryTarget)local.setItem(flatKey,String(flat));
      for(const f of groups.folders){
        if(level==='folders')folded.add(f.id);
        else folded.delete(f.id);
      }
      if(level==='folders'||level==='flat')level='0';
    }
    for (const n of topics.nodes) folded.delete(n.id);
    if (level !== 'all') for (const id of foldsAtLevel(topics.nodes,Number(level))) folded.add(id);
    saveFolds();
    autoFit = true;
    repaint(null);
  }
  function fit() {
    autoFit = true;
    centered = null;
    if (!layout.width || !el.clientWidth || !el.clientHeight) return;
    const before = aspect;
    measure();
    if (Math.abs(aspect/before-1) > .1 && layout.topics.size > 1) return repaint(null);
    const [cx,cy] = viewCenter();
    // The clickable badges above the first row must clear the breadcrumb controls.
    const height = layout.height + badgeSpace;
    scale = fitScale({width:layout.width,height});
    x = cx - scale * (layout.width - WIDTH)/2;
    y = cy - scale * (layout.height - HEIGHT - badgeSpace)/2;
    applyView();
  }
  function zoom(factor, [cx,cy] = viewCenter()) {
    autoFit = false;
    centered = null;
    const target = clamp(scale * factor,.08,2.8);
    x = cx - (cx-x)*target/scale;
    y = cy - (cy-y)*target/scale;
    scale = target;
    applyView();
  }
  function findAncestors(id) {
    const path = new Set();
    for (let p = parents.get(id); p != null && !path.has(p); p = parents.get(p)) path.add(p);
    return path;
  }
  function unfoldPath(id,openFolders=true) {
    let n = topics.byId.get(id);
    while (n && n.parentId != null) {
      folded.delete(n.parentId);
      n = topics.byId.get(n.parentId);
    }
    if(openFolders&&n&&grouped()){
      for(let key=groups.parents.get(n.id);key!=null;key=groups.parents.get(key))folded.delete(key);
    }
  }
  // Only the default hiding of guesses is lifted. Status filters and hidden topics
  // are deliberate choices, so the caller explains those instead.
  function reveal(id) {
    const n = graph.nodes.find(n => n.id === id);
    if (!n?.inferred || excluded.has(n.status)) return false;
    revealed.add(id);
    project();
    if (all.byId.has(id)) return true;
    revealed.delete(id);
    return false;
  }
  function project() {
    all = projectTopics(graph.nodes,showInferred,excluded,hiddenRoots,pinnedNodes());
    // A direct task lookup may cross a hidden topic. Add only its path to the
    // rendered projection, leaving the directory counts and saved filters alone.
    if(temporaryTarget&&!all.byId.has(temporaryTarget)){
      const path=findAncestors(temporaryTarget);
      path.add(temporaryTarget);
      all.nodes=graph.nodes.filter(n=>all.byId.has(n.id)||path.has(n.id));
      all.byId=new Map(all.nodes.map(n=>[n.id,n]));
    }
    if(scope?.path){
      const roots=new Set(folderRoots(all.nodes,directory,scope.path));
      const outside=new Set([...all.counts.keys()].filter(id=>!roots.has(id)));
      topics=roots.size?projectTopics(all.nodes,true,new Set(),outside):null;
    }else topics = scope && branchTopics(all,scope.id);
    if (!topics) {
      if (scope) {
        // The scope was removed or filtered out in another view.
        const lostId = scope.id;
        const origin = takeOrigin();
        loadView(origin);
        onScopeLost?.(origin.from);
        // A changed filter may leave the old viewport entirely empty.
        if (all.byId.has(origin.centered) || graph.nodes.every(n=>n.id!==lostId)) applyView();
        else autoFit = true;
      }
      topics = all;
    }
    groups=folderProjection(topics.nodes,scope?.id?null:directory,scope?.path);
    for(const option of tools.querySelectorAll('option[value=folders],option[value=flat]'))option.hidden=!groups.folders.length;
    tools.querySelector('option[value="0"]').textContent=groups.folders.length?'按文件夹看主题':'只看主题';
  }
  function setFolds(ids) {
    folded.clear();
    for (const id of ids) folded.add(id);
  }
  function snapshot(from) {
    return {x,y,scale,aspect,autoFit,centered,flat,folded:new Set(folded),scope,from,temporaryTarget};
  }
  function loadView(view) {
    scope = view.scope;
    if(flat!==view.flat){flat=view.flat;if(!scope&&!temporaryTarget)local.setItem(flatKey,String(flat))}
    temporaryTarget = view.temporaryTarget;
    setFolds(view.folded);
    ({x,y,scale,aspect,autoFit,centered} = view);
  }
  function restoreSnapshot(view) {
    loadView(view);
    project();
    saveFolds();
    repaint(null);
    if (!autoFit || !layout.width) applyView();
  }
  function takeOrigin() {
    const {origin} = scope;
    const index = history.indexOf(origin);
    if (index >= 0) history.splice(index);
    else history.length = 0;
    return origin;
  }
  function exitBranch() {
    const origin = takeOrigin();
    restoreSnapshot(origin);
    return origin.from;
  }
  function enterFolder(path,from){
    const view=snapshot(from);
    if(!scope)saveView();
    scope={path,origin:scope?.origin??view};
    history.push(view);
    if(history.length>50)history.shift();
    flat=false;
    centered=null;
    autoFit=true;
    project();
    // Start at the directory level without changing the saved global folds.
    for(const folder of groups.folders)folded.add(folder.id);
    for(const n of topics.nodes)if(n.parentId==null)folded.add(n.id);
    repaint(null);
  }
  function center(id) {
    const revealedNow = !all.byId.has(id);
    if (revealedNow && !reveal(id)) return false;
    if (scope && !topics.byId.has(id)) restoreSnapshot(scope.origin);
    if (revealedNow) onVisibility?.();
    if (!layout.points.has(id)) {
      unfoldPath(id);
      saveFolds();
      repaint(null);
    }
    const root=topics.byId.has(id)&&topics.byId.get(id).parentId==null;
    if (root && folded.delete(id)) { saveFolds(); repaint(id); }
    const p = layout.points.get(id);
    if (!p) return false;
    autoFit = false;
    centered = id;
    const [cx,cy] = viewCenter();
    // A topic is framed with everything currently unfolded below it.
    let topic = layout.topics.get(id);
    if(root&&grouped()&&p.count){
      const tree=layoutTree(branchTopics(topics,id).nodes,displayFolds());
      topic={width:tree.width,height:tree.height,y:p.y};
    }
    if (topic && p.count) {
      const [,h] = room();
      scale = Math.max(fitScale(topic),.42);
      x = cx - scale*p.x;
      y = topic.height*scale <= h ? cy - scale*(topic.y+(topic.height-HEIGHT)/2) : 90 + scale*HEIGHT/2 - scale*p.y;
      applyView();
      return true;
    }
    scale = Math.max(scale, .88);
    x = cx - scale*p.x;
    y = cy - scale*p.y;
    applyView();
    return true;
  }
  function browse(id,from,isolate=false,temporary=false,onReturn) {
    const view = snapshot(from);
    view.onReturn=onReturn;
    // A folded or offscreen task can already be in the projection. Protect
    // the saved camera and folds before center() opens its ancestors.
    if (temporary && !isolate) {
      if (!parents.has(id)) return false;
      if (!scope && !temporaryTarget) saveView();
      if (scope && !topics.byId.has(id)) restoreSnapshot(scope.origin);
      temporaryTarget = id;
      project();
      if (!all.byId.has(id)) {
        restoreSnapshot(view);
        return false;
      }
    }
    if (isolate) {
      if (!all.byId.has(id)) return false;
      if (!scope) saveView();
      scope = {id,origin:scope?.origin ?? view};
      folded.delete(id);
      autoFit = true;
      centered = null;
      project();
      repaint(null);
    } else if (!center(id)) return false;
    history.push(view);
    if (history.length > 50) history.shift();
    const card = cards.get(id).node;
    card.classList.remove('gc-located');
    void card.offsetWidth;
    card.classList.add('gc-located');
    return true;
  }
  function endTemporary(){
    if(!temporaryTarget)return;
    const i=history.findLastIndex(view=>!view.temporaryTarget);
    if(i>=0)restoreSnapshot(history.splice(i)[0]);
    else{
      temporaryTarget=null;
      project();
      repaint(null);
    }
  }
  function back() {
    const view = history.pop();
    restoreSnapshot(view);
    return view.from;
  }
  // Replay shows an earlier moment on today's map. Every goal keeps the place it has
  // now, and goals that did not exist yet leave their place empty.
  let moment = null, settled = false, fixedAspect = null;
  const absent = new Set();
  function paintMoment() {
    if (!moment) return false;
    const before = [...absent].join();
    absent.clear();
    const children = Map.groupBy(topics.nodes.filter(n => moment.has(n.id)),n => n.parentId);
    const sizes = new Map();
    for (const root of children.get(null) ?? [])
      for (let id = groups.parents.get(root.id); id != null; id = groups.parents.get(id)) sizes.set(id,(sizes.get(id) ?? 0)+1);
    for (const [id,card] of cards) {
      const now = moment.get(id), folder = !card.status;
      const gone = folder ? !sizes.has(id) : !now;
      const count = folder ? sizes.get(id) ?? 0 : children.get(id)?.length ?? 0;
      if (gone) absent.add(id);
      // Most cards stay the same from one update to the next.
      const key = [gone,count,now?.title,now?.status,now?.inferred].join('\n');
      if (card.moment === key) continue;
      card.moment = key;
      card.node.classList.toggle('gc-absent',gone);
      card.node.inert = gone;
      if (folder) { card.count.textContent = count+' 个主题'; continue; }
      if (!now) continue;
      card.title.textContent = now.title;
      card.status.textContent = LABELS[now.status] || now.status;
      card.node.dataset.state = now.status;
      card.node.classList.toggle('gc-inferred',Boolean(now.inferred));
      card.due.hidden = card.more.hidden = true;
      card.fold.hidden = !count;
      card.fold.firstElementChild.textContent = count;
    }
    return before !== [...absent].join();
  }
  function showMoment(next) {
    moment = next;
    if (paintMoment()) paintLinks();
  }
  // Work inside a folded branch is shown on the card that stands for it.
  const parentOf = id => parents.get(id) ?? (grouped() ? groups.parents.get(id) : null);
  function shownAt(id) {
    while (id != null && !layout.points.has(id)) id = parentOf(id);
    return id;
  }
  function place(id) {
    const at = shownAt(id), p = layout.points.get(at);
    return p ? {id:at,x:p.x,y:p.y-HEIGHT/2,node:cards.get(at).node} : null;
  }
  // Open only the branch being worked on, starting from the reader's own folds.
  function follow(id,base,middle = viewCenter()[0]) {
    const before = [...folded].sort().join();
    setFolds(base);
    if (parents.has(id)) unfoldPath(id);
    for (let p = parents.get(id); p != null; p = parents.get(p)) folded.delete(p);
    autoFit = false;
    if (before !== [...folded].sort().join()) repaint(null);
    const p = layout.points.get(shownAt(id));
    if (!p) return;
    const [cx,cy] = viewCenter();
    centered = null;
    oldCenter = [cx,cy];
    scale = clamp(scale,.8,1.2);
    x = middle - scale*p.x;
    y = cy - scale*p.y;
    applyView();
  }
  // Take up the stored folds, filters and view again, as a freshly opened page would.
  function reload(exact = false) {
    setFolds(list(readStored(foldKey,local)));
    const guesses = readStored(shownKey,session);
    revealed.clear(); opened.clear(); peeks.clear();
    for (const id of list(guesses?.revealed)) revealed.add(id);
    for (const id of list(guesses?.opened)) opened.add(id);
    showInferred = local.getItem(filterKey) === 'true';
    excluded.clear();
    for (const key of (local.getItem(statusKey)||'').split(',')) if (Object.hasOwn(LABELS,key)) excluded.add(key);
    flat = local.getItem(flatKey) === 'true';
    showLinks = local.getItem('canvas.showLinks') === 'true';
    firstVisit = readStored(foldKey,local) === null;
    settled = exact;
    restore = readStored(viewKey,local);
    known = scope = temporaryTarget = centered = null;
    history.length = 0;
    autoFit = true;
  }
  function paintLinks() {
    lines.replaceChildren();
    for (const child of layout.points.values()) {
      const parent = layout.points.get(child.n.parentId);
      if (parent && !absent.has(child.n.id) && !absent.has(parent.n.id)) svg('path',{d:branchPath(parent,child),class:'gc-branch'},lines);
    }
    if (!showLinks) return;
    for (const edge of graph.edges ?? []) {
      const a = layout.points.get(edge.from), b = layout.points.get(edge.to);
      if (!a || !b || a === b || absent.has(edge.from) || absent.has(edge.to)) continue;
      const route = relationPath(a,b,layout.points);
      const marker = 'url(#'+arrow+')';
      const attrs = {d:route.d, class:'gc-relation','marker-end':marker};
      if (edge.type === 'excludes') attrs['marker-start'] = marker;
      svg('path',attrs,lines);
      svg('text',{x:route.x,y:route.y+4,class:'gc-link-label'},lines).textContent = RELATIONS[edge.type];
    }
  }
  function toggleLinks(value = !showLinks) {
    showLinks = Boolean(value);
    paintLinks();
  }
  // Local previews never write to the saved folds or the shared conversation focus.
  const peeks = new Map();
  function descendants(id,children = Map.groupBy(graph.nodes,n=>n.parentId)) {
    const ids = new Set([id]);
    for (const parent of ids) for (const n of children.get(parent) ?? []) ids.add(n.id);
    ids.delete(id);
    return ids;
  }
  function displayFolds() {
    if (!peeks.size) return folded;
    const current = new Set(folded);
    for (const {expanded} of peeks.values()) for (const id of expanded) current.delete(id);
    return current;
  }
  function canRestore(id,below) {
    if (peeks.has(id)) return true;
    for (const root of findAncestors(id)) {
      if (!peeks.has(root)) continue;
      const {expanded,pinned} = peeks.get(root);
      if (expanded.has(id)) return true;
      for (const key of below) if (expanded.has(key)||pinned.has(key)) return true;
    }
    return false;
  }
  function togglePeek(id,restore=true) {
    const below = descendants(id);
    if (restore) {
      // A parent preview may cover several siblings. Release only this subtree.
      const ancestors = findAncestors(id);
      for (const [root,{expanded,pinned}] of peeks) {
        if (root!==id&&!ancestors.has(root)) continue;
        expanded.delete(id);
        for (const key of below) {
          expanded.delete(key);
          pinned.delete(key);
        }
        if (root===id||(!expanded.size&&!pinned.size)) peeks.delete(root);
      }
    } else {
      const pinned = new Set([...below].filter(key=>!all.byId.has(key)));
      const expanded = new Set([...displayFolds()].filter(key=>key===id||below.has(key)));
      peeks.set(id,{expanded,pinned});
    }
    project();
    repaint(id);
    onVisibility?.();
  }
  const menu = document.createElement('button');
  menu.type = 'button';
  menu.popover = 'auto';
  menu.className = 'gc-peek-menu';
  document.body.append(menu);
  function showPeekMenu(e,id) {
    e.preventDefault();
    finishClick(false);
    const below = descendants(id);
    const count = [...below].filter(key=>!layout.points.has(key)).length;
    const restore = canRestore(id,below);
    menu.disabled = !below.size&&!restore;
    menu.textContent = restore ? '恢复隐藏' : count ? '临时显示隐藏节点（'+count+'）' : below.size ? '收起子节点' : '没有隐藏节点';
    menu.onclick = () => {
      menu.hidePopover();
      if (!cards.has(id)) return;
      if (restore||count) togglePeek(id,restore);
      else if (!displayFolds().has(id)) toggleFold(id);
    };
    menu.showPopover();
    menu.style.left = clamp(e.clientX,6,innerWidth-menu.offsetWidth-6)+'px';
    menu.style.top = clamp(e.clientY,6,innerHeight-menu.offsetHeight-6)+'px';
    menu.focus({preventScroll:true});
  }
  function toggleFold(id, oneLevel = false) {
    // Explicit folding takes precedence over a temporary expansion.
    for (const {expanded} of peeks.values()) if (expanded.delete(id)) folded.delete(id);
    if (!folded.delete(id)) folded.add(id);
    else if (oneLevel) {
      // The separate fold button still restores a previously expanded subtree.
      for (const n of topics.nodes) {
        if (topics.byId.get(n.parentId)?.parentId === id) folded.add(n.parentId);
      }
    }
    centered = null;
    saveFolds();
    repaint(id);
  }
  function toggleGuesses(id) {
    if (!opened.delete(id)) {
      opened.add(id);
      folded.delete(id);
      saveFolds();
    } else {
      // Closing also drops guesses that were pinned one by one below this card.
      for (const set of [revealed,opened])
        for (const child of set) if (findAncestors(child).has(id)) set.delete(child);
    }
    project();
    repaint(id);
    onVisibility?.();
  }
  function pinnedNodes() {
    const pinned = new Set([...previews,...revealed]);
    const children = peeks.size && Map.groupBy(graph.nodes,n=>n.parentId);
    for (const [id,peek] of peeks) {
      if (!parents.has(id)) { peeks.delete(id); continue; }
      for (const child of descendants(id,children)) if (peek.pinned.has(child)) pinned.add(child);
    }
    if (opened.size) for (const n of graph.nodes) {
      if (!n.inferred || excluded.has(n.status)) continue;
      for (const parent of findAncestors(n.id)) if (opened.has(parent)) { pinned.add(n.id); break; }
    }
    return pinned;
  }
  // A single click writes the shared conversation focus. Wait for a possible
  // second click, but commit before the next interaction (e.g. typing a prompt).
  let pendingClick;
  function finishClick(commit) {
    if (!pendingClick) return;
    const {id,button,timer,folder} = pendingClick;
    pendingClick = null;
    clearTimeout(timer);
    if (commit && button.isConnected) {
      if(folder)toggleFold(id);
      else onFocus(focus === id ? null : id);
    }
  }
  document.addEventListener('pointerdown', e => {
    if (pendingClick && !pendingClick.button.contains(e.target)) finishClick(true);
  },true);
  document.addEventListener('keydown', () => finishClick(true),true);
  function paintFolder(folder,p,closed){
    const {id,path,title,size}=folder;
    let card=cards.get(id);
    if(!card){
      const node=document.createElement('div');
      node.className='gc-folder';
      if(moment&&!topics.nodes.some(n=>{
        if(!moment.has(n.id)||n.parentId!=null)return false;
        for(let p=groups.parents.get(n.id);p!=null;p=groups.parents.get(p))if(p===id)return true;
      }))node.classList.add('gc-absent');
      node.innerHTML='<button type="button" class="gc-body">'+groupIcon+
        '<span class="gc-title"></span><small></small>'+icon('fold')+'</button><span class="gc-workers"></span>';
      const body=node.querySelector('button');
      body.onclick=e=>{
        finishClick(false);
        if(e.detail===2)onFolder(path);
        else if(!e.detail)toggleFold(id);
        else pendingClick={id,button:body,folder:true,timer:setTimeout(()=>finishClick(true),320)};
      };
      body.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();onFolder(path)}};
      card={node,body,title:body.querySelector('span'),count:body.querySelector('small'),workers:node.querySelector('.gc-workers')};
      cards.set(id,card);plane.append(node);
    }
    card.node.style.left=p.x-WIDTH/2+'px';
    card.node.style.top=p.y-HEIGHT/2+'px';
    card.title.textContent=title;
    card.count.textContent=size+' 个主题';
    card.body.title=path.join(' / ')+' · 单击'+(closed?'展开':'收起')+'，双击进入';
    card.body.setAttribute('aria-label',(closed?'展开':'收起')+'文件夹，'+title+'，'+size+' 个主题');
    card.body.setAttribute('aria-expanded',String(!closed));
  }
  function buildCard(id) {
    const node = document.createElement('div');
    node.className = 'gc-node';
    node.innerHTML = `
      <button type="button" class="gc-body">
        <span class="gc-title"></span>
        <span class="gc-meta"><span class="gc-status"></span><span class="gc-due" hidden></span><span class="gc-guess">推测</span></span>
      </button>
      <button type="button" class="gc-inspect" title="查看节点详情">${icon('inspect')}</button>
      <button type="button" class="gc-fold"><span></span>${icon('fold')}</button>
      <button type="button" class="gc-more" hidden></button>
      <span class="gc-workers"></span>
      <div class="gc-records"></div>
      <span class="gc-preview">预览</span>`;
    // Start hidden, or a goal from later than this moment would flash up and fade.
    if (moment && !moment.has(id)) node.classList.add('gc-absent');
    const card = {node};
    for (const key of ['workers','body','title','status','due','inspect','fold','records','more']) card[key] = node.querySelector('.gc-'+key);
    card.body.onclick = e => {
      if (e.detail && !card.fold.hidden) {
        finishClick(false);
        if (e.detail % 2 === 0) toggleFold(id,true);
        else pendingClick = {id,button:card.body,timer:setTimeout(()=>finishClick(true),320)};
      } else if (e.detail === 2) {
        if (focus !== id) onFocus(id);
        center(id);
      } else onFocus(focus === id ? null : id);
    };
    card.inspect.onclick = () => onInspect(id);
    card.fold.onclick = () => toggleFold(id);
    node.oncontextmenu = e => showPeekMenu(e,id);
    card.more.onclick = () => peeks.has(id) ? togglePeek(id) : toggleGuesses(id);
    cards.set(id,card);
    plane.append(node);
    return card;
  }
  function paintRecords(el, n, groups) {
    for (const [kind,label] of Object.entries(recordKinds)) {
      const group = groups?.[kind];
      let button = el.querySelector('[data-kind="'+kind+'"]');
      if (!group) { button?.remove(); continue; }
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.dataset.kind = kind;
        button.innerHTML = icon(kind)+'<span>'+label+'</span><b></b>';
        button.onclick = () => onRecords?.(n.id,kind);
        button.setAttribute('aria-controls','records');
        button.setAttribute('aria-haspopup','dialog');
        button.setAttribute('aria-expanded','false');
        el.append(button);
      }
      const preview = group.some(r => !savedRecords.has(r.id));
      button.classList.toggle('gc-unsaved', preview);
      button.lastElementChild.textContent = group.length > 99 ? '99+' : group.length;
      button.title = n.title+'，'+label+' '+group.length+' 条'+(preview?'，含预览':'');
      button.setAttribute('aria-label',button.title);
    }
  }
  let residentWorkers=[];
  const dutyWorkers=(residents=[])=>residents.filter(r=>r.current&&!r.paused).map(r=>({
    resident:true,readOnly:r.current.readOnly,name:r.name,targets:[r.current.target],activity:r.current.activity,
    note:r.current.note,status:'running',phase:residentStatus(r),pending:residentPending(r),pendingTarget:r.pendingTarget
  }));
  function residents(next){
    residentWorkers=dutyWorkers(next);
    paintWorkers();
  }
  let reports=[], disconnected=false;
  const phases={planning:'规划',working:'推进',testing:'验证'};
  function activity(next=[],lost=false){
    const active=next.filter(r=>r.target&&r.fresh&&!r.expired&&phases[r.phase]&&reporterName(r.actor));
    if(disconnected===lost&&JSON.stringify(active)===JSON.stringify(reports))return;
    // A fresh report can move its actor to the end of the server response.
    const order=new Map(reports.map((r,i)=>[r.actor,i]));
    active.sort((a,b)=>(order.get(a.actor)??reports.length)-(order.get(b.actor)??reports.length));
    disconnected=lost;
    reports=active;
    paintWorkers();
  }
  const roster = document.createElement('div');
  roster.popover = 'auto';
  roster.className = 'gc-roster';
  roster.setAttribute('role','region');
  document.body.append(roster);
  let rosterId, rosterKey, rosterKind, reportLayout;
  function drawRoster(rows){
    const key=JSON.stringify(rows);
    if(key===rosterKey)return;
    rosterKey=key;
    // Keep the controls under the pointer and keyboard focus during progress updates.
    const layout=rows[0]?.actor && JSON.stringify(rows.map(r=>[r.actor,r.target,r.task,r.path]));
    if(layout && layout===reportLayout){
      rows.forEach(({heading,note},i)=>{
        const item=roster.children[i];
        item.querySelector('strong').textContent=heading;
        item.querySelector('p').textContent=note;
      });
      return;
    }
    reportLayout=layout;
    const scroll=roster.scrollTop;
    const focus=roster.contains(document.activeElement)?document.activeElement.dataset.rosterLink:null;
    roster.replaceChildren();
    for(const row of rows){
      if(row.key){
        const ask=document.createElement('button');
        ask.type='button';
        ask.className='gc-ask';
        ask.dataset.rosterLink=row.key;
        ask.setAttribute('aria-haspopup','dialog');
        const title=document.createElement('strong');
        title.textContent=row.author+' · '+row.task+' · '+row.title;
        const excerpt=document.createElement('span');
        excerpt.textContent=row.text;
        ask.append(title,excerpt);
        ask.onclick=()=>openAsk(rosterId,row.key);
        roster.append(ask);
        continue;
      }
      const {target,task,heading,note,turnId,resident,pending}=row;
      const item=document.createElement('section');
      const who=document.createElement('strong'),summary=document.createElement('p');
      const head=document.createElement('div');
      who.textContent=heading;
      head.append(who);
      summary.textContent=note;
      if(resident){
        const manage=document.createElement('a');
        manage.href='#agents/resident';
        manage.textContent='管理常驻 ↗';
        head.append(manage);
      }
      if(turnId&&onRun){
        const inspect=document.createElement('button');
        inspect.type='button';
        inspect.textContent='查看本轮';
        inspect.setAttribute('aria-haspopup','dialog');
        inspect.setAttribute('aria-label','查看本轮，'+heading+'，'+task);
        inspect.onclick=()=>{
          const anchor=cards.get(rosterId)?.workers.querySelector('[data-kind="live"]');
          roster.hidePopover();
          anchor?.focus({preventScroll:true});
          onRun(turnId);
        };
        head.append(inspect);
      }
      item.append(head,summary);
      if(pending){
        const review=document.createElement('a');
        review.href=residentReviewLink(row.pendingTarget);
        review.className='gc-resident-review';
        review.textContent=[pending,row.pendingTitle].filter(Boolean).join(' · ')+' ↗';
        item.append(review);
      }
      if(row.path){
        const path=document.createElement('small');
        path.className='gc-roster-path';
        path.textContent=row.path;
        item.append(path);
      }
      for(const [label,action] of [[task,onLocate],['详情',onInspect]]){
        const button=document.createElement('button');
        button.type='button';
        button.textContent=label;
        button.setAttribute('aria-label',(action===onLocate?'定位任务，':'查看详情，')+task);
        if(row.path)button.setAttribute('aria-description',row.path);
        button.onclick=()=>{roster.hidePopover();action(target)};
        item.append(button);
      }
      for(const control of item.querySelectorAll('a,button')){
        control.dataset.rosterLink=JSON.stringify([target,row.actor||turnId||heading,control.getAttribute('href')||control.getAttribute('aria-label')]);
        if(control.tagName==='A')control.onclick=()=>roster.hidePopover();
      }
      roster.append(item);
    }
    if(focus)Array.from(roster.querySelectorAll('[data-roster-link]')).find(el=>el.dataset.rosterLink===focus)?.focus({preventScroll:true});
    roster.scrollTop=scroll;
  }
  function showRoster(id,anchor,rows){
    rosterId=id;
    rosterKind=anchor.dataset.kind;
    roster.setAttribute('aria-label',rosterKind==='ask'?'待你决定的问题':rosterKind==='live'?'当前工作详情':'协作者上报详情');
    drawRoster(rows);
    roster.scrollTop=0;
    roster.showPopover();
    placeRoster(anchor);
  }
  function placeRoster(anchor){
    const rect=anchor.getBoundingClientRect();
    roster.style.left=clamp(rect.left,8,innerWidth-roster.offsetWidth-8)+'px';
    roster.style.top=clamp(rect.bottom+6,8,innerHeight-roster.offsetHeight-8)+'px';
  }
  new ResizeObserver(()=>{
    if(!roster.matches(':popover-open'))return;
    const anchor=cards.get(rosterId)?.node.querySelector('[data-kind="'+rosterKind+'"]');
    if(anchor)placeRoster(anchor);
  }).observe(roster);
  // Only a task link on this exact unanswered post creates a canvas shortcut.
  // A report of waiting, an author's current task or a sibling post cannot.
  let questions=[];
  function decisions(talks){
    const next=talks.flatMap(card=>pendingAsks(card).filter(ask=>ask.task).map(ask=>({
      key:'ask-'+card.id+'-'+card.posts.indexOf(ask),target:ask.task,
      author:authorName(ask.author),title:card.title,text:ask.text
    })));
    if(JSON.stringify(questions)===JSON.stringify(next))return;
    questions=next;
    paintWorkers();
  }
  function openAsk(id,key){
    roster.hidePopover();
    cards.get(id)?.node.querySelector('.gc-decision')?.focus({preventScroll:true});
    onQuestion(key);
  }
  function paintAsks(id,node,rows){
    let button=node.querySelector('.gc-decision');
    if(!rows?.length){
      button?.remove();
      if(rosterId===id&&rosterKind==='ask')roster.hidePopover();
      return;
    }
    if(!button){
      button=document.createElement('button');
      button.type='button';
      button.className='gc-decision';
      button.dataset.kind='ask';
      node.append(button);
    }
    const below=rows.every(r=>r.target!==id);
    const label=(below?'下级 · ':'')+'待你决定，'+rows.length+' 个问题';
    button.textContent=(below?'↓ ':'')+'待决定 '+(rows.length>99?'99+':rows.length);
    button.title=rows.map(r=>r.author+' · '+r.task+' · '+r.title).join('\n');
    button.setAttribute('aria-label',label+'，'+button.title);
    if(rows.length===1)button.setAttribute('aria-haspopup','dialog');
    else button.removeAttribute('aria-haspopup');
    button.onclick=()=>rows.length===1?openAsk(id,rows[0].key):showRoster(id,button,rows);
    if(rosterId===id&&rosterKind==='ask'&&roster.matches(':popover-open'))drawRoster(rows);
  }
  let badgeSpace=0;
  function paintWorkers(refit=true){
    let space=0;
    const working = disconnected ? [] : [...workers,...residentWorkers].map(a => ({...a,at:new Set(a.targets.map(shownAt))}));
    const reported = reports.map(r=>({...r,atNode:shownAt(r.target)}));
    const titles = new Map(graph.nodes.map(n=>[n.id,n.title]));
    const folderTitles=new Map(groups.folders.map(f=>[f.id,f.title]));
    const asks=new Map();
    if(!disconnected)for(const q of questions){
      if(!titles.has(q.target))continue;
      const id=shownAt(q.target);
      if(!asks.has(id))asks.set(id,[]);
      asks.get(id).push({...q,task:titles.get(q.target)});
    }
    if(!cards.has(rosterId))roster.hidePopover();
    for(const [id,{node,workers:badge}] of cards){
      paintAsks(id,node,asks.get(id));
      const active = working.filter(a => a.at.has(id));
      const waiting = active.filter(a=>a.status==='approving');
      const here = reported.filter(r=>r.atNode===id);
      if(!active.length&&!here.length&&!badge.hasChildNodes())continue;
      const scopeLabel=targets=>!targets.includes(id)?'下级 · ':targets.some(t=>t!==id)?'本级和下级 · ':'';
      const taskPath=target=>{
        if(target===id)return '本级任务';
        const path=[];
        for(let p=parentOf(target);p!=null&&p!==id;p=parentOf(p)){
          path.unshift(titles.get(p)??folderTitles.get(p));
        }
        return path.length?'下级 · '+path.join(' / '):'下级任务';
      };
      const label = (group,phase)=>{
        if(!group.length)return '';
        const chat = group.filter(a=>!a.resident).map(a=>a.name);
        const names = [chat.length?'Agent '+chat.join(' · '):'',...group.filter(a=>a.resident).map(a=>a.name)].filter(Boolean);
        return scopeLabel(group.flatMap(a=>a.targets.filter(t=>shownAt(t)===id)))+names.join(' · ')+'  '+phase;
      };
      const approval = label(waiting,'待授权');
      const live = [label(active.filter(a=>a.status==='running'&&!a.readOnly),'工作中'),
        label(active.filter(a=>a.readOnly),'只读验证'),
        label(active.filter(a=>a.status==='saving'),'保存中')].filter(Boolean).join('　');
      const names = here.map(r=>reporterName(r.actor));
      const compact = names.length>3 || names.join('、').length>22;
      const who = compact ? names.length+' 位协作者' : names.join('、');
      const summary = here.length ? scopeLabel(here.map(r=>r.target))+who+' 上报'+(here.length===1?' · '+phases[here[0].phase]:'') : '';
      const rows = [approval,live,summary].filter(Boolean);
      if(rows.length&&layout.points.get(id)?.y===0)space=Math.max(space,20+Math.min(rows.length*24,51));
      const text = rows.join('\n');
      if(badge.textContent!==text){
        badge.replaceChildren();
        badge.classList.toggle('gc-dense',rows.length>2);
        if(approval){
          const jump=document.createElement('button');
          jump.type='button';
          jump.textContent=approval;
          jump.setAttribute('aria-haspopup','dialog');
          badge.append(jump);
        }
        for(const [kind,value] of [['live',live],['report',summary]]){
          if(!value)continue;
          if(badge.childElementCount)badge.append('\n');
          const show=document.createElement('button');
          show.type='button';
          show.dataset.kind=kind;
          show.textContent=value;
          show.setAttribute('aria-label',(kind==='live'?'查看当前工作，':'查看协作者详情，')+value);
          badge.append(show);
        }
      }
      if(approval)badge.firstElementChild.onclick=()=>onApprovals?.(waiting.map(a=>a.turnId));
      const status={running:'工作中',saving:'保存中',approving:'待授权'};
      const entries={
        live:active.flatMap(a=>a.targets.filter(t=>shownAt(t)===id).map(target=>({
          path:taskPath(target),resident:a.resident,pending:a.pending,pendingTarget:a.pendingTarget,pendingTitle:titles.get(a.pendingTarget),turnId:a.resident?undefined:a.turnId,target,task:titles.get(target),
          heading:(a.resident?a.name:'Agent '+a.name)+' · '+(a.phase||status[a.status]),
          note:[...new Set([a.note||a.task,a.activity].filter(Boolean))].join(' · ')
        }))),
        report:here.map(r=>({
          actor:r.actor,path:taskPath(r.target),target:r.target,task:titles.get(r.target),note:r.title,
          heading:reporterName(r.actor)+' · '+phases[r.phase]+' · '+new Date(r.at).toLocaleTimeString('zh-CN')+' 上报'
        }))
      };
      for(const button of badge.querySelectorAll('button[data-kind]')){
        button.onclick=()=>showRoster(id,button,entries[button.dataset.kind]);
      }
      if(rosterKind!=='ask'&&rosterId===id&&roster.matches(':popover-open')){
        if(!(rosterKind==='live'?live:summary))roster.hidePopover();
        else drawRoster(entries[rosterKind]);
      }
      badge.title=[...entries.live,...entries.report].map(r=>r.heading+'\n'+r.task+' · '+r.note).join('\n');
      node.classList.toggle('gc-working', !!text);
      node.classList.toggle('gc-reported', !active.length&&!!here.length);
      node.classList.toggle('gc-approval', waiting.length>0);
    }
    if(space!==badgeSpace){
      badgeSpace=space;
      if(refit&&autoFit)fit();
    }
  }
  function repaint(anchorId = focus) {
    const previous = layout.points.get(anchorId);
    const visible = topics.nodes;
    const guesses = showInferred ? new Map() : hiddenGuesses(graph.nodes,visible,excluded);
    session.setItem(shownKey,JSON.stringify({revealed:[...revealed],opened:[...opened]}));
    const shownFolds = displayFolds();
    layout = layoutForest(displayNodes(), shownFolds, aspect);
    tools.hidden = !graph.nodes.length;
    filter.textContent = excluded.size ? '显示设置 · '+excluded.size+' 项筛选' : '显示设置';
    for (const [id,card] of cards) {
      if (!layout.points.has(id)) { card.node.remove(); cards.delete(id); }
    }
    if(grouped())for(const folder of groups.folders){
      const point=layout.points.get(folder.id);
      if(point)paintFolder(folder,point,shownFolds.has(folder.id));
    }
    const byNode = Map.groupBy(graph.records || [], r => r.nodeId);
    for (const n of visible) {
      const p = layout.points.get(n.id);
      if (!p) continue;
      const {node,body,title,status,due,inspect,fold,records,more} = cards.get(n.id) || buildCard(n.id);
      node.style.left = p.x - WIDTH/2 + 'px';
      node.style.top = p.y - HEIGHT/2 + 'px';
      node.classList.toggle('gc-root', n.parentId == null);
      node.classList.toggle('gc-selected', focus === n.id);
      node.classList.toggle('gc-inferred', Boolean(n.inferred));
      node.classList.toggle('gc-draft', previews.has(n.id));
      node.dataset.state = n.status;
      body.setAttribute('aria-pressed', String(focus === n.id));
      body.title = n.title+' · '+(!p.count ? '双击居中' : shownFolds.has(n.id) ? '双击展开下一层' : '双击收起下一层');
      title.textContent = n.title;
      status.textContent = LABELS[n.status] || n.status;
      const limit = dueInfo(n);
      due.hidden = !limit;
      due.textContent = limit?.text ?? '';
      due.classList.toggle('gc-urgent',Boolean(limit?.urgent));
      inspect.setAttribute('aria-label', '查看详情，'+n.title);
      if (byNode.has(n.id) || records.childElementCount) {
        paintRecords(records,n,Object.groupBy(byNode.get(n.id) || [],r => r.kind));
      }
      // A class instead of :has(), which made every text change on the page restyle all cards.
      node.classList.toggle('gc-recorded', records.childElementCount > 0);
      const missing = guesses.get(n.id) ?? 0, open = !showInferred && opened.has(n.id);
      more.hidden = !missing && !open;
      more.textContent = missing ? '+'+missing+' 推测' : '收起推测';
      more.title = missing ? '显示这一支里隐藏的 '+missing+' 个推测节点' : '重新隐藏这一支的推测节点';
      if (peeks.has(n.id)) {
        more.hidden = false;
        more.textContent = '恢复隐藏';
        more.title = '恢复隐藏';
      }
      more.setAttribute('aria-label',n.title+'，'+more.title);
      fold.hidden = !p.count;
      if (p.count) {
        const open = !shownFolds.has(n.id);
        fold.setAttribute('aria-expanded',String(open));
        fold.title = (open ? '收起' : '展开') + p.count + ' 个子目标';
        fold.setAttribute('aria-label', n.title+'，'+fold.title);
        fold.firstElementChild.textContent = p.count;
      }
    }
    paintWorkers(false);
    for (const card of cards.values()) card.moment = null;
    paintMoment();
    paintLinks();
    const next = layout.points.get(anchorId);
    if (restore && layout.width) restoreView();
    else if (autoFit) fit();
    else if (previous && next) {
      x += (previous.x - next.x)*scale;
      y += (previous.y - next.y)*scale;
      applyView();
    }
    onLayout?.();
  }
  function render(state) {
    const changed = focus !== state.focus;
    // Focus set in another window or restored on load never moves this view.
    const keep = state.preserveView || Boolean(!known && restore);
    graph = state.graph;
    fixedAspect = state.aspect ?? null;
    if (fixedAspect) aspect = fixedAspect;
    directory=state.directory;
    parents = new Map(graph.nodes.map(n => [n.id,n.parentId]));
    const ids = new Set(graph.nodes.map(n => n.id));
    const first = !known;
    const added = known ? [...ids].filter(id => !known.has(id)) : [];
    for (const id of added) revealed.add(id);
    known = ids;
    if(temporaryTarget&&!ids.has(temporaryTarget)){
      const origin=history.findLastIndex(view=>!view.temporaryTarget);
      if(origin>=0){
        const [view]=history.splice(origin);
        loadView(view);
        onScopeLost?.(view.from);
        if(!autoFit)applyView();
      }else temporaryTarget=null;
    }
    hiddenRoots = new Set(state.hiddenRoots);
    residentWorkers = dutyWorkers(state.residents);
    workers = (state.agents ?? []).filter(a => a.targets?.length && ['running','approving','saving'].includes(a.status));
    focus = state.focus ?? null;
    previews = new Set(state.previewIds);
    savedRecords = state.savedRecords ?? new Set();
    project();
    // The focus restored on load may come from another window. It must not unfold this overview.
    if (changed && focus != null && !keep && !first) {
      unfoldPath(focus);
      saveFolds();
    }
    if (first) measure();
    if (first && !restore && !settled && graph.nodes.length) foldOverview();
    // New work shows up at once below the goal being discussed. Elsewhere, for example
    // from a desktop sync, it only unfolds while the overview stays readable.
    const nearby = added.filter(id => focus != null && findAncestors(id).has(focus));
    const others = added.filter(id => !nearby.includes(id));
    if (others.length) {
      const before = new Set(folded);
      others.forEach(id=>unfoldPath(id,false));
      if (fitScale(layoutForest(displayNodes(),folded,aspect)) < readable) for (const id of before) folded.add(id);
    }
    nearby.forEach(id=>unfoldPath(id,false));
    if (added.length) saveFolds();
    repaint(keep ? null : focus);
    // Fitting everything already moved the view, so prefer the new work over a tiny map.
    if (nearby.length && topics.byId.has(focus) && autoFit && scale < readable) center(focus);
    const p = layout.points.get(focus);
    if (p && changed && !keep) {
      const px = x+p.x*scale, py = y+p.y*scale;
      if (px < WIDTH*scale/2 || px > el.clientWidth-WIDTH*scale/2 ||
          py < HEIGHT*scale/2 || py > el.clientHeight-HEIGHT*scale/2-48) center(focus);
    }
  }

  minus.onclick = () => zoom(1/1.18);
  plus.onclick = () => zoom(1.18);
  percent.onclick = () => zoom(1/scale);
  reset.onclick = fit;
  const levels = tools.querySelector('.gc-level');
  levels.onchange = () => { showLevel(levels.value); levels.value = ''; };
  filter.onclick = () => onSettings({showInferred,showLinks,excluded:new Set(excluded)}, (guess,hidden,relations)=>{
    local.setItem('canvas.showLinks',String(relations));
    if (guess === showInferred && hidden.size === excluded.size && [...excluded].every(key=>hidden.has(key))) {
      toggleLinks(relations);
      return;
    }
    showLinks = relations;
    showInferred = guess;
    revealed.clear();
    opened.clear();
    peeks.clear();
    temporaryTarget = null;
    for (const view of history) view.temporaryTarget = null;
    excluded.clear();
    for(const key of hidden) excluded.add(key);
    local.setItem(filterKey,String(showInferred));
    local.setItem(statusKey,[...excluded].join(','));
    autoFit = true;
    project();
    repaint();
  });
  el.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Home') fit();
    else if (e.key === '+' || e.key === '=') zoom(1.18);
    else if (e.key === '-') zoom(1/1.18);
    else if (e.target === el && e.key.startsWith('Arrow')) {
      autoFit = false;
      centered = null;
      x += (e.key === 'ArrowLeft' ? 60 : e.key === 'ArrowRight' ? -60 : 0);
      y += (e.key === 'ArrowUp' ? 60 : e.key === 'ArrowDown' ? -60 : 0);
      applyView();
    } else return;
    e.preventDefault();
  });
  el.addEventListener('wheel', e => {
    if (!layout.width || e.target.closest('.gc-tools')) return;
    e.preventDefault();
    // Trackpads report a pinch as a wheel event with ctrlKey.
    if (e.ctrlKey || e.metaKey) {
      const box = el.getBoundingClientRect();
      const amount = e.deltaY * (e.deltaMode ? .08 : e.ctrlKey ? .009 : .002);
      zoom(Math.exp(clamp(-amount, -.35, .35)), [e.clientX-box.left,e.clientY-box.top]);
    } else {
      const unit = e.deltaMode ? 24 : 1;
      const sideways = e.shiftKey && !e.deltaX;
      autoFit = false;
      centered = null;
      x -= (sideways ? e.deltaY : e.deltaX)*unit;
      if (!sideways) y -= e.deltaY*unit;
      applyView();
    }
  }, {passive:false});
  let moved = false;
  function gesture() {
    const [a,b=a] = touches.values();
    return [(a.clientX+b.clientX)/2, (a.clientY+b.clientY)/2, Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)];
  }
  el.addEventListener('pointerdown', e => {
    if (e.isPrimary) moved = false;
    // Fingers mostly land on cards, so a touch there may still become a drag. A mouse has free space.
    const button = e.target.closest('button');
    if (e.button !== 0 || !layout.width || touches.size >= 2 || button && (e.pointerType !== 'touch' || !button.matches('.gc-body'))) return;
    if (!button) el.setPointerCapture(e.pointerId);
    moved = touches.size > 0;
    touches.set(e.pointerId,e);
    el.classList.add('gc-panning');
  });
  el.addEventListener('pointermove', e => {
    if (!touches.has(e.pointerId)) return;
    const [cx,cy,d] = gesture();
    if (!moved && Math.hypot(e.clientX-cx,e.clientY-cy) < 4) return;
    moved = true;
    if (!el.hasPointerCapture(e.pointerId)) el.setPointerCapture(e.pointerId);
    autoFit = false;
    centered = null;
    touches.set(e.pointerId,e);
    const [nx,ny,dist] = gesture();
    x += nx-cx; y += ny-cy;
    if (d > 0) {
      const box = el.getBoundingClientRect();
      zoom(dist/d,[nx-box.left,ny-box.top]);
    } else applyView();
  });
  el.addEventListener('click', e => {
    if (moved && e.detail) { e.preventDefault(); e.stopPropagation(); }
  },true);
  function release(e) {
    // Taking the pointer over from a card is not the end of the drag.
    if (e.type === 'lostpointercapture' && e.target !== el) return;
    if (!touches.delete(e.pointerId) || touches.size) return;
    el.classList.remove('gc-panning');
  }
  for (const name of ['pointerup','pointercancel','lostpointercapture']) el.addEventListener(name,release);
  let oldCenter = viewCenter();
  new ResizeObserver(() => {
    // While its page is hidden the board has no size, and its view must not follow that.
    if (!el.clientWidth) return;
    const now = viewCenter();
    if (autoFit) fit();
    else if(centered != null && layout.points.has(centered)) center(centered);
    else {
      x += now[0]-oldCenter[0];
      y += now[1]-oldCenter[1];
      applyView();
    }
    oldCenter = now;
  }).observe(el);
  window.addEventListener('pagehide',saveView);
  const recordButton = (id,kind) => cards.get(id)?.records?.querySelector('[data-kind="'+kind+'"]');
  return {showMoment, place, follow, reload, folds:()=>[...folded], aspect:()=>aspect, cards:()=>cards, render, residents, activity, decisions, fit, zoom, center, browse, back, canBack, returnAction:()=>history.at(-1)?.onReturn, endTemporary, temporary:()=>temporaryTarget, topicCounts, filters:()=>({showInferred,excluded:new Set(excluded)}), visibleTasks:()=>all.nodes, branch:()=>scope?.id, folder:()=>scope?.path, enterFolder, exitBranch, toggleLinks, recordButton};
}
