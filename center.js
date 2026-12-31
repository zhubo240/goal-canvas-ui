import {requestGroups,requestTaskNames} from './inbox.js';
import {targetChange,progressChange} from './pending.js';
import {strengths,effortLabel} from './effort.js';
import {residentCard} from './resident-card.js';
import {renderText,questionExcerpt,discussionEditor,savedShots,thumbnails} from './rich.js';

function add(parent,tag,text='',cls=''){
 const el=document.createElement(tag);
 el.className=cls;el.textContent=text;parent.append(el);
 return el;
}
const results={check:'待核对',question:'待答复',offline:'状态未知',partial:'部分保存',saved:'已保存',failed:'失败',stopped:'已停止',conflict:'和别处的更新冲突',pending:'待审核',approved:'已批准',rejected:'已驳回',queued:'排队中',running:'运行中',approving:'待授权',saving:'保存中'};

const askTime=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const time=at=>new Date(at).toLocaleString('zh-CN',{hour12:false});
const status=row=>row.mode==='plan'&&row.status==='saved'?'已生成计划':results[row.status]||row.status;
const agentName=row=>row.agent?'Agent '+row.agent:row.queued?'等待分配':'画布助手';

function duration(ms){
 if(ms<1000)return ms+' 毫秒';
 if(ms<60000)return +(ms/1000).toFixed(1)+' 秒';
 return Math.floor(ms/60000)+' 分 '+Math.floor(ms%60000/1000)+' 秒';
}

// The preference on a slot can change while a job runs. Never substitute it for run data.
function stats(row){
 const values=[];
 if(row.mode==='plan')values.push('Plan · 仅规划');
 if(row.mode==='chat')values.push('对话');
 if(row.model)values.push(row.model);
 if(row.effort)values.push(effortLabel(row));
 if(Number.isFinite(row.tokens))values.push(row.tokens.toLocaleString('zh-CN')+' tokens');
 if(Number.isFinite(row.elapsedMs))values.push(duration(row.elapsedMs));
 return values.join(' · ');
}

