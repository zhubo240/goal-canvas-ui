import {progressLog,latestFindings} from './canvas.js';
import {pendingGroups} from './pending.js';
import {dueSoon} from './due.js';
import {actorName,actorNames,reporterName,waitExcerpt,undoneTurns} from './actors.js';
import {authorName,pendingAsks,decisionHints,talkState} from './talks.js';
// Everything that waits for the user, in one place. The canvas stays the source of
// truth: this list only reads the shared state and uses the existing actions.
const statuses={todo:'待处理',doing:'进行中',blocked:'受阻',waiting:'等待中',review:'待确认完成',done:'已完成',dropped:'已放弃'};
const day=24*60*60*1000;
const dismissedKey='canvas.inboxDismissed',notifyKey='canvas.notify';

function add(parent,tag,text='',cls=''){
  const el=document.createElement(tag);
  el.className=cls;el.textContent=text;parent.append(el);
  return el;
}

const when=at=>at<=Date.now()?'即将':new Date(at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});

// Keep the action order identical to the sections in the inbox.
export function actionSummary({approvals,questions,talks,held,conflicts}){
  const edits=held.length+conflicts.length;
  return [approvals.length&&'待你授权 '+approvals.length,questions.length&&'待你答复 '+questions.length,
    talks.length&&'待你决定 '+talks.length,edits&&'待核对修改 '+edits].filter(Boolean).join(' · ');
}

// Resolve by turn ID. A reused work slot may already be on a different task.
function taskIds(state,turn){
  const job=state.team?.agents.find(a=>a.turnId===turn.id);
  return job?.targets??turn.nodeIds??[];
}
function taskNodes(state,turn){
  return taskIds(state,turn).map(id=>state.graph.nodes.find(n=>n.id===id)).filter(Boolean);
}

export function decisionInfo(card){
  const asks=pendingAsks(card);
  const names=[...new Set(asks.map(p=>authorName(p.author)))];
  const who=names.length>2?names.slice(0,2).join('、')+' 等':names.join('、');
  const count=asks.length>1?' · '+asks.length+' 个问题':'';
  const draft=card.replyDraft;
  const added=draft?asks.filter(p=>card.posts.indexOf(p)>=draft.seen):[];
  const authors=[...new Set(added.map(p=>authorName(p.author)))];
  const tag=draft?' · '+draft.note:'';
  const newer=added.length?' · '+authors.join('、')+' 新增 '+added.length+' 问':'';
  const source=added.length?draft.note+' · '+(authors.length>1?authors[0]+' 等':authors[0])+' 新增 '+added.length+' 问':who+count+tag;
  const firstAddedKey=added.length?'ask-'+card.id+'-'+card.posts.indexOf(added[0]):'';
  return {who,source,firstAddedKey,label:card.title+' · '+names.join('、')+count+tag+newer,added};
}

function requestTargets(state,turn){
  const tasks=taskNodes(state,turn).map(node=>node.title);
  const missing=taskIds(state,turn).length-tasks.length;
  const removed=missing?missing+' 项已不在画布上':'';
  return {tasks,removed};
}

export function requestTaskNames(state,turn){
  const {tasks,removed}=requestTargets(state,turn);
  return removed?[...tasks,removed]:tasks;
}

export function questionInfo(state,turn){
  const agent=turn.agent?'助手 '+turn.agent:'助手';
  const tasks=requestTaskNames(state,turn);
  const question=turn.ask.question.trim().replace(/\s+/g,' ');
  return {agent,tasks,question,label:[agent,...tasks,question].join(' · ')};
}

const approvalKinds=new Map([['command','执行命令'],['file','修改文件'],['mcp','工具确认'],['permissions','本轮权限']]);
export function approvalInfo(state,a){
  const agent=a.turn.agent?'助手 '+a.turn.agent:'助手';
  const kind=approvalKinds.get(a.kind)||'操作确认';
  const scope=a.kind==='permissions'?'仅限本轮':'仅限这次';
  const {tasks,removed}=requestTargets(state,a.turn);
  // System notifications may appear on a locked screen. Keep commands, paths,
  // prompts, task names and permission details inside the canvas.
  return {agent,kind,scope,tasks,removed,notification:agent+' 等待授权 · '+kind+'（'+scope+'）'};
}

// A fresh wait can merit a look, but never creates an actionable request.
export function waitingReports(reports){
  return (reports??[]).filter(r=>r.fresh&&!r.expired&&r.phase==='waiting'&&reporterName(r.actor));
}

// Waits describe the collaborators. Only explicit requests belong in the badge.
export function waitReportHint(waits){
  if(!waits.length)return '';
  const lines=waits.slice(0,3).map(r=>[reporterName(r.actor),waitExcerpt(r.title,48)].filter(Boolean).join(' · '));
  if(waits.length>3)lines.push('另有 '+(waits.length-3)+' 位等待');
  return ['协作者等待 '+waits.length+'，仅为进展报告，不计入待办',...lines].join('\n');
}

function progressAuthor(turn){
  if(turn.source==='resident')return '常驻 A';
  return actorName(turn)??(turn.agent?'助手 '+turn.agent:'画布助手');
}

// Pure selection, shared by the page and the tests.
export function pendingItems(state,dismissed=new Set(),now=Date.now()){
  const {turns,live=[],graph}=state;
  const answered=new Set([...turns.filter(t=>t.status==='saved'),...live].map(t=>t.answerTo).filter(Boolean));
  const approvals=live.flatMap(t=>(t.approvals??[]).map(a=>({...a,turn:t})));
  const hidden=new Map();
  function visible(t){
    if(!dismissed.has(t.id))return true;
    hidden.set(t.id,t);
    return false;
  }
  const questions=turns.filter(t=>t.ask&&t.status==='saved'&&!answered.has(t.id)&&visible(t));
  const held=pendingGroups(turns),holds=state.reviewHolds??{};
  const lost=turns.filter(t=>!t.held&&t.status==='conflict'&&now-t.at<day&&visible(t));
  const ignored=[...dismissed].reverse().map(id=>hidden.get(id)).filter(Boolean);
  // Only the user's own words can be edited and sent again. A missed sync from outside has nothing to act on.
  const conflicts=lost.filter(t=>(t.source??'canvas')==='canvas'),skipped=lost.filter(t=>!conflicts.includes(t));
  const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  // Why the 24-hour clock is paused, by goal. A pause also covers everything above it.
  const paused=new Map();
  const pause=(id,why)=>{
    for(let n=nodes.get(id),name=n?.title;n&&!paused.has(n.id);n=nodes.get(n.parentId))paused.set(n.id,why(n.id===id?'':'下级「'+name+'」'));
  };
  for(const id of Object.keys(holds))pause(id,who=>who+'核对后保留');
  for(const {turn,index} of held){
    for(const i of turn.held[index].indexes){
      const op=turn.proposed[i];
      for(const id of [op.nodeId,op.from,op.to,op.parentId,op.type==='upsert'?op.id:null]){
        pause(id,who=>who+'有未写入的修改待核对');
      }
    }
  }
  // Use the scheduler's full list, including declared targets; older servers
  // expose only chat focus, resident target and previewed changes.
  const busy=state.overview?.busy??[...live.map(t=>t.focus),...(state.residents??[]).map(r=>r.current?.target),
    ...(state.previews??[]).flatMap(p=>p.ids??[])];
  for(const id of busy)pause(id,who=>'助手正在处理'+(who||'这个目标'));
  // Completed by the stand-in in the last day. Listed for a second look, never counted as waiting.
  const undone=undoneTurns(turns);
  const verified=turns.filter(t=>t.verdict==='pass'&&now-t.at<day&&!undone.has(t.id)&&
    nodes.get(t.nodeIds[0])?.status==='done').reverse();
  // Use saved order rather than start time. A failed preview or withdrawn
  // result must not become the basis of a completion decision.
  const latest=new Map(),changed=new Map();
  for(const turn of turns){
    if(!['saved','partial'].includes(turn.status)||undone.has(turn.id))continue;
    for(const op of turn.changes??[]){
      if(op.type==='link'||op.type==='unlink'){
        changed.set(op.from,turn.id);changed.set(op.to,turn.id);
        continue;
      }
      const id=op.type==='upsert'?op.id:op.type==='record'?op.nodeId:null;
      if(nodes.get(id)?.status!=='review')continue;
      changed.set(id,turn.id);
      if(op.type==='upsert'&&(op.progress?.trim()||op.evidence?.trim())){
        latest.set(id,{turnId:turn.id,at:turn.at,author:progressAuthor(turn),
          text:op.progress||op.evidence,evidence:op.progress&&op.evidence!==op.progress?op.evidence:undefined,detail:op.detail});
      }
    }
  }
  const reviews=graph.nodes.filter(n=>n.status==='review').map(n=>{
    const path=[];
    for(let p=nodes.get(n.parentId);p;p=nodes.get(p.parentId))path.unshift(p);
    const progress=latest.get(n.id);
    // A result on a child also restarts the parent's review window. Use the
    // saved deadline, not a transient pause while an assistant is reading.
    const reviewKey=JSON.stringify([n.id,n.title,n.parentId,n.note,n.inferred,path.map(p=>[p.id,p.title]),holds[n.id],changed.get(n.id),progress?.turnId,state.reviewDeadlines?.[n.id]]);
    return {node:n,progress,reviewKey,topic:path[0]??n,path:path.map(p=>p.title),hold:holds[n.id],paused:paused.get(n.id),due:paused.has(n.id)?undefined:state.reviewDeadlines?.[n.id]};
  });
  // Keep the home screen, inbox and assistant on the same schedule. Only
  // identical server deadlines form a batch, even if the UI rounds to minutes.
  const timed=reviews.filter(r=>r.due).sort((a,b)=>a.due-b.due);
  const schedule={timed,held:reviews.filter(r=>r.hold),paused:reviews.filter(r=>!r.due&&!r.hold),
    earliest:timed.filter(r=>r.due===timed[0].due)};
  const talks=(state.board??[]).filter(c=>c.kind==='talk'&&talkState(c)==='user');
  return {approvals,questions,conflicts,skipped,ignored,held,reviews,schedule,verified,talks,due:dueSoon(graph.nodes,now),urgent:talks.length+held.length+approvals.length+questions.length+conflicts.length};
}

