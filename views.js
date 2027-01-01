import {dueInfo} from './due.js';
const unfinished=new Set(['todo','doing','waiting','blocked']);

// Goals with unfinished work somewhere below them. Their own row would only repeat
// that work. A guess counts as work only while guesses are shown.
function carried(nodes,byId,showInferred){
  const ids=new Set();
  for(const n of nodes){
    if(!unfinished.has(n.status)||(n.inferred&&!showInferred))continue;
    for(let p=byId.get(n.parentId);p&&!ids.has(p.id);p=byId.get(p.parentId))ids.add(p.id);
  }
  return ids;
}

// The tree also contains retained paths and temporary reveals. They give context
// to a match without turning a filtered parent into another result.
export function taskGroups(nodes, visible, {showInferred,excluded}, query, previews){
  const parents=new Set(nodes.map(n=>n.parentId));
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const busy=query.leaves?carried(nodes,byId,showInferred):null;
  const term=query.text.trim().toLowerCase();
  const groups=new Map();
  for(const n of visible){
    if(excluded.has(n.status)||(!showInferred&&n.inferred))continue;
    if(query.status && n.status!==query.status)continue;
    // An unfinished goal whose parts all have results is the next thing to settle.
    // Dropping it as a mere parent would hide it from every default list.
    const settled=parents.has(n.id)&&unfinished.has(n.status)&&!!busy&&!busy.has(n.id);
    if(query.leaves && parents.has(n.id) && !settled)continue;
    const path=[];
    for(let p=byId.get(n.parentId);p;p=byId.get(p.parentId))path.push(p);
    path.reverse();
    const trail=path.map(p=>p.title).join(' / ');
    const fullPath=trail?trail+' / '+n.title:n.title;
    if(term && ![fullPath,n.note].some(s=>s?.toLowerCase().includes(term)))continue;
    const root=path[0]??n;
    if(!groups.has(root.id))groups.set(root.id,{title:root.title,rows:[]});
    groups.get(root.id).rows.push({id:n.id,title:n.title,trail,status:n.status,inferred:n.inferred,preview:previews.has(n.id),settled,due:dueInfo(n)?.text});
  }
  return [...groups.values()];
}

// Guesses are hidden by the shared display setting. Say how many matches that leaves out.
export function hiddenGuesses(nodes, hiddenRoots, filters, query){
  if(filters.showInferred)return 0;
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const root=n=>{for(let p;(p=byId.get(n.parentId));)n=p;return n.id};
  const shown=nodes.filter(n=>!hiddenRoots.has(root(n)));
  // Leaves are judged on the full tree, exactly as the list itself does.
  return taskGroups(nodes,shown,{...filters,showInferred:true},query,new Set())
    .flatMap(g=>g.rows).filter(r=>r.inferred).length;
}

const key='canvas.taskViews.v1';
export function readViews(raw,labels){
  try{
    const values=JSON.parse(raw);
    if(Array.isArray(values))return values.filter(v=>v && typeof v.name==='string' && v.name.trim()
      && typeof v.text==='string' && typeof v.leaves==='boolean'
      && typeof v.status==='string' && (!v.status || Object.hasOwn(labels,v.status)));
  }catch{}
  return [];
}

// Another tab may have replaced the list while the confirmation dialog was open.
export function removeView(current,target){
  const matches=current.filter(v=>v.name===target.name);
  if(matches.length!==1)return null;
  const [saved]=matches;
  if(saved.text!==target.text||saved.status!==target.status||saved.leaves!==target.leaves)return null;
  return current.filter(v=>v!==saved);
}

