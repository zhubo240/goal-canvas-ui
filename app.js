import {updateHeading,actorName,actorNames,writerNames,lastActors,verdictLabels} from './actors.js';
import {pendingGroups} from './pending.js';
import {dueInfo} from './due.js';
import {effortLabel} from './effort.js';
import {approvalInfo,runRequests} from './inbox.js';
import {createOverview,chatObserver} from './overview.js';
import {createTaskViews} from './views.js';
import {createDirectory} from './directory.js';
import {setupFullscreen} from './fullscreen.js';
import {renderText,questionExcerpt,formatTools,pasteImages,savedShots,thumbnails} from './rich.js';
import {createCanvas,recordKinds,latestFindings,progressLog} from './canvas.js';
const $ = selector=>document.querySelector(selector);
const icons={
 search:'M21 21l-5-5 M18 10.5a7.5 7.5 0 1 1-15 0a7.5 7.5 0 1 1 15 0',
 sliders:'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
 star:'M10 4Q10 12 2 13Q10 13 10 22Q11 13 19 13Q11 12 10 4ZM18 2v6M15 5h6',
 pop:'M4 13V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v3M4 17v2a1 1 0 0 0 1 1h2M11 12h10v9H11z',
 dock:'M3 4h18v16H3zM14 4v16',
 down:'M5 9l7 7 7-7',expand:'M5 15l7-7 7 7',up:'M12 20V4m-7 7 7-7 7 7',
 stop:'M6 6h12v12H6z',close:'M6 6l12 12M6 18L18 6',
 tree:'M9 3h6v5H9zM12 8v4M6 16v-4h12v4M3 16h6v5H3zM15 16h6v5h-6z',
 inbox:'M4 13l3-8h10l3 8v6H4zM4 13h5q0 3 3 3t3-3h5',next:'M9 5l7 7-7 7',chat:'M5 4h14q2 0 2 2v10q0 2-2 2h-9l-6 3V6q0-2 1-2M8 9h9M8 13h5',
 state:'M12 3l9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5'
};
function icon(el,name,size=17){
 el.innerHTML='<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="'+(name==='stop'?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+icons[name]+'"/></svg>';
}
document.querySelectorAll('[data-icon]').forEach(el=>icon(el,el.dataset.icon,el.dataset.icon==='star'?22:17));
function child(parent,tag,text='',className=''){
 const el=document.createElement(tag);
 el.className=className;parent.append(el);
 if(className==='answer'||className==='user')renderText(el,text);
 else el.textContent=text;
 return el;
}
function button(parent,text,fn,cls){
 const el=child(parent,'button',text,cls);el.type='button';el.onclick=fn;return el;
}
const status={review:'待确认完成',doing:'进行中',done:'已完成',blocked:'受阻',waiting:'等待中',todo:'待处理',dropped:'已放弃'};
const panel=$('#panel'),input=$('#prompt'),log=$('#log'),modal=$('#detail'),body=$('#body');
const planMode=$('#plan-mode'),effort=$('#effort');
const effortNames=new Map([...effort.options].map(o=>[o.value,o.textContent]));
const planning=()=>planMode.getAttribute('aria-pressed')==='true';
function promptHint(current){
 input.placeholder=planning()
   ?(current?'为「'+current.title+'」制定计划…':'描述要规划的目标、限制或验收条件…')
   :(current?'围绕「'+current.title+'」继续聊…':'说说你想做的事…');
}
function setPlanning(enabled){
 planMode.setAttribute('aria-pressed',String(enabled));
 planMode.title=enabled?'退出 Plan 模式，当前只研究和制定计划':'开启 Plan 模式，只研究和制定计划';
 sessionStorage.setItem('canvas.mode',enabled?'plan':'chat');
}
setPlanning(sessionStorage.getItem('canvas.mode')==='plan');
const savedEffort=sessionStorage.getItem('canvas.effort');
if(effortNames.has(savedEffort))effort.value=savedEffort;
effort.onchange=()=>sessionStorage.setItem('canvas.effort',effort.value);
planMode.onclick=()=>{
 setPlanning(!planning());
 promptHint(state&&node(focus));
 input.focus();
};
let focus=null,state,focusWrites=0,focusQueue=Promise.resolve(),inspected=null,offline=false;
const running=new Set(),finished=new Map();
const graph=()=>state.previewGraph??state.graph;
const transient=id=>!state.graph.nodes.some(n=>n.id===id);
const previewIds=()=>new Set((state.previews??[]).flatMap(p=>p.ids));
const external=t=>t.source==='desktop'||t.source==='external';
const node=id=>graph().nodes.find(n=>n.id===id);
const records=()=>graph().records??[];
const recordPane=child(document.body,'dialog','','records');
recordPane.id='records';
recordPane.setAttribute('aria-labelledby','records-title');
let recordView=null,savedRecords=new Set(),withdrawn=new Set();
const board=createCanvas($('#canvas'),{onFocus:select,onInspect:inspect,onLocate:id=>browse(id,false,true),onRecords:showRecords,onApprovals:ids=>inbox?.openApprovals(ids),onRun:id=>center?.inspectRun(id),onQuestion:key=>inbox?.openQuestion(key),onSettings:displaySettings,
 onFolder(parts){board.enterFolder(parts,viewId);viewId=null;navigation()},
 onScopeLost(from){viewId=from},onVisibility(){if(state)navigation()}});
let viewId=null;
const directory=createDirectory({
 onBrowse:browse,
 onChange(){
   if(!state)return;
   $('#locate-note').hidden=true;
   paint(true);
   board.fit();
 }
});
const taskViews=createTaskViews({
 labels:status,inspect,browse,closeAtlas:directory.closeAtlas,
 read:()=>state&&({nodes:graph().nodes,visible:board.visibleTasks(),filters:board.filters(),hiddenRoots:directory.hiddenRoots(),previews:previewIds()}),
 settings:()=>$('#canvas .gc-filter').click()
});
function saveLabel(msg,busy=false){
 if($('#save').textContent!==msg)$('#save').textContent=msg;
 $('#save').classList.toggle('busy',busy);
}
const teamToggle=$('#team-toggle'),teamDetails=$('#team-details');
const teamStatuses={idle:'待命',starting:'准备中',offline:'暂不可用',running:'处理中',approving:'待授权',saving:'保存中'};
const slots=new Map();
function expandTeam(show){
 teamDetails.hidden=!show;
 teamToggle.setAttribute('aria-expanded',String(show));
 for(const {slot} of slots.values())slot.setAttribute('aria-expanded',String(show));
}
teamToggle.onclick=()=>expandTeam(teamDetails.hidden);
document.addEventListener('pointerdown',e=>{
 if(!teamDetails.hidden&&!e.target.closest('#pool,#team-toggle'))expandTeam(false);
});
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!teamDetails.hidden){expandTeam(false);teamToggle.focus()}
});
function workLabel(agent){
 const titles=agent?.targets?.map(id=>node(id)?.title).filter(Boolean);
 if(!titles?.length)return '';
 return titles.slice(0,2).join('、')+(titles.length>2?' 等 '+titles.length+' 项':'');
}
function updateWorker(agent){
 const {name,status,task,note,activity}=agent;
 if(!slots.has(name)){
   const slot=button($('#workers'),'',()=>{
     expandTeam(true);
     const target=[...teamDetails.children].find(row=>row.dataset.worker===name);
     teamDetails.scrollTop=target?.offsetTop||0;
   },'worker');
   slot.setAttribute('aria-controls','team-details');
   slot.setAttribute('aria-expanded','false');
   child(slot,'span',name,'worker-id');
   const content=child(slot,'span','','worker-body');
   const label=child(content,'span','','worker-state');
   const job=child(content,'span','','worker-job');
   const signal=child(slot,'span','','worker-signal');
   signal.setAttribute('aria-hidden','true');
   for(let i=0;i<3;i++)child(signal,'i');
   slots.set(name,{slot,label,job});
 }
 const {slot,label,job}=slots.get(name);
 slot.dataset.status=status;
 slot.disabled=!agent.turnId;
 label.textContent=status==='running'&&activity?activity.replace(/[…。]+$/,''):teamStatuses[status];
 job.textContent=task;
 slot.title=['助手 '+name,teamStatuses[status],workLabel(agent),task,activity,note].filter(Boolean).join(' · ');
 slot.setAttribute('aria-label',slot.title);
}
const observeChats=chatObserver();
let center,runLinks,centerItems,quietChats;
import('./center.js').then(({createCenter})=>{
 center=createCenter(request,teamStatuses,()=>refresh(true),run=>inbox?.openBatch(run),id=>inbox?.openRequest(id),locateRunTask,key=>inbox?.openQuestion(key));
 if(offline)center.connection(true,$('#connection').textContent);
 if(state)center.update(state,runLinks,centerItems);
 if(quietChats)center.showQuiet(quietChats);
}).catch(()=>{$('#agent-link').hidden=true});
let workspace;
import('./workspace.js').then(({createWorkspace})=>{
 workspace=createWorkspace({request,labels:status,browse,openQuestion:(key,resume)=>inbox?.openQuestion(key,resume)});
 if(offline)workspace.connection(true);
 if(state)workspace.update(state);
}).catch(()=>{$('#workspace-link').hidden=true});
import('./replay.js').then(({createReplay})=>createReplay({request,labels:status,browse,current:()=>state&&{graph:state.graph,directory:state.directory,hiddenRoots:directory.hiddenRoots(),aspect:board.aspect()}})).catch(()=>{$('#replay-link').hidden=true});
let whiteboard;
import('./board.js').then(({createBoard})=>{
 whiteboard=createBoard({request,onDraft:()=>inbox?.draftsChanged(),refresh:()=>refresh(true),locate:id=>{location.hash='board';browse(id)}});
 if(offline)whiteboard.connection(true,$('#connection').textContent);
 if(state)whiteboard.update({...state,statusLabels:status});
}).catch(()=>{$('#board-link').hidden=true});
const overview=createOverview(inspect,(id,run)=>browse(id,false,true,{label:'返回协作报告',run}),
 run=>inbox.openBatch(run),(name,resume,scope)=>inbox.openSource(name,resume,scope),
 (key,resume)=>inbox.openQuestion(key,resume),questionExcerpt);
