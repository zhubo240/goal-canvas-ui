import {pendingAsks,decisionHints} from './talks.js';
import {residentStatus,residentPause,residentPending,residentReviewLink} from './resident-card.js';
import {reporterName,reporterList,reportAge,liveReportText,waitExcerpt,checkMessage,checkStep,checkIssue,checkAlert,checkAttention} from './actors.js';
import {actionSummary,approvalInfo,editInfo,questionInfo,decisionInfo,waitingReports,waitReportHint} from './inbox.js';

const phases={planning:'规划',working:'推进',testing:'验证',waiting:'等待',finished:'已收尾'};
const clock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
const dateTime=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});

// Only compare consecutive successful observations of the same running turn.
// A long tool call can be quiet. This is not a failure or an inbox request.
export function chatObserver(){
  let previous=new Map(),last;
  return (state,at)=>{
    const samples=new Map(),quiet=new Map();
    if(!Number.isFinite(at)||at<last||at-last>30000)previous.clear();
    last=at;
    if(Number.isFinite(at))for(const agent of state.team?.agents??[]){
      if(agent.status!=='running')continue;
      const run=state.live?.find(t=>t.id===agent.turnId);
      if(!run||run.ready||run.queued||run.approvals?.length)continue;
      const preview=state.previews?.find(p=>p.id===run.id);
      const signal=JSON.stringify([agent.name,agent.activity,agent.note,agent.targets,
        run.activity,run.tokens,run.reply?.length,preview?.changes?.length]);
      const prior=previous.get(run.id);
      const since=prior?.signal===signal?prior.since:at;
      samples.set(run.id,{signal,since});
      const minutes=Math.floor((at-since)/60000);
      if(minutes>=5)quiet.set(run.id,minutes);
    }
    previous=samples;
    return quiet;
  };
}

function chats(team,quiet){
  if(!team?.agents?.length)return {text:'对话工作位未知'};
  const slots=team.agents,free=slots.filter(a=>a.status==='idle').length;
  const groups={approving:'待授权',running:'处理中',saving:'保存中'};
  const extra=slots.filter(a=>a.status!=='idle'&&!groups[a.status]).length;
  const active=Object.entries(groups).map(([status,label])=>{
    const names=slots.filter(a=>a.status===status).map(a=>a.name);
    return names.length&&names.join('、')+' '+label;
  });
  const names=slots.filter(a=>quiet?.has(a.turnId)).map(a=>a.name);
  const queued=team.queue?.length;
  const queue=queued&&queued+' 排队';
  const busy=slots.length-free;
  const phase=busy===1&&groups[slots.find(a=>a.status!=='idle').status];
  const details=[...active,extra&&extra+' 未就绪',queue].filter(Boolean);
  return {
    text:['对话位 '+free+'/'+slots.length+' 待命',...details,
      names.length&&names.join('、')+' 本页 5 分钟以上未见变化'].filter(Boolean).join(' · '),
    short:details.length?'对话 '+details.join(' · '):'',
    brief:queued?'对话排队 '+queued:phase?'对话'+phase:busy?'对话占用 '+busy:''
  };
}

function resident(state,now,compact){
  const a=state.residents?.[0];
  if(!a)return state.residentConfigured===false?'未配置':'状态未知';
  let status=residentStatus(a);
  if(a.paused&&!a.current){
    status=residentPause(a).status;
  }else if(a.current?.title&&!a.checking){
    status+=' · '+shortTask(a.current.title,compact?14:24);
  }else if(!a.checking&&!a.paused&&!a.current){
    const today=new Date(now).toDateString()===new Date(a.due).toDateString();
    status=!a.due?'下次检查未定':a.due<=now?'已到检查时间':
      (compact?'下次 ':'下次检查 ')+(today?clock:dateTime).format(a.due);
    if(a.reason==='等待可推进的目标')status='等待可推进的目标 · '+status;
  }
  return status;
}

function reportRows(reports,talks=[]){
  const byId=new Map(reports?.map(r=>[r.actor,r]));
  // An explicit question can precede the author's first status report.
  const askers=talks.flatMap(pendingAsks).map(p=>({actor:p.author}));
  return reporterList([...(reports??[]),...askers]).map(([id,name])=>{
    const r=byId.get(id);
    const phase=!r?.at?(reports?'暂无报告':'状态未知'):
      r.desktop?'桌面有新进度':r.automatic?'自动检查中':
      r.expired&&r.phase!=='finished'?'已过期':phases[r.phase]||'未知';
    const issue=checkAttention(r);
    const status=issue||checkIssue(r)||phase;
    const label=name+' '+(r?.expired&&r.phase==='finished'?'上次':'')+status;
    const rank=issue?0:r?.fresh?(r.phase==='waiting'?0:1):2;
    const recent=r?.phase==='finished'&&!r.expired&&!issue;
    const group=rank===0?(r.automatic?'检查结果未知':issue?'检查异常':'等待'):rank===1?'工作中':recent?'近期收尾':'暂无近况';
    // Keep active names stable as heartbeats arrive. Sort past reports by recency.
    const order=rank===2&&!recent?3:rank;
    return {id,name,r,label,rank,status,group,order};
  }).sort((a,b)=>a.order-b.order||(a.rank===2?(b.r?.at??0)-(a.r?.at??0):0));
}

// Approximate full-width characters so a Latin project name doesn't use
// the whole excerpt before the actual task starts.
function shortTask(title,limit){
  let text='',width=0;
  for(const char of title){
    width+=char.codePointAt(0)<128?0.55:1;
    if(width>limit)return text.trimEnd()+'…';
    text+=char;
  }
  return text;
}

// Budget the excerpts together. A wait must not erase another person's task,
// and a shared task must apply to everyone named in the current group.
function taskSummary(rows,titles,compact){
  const active=rows.filter(row=>row.rank<2);
  if(!active.length)return rows;
  const shared=active.length>1&&active[0].task&&active.every(row=>row.task===active[0].task);
  const waits=active.filter(row=>row.waiting).length;
  const dense=compact&&active.length===3;
  const crowded=active.length>3;
  const reasonLimit=dense?9:waits===1?(compact?16:32):(compact?10:16);
  const limit=shared||active.length===1?(compact?16:26):crowded?(compact?8:14):dense?9:compact?12:22;
  return rows.map(row=>{
    if(row.rank===2)return row;
    let excerpt=checkStep(row.r);
    if(row.waiting){
      excerpt=waitExcerpt(row.r.title,crowded&&waits>1?(compact?9:14):reasonLimit);
    }else if(!shared&&row.task)excerpt=shortTask(titles.get(row.task),limit);
    else if(!row.task&&!excerpt)excerpt=shortTask(liveReportText(row.r),limit);
    const common=shared&&row===active[0]?shortTask(titles.get(row.task),limit):'';
    return {...row,excerpt,shared:common};
  });
}

