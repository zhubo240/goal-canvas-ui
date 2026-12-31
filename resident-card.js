import {strengths,effortLabel} from './effort.js';

const time=at=>new Date(at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const count=value=>value.toLocaleString('zh-CN');

// Pending files describe a previous turn. Only the live job knows its access mode.
export function residentStatus({paused,current,checking}){
 if(paused)return current?'暂停中':'已暂停';
 if(checking)return '检查中';
 if(current)return current.readOnly?'只读验证':'推进中';
 return '待命';
}

// The scheduler keeps the original stop reason after an independent review.
// A review does not start the next run or clear files still in the worktree.
const pauseLabels=new Map([
 ['监督阶段，等待核验','等待核验'],
 ['代码变更待独立复核','等待独立复核'],
 ['上轮非正常中断，请先核对工作树','运行中断'],
 ['工作树有未知变更，请先核对','待核对工作树'],
 ['请核对 A 专用工作树和分支','待核对工作树'],
 ['工作树超出预计范围，等待复核','待核对工作树'],
 ['遇到阻碍，等待核对','遇到阻碍'],
 ['证据与历史重复，等待调整','证据重复，待调整'],
 ['缺少成功的本地检查记录','缺少成功的检查记录'],
 ['目标变化或写入冲突，等待复核','目标变化或写入冲突'],
 ['常驻 A 调度已停止，请核对状态库','调度停止，待核对状态库']
]);
export function residentPause(data){
 const {reason='',pending,last,history}=data;
 const reviewed=last?.result==='已核验'||!!history?.[0]?.review;
 if(reviewed&&(reason==='监督阶段，等待核验'||reason==='代码变更待独立复核')){
   const files=typeof pending==='number'?pending:pending?.files?.length;
   const detail=files?'上轮已核验，文件仍待复核':'上轮已核验，尚未恢复运行';
   return {status:'已暂停 · '+(files?'文件待复核':'上轮已核验'),detail};
 }
 // Only allow known phrases in the overview. Errors can contain local paths.
 if(reason==='已手动暂停')return {status:reason,detail:reason};
 if(reason==='监督试跑，等待开始')return {status:'等待开始',detail:reason};
 const label=reason?.startsWith('本轮中断 · ')?'运行中断':pauseLabels.get(reason)||'查看原因';
 return {status:reason?'已暂停 · '+label:'已暂停',detail:reason||'已暂停'};
}

export function residentReviewLink(target){
 return '#worktrees/resident'+(target?'/review/'+encodeURIComponent(target):'');
}

export function residentPending({pending,current}){
 return pending?(current?'此前 ':'')+pending+' 个文件待复核':'';
}

// Keep the controls mounted through telemetry updates. Never apply a result to a
// different revision or silently replay an ambiguous pause/resume request.
export function residentCard(parent,request,refresh){
 const card=document.createElement('section');
 card.className='ac-resident';
 card.innerHTML=`
   <div class="ac-duty-main">
     <div class="ac-duty-top"><h3></h3><b></b><span></span></div>
     <p class="ac-duty-task"></p>
     <p class="ac-duty-last"></p>
     <div class="ac-stats"></div>
     <a class="ac-duty-pending" href="#worktrees/resident" hidden></a>
   </div>
   <div class="ac-duty-tools">
     <label>下轮推理<select></select></label>
     <div><button class="ac-wake">立即检查</button><button class="ac-switch"></button></div>
     <a href="#worktrees/resident">工作树与运行记录 ↗</a>
   </div>
   <p class="ac-error" role="status"></p>`;
 parent.append(card);
 const el=q=>card.querySelector(q);
 const select=el('select'),wake=el('.ac-wake'),toggle=el('.ac-switch'),error=el('.ac-error');
 for(const [level,label] of Object.entries(strengths))select.add(new Option(level==='auto'?'自动 · 中':label+' · '+level,level));
 let data,sending=false,offline=false;
 function draw(){
   const {name,goal,paused,mode,current:r,checking,due,reason,last,seq,tokens,pending,resumable,effort}=data;
   card.dataset.status=offline?'offline':paused?'stopped':r?'running':'idle';
   el('h3').textContent=name;
   el('b').textContent=offline?'状态未知':residentStatus(data);
   el('.ac-duty-top span').textContent=mode==='independent'?'独立推进':'监督试跑';
   const next=due?'下次检查 '+time(due):'';
   el('.ac-duty-task').textContent=offline?'等待重新连接':paused?residentPause(data).detail:checking?'正在检查独立工作树':r?r.title+' · '+r.activity:[reason,next].filter(Boolean).join(' · ');
   el('.ac-duty-last').textContent=offline?'':r?.note||(!r&&last?.summary?'上轮'+last.result+' · '+last.summary:goal);
   const total=r?.usage?.totalTokens??(r?.usage?r.usage.inputTokens+r.usage.outputTokens:null);
   el('.ac-stats').textContent=[r?.model,r&&effortLabel(r),total!=null?'本轮 '+count(total)+' tokens':'',seq+' 轮已结束','累计 '+count(tokens)+' tokens',resumable?'续用会话':'等待首次运行'].filter(Boolean).join(' · ');
   const review=el('.ac-duty-pending');
   review.hidden=offline||!pending;
   review.href=residentReviewLink(data.pendingTarget);
   review.textContent=review.hidden?'':[residentPending(data),data.pendingTitle].filter(Boolean).join(' · ')+' ↗';
   wake.hidden=!!(paused||r||checking);
   toggle.textContent=paused?'恢复常驻':'暂停常驻';
   if(!sending)select.value=effort;
   select.disabled=wake.disabled=sending||offline;
   toggle.disabled=sending||offline||!!(paused&&r);
 }
 async function act(action,fields={}){
   if(sending||offline)return;
   sending=true;error.textContent='';draw();
   try{await request('resident',{action,rev:data.rev,...fields})}
   catch(e){error.textContent=e.message+'，请核对最新状态。'}
   finally{await refresh();sending=false;draw()}
 }
 toggle.onclick=()=>act(data.paused?'resume':'pause');
 wake.onclick=()=>act('wake');
 select.onchange=()=>act('effort',{effort:select.value});
 return {card,update(next,lost){data=next;offline=lost;draw()}};
}