const heldKey=(turn,index)=>'held-'+turn.id+'-'+index;
// Keep each unresolved group tied to its original index even after siblings
// are accepted, kept or restored by a different window.
function heldDetails(turn,index,graph){
  const ops=turn.held[index].indexes.map(i=>turn.proposed[i]);
  const name=id=>graph.nodes.find(n=>n.id===id)?.title||ops.find(o=>o.id===id)?.title||id;
  const target=ops[0].nodeId??ops[0].from??ops[0].id;
  return {ops,name,target,title:target?name(target):'画布规则'};
}
// A held group can be compared and merged. A legacy conflict can only be
// edited again. Never infer how much was saved from the number of groups.
export function editInfo(state,turn,index){
  const source=progressAuthor(turn);
  if(index===undefined){
    const task=requestTaskNames(state,turn).join('、');
    return {key:turn.id,source,subject:turn.message||'图片消息',task,
      result:'未合入',reason:turn.error||'与已保存的内容冲突，画布未改动。'};
  }
  const {title,ops}=heldDetails(turn,index,state.graph);
  const saved=turn.changes?.length;
  const result='本组未写入 '+ops.length+' 项'+(saved?' · 本轮已保存 '+saved+' 项':'');
  const error=turn.held[index].error||'画布内容已变化';
  const text=error.split('。已保留最新保存的内容')[0].replace(/^画布更新冲突：/,'').replace(/[。]+$/,'');
  const prefix='「'+title+'」的';
  const reason=text.startsWith(prefix)?text.slice(prefix.length):text;
  return {key:heldKey(turn,index),source,subject:title+' · 第 '+(index+1)+' 组',result,reason};
}

// Use the inbox keys, including the original index for a partially resolved edit.
// Keep command text and permission details inside the approval dialog.
export function requestGroups(state,{approvals,questions,talks,held,conflicts}){
  const hints=decisionHints(talks);
  const row=(key,turn,subject)=>({key,source:progressAuthor(turn),subject});
  return [
    {label:'待你授权',rows:approvals.map(a=>{
      const {kind,scope,tasks,removed}=approvalInfo(state,a);
      const batch=a.turn.approvals;
      const number=batch.length>1?'第 '+(batch.findIndex(item=>item.key===a.key)+1)+' 项':'';
      const round=a.kind==='permissions';
      const subject=[kind,!round&&scope,number].filter(Boolean).join(' · ');
      return {...row(a.key,a.turn,subject),round,task:[...tasks,removed].filter(Boolean).join('、')};
    })},
    {label:'待你答复',rows:questions.map(t=>({...row(t.id,t,t.ask.question),task:requestTaskNames(state,t).join('、')}))},
    // Count discussions once, but let the user land on an individual post.
    {label:'待你决定',count:talks.length,rows:talks.flatMap(card=>{
      const asks=pendingAsks(card);
      const {source,added}=decisionInfo(card);
      return asks.map(ask=>{
        const task=ask.task&&state.graph.nodes.find(n=>n.id===ask.task);
        const context={subject:card.title,askedAt:ask.at,
          task:ask.task&&(task?.title??'已不在画布上')};
        const postKey='ask-'+card.id+'-'+card.posts.indexOf(ask);
        // Preserve the discussion-level inbox target for a lone original request.
        if(asks.length===1&&!added.length){
          if(hints.get(ask))context.subject=hints.get(ask)+' · '+card.title;
          const row={...context,key:card.id,source};
          return ask===card.posts[0]?row:{...row,postKey,question:ask.text.slice(0,400)};
        }
        return {...context,key:postKey,
          source:authorName(ask.author),question:ask.text.slice(0,400),
          added:added.includes(ask),note:card.replyDraft?.note};
      });
    })},
    {label:'待核对修改',rows:[
      ...held.map(({turn,index})=>editInfo(state,turn,index)),
      ...conflicts.map(t=>editInfo(state,t))
    ]}
  ].filter(group=>group.rows.length);
}

export function runRequests(items,graph){
  const requests=new Map();
  for(const t of items.questions)requests.set(t.id,[{key:t.id,label:'去回答'}]);
  for(const t of items.conflicts)requests.set(t.id,[{key:t.id,label:'核对冲突'}]);
  for(const {turn,index} of items.held){
    const {title}=heldDetails(turn,index,graph);
    if(!requests.has(turn.id))requests.set(turn.id,[]);
    requests.get(turn.id).push({key:heldKey(turn,index),label:'核对第 '+(index+1)+' 组 · '+title});
  }
  return requests;
}

// Notifications can appear on a locked screen. Keep raw input, discussion
// titles, file paths and proposed changes inside the canvas.
export function notificationChanges(state,items,previous){
  const keys=new Set(),running=new Map(state.live.map(t=>[t.id,t.agent]));
  const fresh=[],pending=new Set();
  function add(key,kind,body,turnId,events=[key]){
    if(turnId)pending.add(turnId);
    if(previous&&events.some(event=>!previous.keys.has(event)))fresh.push({key,kind,body});
    for(const event of events)keys.add(event);
  }
  for(const a of items.approvals)add(a.key,'授权',approvalInfo(state,a).notification,a.turn.id);
  for(const t of items.questions)add(t.id,'答复',(t.agent?'助手 '+t.agent:'助手')+' 有问题等你答复',t.id);
  for(const card of items.talks){
    // Several asks still represent one decision. A withdrawal is not a new ask.
    const asks=pendingAsks(card);
    const names=[...new Set(asks.map(p=>authorName(p.author)))];
    add(card.id,'决定',names.join('、')+' 在讨论中等你决定',null,
      asks.map(p=>'ask-'+card.id+'-'+card.posts.indexOf(p)));
  }
  for(const {turn,index} of items.held)add(heldKey(turn,index),'核对','有修改需要核对',turn.id);
  for(const t of items.conflicts)add(t.id,'核对','有修改未能合入，请核对',t.id);
  const snapshot={keys,running};
  if(!previous)return {snapshot};
  if(fresh.length){
    const counts=[...Map.groupBy(fresh,r=>r.kind)].map(([kind,rows])=>kind+' '+rows.length);
    const message=fresh.length===1?fresh[0].body:'有 '+fresh.length+' 项待办更新 · '+counts.join(' · ');
    const total=items.urgent>fresh.length?' · 共 '+items.urgent+' 项待处理':'';
    return {snapshot,notice:{body:message+total,ids:fresh.map(r=>r.key)}};
  }
  const ended=[...previous.running].filter(([id])=>!running.has(id)&&!pending.has(id));
  if(!ended.length)return {snapshot};
  const agent=ended[0][1];
  const body=ended.length>1?ended.length+' 轮对话已结束':(agent?'助手 '+agent+' · ':'')+'本轮已结束';
  return {snapshot,notice:{body,ids:[]}};
}