// Match the report filters. A stale finish is no longer a recent finish,
// and an overdue automatic check stays in the attention section.
function pastParts(rows){
  const past=rows.filter(row=>row.rank===2);
  if(!past.length)return [];
  const groups=Map.groupBy(past,row=>row.group);
  if(groups.get('近期收尾')?.length===rows.length)return [{text:'全部已上报收尾',group:'近期收尾'}];
  return Array.from(groups,([group,members])=>({group,text:group+' '+members.length}));
}

function reportPhase({r,rank}){
  return checkAlert(r)||(rank===0?'waiting':rank===1?'current':'past');
}

// All waits and check alerts are already accounted for before this cut.
// Preserve the remaining work phases, naming small groups when space allows.
function remainingWork(rows){
  return [...Map.groupBy(rows,row=>row.status)].flatMap(([status,group])=>{
    const names=group.map(row=>row.name).join('、');
    if(names.length>12)return [{text:'另有 '+group.length+' 位'+status,phase:'current'}];
    return group.map(row=>({text:row.label,phase:'current',actor:row.id}));
  });
}

function reportParts(rows,compact=false){
  const shared=rows.find(row=>row.shared)?.shared;
  const common=shared?[{text:'共同任务 · '+shared}]:[];
  const describe=row=>row.waiting&&row.excerpt?.startsWith('等待')?
    row.name+' '+row.excerpt:row.label+(row.excerpt?'（'+row.excerpt+'）':'');
  const part=row=>({text:describe(row),phase:reportPhase(row),actor:row.id});
  if(rows.length>4){
    const current=rows.filter(row=>row.rank<2);
    const attention=current.filter(row=>row.rank===0);
    const names=[];
    if(attention.length>3){
      // Do not bury waiting or failed checks behind the three-name limit.
      for(const [status,group] of Map.groupBy(attention,row=>row.status)){
        // Failure and interruption share a filter. Link only exact counts.
        const filter=group[0].group;
        const complete=attention.filter(row=>row.group===filter).length===group.length;
        names.push({text:group.length+' 位'+status,phase:reportPhase(group[0]),group:complete?filter:undefined});
      }
      // Counts alone conceal who hit a failure and who is still running.
      const issues=attention.filter(row=>!row.waiting);
      const waiting=attention.filter(row=>row.waiting);
      const running=current.filter(row=>row.rank===1);
      names.push(...issues.slice(0,2).map(part));
      if(waiting.length)names.push(part(waiting[0]));
      if(running.length)names.push(part(running[0]),...remainingWork(running.slice(1)));
    }else{
      // Short names are often cheaper to show than the overflow message.
      const labels=current.map(row=>row.label);
      const limit=compact?50:72;
      let shown=Math.min(3,labels.length);
      while(shown<labels.length&&labels.slice(0,shown+1).join(' · ').length<=limit)shown++;
      names.push(...current.slice(0,shown).map(part),...remainingWork(current.slice(shown)));
    }
    return [...names,...common,...pastParts(rows).map(part=>({...part,phase:'past'})),{text:'共 '+rows.length+' 位协作者'}];
  }
  return rows.map(row=>{
    const item=part(row);
    if(!compact&&row.r?.at)item.text+=' '+clock.format(row.r.at);
    return item;
  }).concat(common);
}

// Measure the natural content, including wrapping, independently of the
// scroll area. Expanding overlays the canvas without changing its camera.
function fitOverview(root,openQuestion,openGroup){
  const shell=document.createElement('div'),scroll=document.createElement('div');
  shell.className='ov-shell';scroll.className='ov-scroll';
  const summary=document.createElement('div');
  summary.className='ov-summary';
  summary.hidden=true;
  summary.innerHTML=`<button type="button" aria-haspopup="dialog" aria-controls="inbox"></button>
    <a href="#agents/plans"></a>
    <button type="button" popovertarget="ov-people"></button>
    <a href="#agents/resident" hidden></a>
    <a href="#agents/chat" hidden></a>
    <a class="ov-file-review" hidden></a>
    <button type="button" aria-controls="overview"></button>`;
  let inbox=summary.firstElementChild;
  const [,plans,reports,duty,chat,files,toggle]=summary.children;
  root.before(shell);shell.append(summary,scroll);scroll.append(root);
  function bindInbox(added){
    // A newly arrived or withdrawn question must not redirect a pending click.
    if(inbox.dataset.added!==added){
      const next=inbox.cloneNode(false);
      if(document.activeElement===inbox)toggle.focus({preventScroll:true});
      inbox.replaceWith(next);
      inbox=next;
      inbox.dataset.added=added;
    }
    inbox.onclick=()=>{
      expand(false);
      if(added)openQuestion(added);
      else document.querySelector('#inbox-toggle').click();
    };
  }
  reports.onclick=event=>{
    const group=event.target.dataset.filter;
    expand(false);
    if(group)openGroup(event,group);
  };
  let filters={};
  let choices=[],previous,requestSubject='';
  function fitCounts(){
    if(summary.hidden)return;
    files.hidden=true;
    // Measure the real buttons together. Keep their full names available
    // to screen readers even when only the totals fit.
    for(const [tasks,agents,resident,slots] of choices){
      chat.hidden=!slots;
      chat.textContent=slots||'';
      duty.hidden=!resident;
      duty.textContent=resident||'';
      reports.hidden=!agents;
      inbox.textContent=tasks||'状态未知';
      reports.textContent=agents;
      if(summary.scrollWidth<=summary.clientWidth)break;
    }
    // Decorate the chosen variant after measuring. Combined counts have
    // no single matching filter and keep opening the whole roster.
    if(!reports.hidden){
      const line=document.createElement('span');
      for(const text of reports.textContent.split(' · ')){
        if(line.childNodes.length)line.append(' · ');
        const unit=document.createElement('bdi');
        unit.textContent=text;
        if(Object.hasOwn(filters,text))unit.dataset.filter=filters[text];
        line.append(unit);
      }
      reports.replaceChildren(line);
    }
    // Spend only the remaining width on the question. Never evict a signal
    // or shorten the author to make a longer preview fit.
    if(requestSubject){
      const base=inbox.textContent;
      const chars=Array.from(requestSubject);
      inbox.textContent=base+' · '+requestSubject;
      if(summary.scrollWidth>summary.clientWidth){
        let low=3,high=chars.length-1,best=base;
        while(low<=high){
          const mid=Math.floor((low+high)/2);
          inbox.textContent=base+' · '+chars.slice(0,mid).join('').trimEnd()+'…';
          if(summary.scrollWidth<=summary.clientWidth){
            best=inbox.textContent;
            low=mid+1;
          }else high=mid-1;
        }
        inbox.textContent=best;
      }
    }
    // Optional review must not displace live work or requests.
    if(files.textContent){
      files.hidden=false;
      if(summary.scrollWidth>summary.clientWidth)files.hidden=true;
    }
  }
  function expand(open){
    shell.classList.toggle('expanded',open);
    toggle.setAttribute('aria-expanded',String(open));
    toggle.textContent=open?'收起概况 ▴':'展开概况 ▾';
    fitCounts();
  }
  function measure(){
    const overflow=root.offsetHeight>shell.clientHeight+1;
    summary.hidden=!overflow;
    if(!overflow)expand(false);
    else fitCounts();
  }
  const observer=new ResizeObserver(measure);
  observer.observe(root);observer.observe(shell);
  toggle.onclick=()=>expand(!shell.classList.contains('expanded'));
  window.addEventListener('hashchange',()=>expand(false));
  document.addEventListener('pointerdown',event=>{
    if(shell.classList.contains('expanded')&&!shell.contains(event.target))expand(false);
  });
  shell.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&shell.classList.contains('expanded')){
      expand(false);toggle.focus();
    }
  });
  root.addEventListener('click',()=>expand(false));
  expand(false);
  const fit=(plan,review,{subject,context='',added='',groups={}},...labels)=>{
    const [tasks,agents,resident,slots]=labels[0];
    const key=JSON.stringify([plan,review,subject,context,added,groups,labels]);
    if(previous===key)return;
    previous=key;
    bindInbox(added);
    filters=groups;
    choices=labels;
    requestSubject=subject;
    files.textContent=review?.short||'';
    files.title=files.ariaLabel=review?.label||'';
    if(review)files.href=review.href;
    else files.removeAttribute('href');
    plans.hidden=!plan;
    plans.textContent=plan||'';
    plans.ariaLabel='查看待审核计划，'+plan;
    inbox.disabled=!tasks;
    inbox.title=inbox.ariaLabel=tasks?'打开收件箱，'+tasks+(subject?' · '+subject:'')+(context?' · '+context:''):'状态未知';
    duty.title=duty.ariaLabel=resident||'';
    chat.title=chat.ariaLabel='查看对话工作位，'+(slots||'');
    reports.title=reports.ariaLabel='查看协作报告，'+agents;
    fitCounts();
  };
  return {fit,measure};
}

