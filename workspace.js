import {pendingAsks,decisionHints} from './talks.js';
import {residentStatus,residentPause} from './resident-card.js';
import {displaySubject,writerNames,writerOf,reporterList,reportAge,liveReportText,waitExcerpt,checkMessage,checkStep,checkIssue,checkAlert,checkAttention,withDesktopActivity} from './actors.js';
import {compareGraphs,treeRows} from './diff.js';

function delivery(tree){
  if(!tree)return '未识别工作树';
  const {dirty,delivery:d}=tree;
  const parts=[];
  if(dirty==null)parts.push('读不到代码状态');
  else if(dirty)parts.push(dirty+' 个文件未提交');
  if(!d)parts.push('不清楚是否已合并');
  else{
    if(d.local)parts.push(d.local+' 处改动只在本机');
    if(d.queued)parts.push(d.queued+' 处改动等待合并');
    if(!d.queued&&!d.local&&dirty===0)parts.push('改动都已合并');
  }
  return parts.join(' · ');
}
const phases={working:'推进中',testing:'验证中',waiting:'等待中',planning:'规划中',finished:'已收尾'};
const names={added:'新增',removed:'移除',parentId:'移动',title:'改名',status:'状态',inferred:'推测标记',note:'说明',due:'期限',edge:'关联',record:'记录'};
const relations={excludes:'互斥',depends:'依赖',blocks:'阻塞'};
const authors={manual:'手动',system:'系统',canvas:'画布助手',desktop:'Codex'};
const author=p=>p.actor==='resident'?'常驻 A':writerNames[p.actor]|| (p.agent?'助手 '+p.agent:authors[p.source]) || (p.source?'系统':'存档');
const time=at=>at?new Date(at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):'';
const text=(parent,tag,value,cls='')=>{
  const el=document.createElement(tag);
  el.className=cls;el.textContent=value;parent.append(el);return el;
};
function button(parent,label,click,cls){
  const b=text(parent,'button',label,cls);b.type='button';b.onclick=click;return b;
}
const amount=n=>n>=1e8?(n/1e8).toFixed(2)+' 亿':n>=1e4?(n/1e4).toFixed(n<1e5?1:0)+' 万':String(n);
const dayKey=at=>{const d=new Date(at);return [d.getFullYear(),d.getMonth()+1,d.getDate()].map(n=>String(n).padStart(2,'0')).join('-')};
function mark(el,value){el.setAttribute('aria-pressed',String(value))}