export function createInbox({renderText,draftFor,lendReply,request,refresh,browse,visitDecision,answer,write,discuss,edit,onItems,onPlans}){
  const toggle=document.querySelector('#inbox-toggle'),dialog=document.querySelector('#inbox');
  const title=document.title;
  let state,items,signature='',plans,stale=0,known=null;
  const selected=new Set(),recheck=new Set();
  function readDismissed(){
    const raw=localStorage.getItem(dismissedKey);
    let ids;
    try{ids=JSON.parse(raw)}catch{return new Set()}
    return new Set(Array.isArray(ids)?ids.filter(id=>typeof id==='string').slice(-300):[]);
  }
  let dismissed=new Set();
  try{dismissed=readDismissed()}catch{}
  toggle.hidden=false;
  dialog.innerHTML=`<header><h2 id="inbox-title" tabindex="-1" autofocus>收件箱</h2>
    <button type="button" class="inbox-jump urgent" aria-live="polite" hidden></button>
    <button type="button" class="inbox-resume" title="回到刚才阅读的位置" hidden>继续阅读</button>
    <label class="inbox-notify"><input type="checkbox">系统通知</label>
    <button type="button" class="square" aria-label="关闭">×</button></header>
    <p class="inbox-offline" role="status" hidden></p>
    <p class="turn-error" role="alert" hidden></p><p class="inbox-receipt" role="status" hidden></p><div class="inbox-list"></div>
    <section class="inbox-reply" aria-label="回答" hidden><div><strong></strong><small></small><button type="button">收起</button></div><p class="turn-error" role="alert" hidden></p></section>
    <footer hidden><label><input type="checkbox">全选</label><span></span><button type="button" class="confirm"></button></footer>`;
  const list=dialog.querySelector('.inbox-list'),error=dialog.querySelector('.turn-error'),footer=dialog.querySelector('footer');
  const all=footer.querySelector('input'),count=footer.querySelector('span'),confirm=footer.querySelector('button');
  const notify=dialog.querySelector('.inbox-notify input');
  const receipt=dialog.querySelector('.inbox-receipt');
  const notice=dialog.querySelector('.inbox-offline');
  let reportReturn,reportQuestion,opener;
  // Only a normal dismissal returns to the report. Explicit navigation has
  // its own destination and must not reopen a popover over the canvas.
  const close=()=>{reportReturn=null;stopReply();dialog.close()};
  // Answer a discussion without leaving the inbox. The panel sits outside the
  // list, which is rebuilt on every change and would interrupt the typing.
  const panel=dialog.querySelector('.inbox-reply'),panelError=panel.querySelector('.turn-error');
  let replying=null;
  function stopReply(){
    if(!replying)return;
    const {release}=replying;
    replying=null;
    release();
    panel.hidden=true;
  }
  function replyFail(text=''){panelError.textContent=text;panelError.hidden=!text}
  function replyReceipt(text){
    stopReply();
    receipt.textContent=text;
    receipt.hidden=false;
    receipt.tabIndex=-1;
    receipt.focus();
  }
  function answerHere(card){
    stopReply();
    replyFail();
    const current={id:card.id,title:card.title,sending:false};
    const lent=lendReply?.(card.id,panel,{
      review(key){
        const row=markedRow({key});
        if(row)row.scrollIntoView({block:'start'});
        replyFail('刚有新问题，已显示在上方。看过后再发送，会一起答复。');
      },
      sending(){current.sending=true;replyFail()},
      sent(){if(replying===current)replyReceipt('已回答「'+card.title+'」。')},
      failed(text){
        current.sending=false;
        if(replying!==current)return;
        replyFail(text);
        checkReply();
      }
    });
    if(!lent)return false;
    Object.assign(current,lent);
    replying=current;
    receipt.hidden=true;
    panel.hidden=false;
    checkReply();
    list.querySelector('[data-request="'+CSS.escape(card.id)+'"]')?.scrollIntoView({block:'nearest'});
    current.input.focus({preventScroll:true});
    return true;
  }
  // Someone else may answer or withdraw it meanwhile. The text stays on the board.
  function checkReply(){
    if(!replying||replying.sending)return;
    const card=items.talks.find(c=>c.id===replying.id);
    if(!card){
      const kept=!!replying.input.value.trim();
      return replyReceipt('「'+replying.title+'」已不再等你回答。'+(kept?'写好的文字留在白板那条讨论里。':''));
    }
    const total=pendingAsks(card).length;
    panel.querySelector('strong').textContent='回答：'+card.title;
    panel.querySelector('small').textContent=total>1?'会同时答复 '+total+' 个问题':'';
  }
  panel.querySelector('button').onclick=()=>{
    const {id}=replying;
    stopReply();
    const row=list.querySelector('[data-request="'+CSS.escape(id)+'"]');
    if(row)showRequest(row);
  };
  // Other pages hide the canvas and the Agent center also makes it inert.
  // Wait until their route handlers have released it before focusing or locating.
  function onCanvas(action){
    close();
    if(!document.body.matches('.tracking,.boarding,.managing,.replaying'))return action();
    window.addEventListener('hashchange',()=>{
      if(location.hash==='#board')action();
    },{once:true});
    location.hash='board';
  }
  dialog.querySelector('header .square').onclick=()=>dialog.close();
  dialog.onclick=e=>{if(e.target===dialog)dialog.close()};
  function fail(text=''){error.textContent=text;error.hidden=!text}
  let allByTime=false,timedByTime,batch=null,disconnected=false;
  let reviewScope='all',reviewSource='',reviewTopic='',reviewQuery='';
  const heading=dialog.querySelector('#inbox-title'),jump=dialog.querySelector('.inbox-jump');
  const resumeReading=dialog.querySelector('.inbox-resume');
  let bookmark=null,showAllRequests=false;
  // A new approval changes the height above the reader. Remember a visible row,
  // not its old distance from the beginning of the scroll container.
  function readingPosition(){
    if(!list.scrollTop||batch)return null;
    const bounds=list.getBoundingClientRect(),line=bounds.top+Math.min(80,bounds.height/2);
    for(const row of list.querySelectorAll('[data-reading]')){
      const rect=row.getBoundingClientRect();
      if(rect.top>=bounds.bottom)break;
      if(rect.bottom>line)return {key:row.dataset.reading,offset:rect.top-bounds.top};
    }
    return null;
  }
  const markedRow=mark=>list.querySelector('[data-reading="'+CSS.escape(mark.key)+'"]');
  function restoreReading(mark){
    if(!mark)return;
    const row=markedRow(mark);
    if(!row?.getClientRects().length)return;
    list.scrollTop+=row.getBoundingClientRect().top-list.getBoundingClientRect().top-mark.offset;
    return row;
  }
  function updateJump(){
    if(bookmark&&!markedRow(bookmark)?.getClientRects().length)bookmark=null;
    const above=dialog.open&&!batch&&!disconnected&&items?.urgent&&list.scrollTop>40;
    const action=above?actionSummary(items):'';
    const label=above?(action.includes(' · ')?'待处理 '+items.urgent:action)+' ↑':'';
    if(jump.textContent!==label)jump.textContent=label;
    jump.title=action;
    jump.hidden=!label;
    resumeReading.hidden=!bookmark;
    heading.hidden=!!label||!!bookmark;
  }
  list.addEventListener('scroll',updateJump);
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    stopReply();
    bookmark=null;
    updateJump();
    const resume=reportReturn;
    reportReturn=null;
    resume?.();
  });
  jump.onclick=()=>{
    // Keep the first interruption point even when reading a long request.
    bookmark??=readingPosition();
    list.scrollTop=0;
    updateJump();
    const start=list.querySelector('.inbox-index,[data-request]');
    if(start){
      start.tabIndex=-1;
      start.focus({preventScroll:true});
    }
  };
  resumeReading.onclick=()=>{
    if(!bookmark)return;
    const row=restoreReading(bookmark);
    bookmark=null;
    updateJump();
    // Focus the original card, never one of its answer or approval controls.
    if(row){
      row.tabIndex=-1;
      row.focus({preventScroll:true});
    }
  };
  const folds=new Map();
  toggle.onclick=()=>open();
  function openQuestion(key,resume){
    open(null,false);
    reportReturn=resume;
    reportQuestion=key;
    const question=markedRow({key});
    if(question&&!disconnected)return showRequest(question);
    missingQuestion();
  }
  function missingQuestion(){
    receipt.textContent=disconnected?'连接中断，暂时无法核对原问题。':'原问题已不再待答。';
    receipt.hidden=false;
    receipt.tabIndex=-1;
    receipt.focus();
  }
  function openSource(name,resume,scope='all'){
    const previous={scope:reviewScope,source:reviewSource,topic:reviewTopic,query:reviewQuery,timedByTime};
    openReviewGroup(scope,name);
    reportReturn=()=>{
      reviewScope=previous.scope;
      reviewSource=previous.source;
      reviewTopic=previous.topic;
      reviewQuery=previous.query;
      timedByTime=previous.timedByTime;
      resume();
    };
  }
  function openReviewGroup(scope='all',source=''){
    reviewScope=scope;
    reviewSource=source;
    reviewTopic='';reviewQuery='';
    if(scope==='timed')timedByTime=true;
    const history=list.querySelector('.inbox-verified');
    if(history)history.open=false;
    open();
    const group=list.querySelector('.review-order');
    if(group)showRequest(group);
    updateJump();
  }
  document.querySelector('.ov-due')?.addEventListener('click',()=>openReviewGroup('timed'));
  document.querySelector('.ov-paused')?.addEventListener('click',()=>openReviewGroup('paused'));
  document.querySelector('.ov-holds')?.addEventListener('click',()=>openReviewGroup('held'));
  document.querySelector('.ov-reviews')?.addEventListener('click',()=>openReviewGroup());
  // Freeze both turn and request identities. A reused slot or a later request
  // on the same turn must never take the place of the one the user opened.
  function openBatch(...runs){
    const keys=new Map(runs.map(run=>[run.id,new Set(run.approvals.map(a=>a.key))]));
    open({keys,agent:runs.length===1?runs[0].agent:null});
  }
  function openApprovals(turnIds){
    const ids=new Set(turnIds);
    openBatch(...state.live.filter(t=>ids.has(t.id)&&t.approvals?.length));
  }
  function open(scope=null,focusSingle=true){
    reportReturn=null;reportQuestion=null;batch=scope;bookmark=null;showAllRequests=false;
    heading.textContent=!batch?'收件箱':batch.agent?'助手 '+batch.agent+' · 待授权':'任务授权';
    stopReply();
    fail();receipt.hidden=true;signature='';
    if(!dialog.open){
      opener=document.activeElement;
      dialog.showModal();
    }
    draw();
    // Start with the outstanding decision. Preserve reading position on live
    // refreshes and when the user is only browsing optional reviews.
    if(items?.urgent||(!disconnected&&waitingReports(state?.overview?.reports).length))list.scrollTop=0;
    // Start on the request itself, never on notifications or a reply control.
    // Keep the section heading visible when opening from the general shortcut.
    const requests=list.querySelectorAll('[data-request]');
    if(focusSingle&&!disconnected&&requests.length===1&&requests[0].getClientRects().length){
      requests[0].tabIndex=-1;
      requests[0].focus({preventScroll:true});
    }
    updateJump();
    refreshPlans();
  }

  // Proposals change independently of graph revisions. Keep the shortcut and inbox in sync.
  let fetching=false,legacy=false,lastRead=0;
  async function refreshPlans(){
    if(fetching)return;
    fetching=true;
    try{
      const data=await request('proposals?summary=1');
      legacy=Array.isArray(data.proposals);
      if(legacy){
        const pending=data.proposals.filter(p=>p.status==='pending');
        stale=pending.filter(p=>p.concern).length;
        plans=pending.length-stale;
      }else{
        plans=data.ready;stale=data.stale;
      }
    }catch{
      plans=null;stale=0;
    }finally{lastRead=Date.now();fetching=false}
    onPlans?.(plans);
    if(items)describeToggle();
    draw();
  }
  function visiblePlans(){
    if(!document.hidden&&(dialog.open||document.querySelector('#overview')?.getClientRects().length))refreshPlans();
  }
  window.addEventListener('hashchange',()=>requestAnimationFrame(visiblePlans));
  document.addEventListener('visibilitychange',visiblePlans);
  setInterval(()=>{if(!legacy||Date.now()-lastRead>=60000)visiblePlans()},6000);
  visiblePlans();

  // Some browsers expose Notification but reject permission requests or
  // construction. Those failures must never abort a canvas refresh.
  const notificationIssue=add(dialog,'p','','turn-error');
  notificationIssue.setAttribute('role','status');
  notificationIssue.hidden=true;
  dialog.querySelector('header').after(notificationIssue);
  function notificationStatus(message=''){
    notificationIssue.hidden=!message;
    notificationIssue.textContent=message;
  }
  const allowed=()=>{
    try{return 'Notification' in window&&Notification.permission==='granted'&&localStorage.getItem(notifyKey)==='true'}
    catch{return false}
  };
  notify.checked=allowed();
  window.addEventListener('storage',e=>{
    if(e.key===notifyKey||e.key===null){notify.checked=allowed();notificationStatus()}
    if(e.key===dismissedKey||e.key===null){
      // A later click may already have superseded the queued event.
      try{dismissed=readDismissed()}catch{return}
      if(state)update(state,true);
    }
  });
  notify.onchange=async()=>{
    notificationStatus();
    notify.disabled=true;
    try{
      if(notify.checked){
        if(!('Notification' in window))throw Error();
        if(Notification.permission==='default')await Notification.requestPermission();
        if(Notification.permission!=='granted'){
          notify.checked=false;
          notificationStatus('浏览器未允许通知，可在网站设置里开启。');
        }
      }
      localStorage.setItem(notifyKey,String(notify.checked));
    }catch{
      notify.checked=false;
      notificationStatus('当前浏览器无法设置系统通知，待处理事项仍可在这里查看。');
    }finally{notify.disabled=false}
  };
  for(const group of document.querySelectorAll('.ov-questions,.ov-decisions')){
    group.addEventListener('click',event=>{
      const link=event.target.closest('button')?.dataset;
      if(link?.added)openQuestion(link.added);
      else if(link?.request)openRequest(link.request);
    });
  }
  function openRequest(...ids){
    if(!ids.length||!items)return;
    open();
    const targets=new Map([...list.querySelectorAll('[data-request]')].map(el=>[el.dataset.request,el]));
    const target=ids.map(id=>targets.get(id)).find(Boolean);
    if(target)showRequest(target);
    else{
      receipt.textContent=disconnected?'连接中断，暂时无法核对这条请求。':'这条请求已不在待处理列表中。';
      receipt.hidden=false;
    }
  }
  function tell({body,ids}){
    if(!document.hidden||!notify.checked||!allowed())return;
    const failed=()=>{
      notify.checked=false;
      notificationStatus('系统通知未能送达，本页已暂停通知。可重新勾选，待处理事项不受影响。');
    };
    try{
      const n=new Notification('目标画布',{body:body.slice(0,120),tag:ids.length?'goal-canvas':'goal-canvas-finished'});
      n.onerror=failed;
      n.onclick=()=>{
        window.focus();n.close();
        if(ids.length)openRequest(...ids);
        else if(items?.urgent)open();
      };
    }catch{failed()}
  }

  async function dismiss(id,restore=false){
    // Serialize read/merge/write even when two tabs click before either gets a storage event.
    function save(){
      const current=readDismissed();
      if(restore)current.delete(id);
      else current.add(id);
      const ids=[...current].slice(-300);
      localStorage.setItem(dismissedKey,JSON.stringify(ids));
      dismissed=new Set(ids);
    }
    try{
      if(navigator.locks)await navigator.locks.request(dismissedKey,save);
      else save();
    }catch{return fail('浏览器无法保存这次操作，请检查本地存储设置。')}
    update(state,true);
    if(restore&&dialog.open&&!batch){
      const target=list.querySelector('[data-request="'+CSS.escape(id)+'"], [data-skipped="'+CSS.escape(id)+'"]');
      if(target)showRequest(target);
      else fail('这条事项已不在当前列表中。');
    }
  }
  async function act(run,controls){
    if(disconnected)return;
    fail();
    for(const el of controls)el.disabled=true;
    try{await run()}catch(e){fail(e.message)}
    signature='';
    await refresh();
    draw();
  }
  function button(parent,text,fn,cls=''){
    const el=add(parent,'button',text,cls);el.type='button';el.onclick=()=>fn(el);return el;
  }
  function onlineButton(...args){
    const el=button(...args);
    el.disabled=disconnected;
    return el;
  }
  function section(name,rows,paint,open,key='conflicts'){
    if(!rows.length)return;
    let box=add(list,'section');
    if(open===undefined)add(box,'h3',name+' · '+rows.length);
    else{
      box=add(box,'details','','inbox-fold');box.dataset.topic=key;box.open=open;
      add(add(box,'summary'),'strong',name+' · '+rows.length);
    }
    for(const row of rows)paint(add(box,'div','','inbox-item'),row);
  }
  // The person who checked these tasks left a reason to look again.
  // Only an explicit row selection should include one in a confirmation.
  const sourceOf=row=>row.progress?.author??'无进展记录';
  const inSource=r=>!reviewSource||sourceOf(r)===reviewSource;
  const inTopic=r=>!reviewTopic||r.topic.id===reviewTopic;
  function matchField({node,path,progress,hold}){
    const term=reviewQuery.trim().toLowerCase();
    if(!term)return '';
    return [node.title,...path,node.note,hold?.checked,progress?.author,progress?.text,progress?.evidence]
      .find(value=>value?.toLowerCase().includes(term));
  }
  const matches=row=>matchField(row)!==undefined;
  const matching=rows=>rows.filter(r=>inSource(r)&&inTopic(r)&&matches(r));
  const scoped=()=>matching(reviewScope==='all'?items.reviews:items.schedule[reviewScope]);
  const ordinary=()=>scoped().filter(r=>!r.hold);
  // Keep selections across filters, but never submit IDs outside the active scope.
  const checkedIds=()=>scoped().filter(r=>selected.has(r.node.id)).map(r=>r.node.id);
  const preview=add(document.body,'dialog','','review-preview');
  preview.ariaLabel='核对已选任务';
  const bar=add(preview,'header');
  add(bar,'h2','核对已选任务');
  const back=button(bar,'返回收件箱',()=>preview.close());
  const changes=add(preview,'p');
  changes.setAttribute('role','status');
  const contents=add(preview,'div');
  const inspect=button(count,'',()=>{
    changes.textContent='';
    renderSelection();
    preview.showModal();
    preview.scrollTop=0;
  });
  inspect.setAttribute('aria-haspopup','dialog');
  const hint=add(count,'small');
  dialog.addEventListener('close',()=>preview.close());
  preview.onclick=e=>{if(e.target===preview)preview.close()};
  let previewKey;
  function renderSelection(){
    const current=new Set(checkedIds());
    const rows=items.reviews.filter(r=>selected.has(r.node.id));
    const key=JSON.stringify([disconnected,[...current],rows.map(r=>r.reviewKey)]);
    if(previewKey===key)return;
    previewKey=key;
    const focus=preview.contains(document.activeElement)&&document.activeElement.dataset.id;
    const scroll=preview.scrollTop;
    contents.replaceChildren();
    if(disconnected)add(contents,'p','连接中断，以下为上次同步的选择。');
    if(!rows.length)add(contents,'p','当前没有勾选的任务。');
    for(const inside of [true,false]){
      const group=rows.filter(r=>current.has(r.node.id)===inside);
      if(!group.length)continue;
      const section=add(contents,'section');
      add(section,'h3',(inside?'本次确认':'其他组 · 本次不提交')+' · '+group.length+' 项');
      for(const {node,path,hold} of group){
        const row=add(section,'div');
        const name=add(row,'div',node.title);
        const context=[hold&&'核对后保留',...path].filter(Boolean).join(' › ');
        if(context)add(name,'small',context);
        const remove=button(row,'取消勾选',()=>choose([node.id],false));
        remove.dataset.id=node.id;
        remove.ariaLabel='取消勾选「'+node.title+'」';
      }
    }
    if(focus)(contents.querySelector('[data-id="'+CSS.escape(focus)+'"]')??back).focus({preventScroll:true});
    preview.scrollTop=scroll;
  }
  function selection(){
    if(batch){preview.close();footer.hidden=true;return;}
    const n=checkedIds().length,total=scoped().length,outside=selected.size-n;
    footer.hidden=!total&&!outside;
    const regular=ordinary(),picked=regular.filter(r=>selected.has(r.node.id)).length;
    all.parentElement.hidden=!regular.length;
    const filtered=reviewScope!=='all'||!!reviewSource||!!reviewTopic||!!reviewQuery.trim();
    all.nextSibling.textContent=regular.length!==total?'全选普通项':filtered?'全选本组':'全选';
    all.checked=picked>0&&picked===regular.length;
    all.indeterminate=picked>0&&picked<regular.length;
    let summary=(n?'已选 '+n+' 项':'勾选核对过的目标')+(n>picked?' · 含保留 '+(n-picked)+' 项':'')+
      (recheck.size?' · '+recheck.size+' 项已更新':'');
    if(outside)summary=(n||recheck.size?summary+' · ':'')+'另选 '+outside+' 项不在本组';
    inspect.hidden=!selected.size;
    hint.hidden=!!selected.size;
    if(selected.size){
      inspect.textContent=summary+' ›';
      inspect.ariaLabel='查看已选任务，'+summary;
    }
    else hint.textContent=summary;
    if(preview.open)renderSelection();
    confirm.textContent=n?(filtered?'确认本组完成 ':'确认完成 ')+n+' 项':'确认完成';
    confirm.disabled=disconnected||!n;
    for(const box of list.querySelectorAll('input[data-id]')){
      box.checked=selected.has(box.dataset.id);
      if(!recheck.has(box.dataset.id))box.closest('.inbox-review').querySelector('.review-changed')?.remove();
    }
    for(const box of list.querySelectorAll('input[data-topic]')){
      const ids=regular.filter(r=>r.topic.id===box.dataset.topic).map(r=>r.node.id);
      const m=ids.filter(id=>selected.has(id)).length;
      box.checked=m===ids.length;box.indeterminate=m>0&&m<ids.length;
    }
  }
  function choose(ids,on){
    for(const id of ids){
      if(on){selected.add(id);recheck.delete(id)}
      else selected.delete(id);
    }
    selection();
  }
  all.onchange=()=>choose(ordinary().map(r=>r.node.id),all.checked);
  confirm.onclick=()=>{
    const ids=checkedIds();
    if(!ids.length)return;
    act(async()=>{
      const {id}=await request('confirm',{ids,version:state.version});
      for(const key of ids)selected.delete(key);
      receipt.replaceChildren('已确认完成 '+ids.length+' 项。');receipt.hidden=false;
      const undo=onlineButton(receipt,'撤销',()=>act(async()=>{
        receipt.textContent=(await request('undo',{id})).reply;
      },[undo]));
    },[confirm]);
  };

  function showHeld(box,t,index,info){
    const {ops,name,target,title}=heldDetails(t,index,state.graph);
    const version=state.version;
    add(box,'strong',title+' · 未写入 '+ops.length+' 项');
    add(box,'small',info.source+' · 第 '+(index+1)+' 组 · '+new Date(t.at).toLocaleString('zh-CN')+
      (t.changes.length?' · 本轮已保存 '+t.changes.length+' 项':''),'held-meta');
    add(box,'p',info.reason+'。');
    const detail=add(box,'div','','held-preview');
    const row=add(box,'div','','inbox-actions');
    const decide=action=>act(async()=>{
      const result=await request('conflict',{id:t.id,index,version,action});
      receipt.replaceChildren(result.reply);receipt.hidden=false;
      if(result.undoable)onlineButton(receipt,'撤销',()=>act(async()=>{
        receipt.textContent=(await request('undo',{id:result.id})).reply;
      },receipt.children));
    },row.children);
    const label={title:'标题',note:'说明',inferred:'推测',status:'状态',parentId:'上级目标',due:'期限'};
    const text=(k,v)=>k==='status'?statuses[v]:k==='parentId'?(v?name(v):'根主题'):k==='inferred'?(v?'是':'否'):v||'（空）';
    const compare=onlineButton(row,'核对差异',async()=>{
      compare.disabled=true;
      fail();
      try{
        const {diff,records}=await request('conflict',{id:t.id,index,version,action:'preview'});
        if(!box.isConnected)return;
        for(const {id,before,after} of diff?.nodes??[]){
          add(detail,'strong',(before?'修改':'新增')+' · '+name(id));
          for(const [k,v] of Object.entries(after)){
            const line=add(detail,'div','','held-line');
            add(line,'small',label[k]);
            if(before)add(line,'span',text(k,before[k]),'held-before').setAttribute('aria-label','当前内容 '+text(k,before[k]));
            add(line,'span',text(k,v),'held-after').setAttribute('aria-label','拟用内容 '+text(k,v));
          }
        }
        for(const [kind,verb] of [['linked','新增'],['unlinked','解除']]){
          for(const e of diff?.[kind]??[])add(detail,'p',verb+'关联 · '+name(e.from)+' '+({depends:'依赖',blocks:'阻塞',excludes:'互斥'})[e.type]+' '+name(e.to));
        }
        for(const rule of diff?.ruled??[])add(detail,'p','新增规则 · '+rule);
        for(const rule of diff?.unruled??[])add(detail,'p','取消规则 · '+rule);
        for(const r of records){
          add(detail,'strong','新增'+({plan:'计划',discussion:'讨论',decision:'决策'})[r.kind]+' · '+name(r.nodeId)+' · '+r.title);
          add(detail,'p',r.summary);
          if(r.url)add(detail,'p',r.url);
        }
        if(diff||records.length){
          add(detail,'small','灰色为当前内容，绿色为拟用内容。只修改画布，不会重跑任务。','held-meta');
          row.prepend(onlineButton(row,'采用这组修改',()=>decide('apply'),'held-apply'));
        }else add(detail,'p','画布已包含这些内容，可保留当前版本。');
      }catch(e){
        add(detail,'p',e.message,'turn-error');
        for(const op of ops)add(detail,'p',[op.title,op.note,op.summary,statuses[op.status],op.path?.join(' / ')].filter(Boolean).join(' · '));
      }
      compare.remove();
    });
    onlineButton(row,'保留当前版本',()=>decide('keep'));
    if(state.graph.nodes.some(n=>n.id===target)){
      button(row,'查看任务',()=>locateTask(target,box.dataset.reading),'quiet');
      button(row,'继续讨论',()=>onCanvas(()=>discuss(target)),'quiet');
    }
  }

  function taskButtons(row,turn,key){
    const nodes=taskNodes(state,turn);
    for(const node of nodes){
      button(row,nodes.length===1?'查看任务':'查看 · '+node.title,()=>locateTask(node.id,key),'quiet').title=node.title;
    }
  }
  function context(turn){
    const names=requestTaskNames(state,turn);
    const agent=turn.agent?'助手 '+turn.agent:'助手';
    const excerpt=Array.from((turn.message??'').replace(/\s+/g,' ').trim());
    const task=names.join('、')||excerpt.slice(0,56).join('')+(excerpt.length>56?'…':'');
    return task?agent+' · '+task:agent;
  }

  // Report updates do not change the graph revision. Keep this section independent
  // so a new report never replaces an answer button or a review being read.
  // A wait can refresh independently of the rest of the inbox. Restore
  // navigation only for the same reporter and task, never a replacement.
  function waitFocus(){
    const active=document.activeElement;
    const row=active.closest('.inbox-waits [data-reading]');
    if(!list.contains(active)||(!row&&!active.matches('.inbox-waits h3')))return;
    const key=row?.dataset.reading,button=active.matches('button');
    const rect=active.getBoundingClientRect(),bounds=list.getBoundingClientRect();
    const visible=rect.bottom>bounds.top&&rect.top<bounds.bottom;
    return ()=>{
      const current=key&&markedRow({key});
      const target=(button&&current?.querySelector('button'))||current||
        list.querySelector('.inbox-waits:not([hidden]) h3')||list;
      if(!target.matches('button'))target.tabIndex=-1;
      if(target!==document.activeElement)target.focus({preventScroll:true});
      if(visible&&target!==list)
        list.scrollTop+=target.getBoundingClientRect().top-rect.top;
    };
  }
  let waitKey='';
  function reportWaits(){
    if(!state)return;
    if(items)describeToggle();
    if(batch||!dialog.open)return;
    const box=list.querySelector('.inbox-waits');
    if(!box)return;
    const waits=disconnected?[]:waitingReports(state.overview?.reports).map(r=>({...r,task:r.target&&state.graph.nodes.find(n=>n.id===r.target)?.title}));
    const key=JSON.stringify(waits);
    if(key===waitKey)return;
    waitKey=key;
    const restore=waitFocus(),mark=readingPosition();
    box.hidden=!waits.length;
    const empty=list.querySelector('.inbox-empty');
    if(empty)empty.hidden=!!waits.length;
    if(!box.firstChild){
      add(box,'h3','');
      add(box,'p','以下是协作者的进展报告，未计入待答复。','inbox-note');
    }
    box.firstChild.textContent='协作者等待中 · '+waits.length;
    const previous=new Map([...box.querySelectorAll('[data-reading]')].map(row=>[row.dataset.reading,row]));
    for(const [i,r] of waits.entries()){
      const id='wait-'+JSON.stringify([r.actor,r.target]);
      const row=previous.get(id)??add(box,'div','','inbox-item');
      previous.delete(id);
      if(!row.dataset.reading){
        row.dataset.reading=id;
        add(row,'strong',reporterName(r.actor));
        add(row,'small','','held-meta');
        add(row,'p','');
      }
      const [,time,title,actions]=row.children;
      time.textContent=' · '+new Date(r.at).toLocaleTimeString('zh-CN')+' 上报';
      if(title.textContent!==r.title)title.textContent=r.title;
      if(r.task){
        const link=actions?.firstChild??button(add(row,'div','','inbox-actions'),'',
          ()=>locateTask(r.target,id),'quiet');
        const label='定位 · '+r.task;
        if(link.textContent!==label)link.textContent=label;
      }else actions?.remove();
      if(box.children[i+2]!==row)box.insertBefore(row,box.children[i+2]??null);
    }
    for(const row of previous.values())row.remove();
    restoreReading(mark);
    restore?.();
    updateJump();
  }

  // A link belongs to this question only. A later post can point at an
  // unrelated goal, even when it appears in the same discussion.
  function questionTask(question,ask,key,expanded){
    if(!ask.task)return;
    const node=state.graph.nodes.find(n=>n.id===ask.task);
    if(!node){
      add(question,'small','关联任务已不在画布上','held-meta');
      return;
    }
    const details=add(question,'details','','decision-task');
    details.dataset.question=key;
    add(details,'summary','关联任务 · '+node.title);
    const content=add(details,'div');
    add(content,'small','当前状态 · '+statuses[node.status],'held-meta');
    if(node.note)renderText(add(content,'div'),node.note);
    const progress=progressLog(state.turns,node.id)[0];
    const evidence=latestFindings(state,node.id).find(f=>f.evidence);
    const shown=new Set([node.note?.trim()]);
    for(const [label,entry,text] of [['最近进展',progress,progress?.text],['执行依据',evidence,evidence?.evidence]]){
      if(!text||shown.has(text.trim()))continue;
      shown.add(text.trim());
      add(content,'small',label+' · '+progressAuthor(entry.turn)+' · '+new Date(entry.turn.at).toLocaleString('zh-CN'),'held-meta');
      renderText(add(content,'div'),text);
    }
    button(content,'在画布上定位',()=>locateTask(node.id,'ask-'+key));
    details.open=expanded.has(key);
  }

  function verifiedHistory(previous){
    if(!items.verified.length)return;
    const fold=add(add(list,'section'),'details','','inbox-fold inbox-verified');
    fold.dataset.topic='verified';
    const summary=add(fold,'summary');
    add(summary,'strong','最近 24 小时 · 代确认 '+items.verified.length+' 项');
    const tools=add(fold,'div','','verified-search');
    const input=add(tools,'input');
    input.type='search';
    input.placeholder='搜任务、主题、协作者或依据';
    input.setAttribute('aria-label','搜索代确认记录');
    const count=add(tools,'small');
    count.setAttribute('role','status');
    button(tools,'收起',()=>{
      fold.open=false;
      summary.focus({preventScroll:true});
      summary.scrollIntoView({block:'nearest'});
    });
    const rows=add(fold,'div');
    function results(){
      const nodes=new Map(state.graph.nodes.map(n=>[n.id,n]));
      const words=input.value.trim().toLowerCase().split(/\s+/);
      rows.replaceChildren();
      for(const t of items.verified){
        const id=t.nodeIds[0],node=nodes.get(id),path=[];
        for(let p=nodes.get(node.parentId);p;p=nodes.get(p.parentId))path.unshift(p.title);
        const evidence=t.changes.find(op=>op.id===id)?.evidence??t.reply;
        const text=[...path,node.title,t.message,evidence].join(' ').toLowerCase();
        if(!words.every(word=>text.includes(word)))continue;
        const box=add(rows,'div','','inbox-item');
        box.dataset.reading='verified-'+t.id;
        add(box,'strong',node.title);
        if(path.length)add(box,'small',path.join(' › '),'held-meta');
        add(box,'small',t.message+' · '+new Date(t.at).toLocaleString('zh-CN'),'held-meta');
        add(box,'p',evidence);
        const row=add(box,'div','','inbox-actions');
        button(row,'定位',()=>locateTask(id,'verified-'+t.id));
        if(state.undoable?.includes(t.id))onlineButton(row,'撤销',()=>act(async()=>{
          receipt.textContent=(await request('undo',{id:t.id})).reply;receipt.hidden=false;
        },row.children),'quiet');
      }
      count.textContent=rows.childElementCount+' 条';
      if(!rows.childElementCount)add(rows,'p','没有匹配的代确认记录。','inbox-note');
    }
    input.oninput=()=>{
      results();
      if(summary.getBoundingClientRect().top<list.getBoundingClientRect().top)
        summary.scrollIntoView({block:'start'});
    };
    fold.ontoggle=()=>{
      if(fold.open&&!rows.childElementCount)results();
      if(!fold.open){input.value='';rows.replaceChildren();updateJump()}
    };
    if(previous){
      fold.open=true;
      input.value=previous.value;
      results();
      if(previous.focused){
        input.focus({preventScroll:true});
        input.setSelectionRange(previous.start,previous.end);
      }
    }
  }

  // Return over the page that opened the inbox, including repeated task visits.
  function inboxOrigin(leaveForBoard=false){
    const center=document.body.classList.contains('managing')&&document.querySelector('#center');
    if(!center&&!(reportReturn&&(leaveForBoard||document.body.classList.contains('tracking'))))return;
    const origin={hash:location.hash,key:window.navigation?.currentEntry?.key,resume:reportReturn,question:reportQuestion};
    if(center){
      const trigger=opener,scope=batch,scroll=center.scrollTop;
      const request=trigger?.closest('.ac-attention')&&trigger.dataset.key;
      origin.restore=()=>{
        center.scrollTop=scroll;
        // Never focus a recycled slot's replacement approval.
        const sameBatch=!scope||state.live.some(t=>t.approvals?.some(a=>scope.keys.get(t.id)?.has(a.key)));
        const target=request?center.querySelector('.ac-attention [data-key="'+CSS.escape(request)+'"]'):trigger;
        const focus=sameBatch&&target?.getClientRects().length?target:toggle;
        focus.focus({preventScroll:true});
      };
    }
    return origin;
  }
  function reopen(origin,show){
    const resume=()=>{origin?.restore?.();show()};
    if(!origin||location.hash===origin.hash)return resume();
    window.addEventListener('hashchange',()=>{
      if(location.hash===origin.hash)requestAnimationFrame(()=>{
        if(location.hash===origin.hash)resume();
      });
    },{once:true});
    const nav=window.navigation;
    if(origin.key&&nav.entries()[nav.currentEntry.index-1]?.key===origin.key)window.history.back();
    else location.hash=origin.hash;
  }
  // Only this round trip can restore the interrupted row. A normal dismissal
  // starts fresh, and updateJump discards rows gone from the rebuilt inbox.
  function returnToInbox(origin,show){
    const mark=bookmark;
    return ()=>reopen(origin,()=>{
      show();
      bookmark=mark;
      updateJump();
    });
  }
  // Rebuild from the latest data. Never retain a stale card or its action buttons.
  function locateTask(id,key){
    const scope=batch,resume=reportReturn,origin=inboxOrigin();
    const show=()=>{
      open(scope);
      reportReturn=resume;
      reportQuestion=origin?.question;
      const row=markedRow({key});
      const batchNotice=scope&&list.querySelector('.inbox-batch-notice');
      if(row)showRequest(row);
      else if(batchNotice)showRequest(batchNotice);
      else{
        receipt.textContent=disconnected?'连接中断，暂时无法核对原事项。':'原事项已不在当前列表中。';
        receipt.hidden=false;
        receipt.tabIndex=-1;
        receipt.focus();
      }
    };
    const back=returnToInbox(origin,show);
    onCanvas(()=>browse(id,false,true,back,origin));
  }

  // Navigation only. The original card retains all approval and reply controls.
  function showRequest(box){
    const fold=box.closest('details');
    if(fold)fold.open=true;
    box.tabIndex=-1;
    box.focus({preventScroll:true});
    box.scrollIntoView({block:'start'});
    // On a narrow screen the filter buttons may wrap onto a second line.
    const sticky=box.closest('.inbox-reviews,.inbox-verified')?.querySelector('.review-scopes,.verified-search');
    if(sticky&&sticky.compareDocumentPosition(box)&Node.DOCUMENT_POSITION_FOLLOWING){
      const overlap=sticky.getBoundingClientRect().bottom-box.getBoundingClientRect().top;
      if(overlap>0)list.scrollTop-=overlap+4;
    }
    updateJump();
  }
  function visitQuestion(box,{id,rev}){
    const offset=box.getBoundingClientRect().top-list.getBoundingClientRect().top;
    const origin=inboxOrigin(true);
    // A canvas or report shortcut can select a post without a page to restore.
    const question=reportQuestion&&box.contains(markedRow({key:reportQuestion}))?reportQuestion:null;
    if(!question&&reportQuestion?.startsWith('ask-'+id+'-')){
      reportQuestion=null;
      return missingQuestion();
    }
    const back=returnToInbox(origin,()=>{
      // Re-read the live card. Never restore old reply controls or focus a
      // different decision just because it is now the only one left.
      if(question)return openQuestion(question,origin?.resume);
      open(null,false);
      if(origin)reportReturn=origin.resume;
      const card=items.talks.find(c=>c.id===id);
      const row=list.querySelector('[data-request="'+CSS.escape(id)+'"]');
      if(disconnected||!card||!row){
        receipt.textContent=disconnected?'连接中断，暂时无法核对原讨论。':'这条讨论已不再等待你的答复。';
        receipt.hidden=false;
        receipt.tabIndex=-1;
        receipt.focus();
        return;
      }
      showRequest(row);
      if(card.rev===rev&&offset<list.clientHeight&&offset+row.offsetHeight>0){
        list.scrollTop+=row.getBoundingClientRect().top-list.getBoundingClientRect().top-offset;
        updateJump();
      }
    });
    close();
    visitDecision(id,back,question);
  }
  // The compact index has four places, one for each action in actionSummary.
  // Prefer a turn-wide permission and a new follow-up, then use spare places
  // for other people. Keep the actual cards and expanded index in section order.
  function compactRequests(entries){
    const selected=new Set(),sources=new Set();
    function take(entry){
      selected.add(entry);
      sources.add(entry.source);
    }
    for(const group of Map.groupBy(entries,e=>e.category).values()){
      take(group.find(e=>e.priority)??group[0]);
    }
    for(const entry of entries){
      if(selected.size>=4)break;
      if(!sources.has(entry.source))take(entry);
    }
    for(const entry of entries){
      if(selected.size>=4)break;
      take(entry);
    }
    return selected;
  }
  function requestIndex(entries){
    for(const {box,key} of entries)box.dataset.request=key;
    if(entries.length<2||batch||disconnected)return;
    const index=document.createElement('nav');
    index.className='inbox-index';
    index.setAttribute('aria-label','跳到待处理事项');
    list.prepend(index);
    const visible=compactRequests(entries),hidden=[];
    for(const entry of entries){
      const {box,kind,title}=entry;
      const link=button(index,'',()=>{
        reportQuestion=entry.question?.dataset.reading;
        showRequest(entry.question??box);
      });
      link.dataset.indexKey=JSON.stringify([entry.category,entry.key,entry.question?.dataset.reading]);
      add(link,'small',kind);
      add(link,'span',title);
      link.title=entry.hint||title;
      if(!visible.has(entry))hidden.push({link,category:entry.category});
    }
    if(hidden.length){
      const counts=[...Map.groupBy(hidden,e=>e.category)].map(([category,group])=>group.length+' 项'+category);
      const remaining=new Set(entries.map(e=>e.category)).size===1?hidden.length+' 项':counts.join('、');
      const more=button(index,'',()=>{
        showAllRequests=!showAllRequests;
        update();
        if(!showAllRequests)list.scrollTop=0;
      },'index-more');
      function update(){
        for(const {link} of hidden)link.hidden=!showAllRequests;
        more.textContent=showAllRequests?'收起清单':'另有 '+remaining+' · 展开全部';
        more.setAttribute('aria-expanded',String(showAllRequests));
      }
      update();
    }
  }

  function draw(){
    if(!dialog.open||!state)return;
    const approvals=batch?items.approvals.filter(a=>batch.keys.get(a.turn.id)?.has(a.key)):items.approvals;
    const keys=approvals.map(a=>[a.turn.id,a.key,context(a.turn),a.description,a.kind]);
    // Opening the timeline must not change the ordering of the full review list.
    const byTime=reviewScope==='timed'?(timedByTime??allByTime):allByTime;
    const next=JSON.stringify(batch?[disconnected,keys]:[disconnected,byTime,reviewScope,reviewSource,reviewTopic,reviewQuery,keys,items.questions.map(t=>[t.id,context(t)]),items.conflicts.map(t=>t.id),items.skipped.map(t=>t.id),items.ignored.map(t=>t.id),plans,stale,items.held.map(({turn,index})=>[turn.id,index,state.version]),
      items.reviews.map(r=>[r.reviewKey,r.due,r.paused]),items.due.map(r=>[r.node.id,r.node.title,r.text]),(items.verified.length||items.talks.length)&&state.version,items.verified.map(t=>t.id),items.talks.map(c=>[c.id,c.rev,c.replyDraft])]);
    const other=batch&&!disconnected?items.approvals.length-approvals.length:0;
    const more=other?'另有 '+other+' 项待授权':'';
    if(next===signature){
      if(batch){
        const note=list.querySelector('.other-approvals');
        if(note.textContent!==more)note.textContent=more;
      }
      return selection();
    }
    // A late plans response can rebuild the list just after a notification
    // opens it. Restore the card or question, never an approval or reply button.
    const active=signature&&list.contains(document.activeElement)?document.activeElement:null;
    const restoreWait=active&&waitFocus();
    const indexFocus=active?.closest('.inbox-index');
    const focused=active?.dataset.request;
    const question=active?.matches('.inbox-question')&&active.dataset.reading;
    signature=next;
    const scroll=list.scrollTop,mark=readingPosition();
    const search=list.querySelector('.inbox-verified[open] input');
    const previous=search&&{value:search.value,focused:document.activeElement===search,
      start:search.selectionStart,end:search.selectionEnd};
    for(const d of list.querySelectorAll('details[data-topic]'))folds.set(d.dataset.fold??d.dataset.topic,d.open);
    // Only keep nested evidence expanded for the same task and saved report.
    const reading=new Map([...list.querySelectorAll('details[data-result][open]')].map(d=>
      [d.dataset.result,d.querySelector(':scope > details[open]')?.dataset.turn]));
    const expanded=new Set([...list.querySelectorAll('details[data-question][open]')].map(d=>d.dataset.question));
    const notes=new Set([...list.querySelectorAll('details[data-note][open]')].map(d=>d.dataset.note));
    list.replaceChildren();
    const entries=[];
    if(disconnected&&(batch||approvals.length))add(list,'p','连接中断，恢复后再核对授权。','inbox-note inbox-batch-notice');
    else section('等待授权',approvals,(box,a)=>{
      const multiple=a.turn.approvals.length>1;
      const {agent,kind,scope}=approvalInfo(state,a);
      entries.push({box,key:a.key,kind,category:'授权',source:agent,priority:a.kind==='permissions',title:multiple?agent+' · '+a.description:context(a.turn)});
      box.dataset.reading='approval-'+a.key;
      add(box,'strong',context(a.turn));
      add(box,'small',kind+' · '+scope,'approval-scope');
      add(box,'p',a.description);
      const row=add(box,'div','','inbox-actions');
      for(const [text,allow] of [['拒绝',false],[a.kind==='permissions'?'允许本轮':'仅允许这次',true]])
        button(row,text,()=>act(()=>request('approval',{id:a.turn.id,key:a.key,allow}),row.children));
      taskButtons(row,a.turn,box.dataset.reading);
    });
    if(batch){
      if(!disconnected&&!approvals.length)add(list,'p','这批授权请求已处理或失效。','inbox-note inbox-batch-notice');
      const row=add(list,'div','','inbox-actions');
      button(row,'查看全部待处理',()=>open());
      add(row,'small',more,'other-approvals');
      selection();list.scrollTop=scroll;return;
    }
    // A date passes whether or not anyone answers, so it comes before everything but
    // a paused assistant. It asks for nothing here and stays out of the badge.
    section('快到期',items.due,(box,{node,text,date,urgent})=>{
      box.dataset.due=node.id;
      add(box,'small',text+' · '+date,'due-when'+(urgent?' due-urgent':''));
      add(box,'strong',node.title);
      button(add(box,'div','','inbox-actions'),'定位',()=>locateTask(node.id,'due-'+node.id),'quiet').ariaLabel='在画布上定位「'+node.title+'」';
    });
    section('等你回答',items.questions,(box,t)=>{
      const {agent,label}=questionInfo(state,t);
      entries.push({box,key:t.id,kind:'答复',category:'答复',source:agent,title:label});
      box.dataset.reading='question-'+t.id;
      add(box,'small',context(t),'held-meta');
      add(box,'strong',t.ask.question);
      const row=add(box,'div','','inbox-actions');
      t.ask.options.forEach((o,i)=>{
        const label=o.label+(t.ask.recommend===i+1?'（推荐）':'');
        const choice=onlineButton(row,label,()=>act(()=>answer(t,o),row.children),'ask-option');
        if(o.detail){
          choice.ariaLabel=label;
          choice.setAttribute('aria-description',o.detail);
          add(choice,'small',o.detail);
        }
      });
      taskButtons(row,t,box.dataset.reading);
      button(row,'自己回答',()=>onCanvas(()=>write(t)),'quiet');
      button(row,'忽略',()=>dismiss(t.id),'quiet');
    });
    const hints=decisionHints(items.talks);
    section('讨论等你决定',items.talks,(box,card)=>{
      const {label,added,who,source}=decisionInfo(card);
      const asks=pendingAsks(card);
      const hint=hints.get(added[0]??asks[0]);
      const entry={box,key:card.id,kind:'决定',category:'决定',source:who,priority:added.length>0,
        title:[source,hint,card.title].filter(Boolean).join(' · '),hint:hint?label+' · '+hint:label};
      entries.push(entry);
      const followup=added[0]??(asks.length===1&&asks[0]!==card.posts[0]?asks[0]:null);
      add(box,'strong',card.title);
      if(asks.length>1)add(box,'small','本讨论有 '+asks.length+' 个问题，可一起答复','held-meta');
      let firstAdded;
      for(const ask of asks){
        const question=add(box,'div','','inbox-question');
        const key=card.id+'-'+card.posts.indexOf(ask);
        question.dataset.reading='ask-'+key;
        if(added.includes(ask)){
          firstAdded??=question;
          add(question,'b','新增');
        }
        add(question,'small',new Date(ask.at).toLocaleString('zh-CN')+' 提问','held-meta');
        add(question,'span',authorName(ask.author)+'：');
        const body=add(question,'div');
        renderText(body,ask.text);
        if(ask===followup){
          entry.question=question;
          const excerpt=body.textContent.trim().replace(/\s+/g,' ');
          if(excerpt&&excerpt!==hint&&excerpt!==card.title){
            const chars=Array.from(excerpt);
            const preview=chars.length>80?chars.slice(0,80).join('')+'…':excerpt;
            entry.title=[source,hint,preview,card.title].filter(Boolean).join(' · ');
            entry.hint+=' · '+preview;
          }
        }
        questionTask(question,ask,key,expanded);
      }
      const row=add(box,'div','','inbox-actions');
      if(items.urgent===1)row.classList.add('decision-reply');
      if(firstAdded&&added[0]!==asks[0]){
        // In a list of decisions the action row is not sticky. Put the
        // shortcut above the older questions instead of after the long text.
        const jump=button(row,'跳到新增问题',()=>{
          reportQuestion=firstAdded.dataset.reading;
          showRequest(firstAdded);
        });
        if(items.urgent>1)box.querySelector('.inbox-question').before(jump);
      }
      const note=card.replyDraft?.note;
      const uncertain=note==='发送待核对';
      // An unknown result has to be compared with the discussion first.
      if(!uncertain&&lendReply)button(row,note?'继续写回复':'在这里回答',()=>answerHere(card)||visitQuestion(box,card),'answer-here');
      button(row,uncertain?'核对发送结果':'看完整讨论',()=>visitQuestion(box,card));
    });
    section('未写入的修改',items.held,(box,{turn,index})=>{
      box.dataset.reading=heldKey(turn,index);
      const info=editInfo(state,turn,index);
      showHeld(box,turn,index,info);
      entries.push({box,key:info.key,kind:'核对',category:'核对',source:info.source,title:[info.source,info.subject,info.reason].join(' · ')});
    });
    // A long list of old conflicts must not push the goals off the screen.
    section('未合入的修改',items.conflicts,(box,t)=>{
      const info=editInfo(state,t);
      entries.push({box,key:t.id,kind:'冲突',category:'核对',source:info.source,title:[info.source,info.task,info.subject].filter(Boolean).join(' · ')});
      box.dataset.reading='conflict-'+t.id;
      add(box,'strong',info.subject.slice(0,80));
      add(box,'small',[info.source,info.task].filter(Boolean).join(' · '),'held-meta');
      add(box,'p',info.reason);
      const row=add(box,'div','','inbox-actions');
      if(t.source==='canvas')button(row,'重新编辑',()=>onCanvas(()=>edit(t)));
      const id=t.nodeIds?.find(id=>state.graph.nodes.some(n=>n.id===id));
      if(id)button(row,'查看节点',()=>locateTask(id,'conflict-'+t.id));
      button(row,'忽略',()=>dismiss(t.id),'quiet');
    },folds.get('conflicts')??items.conflicts.length<3);
    requestIndex(entries);
    if(plans===undefined)add(list,'p','正在读取计划…','inbox-note');
    else if(plans===null){
      const box=add(add(list,'section'),'div','','inbox-item inbox-link');
      add(box,'span','暂时无法读取待审核计划');
      button(box,'重试',refreshPlans);
    }else if(plans||stale){
      const box=add(add(list,'section'),'div','','inbox-item inbox-link');
      add(box,'span',[plans&&plans+' 份推进计划待审核',stale&&stale+' 份旧计划的目标已变化，不必答复'].filter(Boolean).join('，'));
      const link=add(box,'a',plans?'去审核':'查看');link.href='#agents/plans';link.onclick=close;
    }
    section('已忽略',items.ignored,(box,t)=>{
      const question=t.status==='saved';
      const kind=question?'待答复 · '+context(t):(t.source??'canvas')==='canvas'?'未合入的修改':'外部同步未采用';
      add(box,'small',kind+' · '+new Date(t.at).toLocaleString('zh-CN'),'held-meta');
      add(box,'strong',question?t.ask.question:(t.message||'未合入的修改').slice(0,80));
      button(add(box,'div','','inbox-actions'),'恢复显示',()=>dismiss(t.id,true),'quiet');
    },folds.get('ignored')??false,'ignored');
    add(list,'section','','inbox-waits');
    waitKey='';
    verifiedHistory(previous);
    if(items.reviews.length){
      const box=add(list,'section','','inbox-reviews');
      const allReviews=matching(items.reviews);
      const timed=matching(items.schedule.timed),held=matching(items.schedule.held),paused=matching(items.schedule.paused);
      const earliest=timed.filter(r=>r.due===timed[0].due);
      const includes=key=>reviewScope==='all'||reviewScope===key;
      const first=includes('timed')&&timed[0];
      const ordered=byTime&&!!first;
      const header=add(box,'div','','review-order');
      const total=items.reviews.length;
      add(header,'h3','可复核 · '+(reviewScope==='all'&&!reviewSource&&!reviewTopic&&!reviewQuery.trim()?total:scoped().length+' / '+total));
      if(first||byTime&&reviewScope==='all'){
        const order=button(header,byTime?'按主题查看':'按时间查看',()=>{
          if(reviewScope==='timed')timedByTime=!byTime;
          else allByTime=!byTime;
          draw();
          const next=list.querySelector('.review-order');
          next.querySelector('button')?.focus({preventScroll:true});
          next.scrollIntoView({block:'start'});
        });
        order.title=byTime?'恢复按主题分组':'最早自动完成的任务排在前面';
      }
      const found=items.reviews.filter(matches);
      const sources=Map.groupBy(found,sourceOf);
      const topics=Map.groupBy(found,r=>r.topic.id);
      // A disappearing filter must not silently broaden a bulk confirmation.
      if(reviewTopic&&!topics.has(reviewTopic))topics.set(reviewTopic,[]);
      const showTopic=topics.size>1||reviewTopic;
      if(reviewSource&&!sources.has(reviewSource))sources.set(reviewSource,[]);
      const showSource=sources.size>1||reviewSource;
      const categories=[['all','全部',allReviews],['held','保留',held],['paused','暂停',paused],['timed','自动完成',timed]];
      const showScopes=reviewScope!=='all'||[held,paused,timed].filter(rows=>rows.length).length>1;
      if(total>1||reviewQuery||showTopic||showSource||showScopes){
        const filters=add(box,'div','','review-scopes');
        box.classList.add('review-filtered');
        filters.setAttribute('role','group');
        filters.setAttribute('aria-label','按复核状态筛选');
        if(showTopic||showSource){
          const fields=add(filters,'div','','review-fields');
          function field(cls,label,value,change){
            const select=add(fields,'select','',cls);
            select.ariaLabel=label;
            select.onchange=()=>{
              change(select.value);
              bookmark=null;
              draw();
              list.querySelector('.'+cls)?.focus({preventScroll:true});
              list.querySelector('.review-order')?.scrollIntoView({block:'start'});
            };
            return (title,key,rows)=>{
              select.add(new Option(title+' · '+rows.length,key,false,key===value));
              if(key===value)select.title=label+' · '+title;
            };
          }
          if(showTopic){
            const option=field('review-topic','按主题筛选',reviewTopic,id=>{reviewTopic=id});
            option('全部主题','',found.filter(inSource));
            for(const [id,rows] of topics){
              const title=rows[0]?.topic.title??state.graph.nodes.find(n=>n.id===id)?.title??'原主题已移除';
              option(title,id,rows.filter(inSource));
            }
          }
          if(showSource){
            const option=field('review-source','按最近进展来源筛选',reviewSource,name=>{reviewSource=name});
            option('全部进展来源','',found.filter(inTopic));
            for(const [name,rows] of sources)option(name,name,rows.filter(inTopic));
          }
        }
        const input=add(filters,'input','','review-search');
        input.type='search';
        input.ariaLabel='搜索复核任务、进展、证据和保留原因';
        input.placeholder='搜索任务、进展、证据…';
        input.value=reviewQuery;
        const apply=()=>{
          if(!input.isConnected||reviewQuery===input.value)return;
          reviewQuery=input.value;
          bookmark=null;
          draw();
          list.querySelector('.review-order')?.scrollIntoView({block:'start'});
        };
        input.oninput=e=>{if(!e.isComposing)apply()};
        input.addEventListener('compositionend',apply);
        if(showScopes)for(const [key,label,rows] of categories){
          if(!rows.length&&key!==reviewScope)continue;
          const pick=button(filters,label+' '+rows.length,()=>{
            if(key===reviewScope)return;
            reviewScope=key;
            bookmark=null;
            draw();
            const bar=list.querySelector('.review-scopes');
            bar?.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
            list.querySelector('.review-order')?.scrollIntoView({block:'start'});
          });
          pick.setAttribute('aria-pressed',String(key===reviewScope));
        }
      }
      if(!scoped().length)add(box,'p',reviewQuery.trim()?'当前范围没有匹配的任务，试试其他关键词或清空搜索。':reviewSource?'当前来源在本组没有任务，可切换主题、来源或分组。':reviewTopic?'当前主题在本组没有任务，可切换主题或分组。':'本组暂无任务，可切换到全部查看。','inbox-note');
      else if(reviewScope!=='held')add(box,'p','不必逐项答复。'+[
        first&&timed.length+' 项到时间会自动完成',
        includes('paused')&&paused.length&&paused.length+' 项已暂停计时',
        includes('held')&&held.length&&held.length+' 项核对后保留'
      ].filter(Boolean).join('，')+'。','inbox-note');
      if(first){
        const line=add(box,'p','最早 '+when(first.due)+' · ','inbox-note');
        button(line,first.node.title,()=>locateTask(first.node.id,'review-'+first.node.id),'quiet');
        if(earliest.length>1)add(line,'span',' 等 '+earliest.length+' 项同时到期');
      }
      const groups=ordered?[...Map.groupBy(timed,r=>r.due).values()]:
        [...Map.groupBy(ordinary(),r=>r.topic.id).values()];
      if(ordered&&includes('paused'))groups.push(paused);
      if(includes('held')){
        if(ordered)groups.push(held);else groups.unshift(held);
      }
      for(const rows of groups){
        if(!rows.length)continue;
        let group;
        if(rows===held){
          group=add(box,'section','','review-holds');
          group.tabIndex=-1;
          group.setAttribute('aria-label','核对后保留');
          add(group,'strong','核对后保留 · '+rows.length);
          add(group,'p',reviewScope==='held'?'这些任务不会自动完成。请查看保留原因，逐项勾选已核对的任务。':
            '不会自动完成，也不随全选勾选。请逐项查看保留原因。','inbox-note');
        }else if(ordered){
          group=add(box,'section','','review-time');
          const name=rows===paused?'暂无自动完成时间':rows[0].due<=Date.now()?'已到期，等检查':'预计 '+when(rows[0].due)+' 自动完成';
          add(group,'h4',name+' · '+rows.length+' 项');
        }else{
          const topic=rows[0].topic;
          group=add(box,'details');
          group.dataset.topic=topic.id;
          group.dataset.fold=(reviewQuery.trim()?'search:':reviewTopic?'filtered:':'')+reviewScope+':'+topic.id;
          group.open=!!reviewQuery.trim()||(folds.get(group.dataset.fold)??true);
          const head=add(group,'summary'),pick=add(head,'input');
          pick.type='checkbox';pick.dataset.topic=topic.id;
          pick.ariaLabel='选择「'+topic.title+'」的'+(held.length?'普通复核项':'全部待确认目标');
          pick.onchange=()=>choose(rows.map(r=>r.node.id),pick.checked);
          add(head,'strong',topic.title);add(head,'small',rows.length+' 项');
        }
        for(const {node,path,hold,due,paused,progress} of rows){
          const item=add(group,'div','','inbox-review'),content=add(item,'div','','review-content');
          item.dataset.reading='review-'+node.id;
          const label=add(content,'label'),check=add(label,'input');
          check.type='checkbox';check.dataset.id=node.id;
          check.onchange=()=>choose([node.id],check.checked);
          const text=add(label,'span');
          add(text,'strong',node.title);
          const trail=hold||ordered?path:path.slice(1);
          if(trail.length)add(text,'small',trail.join(' › '));
          if(!hold&&(!ordered||!due))add(text,'small',due?'预计 '+when(due)+' 自动完成':'不会自动完成 · '+(paused??(node.inferred?'仍是推测':'未开始计时')),due?'inbox-due':'inbox-due paused');
          if(hold){
            const reason=add(content,'p',actorNames[hold.actor]+' 核对后保留：'+hold.checked,'inbox-hold');
            reason.id='hold-'+node.id;
            check.setAttribute('aria-describedby',reason.id);
            if(node.note){
              const note=add(content,'details','','review-result');
              note.dataset.note=node.id;note.open=notes.has(node.id);
              add(note,'summary','任务说明');
              add(note,'p',node.note);
            }
          }else if(node.note)add(text,'p',node.note);
          if(reviewQuery.trim()){
            const hit=matchField({node,path,progress,hold});
            if(hit&&hit!==node.title&&!path.includes(hit)&&hit!==hold?.checked){
              const at=hit.toLowerCase().indexOf(reviewQuery.trim().toLowerCase());
              const start=Math.max(0,at-24),end=at+reviewQuery.trim().length+42;
              const snippet=add(content,'p',start?'…':'','review-match');
              snippet.append(hit.slice(start,at));
              add(snippet,'mark',hit.slice(at,at+reviewQuery.trim().length));
              snippet.append(hit.slice(at+reviewQuery.trim().length,end)+(end<hit.length?'…':''));
            }
          }
          if(recheck.has(node.id))add(content,'div','有新进展，已取消勾选。请重新核对。','review-changed').setAttribute('role','status');
          if(progress){
            const result=add(content,'details','','review-result');
            result.dataset.result=node.id;
            const at=new Date(progress.at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
            add(result,'summary','最近进展 · '+progress.author+' · '+at);
            result.open=reading.has(node.id);
            const show=()=>{
              if(!result.open||result.childElementCount>1)return;
              renderText(add(result,'div'),progress.text);
              if(progress.evidence)renderText(add(result,'div'),progress.evidence);
              if(progress.detail){
                const more=add(result,'details');
                more.dataset.turn=progress.turnId;
                more.open=reading.get(node.id)===progress.turnId;
                add(more,'summary','技术细节');
                renderText(add(more,'div'),progress.detail);
              }
            };
            result.ontoggle=show;
            show();
          }
          const row=add(item,'div','','inbox-actions');
          button(row,'定位',()=>locateTask(node.id,'review-'+node.id),'quiet').ariaLabel='在画布上定位「'+node.title+'」';
          button(row,'有问题',()=>onCanvas(()=>discuss(node.id)),'quiet').ariaLabel='「'+node.title+'」有问题，继续讨论';
        }
      }
    }
    section('外部同步未采用 · 无需处理',items.skipped,(box,t)=>{
      box.dataset.skipped=t.id;
      add(box,'strong',(t.message||'外部更新').slice(0,80));
      add(box,'p',t.error||'与已保存的内容冲突，画布未改动。');
      add(box,'small',new Date(t.at).toLocaleString('zh-CN'),'held-meta');
      button(add(box,'div','','inbox-actions'),'忽略',()=>dismiss(t.id),'quiet');
    },folds.get('skipped')??false,'skipped');
    if(!disconnected&&list.children.length===1)add(list,'p','都处理完了。','inbox-note inbox-empty');
    reportWaits();
    selection();
    list.scrollTop=scroll;
    restoreReading(mark);
    const target=question?markedRow({key:question}):focused&&entries.find(entry=>entry.key===focused)?.box;
    if(target&&target.getClientRects().length){
      target.tabIndex=-1;
      target.focus({preventScroll:true});
    }else if(question)missingQuestion();
    if(indexFocus){
      // Never redirect Enter to the next request when a live update removes one.
      const index=list.querySelector('.inbox-index');
      const key=active.dataset.indexKey;
      const link=key?index?.querySelector('[data-index-key="'+CSS.escape(key)+'"]'):
        active.matches('.index-more')?index?.querySelector('.index-more'):null;
      const destination=link?.getClientRects().length?link:index??list;
      if(!destination.matches('button'))destination.tabIndex=-1;
      destination.focus({preventScroll:true});
      destination.scrollIntoView({block:'nearest'});
    }
    restoreWait?.();
    if(active?.matches('.review-search')){
      const input=list.querySelector('.review-search');
      input?.focus({preventScroll:true});
      input?.setSelectionRange(active.selectionStart,active.selectionEnd);
    }
    updateJump();
  }

  function updateBadge(){
    const total=disconnected?0:items?.urgent??0;
    toggle.querySelector('b').textContent=total>99?'99+':total||'';
    toggle.classList.toggle('urgent',total>0);
    document.title=(disconnected?'连接中断 · ':total?'('+total+') ':'')+title;
    if(items)describeToggle();
  }
  function connection(lost,message){
    disconnected=lost;
    notice.hidden=!lost;
    notice.textContent=lost?(message||'连接中断，正在重连')+'。当前为上次同步的内容，提交已暂停。':'';
    // Receipts survive a list redraw. Their undo control needs the same guard.
    for(const undo of receipt.querySelectorAll('button'))undo.disabled=lost;
    updateBadge();
    draw();
  }
  function describeToggle(){
    const plan=plans===undefined?'正在读取计划':plans===null?'计划数量未知':plans?'待审核计划 '+plans:'';
    const action=actionSummary(items);
    const waits=disconnected?[]:waitingReports(state.overview?.reports);
    const requests=action||(!plan&&(waits.length?'待办 0':'暂无需要答复或核对的事项'));
    const summary=[requests,plan,items.reviews.length&&'可复核 '+items.reviews.length].filter(Boolean).join('，');
    const description=disconnected?'连接中断，待处理数量未知':[summary,waitReportHint(waits)].filter(Boolean).join('\n');
    if(toggle.title!==description){
      toggle.title=description;
      toggle.setAttribute('aria-description',description);
    }
  }
  // Tab-local draft changes do not create requests or trigger notifications.
  function draftsChanged(){
    if(!items||!draftFor)return;
    if(!items.talks.some(c=>c.replyDraft!==draftFor(c.id)))return;
    items.talks=items.talks.map(c=>({...c,replyDraft:draftFor(c.id)}));
    onItems?.(items);
    draw();
  }
  function update(next,silent=false){
    state=next;
    const previous=items;
    items=pendingItems(state,dismissed);
    if(draftFor)items.talks=items.talks.map(c=>({...c,replyDraft:draftFor(c.id)}));
    if(!items.reviews.length){reviewScope='all';reviewSource='';reviewTopic='';reviewQuery=''}
    onItems?.(items);
    const waiting=new Map(items.reviews.map(r=>[r.node.id,r.reviewKey]));
    for(const id of recheck)if(!waiting.has(id))recheck.delete(id);
    for(const row of previous?.reviews??[]){
      const id=row.node.id;
      if(selected.has(id)&&waiting.get(id)!==row.reviewKey){
        selected.delete(id);
        if(preview.open){
          const reason=waiting.has(id)?'有新进展，已取消勾选':'已离开复核列表';
          changes.textContent+='「'+row.node.title+'」'+reason+'。';
        }
        if(waiting.has(id))recheck.add(id);
      }
    }
    updateBadge();
    const {snapshot,notice}=notificationChanges(state,items,known);
    known=snapshot;
    if(notice&&!silent)tell(notice);
    draw();
    checkReply();
  }
  return {update,draftsChanged,open,openRequest,openQuestion,openSource,openBatch,openApprovals,reportWaits,connection,dismissals:()=>dismissed.size?{dismissed:[...dismissed].slice(-300)}:{}};
}