export function createCenter(request,labels,reload,openApprovals,openRequest,locateTask,openQuestion){
 const page=document.querySelector('#center'),wrap=add(page,'div','','ac-wrap');
 const heading=add(wrap,'header','','ac-heading');
 add(heading,'h2','Agent 管理中心');
 const attention=add(heading,'div','','ac-attention');
 attention.hidden=true;
 let pending,shown,expanded;
 function showAttention(){
   attention.hidden=offline||!pending;
   if(attention.hidden)return;
   const groups=requestGroups(state,pending);
   const signature=JSON.stringify(groups);
   if(signature===shown)return;
   shown=signature;
   const active=attention.contains(document.activeElement)?document.activeElement.dataset:null;
   const scroll=attention.querySelector('.ac-choices:not([hidden])')?.scrollTop??0;
   attention.replaceChildren();
   if(!groups.length)add(attention,'span','暂无待授权、答复、决定或核对的事项');
   if(!groups.some(g=>g.label===expanded&&g.rows.length>1))expanded=null;
   function describe(link,{key,postKey,source,subject,question,note,added,askedAt,task,result,reason}){
     link.dataset.key=postKey??key;
     const summary=subject.trim().replace(/\s+/g,' ');
     const text=source+' · '+(summary.length>160?summary.slice(0,160)+'…':summary);
     add(link,'span',text);
     link.title=text;
     if(question!==undefined){
       const excerpt=questionExcerpt(question);
       const tag=added?'写草稿后新增':note;
       const line=[tag,excerpt].filter(Boolean).join(' · ');
       add(link,'span',line,'ac-question');
       link.title+='\n'+line;
       link.onclick=()=>openQuestion(postKey??key);
     }else link.onclick=()=>openRequest(key);
     if(result){
       add(link,'small',result,'ac-ask-context');
       add(link,'small',reason,'ac-ask-context');
       link.title+='\n'+result+'\n'+reason;
     }
     const context=[Number.isFinite(askedAt)&&'提问 '+askTime.format(askedAt),
       task&&'关联任务 · '+task].filter(Boolean).join(' · ');
     if(context){
       add(link,'small',context,'ac-ask-context');
       link.title+='\n'+context;
     }
   }
   let collapse;
   for(const {label,rows,count=rows.length} of groups){
     const extra=count===rows.length?'':' · '+rows.length+' 问';
     const added=rows.filter(row=>row.added);
     const recent=added.length?' · 新增 '+added.length+' 问':'';
     const link=add(attention,'button',label+' '+count+extra+recent);
     link.dataset.group=label;
     if(rows.length===1){describe(link,rows[0]);continue}
     const sources=[...new Set(rows.map(r=>r.source))];
     add(link,'span',sources.slice(0,2).join('、')+(sources.length>2?' 等':''));
     if(rows[0].round!==undefined){
       const rounds=rows.filter(row=>row.round).length;
       const once=rows.length-rounds;
       add(link,'small',[rounds&&'本轮权限 '+rounds,once&&'单次授权 '+once].filter(Boolean).join(' · '),'ac-ask-context');
     }
     link.title='选择要查看的请求';
     const choices=add(attention,'div','','ac-choices');
     choices.role='group';
     choices.ariaLabel=label;
     function toggle(open){
       choices.hidden=!open;
       link.setAttribute('aria-expanded',String(open));
       if(!open){choices.replaceChildren();return}
       collapse=()=>toggle(false);
       for(const row of [...added,...rows.filter(row=>!row.added)]){
         const item=add(choices,'button');
         item.dataset.group=label;
         describe(item,row);
       }
     }
     toggle(expanded===label);
     if(!choices.hidden)choices.scrollTop=scroll;
     link.onclick=()=>{
       const open=choices.hidden;
       collapse?.();
       expanded=open?label:null;
       if(open)toggle(true);
     };
     choices.onkeydown=e=>{
       if(e.key==='Escape'){e.stopPropagation();link.click();link.focus()}
     };
   }
   if(active){
     const links=[...attention.querySelectorAll('button')];
     const target=links.find(el=>active.key&&el.dataset.key===active.key)||
       links.find(el=>el.dataset.group===active.group)||links[0];
     target?.focus({preventScroll:true});
   }
 }
 const reports=add(heading,'div','','ac-reports');
 reports.setAttribute('role','navigation');
 reports.setAttribute('aria-label','协作者工作树');
 const disconnected=add(heading,'p','','ac-disconnected');
 disconnected.setAttribute('role','status');
 let offline=false;
 const duty=add(wrap,'div','','ac-residents');
 duty.hidden=true;
 const title=add(duty,'div','','ac-section');
 add(title,'h3','常驻 Agent');
 add(title,'span','独立会话和工作树，不占用对话工作位');
 const residentCards=new Map();
 const chat=add(wrap,'div','','ac-section ac-chat');
 add(chat,'h3','画布助手');
 const capacity=add(chat,'span');
 add(chat,'small','自动使用中推理，发送时手选优先');
 const queue=add(wrap,'div','','ac-queue');
 queue.hidden=true;
 queue.setAttribute('role','group');
 queue.ariaLabel='等待分配的对话，按接手顺序排列';
 const schedule=add(wrap,'div','','ac-schedule');
 const scheduleLabel=add(schedule,'span','正在读取定时设置…');
 const toggle=add(schedule,'button','暂停定时提案');
 toggle.disabled=true;
 let paused,settingVersion=0;
 function showSchedule(value){
   if(typeof value!=='boolean')return;
   paused=value;
   scheduleLabel.textContent=value?'定时提案已暂停 · 对话和已有计划不受影响':'定时提案已开启 · A 至 D 轮流提交，约每 15 分钟一份';
   toggle.textContent=value?'恢复定时提案':'暂停定时提案';
   toggle.disabled=false;
 }
 toggle.onclick=async()=>{
   toggle.disabled=true;
   settingVersion++;
   try{showSchedule((await request('proposals/schedule',{paused:!paused})).paused)}
   catch(e){notice.textContent='更新定时设置失败 · '+e.message}
   finally{settingVersion++;toggle.disabled=false}
 };
 const slots=add(wrap,'div','','ac-slots'),tabs=add(wrap,'div','','ac-tabs');
 wrap.insertBefore(slots,schedule);
 const runs=add(tabs,'button','运行记录'),plans=add(tabs,'button','推进计划');
 const filter=add(tabs,'select');filter.ariaLabel='按 Agent 筛选';
 for(const name of ['','A','B','C','D'])filter.add(new Option(name?'Agent '+name:'全部 Agent',name));
 const notice=add(wrap,'p','','ac-error');notice.setAttribute('role','status');
 const list=add(wrap,'div','','ac-list');
 let state,review=false,items=[],loading=false,key='',limit=40;
 const drafts=new Map(),cards=new Map(),entries=new Map();

 // Inspect by immutable turn ID without disturbing the plan editor or history filter.
 const detail=add(page,'dialog','','ac-run-detail');
 detail.ariaLabel='运行详情';
 const bar=add(detail,'header');
 add(bar,'h2','运行详情');
 const close=add(bar,'button','返回工作位');
 close.onclick=()=>detail.close();
 let inspected;
 detail.onclose=()=>{
   if(detail.open)return;
   inspected?.d.remove();
   inspected=null;
 };
 function inspectRun(id){
   if(!state||offline)return;
   if(page.hidden)indexRuns();
   const row=lookup.get(id);
   if(!row)return;
   // The canvas stays in place while the management page is hidden.
   const parent=page.hidden?document.body:page;
   if(detail.parentNode!==parent)parent.append(detail);
   close.textContent=page.hidden?'返回画布':'返回工作位';
   inspected?.d.remove();
   inspected=entry(row,true);
   detail.append(inspected.d);
   inspected.update(row);
   detail.showModal();
   detail.scrollTop=0;
 }

 function locateFromRun(item,target){
   const scroll=detail.scrollTop;
   const fromCanvas=page.hidden;
   const origin=fromCanvas?null:cards.get(item.agent)?.task;
   detail.close();
   locateTask(target.id,()=>{
     if(page.hidden!==fromCanvas)return;
     if(!origin?.disabled)origin?.focus({preventScroll:true});
     inspectRun(item.id);
     if(!detail.open)return;
     const link=[...detail.querySelectorAll('.ac-run-targets button')].find(el=>el.dataset.node===target.id);
     link?.focus({preventScroll:true});
     detail.scrollTop=scroll;
   });
 }

 function createSlot(name){
   const card=add(slots,'div');card.dataset.agent=name;
   const header=add(card,'div','','ac-slot-head');
   add(header,'strong','Agent '+name);
   const badge=add(header,'b');
   const task=add(card,'button','','ac-current');
   task.setAttribute('aria-haspopup','dialog');
   const target=add(card,'div','','ac-target');
   const progress=add(card,'div','','ac-progress');
   const quiet=add(card,'div','','ac-quiet');
   quiet.title='本页持续观察到的动作、进度、回复和用量未变化。长时间运行工具也可能如此。';
   const approvals=add(card,'button','','ac-approvals');
   approvals.type='button';
   const metrics=add(card,'div','','ac-stats');
   const previous=add(card,'div','','ac-previous');
   const label=add(card,'label','思考深度');
   const select=add(label,'select');
   select.ariaLabel='Agent '+name+' 思考深度';
   for(const [value,title] of Object.entries(strengths)){
     select.add(new Option(value==='auto'?'自动 · 中':title+' · '+value,value));
   }
   const error=add(card,'small','','ac-error');error.setAttribute('role','status');
   select.onchange=async()=>{
     const effort=select.value;
     select.disabled=true;error.textContent='';
     try{
       await request('efforts',{agent:name,effort});
     }catch(e){
       select.value=state.efforts?.[name]??'auto';
       error.textContent='未能保存思考深度。'+e.message;
     }finally{select.disabled=false}
   };
   return {card,badge,task,target,progress,quiet,approvals,metrics,previous,select};
 }

 // A slot can start another run before a question from its previous run
 // is answered. Group by the saved turn's agent, never the current slot job.
 function earlierRequests(){
   const grouped=new Map();
   if(offline||!runLinks?.size)return grouped;
   for(const turn of state.turns){
     const links=runLinks.get(turn.id);
     if(!links||!turn.agent||turn.source==='resident')continue;
     if(!grouped.has(turn.agent))grouped.set(turn.agent,[]);
     const question=turn.status==='saved'&&turn.ask;
     for(const link of links)grouped.get(turn.agent).push({
       key:link.key,kind:question?'待答复':'待核对',at:turn.at,
       task:question&&requestTaskNames(state,turn).join('、'),
       text:question?question.question:turn.held?link.label:turn.message||link.label
     });
   }
   return grouped;
 }

 const previousKeys=new WeakMap();
 function showEarlier(box,rows=[]){
   const key=JSON.stringify(rows);
   if(previousKeys.get(box)===key)return;
   previousKeys.set(box,key);
   const expanded=box.querySelector('details')?.open;
   box.replaceChildren();
   box.hidden=!rows.length;
   if(!rows.length)return;
   let parent=box;
   if(rows.length>1){
     const counts=[...Map.groupBy(rows,r=>r.kind)].map(([kind,group])=>kind+' '+group.length);
     parent=add(box,'details');
     parent.open=!!expanded;
     add(parent,'summary','此前'+counts.join(' · '));
   }
   for(const row of rows.toSorted((a,b)=>b.at-a.at)){
     const button=add(parent,'button');
     button.type='button';
     button.setAttribute('aria-haspopup','dialog');
     add(button,'span',rows.length===1?'此前'+row.kind:row.kind+' · '+time(row.at));
     if(row.task){
       const context=add(button,'small','关联任务 · '+row.task,'ac-ask-context');
       context.title=context.textContent;
     }
     add(button,'span',row.text);
     button.onclick=()=>openRequest(row.key);
   }
 }

 let observations=new Map();
 function showQuiet(next){
   observations=next;
   if(page.hidden)return;
   for(const a of state?.team?.agents??[]){
     const el=cards.get(a.name)?.quiet;
     if(!el)continue;
     const minutes=!offline&&a.status==='running'&&next.get(a.turnId);
     const text=minutes?'本页 '+minutes+' 分钟未见变化':'';
     if(el.textContent!==text)el.textContent=text;
   }
 }

 // Only the server queue establishes pickup order. History is newest-first
 // and may be filtered to a slot that has not taken the turn yet.
 function showQueue(rows){
   queue.hidden=offline||!rows.length;
   const existing=new Map([...queue.children].map(el=>[el.dataset.id,el]));
   rows.forEach(({id,task},i)=>{
     let button=existing.get(id);
     existing.delete(id);
     if(!button){
       button=add(queue,'button');
       button.dataset.id=id;
       button.onclick=()=>inspectRun(id);
       add(button,'b');
       add(button,'span');
     }
     button.firstChild.textContent=i?'第 '+(i+1)+' 位':'下一条';
     button.lastChild.textContent=task||'图片消息';
     button.title='查看运行详情 · '+button.lastChild.textContent;
     if(queue.children[i]!==button)queue.insertBefore(button,queue.children[i]??null);
   });
   for(const button of existing.values())button.remove();
 }
 function updateSlots(){
   updateResidents(state);
   const agents=state.team?.agents??[];
   const earlier=earlierRequests();
   const waiting=agents.filter(a=>a.status==='idle').length;
   const pending=state.team?.queue??[];
   showQueue(pending);
   const queued=pending.length;
   capacity.textContent=offline?'状态未知':waiting+' / '+agents.length+' 待命'+(queued?' · '+queued+' 排队':'');
   for(const a of state.team?.agents||[]){
     if(!cards.has(a.name))cards.set(a.name,createSlot(a.name));
     const {card,badge,task,target,progress,approvals,metrics,previous,select}=cards.get(a.name);
     showEarlier(previous,earlier.get(a.name));
     const run=state.live?.find(t=>t.id===a.turnId);
     card.dataset.status=offline?'offline':a.status;
     badge.textContent=offline?'状态未知':labels[a.status]||a.status;
     task.textContent=a.task||a.activity||(run?'图片消息':'暂无任务');
     task.disabled=offline||!run;
     task.title=task.disabled?task.textContent:'查看本轮运行详情 · '+task.textContent;
     task.setAttribute('aria-label',task.title);
     task.onclick=run?()=>inspectRun(run.id):null;
     const names=(a.targets??[]).map(id=>state.graph.nodes.find(n=>n.id===id)?.title).filter(Boolean);
     target.textContent=target.title=names.join('、');
     target.hidden=offline||!names.length||target.textContent===task.textContent;
     const signals=a.status==='running'&&!offline?[a.activity||run?.activity,a.note]:[];
     progress.textContent=progress.title=[...new Set(signals.filter(t=>t&&t!==task.textContent))].join(' · ');
     const count=run?.approvals?.length;
     approvals.hidden=offline||a.status!=='approving'||!count;
     approvals.textContent=count?'查看授权 · '+count:'';
     approvals.onclick=()=>openApprovals(run);
     metrics.textContent=run?stats(run):'';
     if(!select.disabled)select.value=state.efforts?.[a.name]??'auto';
   }
   showQuiet(observations);
 }

 function threadView(body,row){
   const box=add(body,'section','','ac-thread');
   add(box,'strong','计划讨论');
   for(const turn of row.thread??[]){
     add(box,'small',turn.action==='revise'?'你 · 更新计划':'你');
     if(turn.message)renderText(add(box,'div'),turn.message);
     if(turn.shots)thumbnails(add(box,'div'),savedShots(turn.shots));
     add(box,'small',agentName(row)+(turn.action==='revise'?' · 已更新正文':''));
     renderText(add(box,'div'),turn.reply);
   }
   return box;
 }

 function reviewPlan(body,row){
   const tools=add(body,'div','','ac-edit');
   const toggle=add(tools,'button');
   const counter=add(tools,'small');
   const preview=add(body,'div','','ac-plan');
   const revision=row.revision??0,concern=row.concern;
   if(concern)body.insertBefore(add(body,'p',concern.text,'ac-concern'),tools);
   const saved=drafts.get(row.id);
   const draft=saved?.revision===revision?saved:{text:row.body,editing:false,revision,message:'',images:[],planImages:[]};
   if(saved&&!saved.busy&&saved.revision!==revision&&(saved.dirty||saved.message||saved.images.length||saved.planImages.length)){
     add(body,'p','其他窗口已更新计划。下方显示最新版，之前未提交的草稿可在这里复制。','ac-error');
     const old=add(body,'textarea');
     old.readOnly=true;old.value=[saved.text,saved.message].join('\n\n');
     thumbnails(add(body,'div'),[...saved.planImages,...saved.images]);
   }
   const edit=add(body,'textarea');
   edit.ariaLabel='编辑推进计划';
   const planEditor=discussionEditor(edit,{images:draft.planImages,changed:()=>{
     draft.planImages=planEditor.images;drafts.set(row.id,draft);validate();
   }});
   const box=threadView(body,row);
   const input=add(box,'textarea');
   input.placeholder='提出问题，或写下想调整的地方，可粘贴图片…';
   input.ariaLabel='讨论内容';input.maxLength=4000;input.value=draft.message;
   const editor=discussionEditor(input,{images:draft.images,changed:()=>{
     draft.images=editor.images;drafts.set(row.id,draft);validate();
   }});
   const actions=add(box,'div','','ac-edit');
   const send=add(actions,'button','发送讨论');
   const revise=add(actions,'button','更新计划');
   const hint=add(box,'small');
   hint.setAttribute('role','status');
   input.oninput=()=>{draft.message=input.value;drafts.set(row.id,draft);validate()};
   const bar=add(body,'div','','ac-actions');
   const reject=add(bar,'button','驳回','reject');
   const approve=add(bar,'button',concern?'仍要执行':'批准并执行','approve');
   const error=add(body,'p','','ac-error');error.setAttribute('role','alert');
   edit.value=draft.text;
   function validate(){
     const length=draft.text.length;
     const invalid=!draft.text.trim()||length>8000;
     counter.textContent=length.toLocaleString('zh-CN')+' 字';
     edit.setAttribute('aria-invalid',String(invalid));
     error.textContent=invalid?'请输入 1 至 8000 个字符后再批准。':'';
     const loading=editor.reading||planEditor.reading,typed=editor.filled||editor.reading;
     approve.disabled=invalid||typed||loading||!!concern?.blocked;
     send.disabled=invalid||!typed||loading;
     revise.disabled=invalid||loading||(!typed&&!row.thread?.length);
     hint.textContent='发送讨论只回复问题。更新计划会根据讨论改写上方正文，核对后再批准执行。';
     if(draft.busy){
       for(const el of [toggle,approve,reject,edit,input,send,revise])el.disabled=true;
       hint.textContent=draft.busy==='revise'?'正在更新计划…':'正在处理…';
     }
   }
   function show(){
     planEditor.show(draft.editing);preview.hidden=draft.editing;
     toggle.textContent=draft.editing?'预览计划':'编辑计划';
     if(!draft.editing){
       renderText(preview,draft.text);
       // They go out with the approval, so they stay in sight outside the editor too.
       thumbnails(preview,draft.planImages);
     }
     validate();
   }
   edit.oninput=()=>{
     draft.text=edit.value;draft.dirty=true;
     drafts.set(row.id,draft);
     validate();
   };
   toggle.onclick=()=>{
     draft.editing=!draft.editing;
     drafts.set(row.id,draft);
     show();
     if(draft.editing)edit.focus();
   };
   show();
   async function decide(action){
     const controls=[toggle,approve,reject,edit,input,send,revise];
     draft.busy=action;drafts.set(row.id,draft);validate();
     for(const el of controls)el.disabled=true;
     error.textContent='';
     try{
       await request('proposals',{id:row.id,revision,action,body:draft.text,message:draft.message.trim(),...(action==='reject'?{}:{images:[...draft.planImages,...draft.images]}),...(action==='approve'&&concern?{confirm:concern.key}:{})});
       if(drafts.get(row.id)===draft)drafts.delete(row.id);
       await refresh(true);
       const entry=list.querySelector('details[data-id="'+CSS.escape(row.id)+'"][open]');
       if(entry&&action==='discuss')entry.querySelector('.ac-thread textarea')?.focus();
       if(entry&&action==='revise')entry.querySelector('.ac-plan')?.scrollIntoView({block:'start'});
     }catch(e){
       draft.busy=null;
       for(const el of controls)el.disabled=false;
       validate();error.textContent=e.message;
     }
   }
   send.onclick=()=>decide('discuss');
   revise.onclick=()=>decide('revise');
   approve.onclick=()=>decide('approve');
   reject.onclick=()=>decide('reject');
 }

 function showReply(parent,row){
   if(row.activity)add(parent,'small',row.activity);
   if(row.activities?.length)add(parent,'small',row.activities.join(' · '));
   if(row.error)add(parent,'p',row.error,'ac-error');
   if(row.reply)renderText(add(parent,'div','','ac-reply'),row.reply);
 }

 function planReason(item){
   const reason=item.concern;
   if(!reason||reason.blocked)return ''; // Removed targets already have a badge.
   if(reason.summary)return reason.summary;
   // Older servers supply just the full warning. The graph and plans arrive
   // separately, so only shorten a warning that matches the current target.
   const node=nodes.get(item.nodeId);
   if(!node)return '';
   const change=targetChange(item.target,node);
   if(change?.text===reason.text)return change.summary;
   return reason.text.startsWith('目标「'+node.title+'」的'+progressChange)?progressChange:'';
 }

 function entry(row,preview=false){
   const isPlan=!preview&&review;
   const d=document.createElement(preview?'section':'details');d.dataset.id=row.id;
   const s=add(d,preview?'div':'summary','','ac-run-summary');
   const agent=add(s,'strong');
   const title=add(s,'div','','ac-task');
   const name=preview?null:add(title,'span','','ac-title');
   const metrics=add(title,'span','','ac-stats');
   const at=add(s,'small');
   const badge=add(s,'b');
   let current,last;
   function expand(){
     if(!preview&&!d.open)return;
     const item=current;
     const run=item.turnId&&lookup.get(item.turnId);
     const waiting=isPlan?run:item;
     const requests=waiting?.status==='approving'?waiting.approvals:null;
     const batch=requests&&JSON.stringify(requests.map(a=>a.key));
     const worker=preview&&item.liveRun&&!offline&&state.team?.agents.find(a=>a.turnId===item.id);
     const targets=(worker?.targets||item.nodeIds||[item.nodeId]).map(id=>nodes.get(id)).filter(Boolean);
     const identity=[preview&&offline,worker?.note,preview&&JSON.stringify(targets.map(n=>[n.id,n.title])),batch,JSON.stringify(waiting?.requestLinks),item.status,item.revision,item.concern?.key,item.reply,item.activity,run?.status,run?.reply,run?.activity];
     if(last&&identity.every((value,i)=>last[i]===value))return;
     last=identity;
     d.querySelector('.ac-body')?.remove();
     const body=add(d,'div','','ac-body');
     if(preview&&offline)add(body,'small','连接中断，以下为上次同步的记录。');
     if(worker?.note)add(body,'p',worker.note,'ac-run-note');
     if(preview&&targets.length&&!offline){
       const links=add(body,'div','','ac-run-targets');
       add(links,'small','在画布查看');
       for(const target of targets){
         const button=add(links,'button',target.title+' ↗');
         button.dataset.node=target.id;
         button.onclick=()=>locateFromRun(item,target);
       }
     }else if(targets.length)add(body,'small',targets.map(n=>n.title).join(' · '));
     for(const link of waiting?.requestLinks??[]){
       const button=add(body,'button',link.label,'ac-approvals');
       button.type='button';
       button.setAttribute('aria-haspopup','dialog');
       button.onclick=()=>{if(preview)detail.close();openRequest(link.key)};
     }
     if(requests){
       const button=add(body,'button','查看授权 · '+requests.length,'ac-approvals');
       button.type='button';
       button.onclick=()=>{if(preview)detail.close();openApprovals(waiting)};
     }
     if(isPlan){
       add(body,'small',item.generated?'助手生成的计划':'规则建议');
       if(item.status==='pending')return reviewPlan(body,item);
       renderText(add(body,'div','','ac-plan'),item.body);
       if(item.thread?.length)threadView(body,item);
       if(item.turnId){
         const result=add(body,'div','','ac-result');
         add(result,'strong',run?agentName(run)+' · '+status(run):'等待执行结果');
         if(run){
           add(result,'div',stats(run),'ac-stats');
           showReply(result,run);
         }
       }
     }else{
       renderText(add(body,'div','','ac-message'),item.message||'图片消息');
       showReply(body,item);
     }
   }
   d.ontoggle=expand;
   function update(item){
     current=item;
     d.dataset.status=item.status;
     agent.textContent=agentName(item);
     if(name)name.textContent=item.status==='question'?item.ask.question:item.title||item.message?.trim().split('\n',1)[0].replace(/^#{1,6}\s+/,'')||'图片消息';
     at.textContent=time(item.at);badge.textContent=item.concern?(item.concern.blocked?'目标已移除':'旧计划'):status(item);
     badge.title=item.concern?.text??'';
     d.classList.toggle('stale',!!item.concern);
     const meta=item.thread?.length?item.thread.length+' 轮讨论':stats(item);
     const position=item.status==='queued'?state.team?.queue?.findIndex(t=>t.id===item.id):-1;
     const place=position>=0?'排队第 '+(position+1)+' 位 · 工作位空出后自动接手':'';
     metrics.textContent=[place,planReason(item),item.checkNote,meta].filter(Boolean).join(' · ');
     expand();
   }
   return {d,update,metrics};
 }

 // Plans that still fit come first. Those whose goal moved on are kept for reference.
 // Keep requests and live work above history even if newer saved turns
 // would otherwise push a long job beyond the first page.
 const rank=row=>review?(row.status!=='pending'?0:row.concern?1:2):
   row.status==='approving'?3:row.liveRun?2:row.requestLinks?1:0;
 let nodes,lookup,runLinks;
 function historyRow(turn){
   if(!runLinks)return turn;
   const links=runLinks.get(turn.id);
   if(!links){
     if(!turn.held?.length)return turn;
     // The original partial-save error asks for action even after resolution.
     return {...turn,checkNote:'修改已核对',error:null};
   }
   if(offline)return {...turn,status:'offline'};
   if(turn.ask&&turn.status==='saved')return {...turn,status:'question',requestLinks:links};
   const checkNote=turn.held?.length?status(turn)+' · 剩余 '+links.length+' 组':'未合入';
   return {...turn,status:'check',checkNote,requestLinks:links};
 }
 function indexRuns(){
   nodes=new Map(state.graph.nodes.map(n=>[n.id,n]));
   const active=(state.live??[]).map(t=>({...t,liveRun:true,status:offline?'offline':t.queued?'queued':t.approvals?.length?'approving':t.ready?'saving':'running'}));
   const history=state.turns.filter(t=>t.source!=='resident'&&(t.agent||t.mode==='plan'||
     (t.source??'canvas')==='canvas'&&runLinks?.has(t.id))).map(historyRow);
   lookup=new Map([...history,...active].map(t=>[t.id,t]));
   if(detail.open){
     const current=lookup.get(inspected.d.dataset.id);
     if(current)inspected.update(current);
     else detail.close();
   }
 }
 function draw(){
   if(!state||page.hidden&&!detail.open)return;
   indexRuns();
   if(page.hidden)return;
   runs.setAttribute('aria-pressed',!review);plans.setAttribute('aria-pressed',review);
   const rows=(review?items:[...lookup.values()]).filter(t=>!filter.value||t.agent===filter.value)
     .sort((a,b)=>rank(b)-rank(a)||b.at-a.at);
   let note=list.querySelector('.ac-note');
   const pending=review?rows.filter(row=>row.status==='pending'):[];
   const stale=pending.filter(row=>row.concern).length;
   const counts=stale?(filter.value?'当前筛选下，':'')+'待审核 '+(pending.length-stale)+' 份，另有 '+stale+' 份旧计划无需答复。':'';
   const reading=review&&!key;
   const info=review&&!reading?counts+'已讨论的计划会保留，未讨论的只保留每位 Agent 的最新一份，批准后才会排队执行。':'';
   const empty=reading?(notice.textContent?'':'正在读取推进计划…'):rows.length?'':review?'暂无推进计划':'暂无运行记录';
   if(!info&&!empty)note?.remove();
   else{
     if(!note){note=add(list,'p','','ac-note');list.prepend(note)}
     note.textContent=[info,empty].filter(Boolean).join(' ');
   }
   // Keep the editor, selection and scroll position mounted while workers send updates.
   const visible=rows.slice(0,limit);
   const ids=new Set(visible.map(t=>t.id));
   for(const [id,item] of entries)if(!ids.has(id)){
     item.d.remove();entries.delete(id);
   }
   let next=list.querySelector('details');
   for(const row of visible){
     if(!entries.has(row.id))entries.set(row.id,entry(row));
     const item=entries.get(row.id);
     if(item.d!==next){
       if(item.d.parentNode===list&&list.moveBefore)list.moveBefore(item.d,next);
       else list.insertBefore(item.d,next);
     }
     item.update(row);
     next=item.d.nextElementSibling;
   }
   list.querySelector('.ac-more')?.remove();
   if(rows.length>limit)add(list,'button','加载更多','ac-more').onclick=()=>{limit+=40;draw()};
 }

 async function refresh(force=false){
   if(page.hidden)return;
   if(loading){if(!force)return;await loading.catch(()=>{})}
   const observed=settingVersion;
   loading=request('proposals');
   try{
     const {proposals,paused:setting}=await loading;
     // On a cold visit the empty list may have clamped the initial scroll.
     // Finish that jump once, only while the reader has stayed in place.
     const align=planLanding&&!page.hidden&&review;
     planLanding=false;
     if(observed===settingVersion&&observed%2===0)showSchedule(setting);
     const next=JSON.stringify(proposals);
     if(next!==key){
       key=next;items=proposals;
       const pending=new Set(items.filter(p=>p.status==='pending').map(p=>p.id));
       for(const id of drafts.keys())if(!pending.has(id))drafts.delete(id);
       const ready=items.filter(p=>p.status==='pending'&&!p.concern).length;
       plans.textContent='推进计划'+(ready?' · '+ready:'');
       if(review)draw();
     }
     notice.textContent='';
     if(align)tabs.scrollIntoView({block:'start'});
   }catch(e){
     planLanding=false;
     notice.textContent='计划读取失败 · '+e.message;
     if(review&&!key)draw();
   }
   finally{loading=false}
 }
 let destination,planLanding=false;
 // Layout can change scrollTop while the header is measured. Cancel on
 // actual input, including tapping another control or keyboard scrolling.
 for(const event of ['wheel','pointerdown','touchstart','keydown']){
   page.addEventListener(event,()=>{planLanding=false},{capture:true,passive:true});
 }
 function update(next,links,requests){
   if(requests)pending=requests;
   state=next;
   if(links)runLinks=links;
   if(page.hidden)return draw();
   showAttention();updateSlots();draw();
   if(destination){
     const target=destination;
     destination=null;
     if(target.hidden)page.scrollTop=0;
     else target.scrollIntoView({block:'start'});
     if(target===tabs){
       plans.focus({preventScroll:true});
       planLanding=!key;
     }
   }
 }
 // State polling skips unchanged revisions during long tool calls.
 setInterval(()=>{
   if(page.hidden&&!detail.open||offline)return;
   for(const row of state?.live??[]){
     if(row.ready||!row.startedAt)continue;
     const text=stats({...row,elapsedMs:Math.max(0,Date.now()-row.startedAt)});
     const card=cards.get(row.agent),item=entries.get(row.id);
     if(card)card.metrics.textContent=text;
     if(item)item.metrics.textContent=text;
     if(detail.open&&inspected.d.dataset.id===row.id)inspected.metrics.textContent=text;
   }
 },1000);
 function route(){
   if(detail.open)detail.close();
   planLanding=false;
   destination={'#agents/plans':tabs,'#agents/chat':chat,'#agents/resident':duty}[location.hash];
   if(destination){
     if(destination!==duty){
       review=destination===tabs;
       filter.value='';limit=40;
     }
     // Consume the shortcut so it also works again from inside the agent center.
     history.replaceState(history.state,'','#agents');
   }
   page.hidden=location.hash!=='#agents';
   document.body.classList.toggle('managing',!page.hidden);
   document.querySelector('main').inert=!page.hidden;
   if(!page.hidden){if(state)update(state);refresh()}
 }
 runs.onclick=plans.onclick=e=>{planLanding=false;review=e.currentTarget===plans;limit=40;draw();refresh()};
 filter.onchange=()=>{planLanding=false;limit=40;draw()};
 const top=document.querySelector('.top');
 new ResizeObserver(()=>page.style.setProperty('--ac-top',top.offsetHeight+'px')).observe(top);
 window.addEventListener('hashchange',route);route();setInterval(refresh,6000);
 function updateResidents(next){
   state=next;
   if(page.hidden)return;
   const residents=state.residents??[];
   duty.hidden=!residents.length;
   for(const [id,view] of residentCards)if(!residents.some(d=>d.id===id)){
     view.card.remove();residentCards.delete(id);
   }
   for(const r of residents){
     if(!residentCards.has(r.id))residentCards.set(r.id,residentCard(duty,request,reload));
     const pendingTitle=r.pendingTarget&&state.graph.nodes.find(n=>n.id===r.pendingTarget)?.title;
     residentCards.get(r.id).update({...r,pendingTitle},offline);
   }
 }
 function connection(lost,message){
   offline=lost;
   disconnected.textContent=offline?message+'，以下为上次同步的记录。':'';
   slots.inert=schedule.inert=offline;
   if(!page.hidden&&state){showAttention();updateSlots()}
   draw();
 }
 return {update,updateResidents,connection,showQuiet,inspectRun};
}