export function createOverview(inspect,locate,openBatch,openReviews,openQuestion,questionExcerpt){
  const root=document.querySelector('#overview'),get=q=>root.querySelector(q);
  const {fit,measure}=fitOverview(root,openQuestion,openGroup);
  let inbox=get('.ov-inbox'),inboxKey='';
  const status=get('span'),due=get('.ov-due'),chat=get('.ov-chat');
  const duty=get('.ov-resident'),reports=get('.ov-reports');
  const fileReview=document.createElement('a');
  fileReview.className='ov-file-review';
  fileReview.hidden=true;
  duty.after(fileReview);
  let pendingReview;
  const questions=get('.ov-questions'),decisions=get('.ov-decisions');
  const plans=get('.ov-plans'),reviews=get('.ov-reviews'),paused=get('.ov-paused'),holds=get('.ov-holds');
  const people=document.querySelector('#ov-people'),list=people.querySelector('div');
  const counts=document.createElement('small');
  counts.className='ov-counts';
  counts.setAttribute('role','group');
  counts.ariaLabel='按协作者状态筛选';
  people.querySelector('header').append(counts);
  const decisionsOnly='只看待决定';
  let selectedGroup='',resuming=false,reportSource;
  function drawGroups(groups){
    if(selectedGroup&&!groups.has(selectedGroup)){
      selectedGroup='';
      people.scrollTop=0;
    }
    const buttons=new Map([...counts.children].map(el=>[el.dataset.group,el]));
    const focused=counts.contains(document.activeElement);
    const entries=[['',rows],...groups];
    entries.forEach(([group,members],i)=>{
      let button=buttons.get(group);
      if(!button){
        button=document.createElement('button');
        button.type='button';
        button.dataset.group=group;
        button.onclick=()=>{
          selectedGroup=group;
          drawReports();
          people.scrollTop=0;
        };
      }
      buttons.delete(group);
      if(counts.children[i]!==button)counts.insertBefore(button,counts.children[i]??null);
      show(button,(group||'全部')+' '+members.length+(group===decisionsOnly?' 位':''));
      button.setAttribute('aria-pressed',String(group===selectedGroup));
    });
    for(const button of buttons.values())button.remove();
    if(focused&&!counts.contains(document.activeElement))counts.firstElementChild.focus({preventScroll:true});
  }
  // The workspace scrolls independently. Keep the way back in the fixed navigation.
  const back=document.createElement('button');
  back.type='button';back.className='ov-back';back.hidden=true;
  back.textContent='‹ 返回协作报告';
  document.querySelector('#board-link').after(back);
  let origin;
  const center=document.querySelector('#center');
  function trackReport(event){
    const link=event.target.closest('#ov-people a[href^="#worktrees"],.ac-reports a');
    if(!link||event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return;
    const manager=event.currentTarget===center;
    const offset=link.getBoundingClientRect().top;
    const hash=link.hash;
    back.textContent=manager?'‹ 返回管理中心':'‹ 返回协作报告';
    origin={hash,key:window.navigation?.currentEntry?.key,manager,
      resume:manager?()=>{
        if(center.hidden||document.querySelector(':modal'))return;
        const current=center.querySelector('.ac-reports a[href="'+CSS.escape(hash)+'"]');
        const target=current??center.querySelector('.ac-reports a');
        if(!target)return;
        center.scrollTop+=target.getBoundingClientRect().top-offset;
        target.focus({preventScroll:true});
      }:bookmark(link.closest('article'))};
  }
  people.addEventListener('click',trackReport);
  center.addEventListener('click',trackReport);
  back.onclick=()=>{
    if(!origin)return;
    // Reuse the original entry when it is still immediately behind this one.
    const nav=window.navigation;
    if(origin.key&&nav.entries()[nav.currentEntry.index-1]?.key===origin.key){
      history.back();
      return;
    }
    origin.returning=true;
    location.hash=origin.manager?'agents':'board';
  };
  window.addEventListener('hashchange',()=>{
    people.hidePopover();
    const nav=window.navigation;
    const key=nav?.currentEntry?.key;
    back.hidden=!origin||location.hash!==origin.hash||!!origin.entry&&origin.entry!==key;
    if(!origin)return;
    if(!back.hidden){origin.entry=key;return}
    // A task visit may return through this exact worktree history entry.
    if(!origin.returning&&location.hash==='#board'&&origin.entry&&
       nav.entries()[nav.currentEntry.index-1]?.key===origin.entry)return;
    const previous=origin;
    origin=null;
    // Direct jumps from a worktree to a task must leave the canvas unobstructed.
    if(previous.returning||previous.key&&previous.key===window.navigation?.currentEntry?.key)
      requestAnimationFrame(previous.resume);
  });
  const narrow=matchMedia('(max-width:780px)');
  const tiny=matchMedia('(max-width:360px)');
  for(const size of [narrow,tiny])size.addEventListener('change',()=>{if(pulse?.at)paint()});
  let rows=[];
  function bookmark(row,control,target){
    const actor=row?.dataset.actor,group=selectedGroup,opener=reportSource;
    const offset=(row??list).getBoundingClientRect().top-people.getBoundingClientRect().top;
    return ()=>{
      if(!pulse?.at||!reports.getClientRects().length||document.querySelector(':modal'))return;
      // Return to the same report even if it changed status during the visit.
      const stillIncluded=group===decisionsOnly?
        items?.talks.some(card=>pendingAsks(card).some(ask=>ask.author===actor)):
        rows.find(r=>r.id===actor)?.group===group;
      selectedGroup=actor&&!stillIncluded?'':group;
      // The worktree or task can leave focus on a now hidden page. Give
      // Escape a visible destination, even if the compact bar disappeared.
      if(opener!==reports)measure();
      const source=opener?.getClientRects().length?opener:reports;
      source.focus({preventScroll:true});
      source.scrollIntoView({block:'nearest'});
      resuming=true;
      try{people.showPopover({source})}finally{resuming=false}
      if(!actor){
        people.scrollTop+=list.getBoundingClientRect().top-people.getBoundingClientRect().top-offset;
        people.querySelector('header a').focus({preventScroll:true});
        return;
      }
      const current=rows.find(item=>item.id===actor);
      const entry=list.querySelector('[data-actor="'+CSS.escape(actor)+'"]');
      if(!entry){people.querySelector('header a').focus();return}
      // A report may have moved or switched tasks during the visit.
      const button=control==='decision'?entry.querySelector('[data-ask="'+CSS.escape(target)+'"]'):
        control==='reviews'?entry.querySelector('[data-review-scope="'+target+'"]'):
        current?.r?.target===target?entry.querySelectorAll('.ov-target button')[control]:null;
      const focus=button?.getClientRects().length?button:control==='decision'?
        unavailable(entry,'原问题已不再待答。'):control==='reviews'?
        unavailable(entry,reviewGone(entry)):entry.querySelector('a');
      people.scrollTop+=entry.getBoundingClientRect().top-people.getBoundingClientRect().top-offset;
      focus.focus({preventScroll:true});
      const box=focus.getBoundingClientRect();
      if(box.top<people.querySelector('header').getBoundingClientRect().bottom||
         box.bottom>people.getBoundingClientRect().bottom)focus.scrollIntoView({block:'center'});
    };
  }
  function visit(row,control,target,go){
    const resume=bookmark(row,control,target);
    people.hidePopover();
    go(target,resume);
  }
  function unavailable(row,text){
    const note=document.createElement('small');
    note.textContent=text;
    row.append(note);
    row.tabIndex=-1;
    row.ariaLabel=row.querySelector('b').textContent+'，'+text;
    row.addEventListener('blur',()=>{
      note.remove();
      row.removeAttribute('aria-label');
      row.removeAttribute('tabindex');
    },{once:true});
    return row;
  }
  // The original question can predate later comments or report updates.
  function askTime(asks){
    const at=asks[0]?.at;
    if(!Number.isFinite(at))return '';
    const year=new Date(at).getFullYear();
    const prefix=year===new Date(pulse.at).getFullYear()?'':year+'/';
    return ' · '+(asks.length>1?'首问 ':'提问 ')+prefix+dateTime.format(at);
  }
  function drawDecisions(row,links){
    const group=row.querySelector('.ov-asks');
    const existing=new Map([...group.children].map(button=>[button.dataset.ask,button]));
    links.forEach(({key,title,question,time,task,note},i)=>{
      let button=existing.get(key);
      if(!button){
        button=document.createElement('button');
        button.type='button';
        button.dataset.ask=key;
        button.setAttribute('aria-haspopup','dialog');
        button.onclick=()=>visit(row,'decision',key,openQuestion);
      }
      existing.delete(key);
      if(group.children[i]!==button)group.insertBefore(button,group.children[i]??null);
      const context=task?'\n关联任务 · '+task:'';
      const detail=question?'\n'+shortTask(question,42):'';
      const caption=(note||'待你决定')+' · '+shortTask(title,22)+time;
      show(button,caption+detail+context,[note,title+time,question].filter(Boolean).join('\n')+context);
    });
    for(const button of existing.values())button.remove();
    group.hidden=!links.length;
  }
  function reviewGone(row){
    return row.querySelector('.ov-review-source')?'该来源的这组任务已变化，请重新选择。':'该来源已无可复核项。';
  }
  function drawReviewLinks(row,name,sizes){
    let bar=row.querySelector('.ov-review-links');
    if(!sizes){bar?.remove();return}
    if(!bar){
      bar=document.createElement('div');
      bar.className='ov-review-links';
      row.append(bar);
    }
    const options=[['all','最近进展 · 可复核'],['held','保留'],['paused','暂停计时'],['timed','预计自动完成']];
    const existing=new Map([...bar.children].map(button=>[button.dataset.reviewScope,button]));
    let index=0;
    for(const [scope,label] of options){
      const count=sizes[scope];
      if(!count)continue;
      let button=existing.get(scope);
      if(!button){
        button=document.createElement('button');
        button.type='button';
        button.dataset.reviewScope=scope;
        button.className=scope==='all'?'ov-review-source':'ov-review-group';
        button.setAttribute('aria-haspopup','dialog');
        button.onclick=()=>visit(row,'reviews',scope,(key,resume)=>openReviews(name,resume,key));
      }
      existing.delete(scope);
      if(bar.children[index]!==button)bar.insertBefore(button,bar.children[index]??null);
      index++;
      const caption=label+' '+count;
      show(button,caption,'查看最近由 '+name+' 更新进展或证据的任务 · '+caption);
      button.ariaLabel=name+' 最近进展，'+(scope==='all'?'可复核 '+count:caption)+' 项';
    }
    for(const button of existing.values())button.remove();
  }
  function drawReports(){
    const focused=document.activeElement;
    const active=list.contains(focused)&&focused.closest('article');
    const top=active&&focused.getBoundingClientRect().top;
    const titles=new Map(state.graph.nodes.map(n=>[n.id,n.title]));
    // Each question keeps its own task and stable post key, including
    // follow-ups by the same author within a single inbox discussion.
    const requests=new Map(),hints=decisionHints(items?.talks??[]);
    for(const card of items?.talks??[]){
      const asks=pendingAsks(card);
      const {added}=decisionInfo(card);
      for(const ask of asks){
        const id=ask.author;
        if(!requests.has(id))requests.set(id,[]);
        const key='ask-'+card.id+'-'+card.posts.indexOf(ask);
        const task=ask.task&&(titles.get(ask.task)??'已不在画布上');
        const question=asks.length>1||ask!==card.posts[0]?questionExcerpt(ask.text):hints.get(ask)||'';
        const note=added.includes(ask)?'写草稿后新增':card.replyDraft?.note;
        requests.get(id).push({key,title:card.title,question,time:askTime([ask]),task,note});
      }
    }
    const groups=Map.groupBy(rows,row=>row.group);
    // Use the inbox schedule and the writer of the latest saved progress,
    // independent of a live assignment or who chose to hold the result.
    const reviews=new Map();
    for(const scope of ['held','paused','timed']){
      for(const {progress} of items?.schedule[scope]??[]){
        if(!progress)continue;
        if(!reviews.has(progress.author))reviews.set(progress.author,{all:0,held:0,paused:0,timed:0});
        const sizes=reviews.get(progress.author);
        sizes.all++;
        sizes[scope]++;
      }
    }
    const asking=rows.filter(row=>requests.has(row.id));
    drawGroups(asking.length?new Map([[decisionsOnly,asking],...groups]):groups);
    const onlyAsks=selectedGroup===decisionsOnly;
    const existing=new Map(Array.from(list.children,el=>[el.dataset.actor,el]));
    const ordered=rows.toSorted((a,b)=>Number(requests.has(b.id))-Number(requests.has(a.id)));
    ordered.forEach(({id,name,r,label,rank,group},i)=>{
      let row=existing.get(id);
      if(!row){
        row=document.createElement('article');
        row.dataset.actor=id;
        row.innerHTML='<div><a><b></b> ↗</a><time></time></div><div class="ov-asks"></div><p></p><div class="ov-target"></div>';
        const link=row.querySelector('a');
        link.href='#worktrees/'+id;
        link.title='查看 '+name+' 的工作树和最近写入';
      }
      existing.delete(id);
      if(list.children[i]!==row)list.insertBefore(row,list.children[i]??null);
      row.hidden=onlyAsks?!requests.has(id):!!selectedGroup&&group!==selectedGroup;
      row.dataset.phase=onlyAsks?'decision':reportPhase({r,rank});
      show(row.querySelector('b'),onlyAsks?name:label);
      drawDecisions(row,requests.get(id)??[]);
      show(row.querySelector('time'),!onlyAsks&&r?.at?reportAge(pulse.at,r.at):'',r?.at?dateTime.format(r.at):'');
      show(row.querySelector('p'),onlyAsks?'':r?.desktop?'查看工作树了解桌面进度':r?.title?(rank===2?'上次报告 · ':'')+checkMessage(r):'');
      drawReviewLinks(row,name,onlyAsks?null:reviews.get(name));
      const target=row.querySelector('.ov-target');
      const title=titles.get(r?.target);
      // A pressed button belongs to a single task, even across a live refresh.
      const taskId=title?r.target:'';
      if(target.dataset.task!==taskId){
        target.dataset.task=taskId;
        target.innerHTML=title?'<button type="button"></button><button type="button">定位</button>':'';
      }
      target.hidden=onlyAsks||!title;
      if(title){
        const [task,jump]=target.children;
        show(task,(rank===2?'上次任务 · ':'查看任务 · ')+title);
        task.onclick=()=>visit(row,0,r.target,inspect);
        jump.ariaLabel='在画布上定位「'+title+'」';
        jump.onclick=()=>visit(row,1,r.target,locate);
      }
    });
    for(const row of existing.values())row.remove();
    if(!active)return;
    if(!active.isConnected||active.hidden){
      counts.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
      return;
    }
    // Reordering can detach focus. If the old task disappeared, land on a
    // non-actionable row so Enter cannot trigger a different action.
    const next=focused.isConnected?focused:unavailable(active,focused.dataset.ask?'原问题已不再待答。':focused.dataset.reviewScope?
      reviewGone(active):'关联任务已变化，请重新选择。');
    if(next!==document.activeElement)next.focus({preventScroll:true});
    const edge=people.querySelector('header').getBoundingClientRect().bottom;
    if(top>=edge&&top<people.getBoundingClientRect().bottom)
      people.scrollTop+=next.getBoundingClientRect().top-top;
  }
  people.addEventListener('beforetoggle',e=>{
    // Reset while the popover still has a scroll box. Explicit return
    // paths restore their saved row offset after reopening.
    if(e.newState!=='open'){
      people.scrollTop=0;
      return;
    }
    reportSource=e.source??document.activeElement?.closest('[popovertarget="ov-people"]');
    if(!resuming)selectedGroup='';
    drawReports();
  });
  function openGroup(event,group){
    if(people.matches(':popover-open'))return;
    event.preventDefault();
    people.showPopover({source:event.currentTarget});
    const filter=counts.querySelector('[data-group="'+CSS.escape(group)+'"]');
    if(!filter)return;
    filter.click();
    filter.focus({preventScroll:true});
  }
  // A named status opens the same full roster at that person. Keep the
  // generic shortcut and keyboard activation as entry points to the list.
  reports.addEventListener('click',event=>{
    if(event.target.dataset.filter)return openGroup(event,event.target.dataset.filter);
    const actor=event.target.closest('[data-reporter]')?.dataset.reporter;
    if(!actor||people.matches(':popover-open'))return;
    event.preventDefault();
    people.showPopover({source:reports});
    const row=list.querySelector('[data-actor="'+CSS.escape(actor)+'"]');
    if(!row)return;
    const header=people.querySelector('header');
    const top=getComputedStyle(header).position==='sticky'?header.getBoundingClientRect().bottom:people.getBoundingClientRect().top;
    people.scrollTop+=row.getBoundingClientRect().top-top-4;
    row.tabIndex=-1;
    row.focus({preventScroll:true});
  });
  let items,state,pulse,ready,quiet,slots={};
  let firstLink=document.createElement('button');
  firstLink.type='button';
  firstLink.className='ov-first';
  firstLink.hidden=true;
  due.after(firstLink);
  due.setAttribute('aria-haspopup','dialog');
  due.setAttribute('aria-controls','inbox');
  function showPlans(){
    show(plans,ready===null?'计划数量未知':ready?'待审核计划 '+ready:'','查看推进计划，批准后才会执行');
  }
  // The total opens the whole inbox, but a named preview invites a click
  // on a particular request. Cancel pending clicks when that identity changes.
  function bindPreview(key){
    if(key===inboxKey)return;
    inboxKey=key;
    inbox=replaceShortcut(inbox);
  }
  function replaceShortcut(button){
    const focused=document.activeElement===button;
    const next=button.cloneNode(false);
    next.onclick=button.onclick;
    button.replaceWith(next);
    if(focused){
      root.tabIndex=-1;
      root.focus({preventScroll:true});
    }
    return next;
  }
  function show(el,value,title=''){
    if(!el)return;
    el.hidden=!value;
    if(el.textContent!==value)el.textContent=value;
    if(el.title!==title)el.title=title;
  }
  // Keep the total as the all-items shortcut. Each additional button owns a
  // fixed set of keys, even if another request arrives during the click.
  const shortcuts=document.createElement('div');
  shortcuts.className='ov-approvals';
  shortcuts.setAttribute('role','group');
  shortcuts.setAttribute('aria-label','按助手查看授权');
  shortcuts.hidden=true;
  inbox.after(shortcuts);
  function showApprovals(requests){
    const multiple=requests.length>1;
    const existing=new Map([...shortcuts.children].map(button=>[button.dataset.batch,button]));
    const lines=[];
    for(const group of Map.groupBy(requests,a=>a.turn.id).values()){
      const {turn}=group[0];
      const info=group.map(a=>approvalInfo(state,a));
      const {agent,tasks,removed}=info[0];
      const kinds=Map.groupBy(info,a=>a.kind);
      const operations=[...kinds].map(([kind,rows])=>kind+(rows.length>1?' ×'+rows.length:'')).join('、');
      const limit=multiple?(narrow.matches?8:15):(narrow.matches?14:24);
      const task=tasks.length?shortTask(tasks[0],limit)+(tasks.length>1?' 等 '+tasks.length+' 项':''):'';
      const context=[task,removed].filter(Boolean).join(' · ');
      const label=agent+' '+operations+(context?'（'+context+'）':'');
      const hint=[agent,...[...kinds].map(([kind,rows])=>kind+'（'+rows[0].scope+'）'),...tasks,removed].filter(Boolean).join(' · ');
      lines.push({label,hint});
      if(!multiple)continue;
      const keys=group.map(a=>a.key);
      const id=JSON.stringify([turn.id,keys]);
      let button=existing.get(id);
      if(!button){
        button=document.createElement('button');
        button.type='button';button.className='urgent';button.dataset.batch=id;
        const run={id:turn.id,agent:turn.agent,approvals:keys.map(key=>({key}))};
        button.onclick=()=>openBatch(run);
        shortcuts.insertBefore(button,shortcuts.children[lines.length-1]??null);
      }
      existing.delete(id);
      show(button,label,hint);
    }
    for(const button of existing.values())button.remove();
    shortcuts.hidden=!multiple;
    return lines;
  }
  // Reuse only buttons for the same request. A disappearing item must not
  // redirect a keyboard activation to the next question in the list.
  function requestLinks(group,requests,preview){
    const single=requests.length===1&&items.urgent===1;
    group.hidden=!requests.length||single;
    if(group.hidden){
      group.replaceChildren();
      return single?preview(requests[0]):null;
    }
    const existing=new Map([...group.children].map(el=>[el.dataset.request,el]));
    requests.slice(0,3).forEach((request,i)=>{
      const info=i===2?null:preview(request);
      const previous=existing.get(request.id);
      const reuse=previous&&(previous.dataset.added||'')===(info?.added||'');
      const button=reuse?previous:document.createElement('button');
      if(reuse)existing.delete(request.id);
      if(info?.added)button.dataset.added=info.added;
      button.type='button';button.className='urgent';button.dataset.request=request.id;
      if(i===2)show(button,'另 '+(requests.length-2)+' 项 ↗','跳到下一项，继续查看');
      else{
        const {text,label}=info;
        show(button,(i?'':group.ariaLabel+' '+requests.length+' · ')+text,label);
      }
      if(group.children[i]!==button)group.insertBefore(button,group.children[i]??null);
    });
    for(const button of existing.values())button.remove();
    return null;
  }
  function decisionPreview(card){
    const info=decisionInfo(card);
    const pending=info.added.length?info.added:pendingAsks(card);
    const follow=pending.length===1&&pending[0]!==card.posts[0]?pending[0]:null;
    const question=follow?questionExcerpt(follow.text):'';
    // Existing drafts still open at the reply controls unless a newer ask arrived.
    const target=info.firstAddedKey||(follow&&!card.replyDraft?'ask-'+card.id+'-'+card.posts.indexOf(follow):'');
    return {...info,pending,question,target};
  }
  function updateInbox(){
    const waits=waitingReports(pulse.reports);
    const waiting=waits.length;
    const heldEdit=items?.held[0];
    const edit=items?.urgent===1&&(heldEdit?editInfo(state,heldEdit.turn,heldEdit.index):
      items.conflicts.length?editInfo(state,items.conflicts[0]):null);
    if(items){
      // A collaborator's status is not a request. Preserve both totals if
      // the itemized summary would be clipped by the disclosure button.
      const checks=(pulse.reports??[]).filter(checkAttention);
      const unknown=checks.filter(r=>r.automatic).length;
      const failed=checks.length-unknown;
      const join=(...parts)=>parts.filter(Boolean).join(' · ');
      const tasks=join(items.approvals.length&&'授权 '+items.approvals.length,
        items.questions.length&&'答复 '+items.questions.length,items.talks.length&&'决定 '+items.talks.length,
        (items.held.length+items.conflicts.length)&&'核对 '+(items.held.length+items.conflicts.length));
      const plan=ready===null?'计划未知':ready&&'计划 '+ready;
      const groups={};
      function signal(group,text){
        if(text)groups[text]=group;
        return text;
      }
      const agents=join(signal('等待',waiting&&'协作者等待 '+waiting),
        signal('检查异常',failed&&'检查异常 '+failed),signal('检查结果未知',unknown&&'检查结果未知 '+unknown));
      const total=!items.urgent&&ready!==0?'收件箱':'待办 '+items.urgent;
      // Preserve the most detailed urgency labels that fit. Use spare room
      // for live work, keeping resident and collaborator destinations separate.
      const active=rows.filter(row=>row.rank===1);
      const working=signal('工作中',active.length?'协作中 '+active.length:'');
      const a=state.residents?.[0];
      const duty=a&&(a.current||a.checking||a.paused)?'常驻 A '+residentStatus(a):'';
      const pause=a?.paused&&!a.current?'常驻 A '+residentPause(a).status:'';
      const past=!working&&!agents&&rows.some(row=>row.group==='近期收尾')?pastParts(rows).map(p=>signal(p.group,p.text)).join(' · '):'';
      const variants=label=>{
        const full=join(agents,working);
        const options=[];
        if(past)options.push([label,past,duty]);
        if(active.length===1)options.push([label,join(agents,active[0].label),duty]);
        if(working&&duty)options.push([label,full,duty]);
        if(duty)options.push([label,agents,duty]);
        if(working)options.push([label,full]);
        options.push([label,agents]);
        return options;
      };
      // A nearby active reporter may be unrelated to the request. Use spare
      // width for its author without displacing any other status or count.
      const talk=items.urgent===1&&items.talks[0];
      const ask=items.urgent===1&&items.questions.length?questionInfo(state,items.questions[0]):null;
      const permission=items.urgent===1&&items.approvals.length?approvalInfo(state,items.approvals[0]):null;
      const info=talk&&decisionPreview(talk);
      const author=info?info.source:ask?.agent||permission?.agent||edit?.source;
      const added=info?.target;
      const count=info?pendingAsks(talk).length:0;
      const brief=info?.firstAddedKey?'新增 '+info.added.length+' 问':count>1?count+' 问':'';
      const followup=info?.question&&!info.firstAddedKey;
      const subject=followup?info.question:talk?.title||ask?.question||permission?.kind||'';
      const context=followup?talk.title:'';
      const choices=variants(tasks||total).flatMap(([label,signal,resident])=>{
        const names=author?[join(actionSummary(items),author),join(label,author),
          ...(brief?[join(label,brief)]:[]),label]:[label];
        const options=names.map(name=>[name,signal,resident]);
        if(!slots.short)return options;
        // Retain alerts and live reports. Drop historical counts first,
        // then shorten the request before losing the conversation phase.
        const live=past&&signal===past?'':signal;
        const links=names.flatMap(name=>[
          [name,signal,resident,slots.short],
          ...(live!==signal?[[name,live,resident,slots.short]]:[])
        ]);
        const counts=names.map(name=>[name,live,resident,slots.brief]);
        return [...links,...counts,...options];
      });
      // Prefer the reason only when it fits without losing another signal.
      const detailed=pause?choices.flatMap(choice=>choice[2]?
        [[choice[0],choice[1],pause,choice[3]],choice]:[choice]):choices;
      fit(plan,pendingReview,{subject,context,added,groups},...detailed,
        ...(tasks?variants(total):[]),
        [total,join(signal('等待',waiting&&'协作等待 '+waiting),checks.length&&'检查提醒 '+checks.length)],
        [total,agents&&'协作提醒 '+(waiting+checks.length)]);
    }
    const talks=items?.talks??[],asks=items?.questions??[];
    const hints=decisionHints(talks);
    const decision=requestLinks(decisions,talks,card=>{
      const {source,label,pending,question,target}=decisionPreview(card);
      const limit=talks.length===1?(narrow.matches?22:32):(narrow.matches?14:24);
      const time=askTime(pending),hint=hints.get(pending[0]);
      const subject=shortTask(card.title,limit)+(hint?' · '+hint:'');
      const detail=question&&question!==card.title&&question!==hint?' · '+shortTask(question,limit):'';
      return {added:target,label:label+time+(hint?' · '+hint:'')+detail,
        text:subject+' · '+source+detail+time};
    });
    const question=requestLinks(questions,asks,turn=>{
      const {agent,tasks,question,label}=questionInfo(state,turn);
      const compact=narrow.matches||asks.length>1;
      const task=tasks.length?'（'+shortTask(tasks[0],compact?7:16)+(tasks.length>1?' 等':'')+'）':'';
      return {label,text:agent+task+' '+shortTask(question,compact?12:28)};
    });
    const single=decision??question;
    const main=items&&{...items,talks:decision?talks:[],questions:question?asks:[]};
    const action=items&&actionSummary(main);
    const waitLabel=ready===0?'待办 0 · 协作者等待 '+waiting:'协作者等待 '+waiting+' · 仅报告';
    const idle=waiting?waitLabel:ready===0?'待你答复 0':'收件箱';
    const countReviews=items?.reviews.length;
    const approvals=showApprovals(items?.approvals??[]);
    let subject=single?.text;
    let hint=single?.label??(waiting&&!items?.urgent?waitReportHint(waits):'打开收件箱，查看授权、问题和冲突');
    if(approvals.length){
      hint=approvals.map(a=>a.hint).join('\n');
      subject=items.approvals.length===1?approvals[0].label:'';
    }
    if(edit){
      // A legacy conflict's subject is the original user message. Keep it inside the inbox.
      const target=heldEdit?edit.subject:edit.task;
      subject=[edit.source,target&&shortTask(target,narrow.matches?12:24),edit.result].filter(Boolean).join(' · ');
      hint=[edit.source,target,edit.result,edit.reason].filter(Boolean).join(' · ');
    }
    const approval=items?.approvals.length===1?items.approvals[0]:null;
    bindPreview(approval?JSON.stringify(['approval',approval.turn.id,approval.key]):
      decision?JSON.stringify(['decision',talks[0].id,talks[0].rev,decision.added]):
      question?JSON.stringify(['question',asks[0].id]):edit?JSON.stringify(['edit',edit.key]):'');
    inbox.onclick=decision?.added?()=>openQuestion(decision.added):()=>document.querySelector('#inbox-toggle').click();
    show(inbox,items?(subject?action+' · '+subject:action||(items.urgent?'':idle)):'事项读取中',hint);
    show(reviews,countReviews?'可复核 '+countReviews:'','直接查看可复核任务，无需逐项答复');
    const stopped=items?.schedule.paused??[];
    const reasons=stopped.slice(0,3).map(({node,paused})=>node.title+' · '+(paused??(node.inferred?'仍是推测':'未开始计时')));
    show(paused,stopped.length?'暂停计时 '+stopped.length:'',['查看暂停原因',...reasons].join('\n'));
    const held=items?.schedule.held.length;
    show(holds,held?'其中保留 '+held+' · 不自动完成':'','只看核对后保留的任务和原因，逐项复核');
    inbox.disabled=!items;
    inbox.classList.toggle('urgent',!!items?.urgent);
    const batch=items?.schedule.earliest??[];
    const first=batch[0];
    const short=first&&Array.from(first.node.title);
    const label=first&&(short.length>8?short.slice(0,8).join('')+'…':first.node.title);
    const total=items?.schedule.timed.length;
    const time=first&&(total+' 项预计自动完成 · '+(first.due<=pulse.at?'首批到期，等检查':'最早 '+dateTime.format(first.due)));
    const count=batch.length>1&&batch.length<total?' · 首批 '+batch.length+' 项':'';
    // Keep the first task beside its schedule when reports need a second line.
    const schedule=tiny.matches&&count&&first.due>pulse.at?
      total+' 项预计自动完成 · 首批 '+batch.length+' 项 '+dateTime.format(first.due):time+count;
    show(due,first?schedule:'','按到期时间查看预计自动完成的任务');
    const id=first?.node.id;
    if(firstLink.dataset.id!==id){
      firstLink=replaceShortcut(firstLink);
      if(id)firstLink.dataset.id=id;
      else delete firstLink.dataset.id;
      firstLink.onclick=id?()=>inspect(id):null;
    }
    show(firstLink,first?(narrow.matches?'首项 ↗':'首项 · '+label+' ↗'):'',
      first?'查看首项详情 · '+first.node.title:'');
    firstLink.ariaLabel=firstLink.title;
  }
  function paint(error=''){
    const manager=document.querySelector('.ac-reports');
    show(status,error);
    if(error){
      pendingReview=null;
      fit('',null,{subject:''},[null,'']);
      bindPreview('');
      showApprovals([]);
      questions.hidden=decisions.hidden=true;
      for(const el of [inbox,reviews,paused,holds,plans,due,firstLink,chat,duty,fileReview,reports])show(el,'');
      people.hidePopover();
      if(manager)showCenterReports(manager,[],'协作者状态未知');
      return;
    }
    showPlans();
    slots=chats(state.team,quiet);
    show(chat,slots.text,'查看画布助手的对话工作位');
    const schedule=resident(state,pulse.at,narrow.matches);
    const residentAgent=state.residents?.[0];
    const job=residentAgent?.current;
    chat.classList.toggle('ov-active',!!slots.short);
    duty.classList.toggle('ov-active',!!(job||residentAgent?.checking||residentAgent?.paused));
    show(duty,'常驻 A · '+schedule,[job?.title,job?.activity,'查看常驻助手详情'].filter(Boolean).join(' · '));
    const titles=new Map(state.graph.nodes.map(n=>[n.id,n.title]));
    const pending=residentAgent&&residentPending(residentAgent);
    const target=titles.get(residentAgent?.pendingTarget);
    const reviewText=pending?['常驻 A',pending,target].filter(Boolean).join(' · '):'';
    pendingReview=pending?{href:residentReviewLink(residentAgent.pendingTarget),
      short:'常驻 A · '+residentAgent.pending+' 个文件待复核',label:reviewText+'，查看检查记录'}:null;
    if(pendingReview)fileReview.href=pendingReview.href;
    else fileReview.removeAttribute('href');
    const besideJob=!!job&&narrow.matches;
    fileReview.classList.toggle('ov-active',besideJob);
    fileReview.ariaLabel=pendingReview?.label||'';
    show(fileReview,pending?(besideJob?pending:shortTask(reviewText,narrow.matches?26:42))+' ↗':'',pendingReview?.label);
    const waits=new Set(waitingReports(pulse.reports));
    rows=reportRows(pulse.reports,items?.talks).map(row=>{
      const r=row.r,waiting=waits.has(r);
      const task=(row.rank===1||waiting)&&!r.automatic&&!r.expired&&titles.has(r.target)?r.target:null;
      return {...row,task,waiting};
    });
    reports.classList.toggle('ov-active',rows.some(row=>row.rank<2));
    updateInbox();
    const summary=taskSummary(rows,titles,narrow.matches);
    const title=rows.map(({label,r,task})=>[label,titles.get(task),!r?.desktop&&r?.title].filter(Boolean).join(' · ')).join('\n');
    const parts=reportParts(summary,narrow.matches);
    showReportLine(reports,parts,' ▾',title,!narrow.matches);
    reports.ariaLabel=(narrow.matches?'':'协作报告　')+parts.map(p=>p.text).join(' · ')+'，查看报告和关联任务';
    if(people.matches(':popover-open'))drawReports();
    if(manager)showCenterReports(manager,parts,title);
  }
  function showCenterReports(el,parts,title){
    if(el.title!==title)el.title=title;
    // Retain each link while progress changes. A replacement reporter must
    // never receive a keyboard activation meant for someone else.
    const items=[{text:parts.length?'协作报告':'协作者状态未知'},...parts];
    const previous=el.contains(document.activeElement)?document.activeElement:null;
    items.forEach(({actor,text,phase},i)=>{
      const hash=actor?'#worktrees/'+actor:'#worktrees';
      let link=el.children[i];
      if(link?.hash!==hash){
        const next=document.createElement('a');
        next.href=hash;
        next.append(document.createElement('bdi'));
        if(link)link.replaceWith(next);
        else el.append(next);
        link=next;
      }
      const hint=actor?'查看 '+reporterName(actor)+' 的工作树':'查看全部工作树';
      if(link.title!==hint)link.title=hint;
      const unit=link.firstElementChild;
      if(unit.dataset.phase!==(phase||''))unit.dataset.phase=phase||'';
      const label=text+(i===parts.length?' ↗':i===0?'　':' · ');
      if(unit.textContent!==label)unit.textContent=label;
    });
    while(el.children.length>items.length)el.lastElementChild.remove();
    if(previous&&!previous.isConnected){
      const same=el.querySelector('a[href="'+CSS.escape(previous.hash)+'"]');
      (same??el.firstElementChild).focus({preventScroll:true});
    }
  }
  // Keep each name with its phase and excerpt in both views.
  function showReportLine(el,parts,arrow,title,labeled){
    if(!el)return;
    const prefix=labeled?'协作报告　':'';
    show(el,prefix+parts.map(p=>p.text).join(' · ')+arrow,title);
    if(el.children.length===parts.length&&parts.every((p,i)=>{
      const unit=el.children[i];
      return unit.dataset.phase===p.phase&&(el!==reports||unit.dataset.reporter===p.actor&&unit.dataset.filter===p.group);
    }))return;
    el.replaceChildren(prefix);
    parts.forEach(({text,phase,actor,group},i)=>{
      const unit=document.createElement('bdi');
      if(phase)unit.dataset.phase=phase;
      if(el===reports&&actor)unit.dataset.reporter=actor;
      if(el===reports&&group)unit.dataset.filter=group;
      unit.textContent=text+(i===parts.length-1?arrow:' ·');
      if(i)el.append(' ');
      el.append(unit);
    });
  }
  return {
    plans(count){ready=count;if(pulse?.at){showPlans();updateInbox()}},
    inbox(next){
      items=next;
      if(!pulse?.at)return;
      updateInbox();
      if(people.matches(':popover-open'))drawReports();
    },
    update(next,data,observed){state=next;pulse=data;quiet=observed;paint(data?.at?'':'暂未收到工作概况')},
    disconnect(){pulse=null;ready=undefined;paint('连接中断，工作状态未知，正在重连…')}
  };
}