export function createTaskViews({labels,read,browse,inspect,settings,closeAtlas}){
  const panel=document.querySelector('#task-view'),toggle=document.querySelector('#tasks-toggle');
  const $=s=>panel.querySelector(s);
  const status=$('select'),search=$('input[type=search]'),leaves=$('input[type=checkbox]');
  for(const id of ['doing','todo','review','waiting','blocked','done','dropped'])status.add(new Option(labels[id],id));
  status.value='doing';
  const results=$('.tv-results'),summary=$('.tv-summary'),guesses=$('.tv-guesses'),saved=$('.tv-saved');
  const dialog=document.querySelector('#save-view'),name=dialog.querySelector('input');
  let stamp='',views=[],removing=null,removalStale=false;
  const query=()=>({text:search.value.trim(),status:status.value,leaves:leaves.checked});
  function add(parent,tag,text,cls=''){
    const el=document.createElement(tag);
    el.className=cls;el.textContent=text;parent.append(el);
    return el;
  }
  function update(){
    if(panel.hidden)return;
    const data=read();
    if(!data)return;
    const q=query();
    const groups=taskGroups(data.nodes,data.visible,data.filters,q,data.previews);
    const total=groups.reduce((s,g)=>s+g.rows.length,0);
    summary.textContent=total+' 项 · '+groups.length+' 个主题';
    const left=hiddenGuesses(data.nodes,data.hiddenRoots,data.filters,q);
    guesses.hidden=!left;
    guesses.textContent='另有 '+left+' 项推测未显示';
    for(const [i,b] of saved.querySelectorAll('.tv-load').entries()){
      const v=views[i];
      b.setAttribute('aria-pressed',String(v.status===q.status && v.text===q.text && v.leaves===q.leaves));
    }
    const next=JSON.stringify([groups,q.status,data.filters.excluded.has(q.status)]);
    if(next===stamp)return;
    stamp=next;
    const top=results.scrollTop,active=document.activeElement;
    const fragment=document.createDocumentFragment();
    let restore;
    if(!total){
      const message=data.filters.excluded.has(q.status)?'此状态已在显示设置中隐藏。':'没有符合条件的任务。请检查关键词、显示设置和主题显隐。';
      add(fragment,'p',message,'tv-empty');
    }
    for(const g of groups){
      const block=add(fragment,'section','');
      const header=add(block,'h3',g.title);
      add(header,'span',g.rows.length);
      for(const n of g.rows){
        const row=add(block,'div','','tv-row');
        const detail=add(row,'button','','tv-detail');
        add(detail,'strong',n.title);
        if(n.trail)add(detail,'small',n.trail).title=n.trail;
        if(n.settled)add(detail,'small','下级都已有结果，看看能否收尾','tv-settled');
        detail.onclick=()=>inspect(n.id);
        detail.setAttribute('aria-label','查看详情，'+n.title);
        const label=add(row,'span',[labels[n.status],n.inferred?'推测':'',n.preview?'预览中':'',n.due].filter(Boolean).join(' · '),'tv-state');
        label.dataset.status=n.status;
        const locate=add(row,'button','定位','tv-locate');
        locate.setAttribute('aria-label','在画布定位，'+n.title);
        locate.onclick=()=>browse(n.id);
        for(const b of [detail,locate]){
          b.dataset.node=n.id;
          if(active?.dataset.node===n.id && active.className===b.className)restore=b;
        }
      }
    }
    results.replaceChildren(fragment);
    results.scrollTop=top;
    restore?.focus({preventScroll:true});
  }
  function change(){results.scrollTop=0;update()}
  function apply(q){search.value=q.text;status.value=q.status;leaves.checked=q.leaves;change()}
  function route(){
    const open=location.hash==='#tasks';
    panel.hidden=!open;
    toggle.setAttribute('aria-pressed',String(open));
    if(open)closeAtlas();
    for(const el of document.querySelectorAll('#canvas,#path,#locate-note,#empty-view'))el.inert=open;
    if(!open)dialog.close();
    update();
  }
  function close(){
    if(panel.hidden)return;
    history.replaceState(null,'','#board');
    route();
  }
  function showDialog(v){
    removing=v;
    removalStale=false;
    dialog.querySelector('h2').textContent=v?'删除「'+v.name+'」？':'保存清单';
    dialog.querySelector('p').textContent=v?'仅删除本机保存的筛选条件，保留画布节点。':'仅在当前浏览器保存条件。结果会跟随画布和显示设置更新。';
    dialog.querySelector('strong').textContent='';
    dialog.querySelector('button[type=submit]').textContent=v?'删除':'保存';
    name.value='';name.disabled=name.hidden=!!v;
    dialog.showModal();
  }
  function load(){
    try{views=readViews(localStorage.getItem(key),labels)}catch{views=[]}
    saved.replaceChildren();
    for(const v of views){
      const item=add(saved,'div','');
      const b=add(item,'button',v.name,'tv-load');
      b.title=v.name;b.onclick=()=>apply(v);
      const del=add(item,'button','×');
      del.setAttribute('aria-label','删除清单，'+v.name);
      del.onclick=()=>showDialog(v);
    }
    update();
  }
  dialog.querySelector('form').onsubmit=e=>{
    e.preventDefault();
    const fail=text=>dialog.querySelector('strong').textContent=text;
    const title=name.value.trim();
    if(!removing && !title)return fail('请输入名称');
    try{
      const current=readViews(localStorage.getItem(key),labels);
      if(!removing && current.some(v=>v.name===title))return fail('已存在同名清单，请换个名称');
      const next=removing?removeView(current,removing):[...current,{name:title,...query()}];
      if(removalStale||!next){
        load();
        return fail('清单已变化或不存在。请取消后重新核对。');
      }
      localStorage.setItem(key,JSON.stringify(next));
    }catch{return fail('无法写入浏览器存储，请检查可用空间与权限。')}
    dialog.close();load();
  };
  dialog.querySelector('button[type=button]').onclick=()=>dialog.close();
  $('.tv-save').onclick=()=>showDialog(null);
  $('.tv-reset').onclick=()=>apply({text:'',status:'',leaves:false});
  $('.tv-settings').onclick=guesses.onclick=settings;
  $('.tv-back').onclick=()=>{close();toggle.focus()};
  toggle.onclick=()=>{if(panel.hidden)location.hash='tasks';else close()};
  document.querySelector('#atlas-toggle').addEventListener('click',close);
  search.oninput=status.onchange=leaves.onchange=change;
  window.addEventListener('hashchange',route);
  window.addEventListener('storage',e=>{
    if(e.key!==key&&e.key!==null)return;
    if(e.storageArea&&e.storageArea!==localStorage)return;
    // The current value can already contain an identical replacement. Remember
    // any intervening removal until the user opens a new confirmation.
    if(removing&&removeView(readViews(e.newValue,labels),removing)===null)removalStale=true;
    load();
  });
  load();route();
  return {update,close};
}