let inbox,reviewItems=[];
import('./inbox.js').then(({createInbox})=>{
 inbox=createInbox({renderText,draftFor:id=>whiteboard?.draftFor(id),
 lendReply:(...args)=>whiteboard?.lendReply(...args),onPlans:overview.plans,onItems(items){
   board.decisions(items.talks);
   overview.inbox(items);
   centerItems=items;
   runLinks=runRequests(items,state.graph);
   center?.update(state,runLinks,centerItems);
   reviewItems=items.reviews;
   if(modal.open&&inspected)updateReviewTiming(inspected);
 },request,refresh:()=>refresh(true),label:id=>state.graph.nodes.find(n=>n.id===id),
   browse(id,isolate,temporary,run,origin){browse(id,isolate,temporary,{label:'返回收件箱',run,inboxOrigin:origin})},
   visitDecision(id,resume,question){
     // A temporary canvas visit has its own way back. Reopen the inbox over
     // that visit, without moving someone who began reading on the whiteboard.
     const fromTask=board.temporary()&&!document.body.matches('.boarding,.managing,.tracking,.replaying');
     const key=window.navigation?.currentEntry?.key;
     whiteboard?.fromInbox(id,()=>{
       if(!fromTask)return resume();
       window.addEventListener('hashchange',()=>{
         if(!document.body.matches('.boarding,.managing,.tracking,.replaying'))resume();
       },{once:true});
       const nav=window.navigation;
       if(key&&nav?.entries()[nav.currentEntry.index-1]?.key===key)window.history.back();
       else location.hash='board';
     },question,resume);
     location.hash='whiteboard/answer/'+id;
   },
   answer(t,option){return answerQuestion(t,option)},
   write(t){setAnswering(t);input.focus()},
   discuss(id){jump(id,true);input.focus()},
   edit(t){draft(t.message)}});
 if(offline)inbox.connection(true,$('#connection').textContent);
 if(state)inbox.update(state);
}).catch(()=>{});
function paintTeam(){
 if(inbox)inbox.update(state);
 else center?.update(state);
 whiteboard?.update({...state,statusLabels:status});
 workspace?.update(state);
 teamToggle.hidden=$('#pool').hidden=!state.team;
 if(!state.team)return;
 const summary=item=>{
   if(!item.task)return item;
   const text=document.createElement('div');
   renderText(text,item.task);
   return {...item,task:text.textContent.trim()||item.task};
 };
 const agents=state.team.agents.map(summary),queue=state.team.queue.map(summary);
 for(const agent of agents)updateWorker(agent);
 const busy=agents.filter(a=>['running','approving','saving'].includes(a.status));
 const waiting=agents.filter(a=>a.status==='idle').length;
 const preparing=agents.filter(a=>a.status==='starting').length;
 $('#team-count').textContent=queue.length?busy.length+' 处理中 · '+queue.length+' 排队':!busy.length&&preparing
   ?waiting+' 个待命 · '+preparing+' 个准备中'
   :waiting+' 个待命 · '+busy.length+' 个处理中';
 const hasWork=busy.length+queue.length>0;
 // Four idle workers need one quiet line, not half of the conversation.
 $('#pool').classList.toggle('quiet',!hasWork);
 teamToggle.disabled=!hasWork;
 teamToggle.title=queue.length?queue.length+' 条消息排队中':hasWork?'查看进行中的任务':'没有进行中的任务';
 if(!hasWork)expandTeam(false);
 const scroll=teamDetails.scrollTop;
 const content=document.createDocumentFragment();
 function entry(item,label){
   const row=child(content,'div','','team-task');
   row.dataset.worker=item.name||'';
   const w=[...running].find(w=>w.id===(item.turnId||item.id));
   child(row,'span',label);
   if(w)button(row,'查看本轮 ›',()=>{
     expandTeam(false);
     w.article.scrollIntoView({block:'start'});
   });
   child(row,'p',item.task||node(item.focus)?.title||'全局对话');
   const targets=workLabel(item);
   if(targets)child(row,'small','工作目标 · '+targets);
   if(item.activity)child(row,'small',item.activity);
   if(item.note)child(row,'small','本轮进度 · '+item.note);
 }
 for(const agent of busy)entry(agent,'助手 '+agent.name+' · '+teamStatuses[agent.status]);
 queue.forEach((item,i)=>entry(item,'排队中 · 第 '+(i+1)+' 位'));
 teamDetails.replaceChildren(content);
 teamDetails.scrollTop=scroll;
}
const path=$('#path'),worktreeLink=$('#workspace-link');
function restoreView(){
 viewId=board.back();
 $('#locate-note').hidden=true;
 navigation();
}
// Resolve the run again on return. The same slot can already have another job.
function locateRunTask(id,resume){
 if(location.hash!=='#agents'){
   browse(id,false,true,{label:'返回运行详情',run:resume});
   return;
 }
 const key=window.navigation?.currentEntry?.key;
 function returnToRun(){
   window.addEventListener('hashchange',()=>{
     if(location.hash==='#agents')resume();
   },{once:true});
   const nav=window.navigation;
   if(key&&nav?.entries()[nav.currentEntry.index-1]?.key===key)window.history.back();
   else location.hash='agents';
 }
 window.addEventListener('hashchange',()=>{
   if(location.hash!=='#board')return;
   const action={label:'返回运行详情',run:returnToRun,runKey:key,resume};
   browse(id,false,true,action);
   if(board.returnAction()!==action)returnToRun();
 },{once:true});
 location.hash='board';
}
function updateWorktreeLink(){
 const visit=location.hash==='#board'&&board.returnAction()?.workspace;
 worktreeLink.textContent=visit?'‹ 工作树':'工作树';
 worktreeLink.href=visit?visit.hash:'#worktrees';
 worktreeLink.title=visit?'返回刚才查看的工作树卡片':'';
}
worktreeLink.addEventListener('click',event=>{
 const visit=board.returnAction()?.workspace;
 if(!visit||location.hash!=='#board'||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
 event.preventDefault();
 visit.returning=true;
 const nav=window.navigation;
 if(visit.key&&nav.entries()[nav.currentEntry.index-1]?.key===visit.key)window.history.back();
 else location.hash=visit.hash;
});
window.addEventListener('hashchange',()=>{
 const action=board.returnAction();
 const visit=action?.workspace;
 const origin=action?.inboxOrigin;
 if(origin?.key&&location.hash===origin.hash&&window.navigation?.currentEntry?.key===origin.key){
   restoreView();
   requestAnimationFrame(()=>{if(location.hash===origin.hash)action.run()});
   return;
 }
 if(action?.runKey&&location.hash==='#agents'&&action.runKey===window.navigation?.currentEntry?.key){
   restoreView();
   requestAnimationFrame(()=>{if(location.hash==='#agents')action.resume()});
   return;
 }
 if(visit&&location.hash===visit.hash&&(visit.returning||visit.key&&visit.key===window.navigation?.currentEntry?.key))restoreView();
 else updateWorktreeLink();
});
function fitPath(){
 const more=path.querySelector('.path-more');
 const temporary=path.querySelector('.path-temporary');
 if(!more&&!temporary)return;
 // Measure all untruncated labels in one layout pass, including the back controls.
 const parts=[...path.children];
 for(const el of parts)el.hidden=false;
 path.classList.add('measuring');
 const gap=parseFloat(getComputedStyle(path).columnGap);
 const widths=parts.map(el=>el.getBoundingClientRect().width+gap);
 const available=path.getBoundingClientRect().width;
 path.classList.remove('measuring');
 const start=parts.indexOf(more);
 let total=widths.reduce((sum,w)=>sum+w,-gap);
 if(more){
   more.hidden=total-widths[start]<=available;
   if(more.hidden)return;
   for(let i=start+1;total>available&&i<parts.length-2;i+=2){
     parts[i].hidden=parts[i+1].hidden=true;
     total-=widths[i]+widths[i+1];
   }
 }
 // Keep navigation clear of the decision shortcut. Collapse the trail only
 // when even the start of the current title no longer fits beside Back.
 if(temporary&&total-widths.at(-1)+60>available&&total>available){
   const root=parts.indexOf(temporary)+1;
   for(const el of parts.slice(root+1))el.hidden=true;
   if(parts[root])parts[root].hidden=widths.slice(0,root+1).reduce((a,b)=>a+b,-gap)>available;
 }
}
new ResizeObserver(fitPath).observe(path);
function navigation(){
 const counts=board.topicCounts(), hidden=directory.hiddenRoots();
 directory.render({tasks:board.visibleTasks(),graph:graph(),directory:state.directory,counts});
 taskViews.update();
 const visible=[...counts].filter(([id])=>!hidden.has(id));
 const count=visible.reduce((sum,[,n])=>sum+n,0);
 const empty=$('#empty-view');
 empty.hidden=count>0||!!board.temporary();
 if(!empty.hidden){
   empty.replaceChildren();
   child(empty,'strong',visible.length?'当前筛选下没有节点':'所有主题已隐藏');
   button(empty,visible.length?'调整显示设置':'选择要显示的主题',()=>{
     if(visible.length) $('#canvas .gc-filter').click();
     else if($('#directory').hidden)$('#directory-toggle').click();
     else $('#directory-search').focus();
   });
 }
 path.replaceChildren();
 const resume=board.returnAction();
 updateWorktreeLink();
 if(board.canBack())button(path,resume?.label?'‹ '+resume.label:'‹ 返回',()=>{
   restoreView();
   resume?.run?.();
 });
 path.classList.toggle('has-temporary',!!board.temporary());
 if(board.temporary())child(path,'span','临时查看','path-temporary');
 const branch=board.branch();
 if(branch){
   button(path,'返回全图',()=>{viewId=board.exitBranch();navigation()});
   child(path,'span','分支');
   const root=node(branch);
   button(path,root.title,()=>board.fit()).title='适应此分支 · '+root.title;
   fitPath();
   return;
 }
 const folder=board.folder();
 button(path,'全部目标',()=>{
   board.endTemporary();
   if(board.folder()||board.branch())board.exitBranch();
   else board.fit();
   viewId=null;navigation();
 });
 const byId=new Map(graph().nodes.map(n=>[n.id,n]));
 let n=byId.get(viewId);
 const route=[];
 while(n){route.push(n);n=byId.get(n.parentId)}
 if(folder){
   if(folder.length+route.length>1)child(path,'span','…','path-more');
   folder.forEach((name,i)=>{
     child(path,'span','/');
     button(path,name,()=>{
       if(i===folder.length-1)board.fit();
       else board.enterFolder(folder.slice(0,i+1),viewId);
       viewId=null;navigation();
     }).title=folder.slice(0,i+1).join(' / ');
   });
 }
 if(route.length&&(board.temporary()||(!hidden.has(route.at(-1).id)&&counts.get(route.at(-1).id)))){
   if(!folder&&route.length>1)child(path,'span','…','path-more');
   for(const part of route.reverse()){
     child(path,'span','/');
     button(path,part.title,()=>browse(part.id)).title=part.title;
   }
   fitPath();
 }else if(folder)fitPath();
 else{
   const missing=graph().nodes.length-count;
   child(path,'span',count+' 个节点'+(missing?' · '+missing+' 个未显示':'')).id='node-count';
 }
}
function browse(id,isolate=false,temporary=false,onReturn){
 taskViews.close();
 const note=$('#locate-note');
 note.hidden=true;
 if(board.browse(id,viewId,isolate,temporary,onReturn)){
   viewId=id;
   navigation();
   return;
 }
 let root=node(id);
 if(!root)return;
 while(root.parentId!=null)root=node(root.parentId);
 const hidden=directory.hiddenRoots().has(root.id);
 note.replaceChildren();
 child(note,'span',hidden?'「'+root.title+'」已隐藏':'该节点已被全局筛选隐藏');
 button(note,hidden?'显示主题':'显示设置',()=>{
   note.hidden=true;
   if(hidden){directory.showRoot(root.id);browse(id)}
   else $('#canvas .gc-filter').click();
 });
 button(note,'×',()=>note.hidden=true).setAttribute('aria-label','关闭定位提示');
 note.hidden=false;
}
function paint(preserveView=false){
 if(focus&&!node(focus))focus=null;
 savedRecords=new Set(state.graph.records?.map(r=>r.id));
 withdrawn=new Set(state.turns.filter(t=>t.status==='saved'&&t.undoOf).map(t=>t.undoOf));
 board.render({graph:graph(),directory:state.directory,hiddenRoots:directory.hiddenRoots(),agents:state.team?.agents,residents:state.residents,focus,previewIds:previewIds(),preserveView,savedRecords});
 navigation();
 if(recordView)updateRecords();
 const current=node(focus);
 $('#topic').textContent=current?'◎  '+current.title+'    ×':'◎  全局对话';
 $('#topic').title=current?'取消聚焦':'查看所有目标';
 promptHint(current);
 const choices=$('#suggestions');choices.replaceChildren();
 if(!running.size){
   const items=current?[['继续拆分','把这个目标再拆成具体、可以验证的步骤。'],['查看进展','这个目标现在怎么样了？说说还差什么。']]:
    [['梳理进展','帮我看看全局进展，建议先验收哪一项？'],['拆分新目标','新建一个独立目标，帮我拆分：']];
   for(const [title,text] of items)button(choices,title,()=>draft(text));
 }
}
function select(id){
 if(!state)return;
 if(id&&transient(id)){inspect(id);return}
 focus=id;
 if(id)viewId=id;
 paint();
 // Keep local clicks responsive while serializing writes from this tab.
 focusWrites++;
 focusQueue=focusQueue.then(()=>request('focus',{focus:id}))
   .catch(e=>hint(e.message))
   .finally(()=>{focusWrites--;if(!focusWrites)refresh(true)});
}
$('#topic').onclick=()=>focus?select(null):find();
function draft(text){
 if(input.value.trim()&&input.value!==text) input.value+='\n'+text;
 else input.value=text;
 input.focus();resize();
}
const pasted=pasteImages(input,$('#shots'),{changed:()=>resize(),hint:text=>hint(text)});
function sentShots(parent,{id,imageCount=0}){
 thumbnails(parent,savedShots({id,count:imageCount}));
}
function resize(){
 sessionStorage.setItem('canvas.draft',input.value);
 if(!preview.hidden)renderText(preview,input.value);
 input.style.height='auto';input.style.height=Math.min(input.scrollHeight+2,145)+'px';
 $('#send').disabled=offline||pasted.reading||(!pasted.urls.length&&!input.value.trim())||!state;
}
const formats=$('#formats'),preview=$('#preview');
const toggle=formatTools(input,formats,preview,resize,()=>hint('已达到消息长度上限'));
const formatToggle=$('#format-toggle');
function showFormats(open){
 formats.hidden=!open;
 formatToggle.setAttribute('aria-expanded',String(open));
 if(!open){preview.hidden=true;toggle.setAttribute('aria-pressed','false')}
 localStorage.setItem('canvas.formats',String(open));
}
formatToggle.onclick=()=>{showFormats(formats.hidden);resize();input.focus()};
showFormats(localStorage.getItem('canvas.formats')==='true');
input.oninput=resize;
input.onkeydown=e=>{
 if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
   e.preventDefault();if(state&&(pasted.urls.length||input.value.trim()))$('#composer').requestSubmit();
 }
};
let onDismiss;
function open(title){
 onDismiss=null;
 inspected=null;
 body.replaceChildren();$('#heading').textContent=title;
 if(!modal.open)modal.showModal();modal.scrollTop=0;
}
// Only a dismissal resumes the source. Explicit navigation and saves close normally.
function dismissDetail(){
 const resume=onDismiss;
 onDismiss=null;
 modal.close();
 resume?.();
}
$('#close').onclick=dismissDetail;
modal.oncancel=e=>{e.preventDefault();dismissDetail()};
modal.onclick=e=>{if(e.target===modal){const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismissDetail()}};
function jump(id,choose=false){
 hideRecords();modal.close();
 if(choose){taskViews.close();select(id);board.center(id);navigation()}
 else browse(id);
}
function hideRecords(){
 if(!recordView)return;
 recordView.anchor?.setAttribute('aria-expanded','false');
 recordView=null;
 recordPane.close();
 recordPane.replaceChildren();
}
recordPane.oncancel=e=>{e.preventDefault();hideRecords()};
recordPane.onclick=e=>{
 if(e.target!==recordPane)return;
 const r=recordPane.getBoundingClientRect();
 if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)hideRecords();
};
function originalMessage(parent,label,text,copyLabel='复制原文'){
 if(!text)return;
 const section=child(parent,'section');
 const bar=child(section,'div','','original-label');
 child(bar,'strong',label);
 const copy=button(bar,copyLabel,async()=>{
   try{await navigator.clipboard.writeText(text);copy.textContent='已复制'}
   catch{copy.textContent='请手动选择复制'}
   setTimeout(()=>{copy.textContent=copyLabel},1800);
 });
 copy.setAttribute('aria-live','polite');
 renderText(child(section,'div'),text);
}
function recordRow(r){
 const row=document.createElement('article');
 row.dataset.id=r.id;
 const saved=savedRecords.has(r.id);
 const meta=child(row,'div','','record-meta');
 const date=new Date(r.at);
 if(Number.isFinite(date.getTime()))child(meta,'time',date.toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'}));
 child(meta,'span',r.source==='desktop'?'Codex 桌面':'画布助手');
 if(!saved)child(meta,'b','预览');
 else if(withdrawn.has(r.turnId))child(meta,'b','该轮已撤销 · 仅供回看');
 child(row,'h3',r.title);
 renderText(child(row,'div','','record-summary'),r.summary);
 const url=r.kind==='plan'&&r.url&&URL.parse(r.url);
 if(url&&['https:','http:'].includes(url.protocol)&&!url.username&&!url.password){
   const link=child(row,'a','打开计划 ↗');
   link.href=url.href;link.title=url.href;
   link.target='_blank';link.rel='noopener noreferrer';
 }
 if(!saved){child(row,'small','本轮保存后可查看原话');return row}
 // Both views use the same saved source. Fetch it only when requested and
 // keep the result scoped to this row for the lifetime of the open reader.
 let source;
 function disclosure(plan){
   const details=child(row,'details','',plan?'record-plan':'');
   child(details,'summary',plan?'查看完整计划':'查看原话');
   details.ontoggle=async()=>{
     if(!details.open||details.childElementCount>1)return;
     const content=child(details,'div','正在读取…',plan?'plan-reader':'original');
     try{
       source??=request('records/'+encodeURIComponent(r.id));
       const original=await source;
       content.textContent='';
       if(plan){
         if(original.reply)originalMessage(content,'完整计划',original.reply,'复制完整计划');
         else content.textContent='这条历史记录只保留了摘要。';
       }else{
         originalMessage(content,'你',original.message);
         originalMessage(content,original.source==='desktop'?'Codex 桌面':'画布助手',original.reply);
         if(!content.childElementCount)content.textContent='没有可用的原话。';
       }
     }catch{
       source=null;
       content.textContent=plan?'暂时无法读取完整计划，仍可查看摘要。':'暂时无法读取原话。';
       button(content,'重试',()=>{content.remove();details.ontoggle()});
     }
   };
 }
 if(r.kind==='plan')disclosure(true);
 disclosure(false);
 return row;
}
function updateRecords(){
 const {id,kind,heading,list,tabs,versions}=recordView;
 const groups=Object.groupBy(records().filter(r=>r.nodeId===id),r=>r.kind);
 if(!groups[kind]||!node(id))return hideRecords();
 heading.textContent=node(id).title;
 for(const tab of tabs.children){
   const k=tab.dataset.kind;
   tab.hidden=!groups[k];
   tab.textContent=recordKinds[k]+' '+(groups[k]?.length||0);
   tab.setAttribute('aria-pressed',String(kind===k));
 }
 // Preserve expanded originals, pending fetches and scroll across unrelated turns.
 const previous=new Map([...list.children].map(el=>[el.dataset.id,el]));
 const sorted=groups[kind].toSorted((a,b)=>new Date(b.at)-new Date(a.at));
 for(const [i,r] of sorted.entries()){
   let row=previous.get(r.id);
   const revision=savedRecords.has(r.id)?(withdrawn.has(r.turnId)?'withdrawn':'saved'):JSON.stringify(r);
   if(!row||versions.get(row)!==revision){
     row?.remove();row=recordRow(r);versions.set(row,revision);
   }
   if(list.children[i]!==row)list.insertBefore(row,list.children[i]||null);
   previous.delete(r.id);
 }
 for(const el of previous.values())el.remove();
 const anchor=board.recordButton(id,kind);
 if(anchor!==recordView.anchor){
   recordView.anchor?.setAttribute('aria-expanded','false');
   recordView.anchor=anchor;
   anchor?.setAttribute('aria-expanded','true');
 }
}
function showRecords(id,kind,selected){
 hideRecords();
 if(modal.open)modal.close();
 if(selected&&board.browse(id,viewId)){viewId=id;navigation()}
 const head=child(recordPane,'header');
 const heading=child(head,'h2');heading.id='records-title';
 const close=button(head,'',hideRecords,'square');
 close.setAttribute('aria-label','关闭记录');icon(close,'close');
 const tabs=child(recordPane,'div','','record-tabs');
 for(const k of Object.keys(recordKinds)){
   const tab=button(tabs,'',()=>{
     if(k===recordView.kind)return;
     recordView.kind=k;updateRecords();list.scrollTop=0;
   });
   tab.dataset.kind=k;
 }
 const list=child(recordPane,'div','','record-list');
 recordView={id,kind,heading,tabs,list,versions:new WeakMap()};
 updateRecords();
 if(!recordView)return;
 recordPane.showModal();
 if(selected){
   const row=[...list.children].find(el=>el.dataset.id===selected);
   if(row)list.scrollTop=row.offsetTop;
 }
}
function recordLink(parent,r){
 const b=button(parent,(withdrawn.has(r.turnId)?'已撤销 · ':'')+recordKinds[r.kind]+' · '+r.title,()=>showRecords(r.nodeId,r.kind,r.id),'record-link');
 child(b,'small',node(r.nodeId)?.title||'');
}
function find(){
 if(!state)return;
 hideRecords();
 open('查找节点与记录');
 const query=child(body,'input');query.type='search';query.placeholder='搜索目标、计划、讨论或决策';query.setAttribute('aria-label',query.placeholder);
 const result=child(body,'div');
 const nodes=new Map(graph().nodes.map(n=>[n.id,n]));
 const shown=new Set(board.visibleTasks().map(n=>n.id));
 function where(n){
   const path=[];
   for(let p=nodes.get(n.parentId);p;p=nodes.get(p.parentId))path.unshift(p.title);
   return path.join(' › ');
 }
 query.oninput=()=>{
   result.replaceChildren();
   const key=query.value.toLowerCase().trim();
   const named=n=>n.title.toLowerCase().includes(key);
   // Titles first. A goal that only mentions the word in its note comes after them.
   const found=[...nodes.values()].filter(n=>named(n)||n.note.toLowerCase().includes(key));
   for(const n of [...found.filter(named),...found.filter(n=>!named(n))]){
     const row=button(result,n.title,()=>jump(n.id),'found');
     child(row,'small',[status[n.status],shown.has(n.id)?'':'当前隐藏'].filter(Boolean).join(' · '));
     const path=where(n);
     if(path)child(row,'small',path,'found-path');
   }
   if(key)for(const r of records()){
     if([recordKinds[r.kind],r.title,r.summary].join(' ').toLowerCase().includes(key))recordLink(result,r);
   }
   if(!result.childElementCount)child(result,'p','没有找到相关节点或记录。');
 };
 query.oninput();query.focus();
 query.onkeydown=e=>{
   if(e.isComposing)return;
   if(e.key==='Enter'&&query.value.trim()){e.preventDefault();result.querySelector('button')?.click()}
   if(e.key==='ArrowDown'){e.preventDefault();result.querySelector('button')?.focus()}
 };
 result.onkeydown=e=>{
   if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return;
   e.preventDefault();
   const rows=[...result.querySelectorAll('button')],i=rows.indexOf(document.activeElement);
   (e.key==='ArrowDown'?rows[i+1]??rows[i]:rows[i-1]??query).focus();
 };
}
$('#finder').onclick=find;
document.addEventListener('keydown',e=>{
 if($('#center').hidden&&$('#whiteboard').hidden&&$('#workspace').hidden&&(e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();find()}
});
function displaySettings({showInferred,excluded,showLinks},save){
 open('显示设置');
 const settings=child(body,'div','','view-settings');
 const options=child(settings,'div','','view-layers');
 function option(parent,label,checked,change){
   const row=child(parent,'label','','visibility-option');
   const box=child(row,'input');
   box.type='checkbox';box.checked=checked;
   child(row,'span',label);
   box.onchange=()=>{change(box.checked);save(showInferred,excluded,showLinks);navigation()};
   return box;
 }
 option(options,'显示跨节点关联',showLinks,value=>showLinks=value);
 option(options,'显示推测节点',showInferred,value=>showInferred=value);
 const heading=child(settings,'div','','view-heading');
 child(heading,'strong','节点状态');
 const count=child(heading,'span');
 const grid=child(settings,'div','','status-grid');
 grid.setAttribute('role','group');grid.setAttribute('aria-label','节点状态');
 const choices=new Map();
 function update(){
   const selected=choices.size-excluded.size;
   all.checked=selected===choices.size;
   all.indeterminate=selected>0&&!all.checked;
   count.textContent='已选 '+selected+' / '+choices.size;
 }
 const all=option(grid,'全部状态',true,checked=>{
   excluded=checked?new Set():new Set(choices.keys());
   for(const box of choices.values())box.checked=checked;
   update();
 });
 for(const key of ['todo','doing','waiting','blocked','review','done','dropped']){
   choices.set(key,option(grid,status[key],!excluded.has(key),checked=>{
     if(checked)excluded.delete(key);else excluded.add(key);
     update();
   }));
 }
 update();
 child(settings,'p','可见节点的所有上级也会显示。');
 const footer=child(settings,'footer');
 button(footer,'恢复默认显示',()=>{save(false,new Set(),false);navigation();modal.close()});
 button(footer,'完成',()=>modal.close(),'primary');
}

function findingCards(id){
 for(const {turn,record,evidence} of latestFindings(state,id)){
   const box=child(body,'section','','finding');
   const top=child(box,'div','','finding-meta');
   child(top,'strong',record?'最近决策':'最近执行依据');
   const source=turn.source==='proxy'?turn.message:turn.source==='codex'?'外部 '+actorName(turn):turn.source==='desktop'?'Codex 桌面':
     turn.source==='resident'?'常驻 A':turn.source==='external'?'外部助手':'画布助手'+(turn.agent?' '+turn.agent:'');
   const when=new Date(turn.at);
   child(top,'span',source);
   if(Number.isFinite(when.getTime())){
     const time=child(top,'time',when.toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'}));
     time.dateTime=when.toISOString();
     time.title='对话发起时间';
   }
   if(record){
     child(box,'b',record.title);
     renderText(child(box,'div'),record.summary);
     button(box,'查看决策记录',()=>showRecords(id,record.kind,record.id));
   }else{
     renderText(child(box,'div'),evidence);
     if(turn.message||turn.reply){
       const more=child(box,'details');
       child(more,'summary',turn.source==='desktop'?'查看同步摘要':'查看本轮内容');
       more.ontoggle=()=>{
         if(!more.open||more.childElementCount>1)return;
         if(turn.message)renderText(child(more,'div'),turn.message);
         if(turn.reply)renderText(child(more,'div'),turn.reply);
       };
     }
   }
 }
}
function progressCards(id){
 const [latest,...earlier]=progressLog(state.turns,id);
 if(!latest)return;
 const entry=(parent,{turn,text,detail})=>{
   const top=child(parent,'div','','finding-meta');
   child(top,'span',turn.source==='resident'?'常驻 A':actorName(turn)??'画布助手');
   const time=child(top,'time',new Date(turn.at).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'}));
   time.dateTime=new Date(turn.at).toISOString();
   renderText(child(parent,'div'),text);
   if(detail){
     const more=child(parent,'details','','tech-detail');
     child(more,'summary','技术细节');
     renderText(child(more,'div'),detail);
   }
 };
 child(body,'h3','进展');
 const box=child(body,'section','','finding progress');
 entry(box,latest);
 if(earlier.length){
   const more=child(box,'details');
   child(more,'summary','更早的 '+earlier.length+' 条');
   for(const item of earlier)entry(more,item);
 }
}
function updateReviewTiming(id){
 const line=body.querySelector('.review-timing');
 if(!line)return;
 const row=reviewItems.find(r=>r.node.id===id);
 if(!row){line.textContent='';return}
 const {hold,paused,node,due}=row;
 if(hold)line.textContent=actorNames[hold.actor]+' 核对后保留，不会自动完成：'+hold.checked;
 else if(node.inferred)line.textContent='推测节点不会自动完成。';
 else if(paused)line.textContent=paused+'，暂不自动完成。';
 else if(due){
   const time=new Date(due).toLocaleString('zh-CN',{hour12:false});
   line.textContent='连续 24 小时无更新，预计于 '+time+' 自动完成。也可以提前确认。';
 }else line.textContent='尚未开始自动完成计时。';
}
function inspect(id,resume){
 const n=node(id);if(!n)return;
 open('节点详情');
 onDismiss=resume;
 inspected=id;
 child(body,'h2',n.title);
 const pending=previewIds().has(id);
 child(body,'small',[status[n.status],n.due&&'期限 '+n.due,dueInfo(n)?.text,n.inferred?'推测':'',pending?'预览中':''].filter(Boolean).join(' · '));
 const by=lastActors(state.turns).get(id);
 if(by&&!pending)child(body,'div','最近更新 · '+writerNames[by.actor]+(by.verdict?' '+verdictLabels[by.verdict]:'')+' · '+new Date(by.at).toLocaleString('zh-CN'),'update');
 if(!pending && board.branch()!==id && graph().nodes.some(child=>child.parentId===id)){
   button(body,'只看此分支',()=>{modal.close();browse(id,true)}).title='临时查看该节点和下级任务，助手焦点保持不变';
 }
 findingCards(id);
 if(n.note)child(body,'p',n.note);
 progressCards(id);
 if(!pending&&n.status==='review'){
   child(body,'p','','update review-timing');
   updateReviewTiming(id);
 }
 if(!pending&&!transient(id)){
   child(body,'h3','修改状态');
   const picker=child(body,'select','','status-picker');
   picker.setAttribute('aria-label','选择节点状态');
   for(const [key,label] of Object.entries(status))picker.add(new Option(label,key));
   picker.value=n.status==='review'?'done':n.status;
   const version=state.version;
   const submit=button(body,'',async()=>{
     submit.disabled=picker.disabled=true;
     try{
       await request('status',{id,status:picker.value,version});
       if(inspected===id)modal.close();
       await refresh(true);
     }catch(err){
       await refresh(true);
       if(inspected===id&&modal.open){
         submit.disabled=picker.disabled=false;
         child(body,'p',err.message,'turn-error');
       }
     }
   },'primary');
   picker.onchange=()=>{
     submit.textContent=picker.value==='done'?'确认完成':'提交状态修改';
     submit.disabled=picker.value===n.status;
   };
   picker.onchange();
   child(body,'small','直接保存到当前节点，无需调用助手。');
 }
 const related=records().filter(r=>r.nodeId===id);
 if(related.length){
   child(body,'h3','节点记录');
   for(const r of related)recordLink(body,r);
 }
 for(const e of graph().edges){
   const from=e.from===id;if(!from&&e.to!==id)continue;
   const other=node(from?e.to:e.from);
   const labels={depends:['依赖','依赖此项的任务'],blocks:['阻塞','受阻于'],excludes:['互斥','互斥']};
   button(body,labels[e.type][from?0:1]+' · '+other.title,()=>inspect(other.id,onDismiss));
 }
 for(const talk of (state.board??[]).filter(c=>c.posts?.some(p=>p.task===id)))
   button(body,'白板讨论 · '+talk.title+' ↗',()=>{modal.close();location.hash='whiteboard/talk/'+talk.id});
 child(body,'h3','相关对话');
 const source=state.turns.filter(t=>(t.status==='partial'||t.status==='saved'||(external(t)&&t.status==='conflict'))&&t.nodeIds.includes(id));
 if(!source.length)child(body,'p',pending?'预览尚未保存。':'来自初始项目规划，尚无关联对话。');
 for(const t of source.toReversed()){
   if(withdrawn.has(t.id))child(body,'div','该轮已撤销 · 仅供回看','update');
   if(t.source==='manual')child(body,'div',(t.resolutionOf?'核对未写入的修改 · ':t.message==='从讨论开新任务'?'从讨论开新任务 · ':'手动修改状态 · ')+new Date(t.at).toLocaleString('zh-CN'),'update');
   else if(t.source==='resident')child(body,'div','常驻 A · 自测记录 · '+new Date(t.at).toLocaleString('zh-CN'),'update');
   else if(t.source==='auto-review')child(body,'div','系统自动完成 · '+new Date(t.at).toLocaleString('zh-CN'),'update');
   else if(t.source==='proxy')child(body,'div',t.message+' · '+new Date(t.at).toLocaleString('zh-CN'),'update');
   else if(t.source==='desktop')child(body,'div','Codex 桌面对话 · 摘要','update');
   else if(t.source==='codex')child(body,'div',updateHeading(t),'update');
   else {
     if(external(t))child(body,'div','来自外部 Codex','update');
     sentShots(child(body,'div',t.message,'user'),t);
   }
   if(t.error)child(body,'p',t.error,'turn-error');
   if(t.reply)child(body,'div',t.reply,'answer');
 }
 if(transient(id))child(body,'small','本轮保存后即可聚焦新节点。');
 else button(body,'聚焦并继续对话',()=>{jump(id,true);input.focus()},'primary');
}
$('#rules').onclick=()=>{
 if(!state)return;
 open('全局规则');child(body,'h3','画布约定');
 child(body,'p','待确认完成的节点可手动确认。本节点及其子树连续 24 小时无更新后自动完成。虚线表示推测，推测节点不会自动完成。');
 child(body,'p','回答结束时保存整轮画布变化。停止会撤回预览，已执行的外部操作不会随之撤销。');
 child(body,'h3','对话中设定的偏好'+(state.previews?.some(p=>p.changes.some(c=>c.type==='rule'))?' · 含预览':''));
 if(!graph().rules.length) child(body,'p','还没有自定义规则。你可以说“以后等别人回复的任务都标为等待中”。');
 graph().rules.forEach(r=>child(body,'p','• '+r));
 button(body,'在对话中调整规则',()=>{modal.close();draft('以后，')},'primary');
};
// Questions stay open until an answer is saved. A failed or stopped answer reopens them.
const questions=new Map();
let answering=null;
function setAnswering(turn){
 answering=turn;
 const chip=$('#answering');
 chip.hidden=!turn;
 chip.textContent=turn?'↩ 回答：'+turn.ask.question+'  ×':'';
 chip.title=turn?'不再作为回答发送':'';
}
$('#answering').onclick=()=>{setAnswering(null);input.focus()};
const composeMode=()=>({mode:planning()?'plan':'chat',effort:effort.value});
const questionFocus=t=>state.graph.nodes.some(n=>n.id===t.focus)?t.focus:null;
async function answerQuestion(t,option){
 await request('turn',{id:crypto.randomUUID(),message:option.label,answerTo:t.id,focus:questionFocus(t),...composeMode(),...inbox?.dismissals(),version:state.version,queue:true,background:true});
 if(answering?.id===t.id)setAnswering(null);
}
function question(parent,t){
 const box=child(parent,'div','','ask');
 box.setAttribute('role','group');box.setAttribute('aria-label',t.ask.question);
 child(box,'strong',t.ask.question);
 const options=t.ask.options.map((o,i)=>{
   const b=button(box,'',async()=>{
     for(const el of box.querySelectorAll('button'))el.disabled=true;
     hint();
     try{await answerQuestion(t,o)}catch(e){hint(e.message)}
     await refresh(true);
     paintQuestions();bottom();
   },'ask-option');
   const label=child(b,'span',o.label);
   if(t.ask.recommend===i+1)child(label,'i','推荐');
   if(o.detail)child(b,'small',o.detail);
   return b;
 });
 button(box,'自己回答',()=>{setAnswering(t);input.focus()},'ask-own');
 questions.set(t.id,{box,options,t});
}
const receipts=new Map();
function paintReceipts(){
 const undone=new Set(state.turns.map(t=>t.undoOf).filter(Boolean));
 for(const [id,{receipt,count}] of receipts)
   receipt.textContent=undone.has(id)?'↶  已撤销 '+count+' 项画布变更  ›':'✓  '+count+' 项画布变更  ›';
}
function paintQuestions(){
 const answers=new Map([...state.turns.filter(t=>t.status==='saved'),...state.live].filter(t=>t.answerTo).map(t=>[t.answerTo,t.message]));
 for(const [id,{box,options,t}] of questions){
   const answer=answers.get(id);
   box.classList.toggle('answered',answer!==undefined);
   for(const b of box.querySelectorAll('button'))b.disabled=answer!==undefined;
   options.forEach((b,i)=>b.setAttribute('aria-pressed',String(t.ask.options[i].label===answer)));
 }
 if(answering&&answers.has(answering.id))setAnswering(null);
}
function turnHeader(parent){
 const head=child(parent,'div','','turn-head');
 return {agent:child(head,'span','','agent-label'),plan:child(head,'span','','turn-plan'),
   meta:child(head,'span','','turn-meta')};
}
function paintHeader(header,t,targets=''){
 header.agent.textContent=t.agent?'助手 '+t.agent+(targets?' · '+targets:''):'';
 header.plan.textContent=t.mode==='plan'?'Plan':'';
 header.plan.hidden=!header.plan.textContent;
 const info=[t.model,effortLabel(t),
   Number.isFinite(t.tokens)?t.tokens.toLocaleString('zh-CN')+' tokens':''];
 header.stats=info.filter(Boolean).join(' · ');
 showElapsed(header,t.elapsedMs);
}
function showElapsed(header,ms){
 const seconds=Math.max(0,ms)/1000;
 const time=!Number.isFinite(ms)?'':seconds<60?seconds.toFixed(1)+' 秒':Math.floor(seconds/60)+' 分 '+Math.floor(seconds%60)+' 秒';
 const line=[header.stats,time].filter(Boolean).join(' · ');
 if(header.meta.textContent!==line)header.meta.textContent=line;
}
function history(){
 const list=$('#turns');
 const turns=state.turns.filter(t=>!external(t)&&!['auto-review','manual','proxy','resident'].includes(t.source));
 $('#welcome').hidden=!!list.querySelector('.unconfirmed')||running.size>0||turns.some(t=>t.source!=='codex');
 const branches=$('#branches');branches.replaceChildren();
 if(!$('#welcome').hidden)for(const [id,art,sub] of [['map','tree','focus'],['chat','chat','stream'],['state','state','rollback']]){
   if(!node(id))continue;
   const b=button(branches,'',()=>jump(id,true));icon(child(b,'span'),art,18);
   const desc=child(b,'span','','flex');
   child(desc,'strong',node(id).title);child(desc,'small',node(sub)?.title||'');
   icon(child(b,'i'),'next',15);
 }
 // Never rebuild another turn's live controls or lose an expanded tool log.
 const pending=new Set([...running].map(w=>w.id));
 for(const t of turns){
   if(finished.has(t.id)||pending.has(t.id))continue;
   const lost=[...list.children].find(item=>item.dataset.id===t.id);
   lost?.remove();
   const wrap=child(list,'article');
   wrap.dataset.id=t.id;
   wrap.dataset.at=t.at;
   finished.set(t.id,wrap);
   const later=[...list.children].find(item=>Number(item.dataset.at)>t.at);
   if(later)list.insertBefore(wrap,later);
   if(t.source==='codex')child(wrap,'div',updateHeading(t),'update');
   else sentShots(child(wrap,'div',t.message,'user'),t);
   if(t.agent||t.mode||t.model)paintHeader(turnHeader(wrap),t);
   if(t.activities?.length){
     const details=child(wrap,'details','','tool-log');
     child(details,'summary','工具记录 · '+t.activities.length+' 类');
     for(const activity of t.activities)child(details,'div',activity.replace('正在','').replace(/…$/,''));
   }
   if(t.reply)child(wrap,'div',t.reply,'answer');
   if(t.ask&&t.status==='saved')question(wrap,t);
   if(t.mode==='plan'&&t.reply&&t.status==='saved'){
     button(wrap,'阅读完整计划',()=>{
       open('完整计划');
       originalMessage(child(body,'div','','plan-reader'),node(t.focus)?.title||'全局对话',t.reply,'复制完整计划');
     },'read-plan');
   }
   if(t.held){
     child(wrap,'p',t.status==='partial'?'部分保存 · '+t.error:'这次修改和别处的更新冲突，还没有写入画布。内容已保留，等你核对。','turn-error');
     const link=button(wrap,'核对未写入的修改',()=>$('#inbox-toggle').click(),'receipt');
     link.dataset.recovery=t.id;
   }
   if(t.status!=='saved'&&!t.held){
     const reason={failed:'生成失败',stopped:'已停止',conflict:'和别处的更新冲突'}[t.status]||'未保存';
     if(t.error)child(wrap,'p',t.error,'turn-error');
     button(wrap,reason+' · 预览已撤回 · 重新编辑',()=>draft(t.message),'receipt');
   }else if(t.changes.length){
     const receipt=button(wrap,'',()=>{
       open('本轮画布变更');
       for(const op of t.changes){
         if(op.type==='upsert'){
           const label=[op.title||node(op.id)?.title,status[op.status],op.due?'期限 '+op.due:op.due===null?'取消期限':'',op.inferred?'推测':''].filter(Boolean).join(' · ');
           button(body,label,()=>inspect(op.id));if(op.note)child(body,'p',op.note);
         }else if(op.type==='record')recordLink(body,{...op,id:t.id+'/'+op.id});
         else if(op.type==='classify'){
           const action={only:'只归入',include:'同时归入',exclude:'移出',auto:'恢复自动归类'}[op.mode];
           child(body,'p',[node(op.id)?.title,action,op.path?.join(' / ')].filter(Boolean).join(' · '));
         }
         else if(op.type==='rule')child(body,'p',(op.remove?'取消规则 · ':'新增规则 · ')+op.text);
         else child(body,'p',(op.type==='unlink'?'解除关联 · ':'')+node(op.from)?.title+' '+({depends:'依赖',blocks:'阻塞',excludes:'互斥'})[op.relation]+' '+node(op.to)?.title);
       }
       if(state.undoable?.includes(t.id)){
         child(body,'small','撤销只还原之后没有再改过的内容，不影响文件等外部结果。'+(t.changes.some(op=>op.type==='classify')?'主题归类不会还原。':''));
         const undo=button(body,'撤销本轮',async()=>{
           undo.disabled=true;
           try{
             const {reply}=await request('undo',{id:t.id});
             await refresh(true);
             open('撤销本轮');child(body,'p',reply);
           }catch(e){child(body,'p',e.message,'turn-error');await refresh(true)}
         },'undo');
       }
     },'receipt');
     receipts.set(t.id,{receipt,count:t.changes.length});
   }else if(t.focus)button(wrap,'◎ '+node(t.focus)?.title,()=>jump(t.focus),'receipt');
 }
 const unresolved=new Set(pendingGroups(state.turns).map(({turn})=>turn.id));
 for(const el of list.querySelectorAll('[data-recovery]')){
   el.disabled=!unresolved.has(el.dataset.recovery);
   el.textContent=el.disabled?'未写入的修改已处理':'核对未写入的修改';
 }
 paintQuestions();
 paintReceipts();
}
async function request(path,payload){
 const turn=path==='turn';
 if(turn&&offline)throw Error('连接中断，请在恢复后发送。');
 const body=payload?JSON.stringify(payload):undefined;
 // Keepalive has a shared 64 KiB in-flight budget. Upload screenshots normally.
 const options=payload?{method:'POST',headers:{'Content-Type':'application/json'},body,
   keepalive:turn&&!payload.images?.length&&new Blob([body]).size<=65536}:{cache:'no-store'};
 if(/^state(?:[?]|$)/.test(path)||path==='proposals?summary=1'||path==='workspace')options.signal=AbortSignal.timeout(8000);
 if(turn)options.signal=AbortSignal.timeout(30000);
 // Pages show these messages as they are, and the browser's own are in English.
 // No status means the outcome is unknown, so callers never treat it as refused.
 const unheard=cause=>{throw Error(payload?'没有收到结果，可能是连接断了。请先核对，再决定要不要重试。':'没有读到内容，可能是连接断了。请稍后重试。',{cause})};
 const r=await fetch('/api/'+path,options).catch(unheard);
 if(!r.ok)throw Object.assign(Error((await r.json().catch(()=>({}))).error||'服务暂不可用。'),{status:r.status});
 return r.json().catch(unheard);
}
function hint(text=''){$('#hint').textContent=text;$('#hint').hidden=!text}
function bottom(){log.scrollTop=log.scrollHeight}
let lastContact;
function connection(lost){
 if(!lost)lastContact=new Date();
 if(offline===lost)return;
 offline=lost;
 const notice=$('#connection');
 notice.hidden=!lost;
 panel.classList.toggle('disconnected',lost);
 if(lost){
   const last=lastContact?.toLocaleTimeString('zh-CN',{hour12:false});
   notice.textContent='连接中断，正在重连'+(last?' · 上次同步 '+last:'');
   expandTeam(false);
   for(const w of running)w.activity.textContent='状态未知，恢复连接后自动核对';
 }
 center?.connection(lost,notice.textContent);
 inbox?.connection(lost,notice.textContent);
 whiteboard?.connection(lost,notice.textContent);
 workspace?.connection(lost);
 resize();
}
function syncLabel(){
 if(offline)return saveLabel('等待重新连接',true);
 const previews=state.previews||[];
 const latest=state.turns.findLast(t=>external(t));
 const desktopError=state.desktop?.status==='error'?(state.desktop.error||'桌面对话同步失败。'):'';
 const conflict=latest?.held?
   (pendingGroups(state.turns).some(({turn})=>turn===latest)?'有修改还没写入画布，请在「待处理」里核对。':''):
   latest?.status==='conflict'?'外部同步未采用，无需处理。'+(latest.error||'画布保持原样。'):'';
 const note=$('#sync-note');
 const problem=desktopError||conflict;
 const unavailable=state.team?.agents.filter(a=>a.status==='offline').length;
 const message=[problem&&'Codex 同步提醒 · '+problem,
    unavailable?unavailable+' 个助手启动失败，暂不可用。请检查本机 Codex 是否可以正常启动。':''].filter(Boolean).join(' ');
 note.hidden=!message;
 const retryId=state.desktop?.retryId||'';
 if(note.dataset.message!==message||note.dataset.retryId!==retryId){
   note.dataset.message=message;note.dataset.retryId=retryId;
   note.textContent=message;
   if(retryId){
     const retry=button(note,'重试同步',async()=>{
       retry.disabled=true;
       try{await request('desktop/retry',{id:retryId})}
       catch(e){hint(e.message);retry.disabled=false}
       await refresh(true);
     });
   }
 }
 const changes=previews.reduce((count,p)=>count+(p.conflict?0:p.changes.length),0);
 const count=Math.max([...running].filter(w=>!w.queued).length,previews.length);
 const conflicts=previews.filter(p=>p.conflict);
 if(desktopError)saveLabel('桌面同步待处理',true);
 else if(conflicts.length){
   const source=conflicts.every(external)?'桌面':conflicts.some(external)?'':'助手';
   saveLabel(source+'预览冲突 · 暂无需处理',true);
 }
 else if(state.desktop?.phase==='retry')saveLabel('正在重试桌面同步',true);
 else if(state.desktop?.phase==='deferred')saveLabel('等待桌面回答结束后同步',true);
 else if(state.desktop?.status==='running')saveLabel('同步桌面对话中',true);
 else if(changes)saveLabel('预览中 · '+changes+' 项变更',true);
 else if(count)saveLabel(count+' 轮生成中',true);
 else saveLabel('已保存到本机');
}
function compact(flag){
 expandTeam(false);
 panel.classList.toggle('compact',flag);icon($('#fold'),flag?'expand':'down');
 $('#fold').title=flag?'展开对话':'收起对话';$('#fold').setAttribute('aria-label',$('#fold').title);
 if(!flag)bottom();
}
// Fullscreen and sends may show the conversation temporarily.
// Only an explicit toggle changes the user's preferred layout.
const compactKey='canvas.assistantCompact';
$('#fold').onclick=()=>{
 const folded=!panel.classList.contains('compact');
 compact(folded);
 localStorage.setItem(compactKey,String(folded));
};
if(localStorage.getItem(compactKey)==='true'&&!sessionStorage.getItem('canvas.fullscreen'))compact(true);
function floating(flag){
 panel.classList.toggle('float',flag);panel.style.left='';panel.style.top='';
 $('#mode').title=flag?'停靠到右侧':'切换为悬浮框';$('#mode').setAttribute('aria-label',$('#mode').title);
 icon($('#mode'),flag?'dock':'pop');
}
floating(localStorage.getItem('layout')==='float');
$('#mode').onclick=()=>{
 const flag=!panel.classList.contains('float');
 floating(flag);localStorage.setItem('layout',flag?'float':'dock');
};
window.addEventListener('resize',()=>{panel.style.left='';panel.style.top=''});
const handle=$('#handle');
handle.onpointerdown=e=>{
 if(!panel.classList.contains('float')||panel.classList.contains('compact')||e.target.closest('button')||e.button!==0)return;
 const dx=panel.offsetLeft-e.clientX,dy=panel.offsetTop-e.clientY;
 handle.setPointerCapture(e.pointerId);
 handle.onpointermove=p=>{
   panel.style.left=Math.max(0,Math.min(panel.parentElement.clientWidth-panel.offsetWidth,p.clientX+dx))+'px';
   panel.style.top=Math.max(0,Math.min(panel.parentElement.clientHeight-panel.offsetHeight,p.clientY+dy))+'px';
 };
 handle.onlostpointercapture=()=>{handle.onpointermove=null};
};
input.value=sessionStorage.getItem('canvas.draft')||'';
setupFullscreen({panel,compact,expandTeam,hideRecords,resize});
function approval(w,ev,turn){
 // Pending approvals are also actionable in the inbox, including after reload.
 const box=child(w.article,'div','','approve');
 box.dataset.key=ev.key;
 const {agent,kind,scope}=approvalInfo(state,{turn,kind:ev.kind});
 child(box,'strong',agent+' 请求授权 · '+kind+'（'+scope+'）');
 child(box,'p',ev.description);
 const buttons=child(box,'div');
 for(const [label,allow] of [['拒绝',false],[ev.kind==='permissions'?'允许本轮':'仅允许这次',true]])button(buttons,label,async()=>{
   buttons.querySelectorAll('button').forEach(b=>b.disabled=true);
   try{await request('approval',{id:w.id,key:ev.key,allow})}
   catch(e){child(box,'p',e.message,'turn-error');buttons.querySelectorAll('button').forEach(b=>b.disabled=false)}
   await refresh(true);
 });
 box.scrollIntoView({block:'nearest'});
}
const nearBottom=()=>log.scrollHeight-log.clientHeight-log.scrollTop<92;
async function stop(w){
 w.stop.disabled=true;
 try{await request('stop',{id:w.id})}
 catch(e){hint(e.message);w.stop.disabled=false}
 await refresh(true);
}
function missingReceipt(article,edit){
 article.classList.add('unconfirmed');
 child(article,'p','未找到本轮结果。请先核对已执行的操作，再决定是否重新发送。','turn-error');
 button(article,'重新编辑',edit,'receipt');
}
const confirming=new Map();
function liveTurn({id,message,at,imageCount}){
 const list=$('#turns');
 // A lost submission acknowledgement may have left a retry card while offline.
 const receipt=[...list.children].find(item=>item.dataset.id===id);
 receipt?.remove();
 const article=child(list,'article','','live-turn');
 article.dataset.at=at;article.dataset.id=id;
 const later=[...list.children].find(item=>Number(item.dataset.at)>at);
 if(later)list.insertBefore(article,later);
 sentShots(child(article,'div',message,'user'),{id,imageCount});
 const header=turnHeader(article);
 const reply=child(article,'div','','answer');
 reply.setAttribute('aria-live','polite');
 const row=child(article,'div','','turn-controls');
 const activity=child(row,'div','正在读取画布…','activity');
 activity.setAttribute('role','status');
 const w={id,message,article,header,reply,activity};
 w.stop=button(row,'停止',()=>stop(w),'turn-stop');
 w.stop.title='仅停止本轮，并撤回本轮预览';
 running.add(w);
 return w;
}
// The server owns each job. Joining a job never resends it or replaces its controls.
function syncLive(){
 const live=state.live||[];
 const existing=new Map([...running].map(w=>[w.id,w]));
 // Reconcile a 202 only against a read started after the acknowledgement.
 for(const [id,entry] of confirming){
   if(!entry.article.isConnected){confirming.delete(id);continue}
   if(!entry.checked)continue;
   confirming.delete(id);
   if(!live.some(job=>job.id===id)&&!state.turns.some(t=>t.id===id)){
     entry.progress.remove();
     missingReceipt(entry.article,entry.edit);
   }
 }
 for(const w of running){
   if(live.some(job=>job.id===w.id))continue;
   running.delete(w);
   if(state.turns.some(t=>t.id===w.id)){w.article.remove();continue}
   // A server restart may leave no durable receipt. Keep the text, never
   // automatically repeat an operation that may already have taken effect.
   w.article.classList.remove('live-turn');
   w.article.querySelector('.turn-controls').remove();
   w.article.querySelectorAll('.approve').forEach(box=>box.remove());
   missingReceipt(w.article,()=>draft(w.message));
 }
 for(const job of live){
   const w=existing.get(job.id)||liveTurn(job);
   if(w.queued!==job.queued){
     w.queued=job.queued;
     w.stop.textContent=w.queued?'取消排队':'停止';
     w.stop.setAttribute('aria-label',(w.queued?'取消排队':'停止本轮')+' · '+job.message.slice(0,28));
   }
   const targets=workLabel(state.team.agents.find(a=>a.turnId===job.id));
   w.startedAt=job.startedAt;
   paintHeader(w.header,job,targets);
   if(w.text!==job.reply){w.text=job.reply;renderText(w.reply,w.text)}
   const position=state.team.queue.findIndex(item=>item.id===job.id)+1;
   const label=w.queued?'排队中 · 第 '+position+' 位':job.approvals.length?'等待授权…':
     job.ready?'正在保存…':job.activity||(job.startedAt?'助手已接单，等待回复…':'正在分配助手…');
   if(w.activity.textContent!==label)w.activity.textContent=label;
   const boxes=new Map([...w.article.querySelectorAll('.approve')].map(box=>[box.dataset.key,box]));
   for(const ev of job.approvals){
     if(!boxes.has(ev.key))approval(w,ev,job);
     boxes.delete(ev.key);
   }
   for(const box of boxes.values())box.remove();
 }
}
$('#composer').onsubmit=async e=>{
 e.preventDefault();
 if(pasted.reading||offline)return;
 const message=input.value.trim()||(pasted.urls.length?"请描述截图中的内容。":"");
 if(!message||!state)return;
 const id=crypto.randomUUID(),at=Date.now();
  const target=answering;
  const payload={id,message,images:pasted.urls,focus:target?questionFocus(target):focus,...(target?{answerTo:target.id}:{}),version:state.version,queue:true,background:true,
    ...composeMode(),...inbox?.dismissals()};
  setAnswering(null);
 input.value='';pasted.set([]);hint();compact(false);resize();bottom();input.focus();
 // Render immediately, even if the acknowledgement is delayed. Both liveTurn
 // and history replace this placeholder by id as soon as the server sees it.
 const article=child($('#turns'),'article','','unconfirmed');
 article.dataset.at=at;article.dataset.id=id;
 thumbnails(child(article,'div',message,'user'),payload.images);
 const progress=child(article,'div','','activity');
 progress.setAttribute('role','status');
 $('#welcome').hidden=true;
 function edit(){
   if(pasted.urls.length||pasted.reading)return hint('请先处理当前截图');
   pasted.set(payload.images);if(target)setAnswering(target);draft(message);
   article.remove();
 }
 async function submit(){
   if(!article.isConnected)return;
   article.querySelectorAll('.receipt').forEach(el=>el.remove());
   progress.className='activity';
   progress.textContent=payload.images.length?'正在上传截图，请保持页面打开…':'正在发送…';
   bottom();
   try{
     await request('turn',payload);
     if(!article.isConnected)return;
     progress.textContent='请求已接收，正在同步…';
     confirming.set(id,{article,progress,edit});
     await refresh(true);
   }catch(err){
     await refresh(true);
     if(!article.isConnected)return;
     const unknown=!err.status||err.status>=500;
     progress.className='turn-error';
     progress.textContent=unknown?'还不知道这条消息有没有送达。可以放心重试，不会重复执行。':err.message;
     if(unknown)button(article,'重试',submit,'receipt');
     else {
       if(err.status===409)article.dataset.id=crypto.randomUUID();
       button(article,'重新编辑',edit,'receipt');
     }
     bottom();
   }
 }
 await submit();
};

// Serialize reads. A notification received during a request queues one more read so
// older responses can never overwrite more recent previews, focus, or commits.
let checking,again=false;
function refresh(force=false){
 if(checking){
   if(force)again=true;
   return checking;
 }
 checking=(async()=>{
   do{
     again=false;
     const initial=!state,queued=focusQueue,pending=focusWrites;
     try{
       for(const entry of confirming.values())entry.checked=true;
       const q=initial||force||confirming.size?'':'?revision='+encodeURIComponent(state.revision)+'&partial=resident';
       const incoming=await request('state'+(q?q+'&':'?')+'overview=1');
       const recovering=offline;
       if(incoming.partial==='resident'){
         state.revision=incoming.revision;
         state.residents=incoming.residents;
         center?.updateResidents(state);
         board.residents(state.residents);
         whiteboard?.residents(state.residents);
         if(recovering)syncLive();
       }else if(!incoming.unchanged){
         const follow=initial||nearBottom();
         state=incoming;
         if(!pending&&queued===focusQueue)focus=incoming.focus??null;
         syncLive();paint(!initial);history();paintTeam();
         if(initial){resize();hint()}
         if(modal.open&&inspected){
           const scroll=modal.scrollTop;
           if(node(inspected)){inspect(inspected,onDismiss);modal.scrollTop=scroll}
           else modal.close();
         }
         if(follow)bottom();
       }else if(recovering){
         // A revision hit is a fresh heartbeat too. Restore the exact live
         // labels (including queue position) even without a new model event.
         syncLive();
       }
       if(incoming.unchanged||incoming.partial==='resident'){
         const before=state.overview?.busy;
         state.overview=incoming.overview;
         if(JSON.stringify(before)!==JSON.stringify(state.overview?.busy))inbox?.update(state);
       }
       connection(false);
       inbox?.reportWaits?.();
       board.activity(incoming.overview?.reports);
       quietChats=observeChats(state,incoming.overview?.at);
       center?.showQuiet(quietChats);
       overview.update(state,incoming.overview,quietChats);
       syncLabel();
     }catch{
       board.activity([],true);
       quietChats=observeChats(state,null);
       overview.disconnect();
       connection(true);
       if(!state)hint('无法加载画布，正在重连。');
       saveLabel('等待重新连接',true);
     }
     force=true;
   }while(again);
 })().finally(()=>{checking=null});
 return checking;
}
window.addEventListener('online',()=>refresh(true));
await refresh();
setInterval(()=>{
 refresh();
 if(!offline)for(const w of running)if(w.startedAt)showElapsed(w.header,Date.now()-w.startedAt);
},500);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh(true)});