export function createWorkspace({request,labels,browse,openQuestion}){
  const panel=document.querySelector('#workspace');
  const $=sel=>panel.querySelector(sel);
  panel.innerHTML=`<div class="ws-wrap">
    <header class="ws-heading"><h2>协作工作树</h2><span class="ws-live">读取中…</span><button type="button" class="ws-retry" hidden>重新同步</button><a href="#board">返回画布 ↗</a></header>
    <p class="ws-error" role="alert"></p>
    <p class="ws-missing" role="status" hidden></p>
    <nav class="ws-overview" aria-label="协作者与常驻状态" hidden></nav>
    <div class="ws-cards"></div><article hidden class="ws-duty"></article>
    <details class="ws-git"><summary>代码进度 · 给协作者看</summary><div></div></details>
    <div class="ws-heading"><h3>画布演变</h3><span class="ws-count"></span>
      <select class="ws-who" aria-label="按写入者筛选版本卡"><option value="">全部写入者</option></select>
      <div class="ws-compare">
        <select aria-label="选择对比双方"></select>
        <button class="ws-pair">比较最近写入</button>
      </div></div>
    <p class="ws-hint">对比双方最近写入时的画布，区间内其他人的修改也会计入。代码是否已合并，以本机记录为准。</p>
    <div class="ws-track"></div>
    <div class="ws-controls">
      <label>起点<select aria-label="起点版本"></select></label><button class="ws-swap" title="交换起点和终点" aria-label="交换版本">⇄</button>
      <label>终点<select aria-label="终点版本"></select></label>
      <button class="ws-follow">跟随最新</button>
    </div>
    <p class="ws-range"></p>
    <details class="ws-evidence" hidden><summary></summary><div></div></details>
    <div class="ws-diff" aria-live="polite"></div>
  </div>`;
  const [start,end]=panel.querySelectorAll('.ws-controls select');
  const pairSelect=$('.ws-compare select');
  const writers=Object.entries({...writerNames,resident:'常驻 A'});
  for(const [id,name] of writers)$('.ws-who').add(new Option(name,id));
  let state,index,following=true,loading=false,rerun=false,limit=10,serial=0,lastPair='',lastFeed='',lastCards='';
  const cache=new Map();
  let syncedAt='',unavailable=true,generation=0;
  const retry=$('.ws-retry');
  retry.onclick=refresh;
  const overview=$('.ws-overview'),strip=$('.ws-cards'),duty=$('.ws-duty');
  const agents=()=>[...strip.children,...(duty.hidden?[]:[duty])];
  const identity=card=>card.dataset.actor??'resident';
  let selectedAgent,summaryKey='';
  function fitOverview(){
    if(panel.hidden)return;
    // Keep navigation if either a status or a pending decision is below the fold.
    const top=panel.getBoundingClientRect().top-panel.scrollTop+overview.offsetHeight;
    overview.hidden=!agents().some(card=>{
      const last=card.querySelector('.ws-pending')??card.querySelector('.ws-questions')??card.querySelector('.ws-head');
      return last.getBoundingClientRect().bottom-top>panel.clientHeight;
    });

    for(const card of agents())card.classList.toggle('ws-selected',identity(card)===selectedAgent);
  }
  const resizeOverview=new ResizeObserver(fitOverview);
  for(const el of [panel,strip,duty,$('.ws-heading'),$('.ws-error')])resizeOverview.observe(el);
  function jumpTo(id){
    const card=agents().find(el=>identity(el)===id);
    if(!card){
      const notice=$('.ws-missing');
      notice.textContent='当前没有这位协作者的工作树卡片，已显示全部协作者。';
      notice.hidden=false;
      panel.scrollTop=0;
      return;
    }
    selectedAgent=id;
    fitOverview();
    const heading=card.querySelector('h3');
    heading.tabIndex=-1;
    heading.focus({preventScroll:true});
    card.scrollIntoView({block:'start'});
  }
  // An unanswered post can outlive a run and refer to an unrelated goal.
  // Use its own task and append-only position, never the report's target.
  let questions=new Map(),boardOffline=false;
  let pendingFocus;
  function overviewTarget(id,key){
    const row=overview.querySelector('[data-id="'+CSS.escape(id)+'"]');
    if(!row)return;
    if(row.matches('button'))return row;
    // A replacement question must never inherit the old question's focus.
    const preview=key&&row.querySelector('[data-preview="'+CSS.escape(key)+'"]');
    return preview||row.querySelector('button');
  }
  function visitQuestion(id,key,link){
    const fromOverview=overview.contains(link);
    const offset=link.getBoundingClientRect().top-panel.getBoundingClientRect().top;
    const selected=selectedAgent;
    function resume(){
      if(panel.hidden)return;
      const current=agents().find(el=>identity(el)===id);
      if(!current)return jumpTo(id);
      selectedAgent=selected;
      fitOverview();
      const shortcut=fromOverview&&!overview.hidden&&overviewTarget(id,key);
      const target=shortcut||current.querySelector('[data-ask="'+CSS.escape(key)+'"]')||current.querySelector('h3');
      if(target.tagName==='H3')target.tabIndex=-1;
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'nearest'});
      panel.scrollTop+=target.getBoundingClientRect().top-panel.getBoundingClientRect().top-offset;
    }
    openQuestion(key,()=>{
      if(panel.hidden)return;
      if(unavailable)pendingFocus=resume;
      else resume();
    });
  }
  function showQuestions(card,id){
    const rows=unavailable||boardOffline?[]:questions.get(id)??[];
    let box=card.querySelector('.ws-questions');
    if(!rows.length){box?.remove();return 0}
    if(!box){
      box=text(card,'div','','ws-questions');
      card.querySelector('.ws-head').after(box);
    }
    const existing=new Map([...box.children].map(b=>[b.dataset.ask,b]));
    rows.forEach(({key,label},i)=>{
      let link=existing.get(key);
      existing.delete(key);
      if(!link){
        link=button(box,'',()=>visitQuestion(id,key,link));
        link.dataset.ask=key;
        link.setAttribute('aria-haspopup','dialog');
      }
      if(link.textContent!==label)link.textContent=label;
      if(box.children[i]!==link)box.insertBefore(link,box.children[i]??null);
    });
    for(const link of existing.values())link.remove();
    return rows.length;
  }
  function summarize(){
    const times=new Map();
    const rows=agents().map(card=>{
      const id=identity(card),pill=card.querySelector('.ws-pill');
      const name=card===duty?'常驻 A':card.querySelector('h3').textContent;
      if(!card.querySelector('.ws-up')){
        button(card.querySelector('.ws-head'),'↑ 总览',()=>{
          selectedAgent=null;
          card.classList.remove('ws-selected');
          panel.scrollTop=0;
          if(!overview.hidden)overviewTarget(id)?.focus({preventScroll:true});
          else $('.ws-heading a').focus({preventScroll:true});
        },'ws-up');
      }
      const asks=showQuestions(card,id);
      const rank=asks?-1:unavailable?2:pill.classList.contains('wait')?0:pill.classList.contains('fresh')?1:2;
      const alert=unavailable?'':card.dataset.checkAlert;
      const task=unavailable?'':card.dataset.currentTask||card.dataset.checkStep;
      const previous=unavailable?'':card.dataset.previousTask;
      const stamp=unavailable||alert==='unknown'?'':card.dataset.reportSource;
      if(stamp)times.set(id,Number(card.dataset.reportAt));
      const waiting=!unavailable&&pill.classList.contains('ws-waiting');
      const progress=unavailable||(task&&!waiting)?'':card.dataset.reportText;
      const previews=asks?questions.get(id):[];
      const review=!unavailable&&card===duty?card.querySelector('.ws-pending strong')?.textContent:'';
      return {id,name,phase:pill.textContent,rank,alert,task,previous,stamp,progress,waiting,asks,previews,review,cardStep:!!card.dataset.checkStep};
    }).sort((a,b)=>a.rank-b.rank);
    const key=JSON.stringify(rows);
    if(key!==summaryKey){
      summaryKey=key;
      const focus=overview.contains(document.activeElement)?document.activeElement:null;
      const focused=focus?.closest('[data-id]')?.dataset.id;
      const positions=new Map([...overview.querySelectorAll('.ws-previews')].map(list=>[list.parentElement.dataset.id,list.scrollTop]));
      overview.replaceChildren();
      for(const {id,name,phase,rank,alert,task,previous,stamp,progress,waiting,asks,previews,review,cardStep} of rows){
        const group=asks?text(overview,'div','','ws-split'):null;
        const item=button(group??overview,'',()=>jumpTo(id));
        const row=group??item;
        row.dataset.id=id;row.dataset.rank=rank;
        if(waiting&&!asks)row.classList.add('ws-waiting');
        if(alert)item.dataset.check=alert;
        text(item,'b',name);text(item,'span',phase);
        if(stamp)text(item,'time','','ws-report-age').dataset.source=stamp;
        if(task)text(item,'small',!cardStep&&(asks||review)?'当前任务 · '+task:task);
        if(waiting&&progress)text(item,'div',waitExcerpt(progress,16),'ws-wait-reason');
        else if(progress)text(item,'small','上报 · '+progress);
        if(previous)text(item,'div','上次任务 · '+previous,'ws-previous');
        if(review)text(item,'strong',review,'ws-review-pending');
        let list=group;
        if(asks>1){
          const talks=new Set(previews.map(q=>q.talk)).size;
          text(group,'strong','待答 '+asks+' 问 · '+talks+' 条讨论','ws-ask-count');
          list=text(group,'div','','ws-previews');
        }
        for(const preview of previews){
          const link=button(list,'',()=>visitQuestion(id,preview.key,link));
          link.dataset.preview=preview.key;
          link.setAttribute('aria-haspopup','dialog');
          link.setAttribute('aria-label','打开'+name+'的提问 · '+preview.label);
          link.title=preview.label;
          if(asks===1)text(link,'strong','待你决定 · 1 问 ↗');
          if(preview.topic)text(link,'div',preview.topic,'ws-ask-topic');
          text(link,'div',preview.subject,'ws-ask-preview');
          text(link,'small',time(preview.at)+' 提问'+(asks>1?' ↗':''));
        }
        if(asks>1)list.scrollTop=positions.get(id)??0;
        if(task||previous||progress||asks||review)item.title=[name,phase,task,previous&&'上次任务 · '+previous,progress,review].filter(Boolean).join(' · ');
        if(focused===id)overviewTarget(id,focus.dataset.preview).focus({preventScroll:true});
      }
    }
    // Heartbeats change only the timestamp. Keep focused questions and the
    // scroll position of multi-question cards intact as the clock moves.
    const now=Date.now();
    for(const el of overview.querySelectorAll('.ws-report-age')){
      const at=times.get(el.closest('[data-id]').dataset.id);
      const label=reportAge(now,at)+(now-at>=86400000?' ':'')+el.dataset.source;
      if(el.textContent!==label)el.textContent=label;
      if(Number(el.dataset.at)!==at){
        el.dataset.at=at;
        el.dateTime=new Date(at).toISOString();
        el.title=new Date(at).toLocaleString('zh-CN')+' '+el.dataset.source;
      }
    }
    fitOverview();
  }
  function markSnapshot(){
    for(const pill of panel.querySelectorAll('.ws-pill')){
      // Cards may also be redrawn by canvas updates during a workspace outage.
      pill.dataset.last??=pill.textContent;
      const label=unavailable&&!pill.dataset.last.startsWith('上次')?'上次 · '+pill.dataset.last:pill.dataset.last;
      if(pill.textContent!==label)pill.textContent=label;
    }
    for(const control of panel.querySelectorAll('.ws-command'))control.disabled=unavailable||sending;
    summarize();
  }
  function syncStatus(mode){
    const lost=mode==='lost';
    unavailable=mode!=='current';
    panel.classList.toggle('ws-stale',unavailable);
    retry.hidden=!lost;
    showSync(mode);
    markSnapshot();
  }
  function showSync(mode){
    const lost=mode==='lost';
    const partial=!unavailable&&(boardOffline||!state);
    panel.classList.toggle('ws-partial',partial);
    const live=$('.ws-live'),error=$('.ws-error');
    const message=lost?'工作树当前状态未知。'+(syncedAt?'以下为上次同步的记录。':'')+'正在自动重试。':
      partial?(boardOffline?'画布连接中断，待答问题暂时无法核对。正在自动重连。':'正在读取画布中的待答问题…'):'';
    if(error.textContent!==message)error.textContent=message;
    const prefix=lost?'连接中断':unavailable?'正在同步':partial?'仅工作树已同步':'已同步';
    live.textContent=prefix+(syncedAt?' · '+(unavailable?'上次同步 ':'')+syncedAt:'');
  }
  let visit;
  function locate(id,actor){
    visit=actor?{actor,hash:location.hash,key:window.navigation?.currentEntry?.key}:null;
    location.hash='board';
    browse(id,false,true,visit?{workspace:visit}:undefined);
  }
  function select(a,b,follow=false){
    start.value=String(a);end.value=String(b);following=follow;
    mark($('.ws-follow'),following);
    for(const el of $('.ws-track').querySelectorAll('[data-point]')){
      mark(el,el.dataset.point===end.value);
      el.classList.toggle('ws-from',el.dataset.point===start.value);
    }
    drawDiff();
  }
  let jumpSerial=null;
  function alignComparison(){
    if(jumpSerial!==serial||document.activeElement!==start||panel.hidden)return;
    const evidence=$('.ws-evidence');
    if(!evidence.hidden)evidence.open=true;
    $('.ws-controls').scrollIntoView({block:'start'});
  }
  function revealComparison(){
    jumpSerial=serial;
    start.focus({preventScroll:true});
    alignComparison();
  }
  function single(point,jump=false){
    const pos=index.points.findIndex(q=>q.version===point.version);
    select((index.points[pos+1]??point).version,point.version);
    if(jump)revealComparison();
  }
  function latest(){
    const [p,q=p]=index.points;
    select(q.version,p.version,true);
  }
  // Older workspace endpoints infer Codex from the channel. Only correct the
  // local display after matching the original turn, including its explicit actor.
  function alignWriters(){
    if(!state)return;
    const signed=new Set(state.turns.filter(t=>writerOf(t)==='codex2').map(t=>t.id));
    let corrected=false;
    for(const p of index.points)if(p.actor==='codex'&&signed.has(p.turnId)){
      p.actor='codex2';corrected=true;
    }
    return corrected;
  }
  function pairs(){
    const previous=pairSelect.value||'codex,claude';
    const ids=new Set(index.points.map(p=>p.actor));
    const available=writers.filter(([id])=>ids.has(id));
    pairSelect.replaceChildren();
    for(const [i,[id,name]] of available.entries()){
      for(const [other,label] of available.slice(i+1)){
        pairSelect.add(new Option(name+' 与 '+label,id+','+other));
      }
    }
    if([...pairSelect.options].some(o=>o.value===previous))pairSelect.value=previous;
    pairSelect.disabled=$('.ws-pair').disabled=available.length<2;
    if(pairSelect.disabled)pairSelect.add(new Option('暂无两位写入者',''));
  }
  function compareAuthors(){
    const pair=pairSelect.value.split(',').map(id=>index.points.find(p=>p.actor===id)?.version);
    if(pair.every(v=>v!=null))select(Math.min(...pair),Math.max(...pair));
  }
  function feed(){
    const points=index.points;
    const who=$('.ws-who').value;
    const visible=points.filter(p=>!who||p.actor===who);
    const key=JSON.stringify([limit,points,who,Math.min(points[0]?.version,state?.version??-1)]);
    if(key===lastFeed)return;
    lastFeed=key;
    const previous=[start.value,end.value];
    $('.ws-count').textContent=who?'匹配 '+visible.length+' / '+points.length+' 个版本':points.length+' 个可选版本';
    pairs();
    for(const s of [start,end]){
      s.replaceChildren();
      for(const p of points)s.add(new Option('v'+p.version+' · '+author(p)+' '+time(p.at),p.version));
    }
    const turns=new Map(state?.turns.map(t=>[t.id,t]));
    const titles=new Map(state?.graph.nodes.map(n=>[n.id,n.title]));
    const undone=new Set(state?.turns.filter(t=>t.status==='saved'&&t.undoOf).map(t=>t.undoOf));
    const track=$('.ws-track');
    track.replaceChildren();
    if(!visible.length)text(track,'span','这位助手尚无记录','ws-none');
    for(const p of visible.slice(0,limit)){
      const b=button(track,'',()=>single(p),'ws-point');
      b.dataset.point=p.version;
      // Use public handoff subjects or goal names, never a chat prompt.
      const turn=turns.get(p.turnId);
      const targets=[...new Set((turn?.nodeIds??[]).map(id=>titles.get(id)).filter(Boolean))];
      const goal=targets[0]?(targets[0]+(targets.length>1?' 等 '+targets.length+' 项':'')):'';
      const subject=displaySubject(p.actor,p.title)||goal||(p.version?'画布更新':'初始画布');
      const label=(undone.has(p.turnId)?'已撤销 · ':turn?.undoOf?'撤销 · ':'')+subject;
      b.title=label;
      text(b,'strong','v'+p.version+' · '+author(p));
      text(b,'span',label);text(b,'small',time(p.at)||'起点');
    }
    if(visible.length>limit)button(track,'更早版本',()=>{limit+=15;feed()});
    if(following)latest();else select(...previous);
  }
  // Live reports can change both the order and height of the rows above
  // the reader. Anchor a visible control, or the selected card itself.
  // A new round can insert records above the one being read. Anchor to
  // the run id, never its position in the recent history.
  function residentReading(focus){
    if(duty.hidden)return;
    const bounds=panel.getBoundingClientRect();
    const visible=el=>{
      const box=el.getBoundingClientRect();
      return box.height&&box.bottom>bounds.top&&box.top<bounds.bottom;
    };
    const focused=duty.contains(focus)&&focus.closest('[data-run]');
    const row=focused&&visible(focused)?focused:
      [...duty.querySelectorAll('[data-run][open]')].find(visible);
    if(!row)return;
    const run=row.dataset.run;
    const checks=row.querySelector('.ws-checks');
    const anchor=checks.open&&visible(checks)?'.ws-checks':':scope > summary';
    const offset=row.querySelector(anchor).getBoundingClientRect().top-bounds.top;
    const selector=focused!==row?null:focus.matches('summary')?
      (focus.parentElement===checks?'.ws-checks > summary':':scope > summary'):
      focus.matches('.ws-duty-job button')?'.ws-duty-job button':
      focus.matches('a')?'a':focus.matches('button')?':scope > button':null;
    return ()=>{
      const current=duty.querySelector('[data-run="'+CSS.escape(run)+'"]');
      if(!current){
        if(focused===row&&!duty.hidden){
          const heading=duty.querySelector('h3');
          heading.tabIndex=-1;
          heading.focus({preventScroll:true});
          heading.scrollIntoView({block:'nearest'});
        }
        return;
      }
      if(selector&&!focus.isConnected){
        const next=current.querySelector(selector);
        const same=next&&(focus.matches('summary')||next.textContent===focus.textContent);
        (same?next:current.querySelector('summary')).focus({preventScroll:true});
      }
      panel.scrollTop+=current.querySelector(anchor).getBoundingClientRect().top-panel.getBoundingClientRect().top-offset;
    };
  }
  function readingPosition(){
    if(requestedAgent||panel.hidden)return;
    const focus=document.activeElement;
    const reading=residentReading(focus);
    if(reading)return reading;
    const card=focus.closest('.ws-card')??strip.querySelector('.ws-selected');
    if(!card)return;
    const focused=card.contains(focus);
    const anchor=focused?focus:card;
    const bounds=panel.getBoundingClientRect(),rect=anchor.getBoundingClientRect();
    if(rect.bottom<=bounds.top||rect.top>=bounds.bottom)return;
    const id=identity(card),offset=rect.top-bounds.top;
    return ()=>{
      const current=[...strip.children].find(el=>identity(el)===id);
      if(!current)return;
      let next=current;
      if(focused){
        // Never put keyboard focus on a replacement task or version.
        next=focus.isConnected?focus:focus.matches('summary')?current.querySelector('summary'):
          focus.matches('.ws-up')?current.querySelector('.ws-up'):
          focus.dataset.ask?current.querySelector('[data-ask="'+CSS.escape(focus.dataset.ask)+'"]'):
          focus.dataset.task?current.querySelector('[data-task="'+CSS.escape(focus.dataset.task)+'"]'):null;
        if(!next){next=current.querySelector('h3');next.tabIndex=-1}
        if(next!==document.activeElement)next.focus({preventScroll:true});
      }
      if(panel.scrollTop||offset<0)
        panel.scrollTop+=next.getBoundingClientRect().top-panel.getBoundingClientRect().top-offset;
    };
  }
  const cardKeys=new WeakMap();
  function cards(){
    const {trees,reports,points,desktopProgress}=index;
    const current=withDesktopActivity(reports,desktopProgress);
    const report=id=>{
      const r=current.find(x=>x.actor===id);
      return r?.desktop?{...r,title:desktopProgress.title}:r;
    };
    const drafts=state?.previews?.filter(d=>d.source==='desktop')??[];
    const byId=new Map(state?.graph.nodes.map(n=>[n.id,n.title]));
    const lastPost=actor=>state?.board?.flatMap(c=>c.posts?.filter(p=>p.author===actor).map(p=>({title:c.title,at:p.at}))??[])
      .sort((a,b)=>b.at-a.at)[0];
    const authors=points.filter(p=>Object.hasOwn(writerNames,p.actor));
    const askers=Array.from(questions.keys(),actor=>({actor}));
    const data=reporterList([...reports,...authors,...askers]).map(([id,name])=>({
      id,name,report:report(id),p:points.find(p=>p.actor===id),
      tree:trees.items.find(t=>t.actor===id),
      post:lastPost(id),usage:(index.usage??[]).filter(u=>u.actor===id),today:dayKey(Date.now()),
      preview:id==='codex'?drafts.flatMap(d=>d.ids).map(id=>state.previewGraph?.nodes.find(n=>n.id===id)?.title).filter(Boolean):[]
    }));
    const key=JSON.stringify([data,trees,points[0]?.version,data.map(d=>byId.get(d.report?.target)),state?.version]);
    if(key===lastCards)return;
    lastCards=key;
    const existing=new Map([...strip.children].map(card=>[identity(card),card]));
    for(const [i,entry] of data.entries()){
      const {id,name,report:r,p,tree,post,preview,usage,today}=entry;
      const latestTurn=state?.turns.findLast(t=>t.id===p?.turnId);
      const title=p?.title||latestTurn?.nodeIds?.map(n=>byId.get(n)).filter(Boolean).slice(0,2).join('、');
      const compare=r&&id!=='codex2'&&r.base!==points[0].version&&points.some(p=>p.version===r.base);
      const cardKey=JSON.stringify([entry,byId.get(r?.target),title,compare]);
      const card=existing.get(id)??document.createElement('article');
      existing.delete(id);
      if(strip.children[i]!==card)strip.insertBefore(card,strip.children[i]??null);
      if(cardKeys.get(card)===cardKey)continue;
      cardKeys.set(card,cardKey);
      const opened=card.querySelector('.ws-usage')?.open;
      // Reports change independently of the questions. Keep their scroll
      // container mounted so a progress update cannot hide a focused ask.
      for(const child of [...card.children]){
        if(!child.classList.contains('ws-questions'))child.remove();
      }
      card.classList.add('ws-card');
      delete card.dataset.currentTask;
      delete card.dataset.previousTask;
      card.dataset.reportAt=r?.at||'';
      card.dataset.reportSource=r?.at?(r.desktop?'桌面更新':r.automatic?'自动更新':'上报'):'';
      const alert=checkAlert(r),step=checkStep(r);
      card.dataset.checkAlert=alert;
      card.dataset.checkStep=alert==='failed'?(step?'失败步骤 · '+step:'未记录失败步骤'):
        alert==='interrupted'?'合入结果未确认':
        alert==='unknown'?(r.at?'上次进度 · '+time(r.at):'超过 90 秒未更新'):step;
      card.dataset.reportText=liveReportText(r);
      const header=document.createElement('div');
      header.className='ws-head';
      card.prepend(header);
      card.dataset.actor=id;
      // A recent write or an unsaved preview does not establish current ownership.
      if(r?.at&&!r.automatic&&!r.desktop&&byId.has(r.target)){
        if(r.fresh&&!r.expired)card.dataset.currentTask=byId.get(r.target);
        else if(!alert)card.dataset.previousTask=byId.get(r.target);
      }
      text(header,'b',/[023]$/.test(id)?name[0]+id.at(-1):name[0],'ws-avatar '+(['codex2','claude0','claude','claude2','claude3'].includes(id)?id:''));text(header,'h3',name);
      const previewOnly=preview.length&&!r;
      const attention=checkAttention(r);
      const phase=r?.desktop?'桌面有新进度':attention||(r?.fresh?(r.automatic?'自动检查中':phases[r.phase]):previewOnly?'同步预览':
        r?.phase==='finished'?(r.expired?'上次':'')+(checkIssue(r)||'已收尾'):r?'超过 15 分钟没汇报':'暂无实时报告');
      const waiting=r?.phase==='waiting'&&r.fresh&&!r.expired&&!r.automatic;
      const pill=text(header,'span',phase,'ws-pill'+(attention?' wait':waiting?' wait ws-waiting':r?.fresh||previewOnly?' fresh':''));
      if(alert)pill.dataset.check=alert;
      if(previewOnly)text(card,'strong','未保存 · '+preview.slice(0,2).join('、'));
      else if(r)text(card,'strong',(r.fresh||attention?'':'上次报告 · ')+checkMessage(r));
      else if(id==='codex2'&&!p)text(card,'strong','尚未收到独立体验复测报告');
      else if(post&&post.at>(p?.at||0))text(card,'strong','最近讨论 · '+post.title);
      else text(card,'strong',title?'最近写入 · '+title:'还没有可追溯的画布更新');
      if(preview.length&&r)text(card,'small','同步预览 · 未保存 · '+preview.slice(0,2).join('、'));
      if(r){
        const meta=text(card,'div','','ws-meta');
        text(meta,'small',time(r.at)+(r.desktop?' 桌面进度':r.automatic?' 自动更新':' 报告'));
        if(byId.has(r.target))button(meta,(r.fresh?'':'上次任务 · ')+byId.get(r.target),()=>locate(r.target,id)).dataset.task=r.target;
        if(compare)
          button(meta,'从开始至今',()=>{select(r.base,index.points[0].version);revealComparison()});
      }
      const spent=text(card,'details','','ws-usage'),now=usage.find(u=>u.day===today);
      spent.open=!!opened;
      text(spent,'summary',!usage.length?'还没有用量记录':now?'今日用量 '+amount(now.input+now.output)+' · 其中写出 '+amount(now.output):'今天还没有用量记录');
      if(now)text(spent,'p','输入 '+amount(now.input)+'，其中缓存 '+(100*now.cached/(now.input||1)).toFixed(1)+'%，未缓存 '+amount(now.input-now.cached)+' · '+now.requests+' 次请求 · '+time(now.at)+' 读取');
      for(const u of usage.filter(u=>u.day!==today).slice(0,6))text(spent,'p',u.day.slice(5)+' · 共 '+amount(u.input+u.output)+' · 输出 '+amount(u.output));
      if(usage.length)text(spent,'small','单位是 token，一个汉字大约算一个。读入的内容大多是重复使用的，费用低得多。同一对话里的其他工作也算在内，汇报进度时更新。');
      const foot=text(card,'footer','');
      if(id==='codex2'&&!tree)text(foot,'small','独立体验复测 · 未绑定工作树');
      else text(foot,'small',tree?delivery(tree):'没有找到代码目录').title=tree?.branch??'';
      if(p){
        const b=button(foot,'最近写入 v'+p.version+' ↗',()=>single(p,true));
        b.title=time(p.at)+' '+(title||'');
      }
    }
    for(const old of existing.values())old.remove();
    const details=$('.ws-git div');details.replaceChildren();
    $('.ws-git summary').textContent='代码进度 · 给协作者看 · '+trees.items.length+(trees.base?'　实验主线 '+trees.base.slice(0,7):'');
    if(!trees.items.length)text(details,'p',trees.unavailable?'无法读取本机仓库。画布历史仍可用。':'未连接代码仓库');
    for(const t of trees.items){
      const row=text(details,'div','','ws-repo');
      text(row,'strong',t.branch||'未绑定分支');
      text(row,'code',t.head?.slice(0,7)??'—');
      text(row,'span',t.actor?delivery(t):t.dirty==null?'状态未知':t.dirty?t.dirty+' 项未提交':'干净');
      text(row,'span',t.ahead==null?'未比较':t.behind||t.ahead?'领先 '+t.ahead+' · 落后 '+t.behind:'与实验主线一致');
      if(t.delivery)text(row,'span','已推送至 '+t.delivery.published.slice(0,7));
      text(row,'small',t.path);
    }
    text(details,'p','对照本地记录的 origin/experiment/main，不主动联网。代码分支和画布版本分别记录。');
  }
  async function graph(v){
    if(cache.has(v))return cache.get(v);
    const data=await request('workspace/graph?version='+v);
    if(cache.size>=6)cache.delete(cache.keys().next().value);
    cache.set(v,data);return data;
  }
  // A progress-only turn can be a meaningful delivery even with identical graphs.
  // Show the saved text once, outside the graph diff, without counting it as a node edit.
  function showEvidence(a,b){
    const box=$('.ws-evidence'),rows=box.querySelector('div');
    const points=index.points.filter(p=>p.version>Math.min(a,b)&&p.version<=Math.max(a,b));
    const byTurn=new Map(state?.turns.map(t=>[t.id,t]));
    const undone=new Set(state?.turns.filter(t=>t.undoOf&&t.status==='saved').map(t=>t.undoOf));
    const entries=points.flatMap(p=>{
      const turn=byTurn.get(p.turnId);
      if(!['saved','partial'].includes(turn?.status))return [];
      return (turn.changes??[]).filter(c=>c.type==='upsert'&&(c.progress?.trim()||c.evidence?.trim()))
        .map((c,i)=>({p,c,key:p.version+'-'+i}));
    });
    const newlyVisible=box.hidden&&entries.length;
    box.hidden=!entries.length;
    if(newlyVisible&&$('.ws-diff .ws-empty'))box.open=true;
    const expanded=new Set([...rows.querySelectorAll('details[open]')].map(d=>d.dataset.entry));
    rows.replaceChildren();
    if(!entries.length)return;
    box.querySelector('summary').textContent='期间进展与执行依据 · '+entries.length+' 条';
    const titles=new Map(state.graph.nodes.map(n=>[n.id,n.title]));
    for(const {p,c,key} of entries){
      const line=text(rows,'article','');
      text(line,'strong','v'+p.version+' · '+author(p)+' · '+(titles.get(c.id)??c.id)+(undone.has(p.turnId)?' · 后续已撤销':''));
      const progress=c.progress?.trim(),evidence=c.evidence?.trim();
      if(progress)text(line,'p',progress);
      if(evidence&&evidence!==progress)text(line,'p','执行依据 · '+evidence,'ws-proof');
      if(c.detail?.trim()){
        const more=text(line,'details','');
        more.dataset.entry=key;more.open=expanded.has(key);
        text(more,'summary','技术细节');
        text(more,'p',c.detail);
      }
      if(titles.has(c.id))button(line,'定位任务 ↗',()=>locate(c.id),'ws-evidence-locate');
    }
    // Saved turns may arrive after the version index and the graph comparison.
    if(newlyVisible)alignComparison();
  }
  async function drawDiff(){
    const a=+start.value,b=+end.value,key=a+'/'+b;
    if(lastPair===key)return;
    const token=++serial;
    showEvidence(a,b);
    $('.ws-evidence').open=false;
    lastPair=key;
    const container=$('.ws-diff');
    container.textContent='正在对照画布…';
    const between=index.points.filter(p=>p.version>Math.min(a,b)&&p.version<=Math.max(a,b));
    const gap=between.length<Math.abs(a-b);
    const subject=between.length===1&&!gap?between[0].title:null;
    const authors=[...new Set(between.filter(p=>p.turnId).map(author))].join('、');
    $('.ws-range').textContent=[subject,authors?'期间写入 · '+authors:'',gap?'中间部分版本缺失，仅比较两个已保存的端点。':'',
      between.some(p=>p.kind==='verified')?'含经备份核对的历史版本。':''].filter(Boolean).join('　');
    try{
      const [left,right]=await Promise.all([graph(a),graph(b)]);
      if(serial!==token)return;
      render(container,compareGraphs(left,right),a,b);
      alignComparison();
    }catch{
      if(serial!==token)return;
      lastPair='';container.textContent='未能读取版本。';
      button(container,'重新加载',drawDiff);
    }
  }
  function render(el,d,a,b){
    el.replaceChildren();
    const all=[...d.changes.keys()];
    const filters=text(el,'div','','ws-filters');
    let kind='',selected;
    const buttons=new Map();
    for(const [k,label] of Object.entries({'':'全部',...names})){
      const count=k?all.filter(id=>d.changes.get(id).has(k)).length:all.length;
      if(!count)continue;
      buttons.set(k,button(filters,label+' '+count,()=>{kind=k;draw()}));
    }
    if(!all.length&&!d.rules.length){
      if(!$('.ws-evidence').hidden)$('.ws-evidence').open=true;
      text(el,'p',a===b?'这是同一个版本。选择另一个版本查看变化。':'两个版本的节点、关联、记录和规则一致。','ws-empty');return;
    }
    const stages=text(el,'div','','ws-stages');
    const detail=text(el,'div','','ws-detail');
    function draw(){
      stages.replaceChildren();
      for(const [k,btn] of buttons)mark(btn,k===kind);
      const ids=all.filter(id=>!kind||d.changes.get(id).has(kind));
      const context=new Set(ids);
      for(const map of [d.left,d.right])for(const id of ids){
        const parent=map.get(id)?.parentId;
        if(parent)context.add(parent);
      }
      const matches=new Set(ids);
      for(const [side,map,v] of [['起点',d.left,a],['终点',d.right,b]]){
        const section=text(stages,'section','');
        text(section,'h4',side+'　v'+v);
        const forest=text(section,'div','','ws-forest');
        const rows=treeRows(map,context);
        if(!rows.length)text(forest,'small','此版本没有这些节点');
        const levels=[forest];
        for(const {n,depth} of rows){
          const wrap=text(levels[depth],'div','','ws-branch');
          levels[depth+1]=wrap;
          const flags=d.changes.get(n.id);
          if(!flags||!matches.has(n.id)){text(wrap,'span',n.title,'ws-context');continue}
          const node=button(wrap,'',()=>{
            show(n.id);
            for(const match of stages.querySelectorAll('[aria-pressed=true]')){
              const pane=match.closest('section');
              const rect=match.getBoundingClientRect(),box=pane.getBoundingClientRect();
              if(rect.top<box.top+42||rect.bottom>box.bottom)pane.scrollTop+=rect.top-box.top-55;
            }
            detail.scrollIntoView({block:'nearest'});
          },'ws-node');
          node.dataset.id=n.id;
          node.dataset.kind=flags.has('added')?'added':flags.has('removed')?'removed':'changed';
          text(node,'strong',n.title);
          text(node,'small',[labels[n.status],n.inferred?'推测':'',...[...flags].map(k=>names[k])].filter(Boolean).join(' · '));
        }
      }
      show(ids.includes(selected)?selected:ids[0]);
    }
    function show(id){
      selected=id;
      for(const n of stages.querySelectorAll('button'))mark(n,n.dataset.id===id);
      detail.replaceChildren();
      if(!id)return;
      const left=d.left.get(id),right=d.right.get(id);
      const head=text(detail,'div','','ws-head');
      text(head,'h4',(right??left).title);
      button(head,'定位到当前画布 ↗',()=>locate(id),'ws-locate').disabled=!state?.graph.nodes.some(n=>n.id===id);
      const pair=text(detail,'div','','ws-columns');
      for(const [map,n,v] of [[d.left,left,a],[d.right,right,b]]){
        const col=text(pair,'div','');
        text(col,'small','v'+v);
        if(!n){text(col,'p','此版本不存在');continue}
        text(col,'strong',n.title);
        text(col,'p',[labels[n.status],n.inferred?'推测':'已知',map.get(n.parentId)?.title??'根主题',n.due&&'期限 '+n.due].filter(Boolean).join(' · '));
        if(n.note||d.changes.get(id).has('note'))text(col,'p',n.note||'暂无说明','ws-note');
      }
      for(const e of d.edges.filter(e=>e.from===id||e.to===id)){
        const map=e.sign==='+'?d.right:d.left;
        text(detail,'p',e.sign+' '+map.get(e.from).title+' → '+relations[e.type]+' → '+map.get(e.to).title);
      }
      for(const r of d.records.filter(r=>r.nodeId===id))text(detail,'p',r.sign+' '+r.title+' · '+r.summary);
    }
    if(all.length)draw();
    if(d.rules.length){
      text(el,'h4','全局规则');
      for(const r of d.rules)text(el,'p',r.sign+' '+r.text);
    }
  }
  let requestedReview;
  let dutyKey='',sending=false,requestedAgent=null;
  function resident(){
    const data=index.resident,el=$('.ws-duty');
    el.hidden=!data;
    if(!data)return;
    const tree=index.trees.items.find(t=>t.actor==='resident');
    const linked=data.history.map(h=>h.branch?.id&&state?.graph.nodes.find(n=>n.id===h.branch.id)?.title);
    const pending=data.pending;
    const target=pending&&state?.graph.nodes.find(n=>n.id===pending.target);
    const key=JSON.stringify([data,tree,linked,target?.title]);
    if(key===dutyKey||sending)return;
    dutyKey=key;
    const expanded=el.querySelector('details')?.open;
    const opened=new Set([...el.querySelectorAll('details[open][data-run]')].map(d=>d.dataset.run));
    const evidenceOpen=new Set([...el.querySelectorAll('details[data-run] > .ws-checks[open]')].map(d=>d.parentElement.dataset.run));
    el.replaceChildren();
    const {current:r,history,paused,mode,seq,reason}=data,last=history[0];
    const header=text(el,'div','','ws-head');
    text(header,'b','A','ws-avatar');
    text(header,'h3','常驻 Agent A');
    text(header,'span',mode==='independent'?'独立推进':'监督试跑','ws-duty-mode');
    if(r?.title&&!data.checking)el.dataset.currentTask=r.title;
    else delete el.dataset.currentTask;
    const pause=paused&&!r&&!data.checking?residentPause(data):null;
    text(header,'span',pause?.status||residentStatus(data),'ws-pill'+(!paused&&(r||data.checking)?' fresh':''));
    if(tree)text(header,'code',delivery(tree),'ws-duty-mode');
    const task=text(el,'div','','ws-duty-job');
    text(task,'strong',data.checking?'正在检查工作树':r?r.title+' · '+r.activity:pause?.detail||reason||('下次检查 '+time(data.due)));
    if(r?.target)button(task,'定位目标 ↗',()=>locate(r.target,'resident'));
    let writer,showWriter;
    if(pending?.files.length){
      // Read-only rounds see the same files. Only the latest writable round can
      // have produced the pending set, and it may have aged out of the history.
      const i=history.findIndex(h=>h.readOnly!==true);
      const h=history[i];
      const match=h?.readOnly===false&&h.target===pending.target&&h.files?.length===pending.files.length&&
        pending.files.every(file=>h.files.includes(file));
      const actions=text(el,'div','','ws-duty-job ws-pending');
      text(actions,'strong',pending.files.length+' 个文件待复核'+(target?' · '+target.title:''));
      if(target)button(actions,'定位任务 ↗',()=>locate(target.id,'resident'));
      if(match){
        writer=h;
        showWriter=button(actions,'查看第 '+(h.round??seq-i)+' 轮检查记录',()=>{
          const row=details.querySelectorAll('[data-run]')[i];
          details.open=row.open=row.querySelector('.ws-checks').open=true;
          row.querySelector('summary').focus({preventScroll:true});
          row.scrollIntoView({block:'start'});
        },'ws-open-writer');
      }else text(actions,'small','近期记录中未找到对应的修改轮次');
      text(el,'p',pending.files.join('、'));
    }
    if(r?.note)text(el,'p',r.note);
    if(!r&&last?.output){
      const label=pending?.files.length?'第 '+seq+' 轮 · '+last.title+(last.readOnly?'（只读）':''):'上轮';
      text(el,'p',label+' · '+last.output.summary);
    }
    const stats=(parent,run)=>{
      const u=run?.usage;
      const parts=[run?.model,run?.effort,run?.isolated?(run.readOnly?'隔离只读':'限定文件写入'):'',run?.online?'联网可用':'',run?.searches?'搜索 '+run.searches+' 次':'',run?.resumed?'续用会话':run?'新会话':'',run?.tools?run.tools+' 次操作':''];
      if(u){
        parts.push('本轮 '+(u.totalTokens??u.inputTokens+u.outputTokens).toLocaleString('zh-CN')+' tokens');
        parts.push('输入 '+u.inputTokens.toLocaleString('zh-CN'));
        if(u.inputTokens)parts.push('缓存命中 '+(100*u.cachedInputTokens/u.inputTokens).toFixed(1)+'%');
        parts.push('输出 '+u.outputTokens.toLocaleString('zh-CN'));
      }
      text(parent,'small',parts.filter(Boolean).join(' · '));
    };
    stats(el,r??last);
    const foot=text(el,'div','','ws-duty-job');
    const details=text(el,'details');
    details.open=!!expanded;
    text(details,'summary','目标与运行记录 · 共 '+seq+' 轮');
    text(details,'p',data.goal);
    text(details,'small','独立推进每轮结束 15 分钟后再检查，不设每日上限。监督试跑每轮等待复核。常驻 A 有独立会话和推理设置，不占用画布助手的四个工作位，定时提案另行管理。缓存命中按本轮缓存输入占输入的比例计算。');
    if(tree)text(details,'p',tree.branch+' · '+tree.head.slice(0,7)+' · '+(tree.dirty==null?'未读取':tree.dirty?tree.dirty+' 项修改':'干净'));
    for(const [i,h] of history.entries()){
      const row=text(details,'details');row.dataset.run=h.id;row.open=opened.has(h.id);
      const result=h.output?.outcome==='blocked'?'受阻':h.review?'已核验':h.reason?'待复核':'自测';
      text(row,'summary','#'+(h.round??seq-i)+'　'+time(h.at)+'　'+h.title+' · '+result);
      if(h===writer){
        const review=text(row,'div','','ws-duty-job');
        text(review,'strong','待复核文件 · '+pending.files.join('、'));
        button(review,'返回常驻概览',()=>{
          showWriter.focus({preventScroll:true});
          el.scrollIntoView({block:'start'});
        });
      }
      if(h.output?.summary)text(row,'p',h.output.summary);
      if(h.review){
        const review=text(row,'div','','ws-review');
        text(review,'strong','后来核对的结果');
        text(review,'p',h.review);
      }else if(h.reason)text(row,'p',h.reason);
      if(h.output?.next&&!h.review)text(row,'p','A 建议下一步 · '+h.output.next);
      if(h.branch?.id){
        const label=h.branch.action==='review'?'送交复核':'拆出子任务';
        if(linked[i])button(row,label+' · '+linked[i]+' ↗',()=>locate(h.branch.id,'resident'));
        else text(row,'small',label+' · '+h.branch.title+'（已不在画布）');
      }else if(h.branch?.skipped)text(row,'small','仅保存进展 · '+h.branch.skipped);
      if(h.board?.id){
        const link=text(row,'a','白板 · '+(h.board.action==='start'?'发起':'回复')+'「'+h.board.title+'」 ↗');
        link.href='#whiteboard';
        link.onclick=()=>sessionStorage.setItem('canvas.boardTarget',h.id);
      }else if(h.board?.skipped)text(row,'small','未发到白板 · '+h.board.skipped);
      const checks=text(row,'details','','ws-checks');
      checks.open=evidenceOpen.has(h.id);
      text(checks,'summary','查看 A 的检查过程和用量');
      if(h.output?.evidence)text(checks,'p',h.output.evidence);
      if(h.output?.next&&h.review)text(checks,'p','复核前的建议 · '+h.output.next);
      if(h.review&&h.reason)text(checks,'p','当时的状态 · '+h.reason);
      stats(checks,h);
      if(h.first?.inputTokens)text(checks,'small','首次请求缓存输入 '+h.first.cachedInputTokens.toLocaleString('zh-CN')+' / '+h.first.inputTokens.toLocaleString('zh-CN'));
    }
    const point=index.points.find(x=>x.actor==='resident');
    if(point)button(foot,'最近写入 v'+point.version+' ↗',()=>single(point,true));
    const act=async action=>{
      if(sending||unavailable)return;
      sending=true;markSnapshot();
      try{await request('resident',{action,rev:data.rev})}
      catch(e){el.querySelector('.ws-duty-error').textContent=e.message}
      finally{sending=false;refresh()}
    };
    text(foot,'span',(data.resumable?'会话已保留':'等待首次运行')+' · 累计 '+(data.tokens??0).toLocaleString('zh-CN')+' tokens','ws-duty-mode');
    if(!r&&!paused&&!data.checking)button(foot,'立即检查',()=>act('wake'),'ws-command');
    if(!r||!paused)button(foot,paused?'恢复常驻':'暂停常驻',()=>act(paused?'resume':'pause'),'ws-command');
    text(el,'div','','ws-duty-error');
  }
  async function refresh(){
    if(panel.hidden)return;
    if(loading){rerun=true;return}
    loading=true;retry.disabled=true;
    const token=generation;
    try{
      const next=await request('workspace');
      if(token!==generation||panel.hidden)return;
      const restore=readingPosition();
      index=next;alignWriters();
      cards();resident();feed();
      syncedAt=new Date().toLocaleTimeString('zh-CN',{hour12:false});
      syncStatus('current');
      restore?.();
      if(pendingFocus){pendingFocus();pendingFocus=null;requestedAgent=null}
      if(requestedAgent){
        jumpTo(requestedAgent);
        if(requestedReview&&!duty.hidden){
          const pending=index.resident?.pending;
          if(pending?.files.length&&encodeURIComponent(pending.target)===requestedReview){
            duty.querySelector('.ws-open-writer')?.click();
          }else{
            const notice=$('.ws-missing');
            notice.textContent='原任务已不在待复核列表中，请核对常驻 A 的最新状态。';
            notice.hidden=false;
            panel.scrollTop=0;
          }
        }
        requestedAgent=null;requestedReview=null;
      }
    }catch{
      if(token===generation)syncStatus('lost');
    }finally{
      loading=false;retry.disabled=false;
      if(rerun){rerun=false;refresh()}
    }
  }
  function route(){
    pendingFocus=null;
    requestedReview=/^#worktrees\/resident\/review\/([^/]+)$/.exec(location.hash)?.[1];
    requestedAgent=requestedReview?'resident':/^#worktrees\/([a-z][a-z0-9-]{1,31})$/.exec(location.hash)?.[1];
    panel.hidden=!requestedAgent&&location.hash!=='#worktrees';
    if(!panel.hidden&&visit?.hash===location.hash&&(visit.returning||visit.key&&visit.key===window.navigation?.currentEntry?.key))
      requestedAgent=visit.actor;
    if(location.hash!=='#board')visit=null;
    selectedAgent=null;
    $('.ws-missing').hidden=true;
    if(!panel.hidden&&!requestedAgent)panel.scrollTop=0;
    document.body.classList.toggle('tracking',!panel.hidden);
    generation++;
    if(!panel.hidden){syncStatus('reading');refresh()}
  }
  window.addEventListener('offline',()=>{
    if(!panel.hidden){generation++;syncStatus('lost')}
  });
  window.addEventListener('online',refresh);
  $('.ws-who').onchange=()=>{limit=10;feed();$('.ws-track').scrollLeft=0};
  start.onchange=end.onchange=()=>select(start.value,end.value);
  $('.ws-follow').onclick=latest;
  $('.ws-swap').onclick=()=>select(end.value,start.value);
  $('.ws-pair').onclick=compareAuthors;
  const top=document.querySelector('.top');
  new ResizeObserver(()=>panel.style.setProperty('--ws-top',top.offsetHeight+'px')).observe(top);
  window.addEventListener('hashchange',route);route();
  setInterval(refresh,5000);
  return {connection(lost){
    boardOffline=lost;
    if(!panel.hidden&&!unavailable){showSync('current');summarize()}
  },update(next){
    const titles=new Map(next.graph.nodes.map(n=>[n.id,n.title]));
    questions=new Map();
    const hints=decisionHints(next.board??[]);
    for(const card of next.board??[]){
      if(card.kind!=='talk'||card.closed)continue;
      const asks=pendingAsks(card);
      for(const [i,ask] of asks.entries()){
        const key='ask-'+card.id+'-'+card.posts.indexOf(ask);
        const task=ask.task?' · 关联任务 · '+(titles.get(ask.task)??'已移除'):'';
        const number=asks.length>1?' · 第 '+(i+1)+' 问':'';
        const excerpt=asks.length>1||ask!==card.posts[0]?ask.text.trim().replace(/\s+/g,' '):hints.get(ask)||'';
        const snippet=excerpt.length>64?Array.from(excerpt).slice(0,64).join('')+'…':excerpt;
        const label='待你决定 · '+card.title+number+(snippet?' · '+snippet:'')+task;
        if(!questions.has(ask.author))questions.set(ask.author,[]);
        const subject=excerpt||card.title;
        const topic=subject!==card.title?card.title:'';
        questions.get(ask.author).push({key,label,subject,topic,talk:card.id,at:ask.at});
      }
    }
    const changed=state?.version!==next.version;state=next;
    if(panel.hidden)return;
    if(!unavailable)showSync('current');
    if(index){
      // The turn history can arrive after the initial comparison.
      if(changed){if(alignWriters())lastPair='';feed()}
      const restore=readingPosition();
      cards();resident();markSnapshot();
      restore?.();
    }
    if(changed){
      if(index&&lastPair)showEvidence(+start.value,+end.value);
      refresh();
    }
  }};
}
