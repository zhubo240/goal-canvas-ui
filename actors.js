// Who wrote a saved turn. The outside assistants share one publisher, so the
// name travels with the turn instead of being guessed from the channel.
export const actorNames=Object.freeze({claude:'Claude',claude2:'Claude 2',claude3:'Claude 3',claude0:'Claude 0',codex:'Codex'});

// Reporting progress confers no permission to publish, decide or speak on the board.
export const reporters=Object.freeze({codex:actorNames.codex,codex2:'Codex2',claude:actorNames.claude});

// Anyone else is listed once they report. Publishing and board access use actorNames.
const reserved=new Set(['user','system','resident','agent-a','manual','canvas','desktop','proxy','auto-review','constructor','prototype']);
export function reporterName(id){
  if(typeof id!=='string'||!/^[a-z][a-z0-9-]{1,31}$/.test(id)||reserved.has(id))return null;
  return reporters[id]??actorNames[id]??id[0].toUpperCase()+id.slice(1);
}
export function reporterList(reports=[]){
  const people=new Map(Object.entries(reporters));
  for(const {actor} of reports){
    const name=reporterName(actor);
    if(name)people.set(actor,name);
  }
  return [...people];
}

const reportDate=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
export function reportAge(now,at){
  const minutes=Math.floor((now-at)/60000);
  if(minutes<1)return '刚刚';
  if(minutes<60)return minutes+' 分钟前';
  if(minutes<1440)return Math.floor(minutes/60)+' 小时前';
  const year=new Date(at).getFullYear();
  return (year===new Date(now).getFullYear()?'':year+'/')+reportDate.format(at);
}

// Desktop commentary is a fallback signal, never a task assignment. Only
// the worktree detail view may display the actual commentary.
export function withDesktopActivity(reports,progress){
  if(!progress||!Number.isFinite(progress.at)||!Number.isFinite(progress.started))return reports;
  const prior=reports.find(r=>r.actor==='codex');
  if(prior){
    if(prior.fresh||checkAttention(prior))return reports;
    // A later comment in the same turn cannot undo an explicit finish.
    const since=prior.phase==='finished'?progress.started:progress.at;
    if(since<=prior.at)return reports;
  }
  const signal={actor:'codex',desktop:true,at:progress.at,phase:'working',fresh:true,
    expired:false,target:null,title:'桌面有新进度'};
  return prior?reports.map(r=>r===prior?signal:r):[...reports,signal];
}

// The report log stores the terminal check message, including for older clients.
export const checkNotices=Object.freeze({
  failed:'本次检查未通过，请查看运行记录。',
  interrupted:'本次检查已中断，未确认合并结果。'
});
// A missing heartbeat is unresolved until the next report, even after ordinary
// reports expire. It does not establish failure or a need for user input.
export function checkAlert(report){
  if(report?.automatic&&report.expired)return 'unknown';
  return report?.expired?'':checkResult(report);
}
const checkLabels={unknown:'检查结果未知',failed:'检查未通过',interrupted:'检查中断'};
export function checkAttention(report){
  return checkLabels[checkAlert(report)]||'';
}
// Only fixed stage names cross from the integration process to the canvas.
export const checkProgress=Object.freeze({
  fetch:'正在查找需要合并的改动。',
  merge:'正在临时工作区合并改动，不影响当前画布。',
  tests:'正在准备测试环境。',
  unit:'正在运行单元测试。',
  verify:'正在核对临时工作树和合并结果。',
  browser:'正在浏览器里检查画布操作。',
  push:'检查已通过，正在更新实验分支。',
  current:'实验分支已经包含本次改动，无需重复合并。'
});
const checkStages=Object.freeze({
  fetch:'读取分支',merge:'临时合并',tests:'准备测试环境',unit:'单元测试',
  browser:'浏览器测试',verify:'核对合并结果',push:'更新实验分支',launch:'启动检查'
});
const browserChecks={
  center:'助手中心',inbox:'收件箱',branch:'分支',working:'工作状态',fullscreen:'全屏',plans:'计划',
  recovery:'恢复',verdicts:'审核',board:'白板','resident-board':'常驻助手白板',atlas:'导航',
  views:'视图',workspace:'工作树',resident:'常驻助手',roles:'角色',paste:'粘贴',connection:'连接',
  home:'首页',records:'记录',overview:'画布总览','inbox-interrupt':'收件箱打断',due:'期限',directory:'目录',
  findings:'发现',refresh:'刷新',reviews:'复核',ui:'界面',undo:'撤销',usability:'易用性',replay:'回放'
};
export function browserStep(key){
  return Object.hasOwn(browserChecks,key)?browserChecks[key]+'（check-'+key+'）':'';
}
export function checkFailure(stage,check){
  const step=stage==='browser'&&browserStep(check)|| (Object.hasOwn(checkStages,stage)?checkStages[stage]:'');
  return step?'合入检查未通过 · '+step+'。详情见发起检查的终端。':checkNotices.failed;
}
const failures=new Map([[checkNotices.failed,''],['未能启动合入检查。','启动检查'],
  ...Object.entries(checkStages).map(([key,label])=>[checkFailure(key),label]),
  ...Object.entries(browserChecks).map(([key,label])=>[checkFailure('browser',key),label])]);
const progressSteps=new Map([
  ...Object.entries(checkProgress).map(([key,message])=>[message,checkStages[key]]),
  ...Object.entries(browserChecks).map(([key,label])=>['浏览器检查 · '+browserStep(key),label])]);
// Only display a known stage. Free-form reports and stale heartbeats are not evidence.
export function checkStep(report){
  if(!report||report.expired)return '';
  if(report.phase==='finished')return failures.get(report.title)||'';
  return report.automatic&&report.fresh?progressSteps.get(report.title)||'':'';
}
// A collaborator can report progress before there is a task to link.
// Never use private desktop commentary or unrecognized automatic check output.
export function liveReportText(report){
  if(!report?.fresh||report.expired||report.desktop||report.automatic||report.phase==='finished')return '';
  return report.title?.trim().replace(/\s+/g,' ')||'';
}
// Prefer the reported wait clause to an unrelated progress preamble.
// This is only a quote for display. No wording creates an action or a request.
export function waitExcerpt(title,limit){
  const text=title?.trim().replace(/\s+/g,' ')||'';
  if(Array.from(text).length<=limit)return text;
  const match=/(?:^|[，。；！？,!?]\s*)((?:正在|现在|目前|还在|仍在|需|需要)?等(?:待|候)?[^，。；！？,!?]+)/u.exec(text);
  const start=match?match.index+match[0].length-match[1].length:0;
  const chars=Array.from(text.slice(start));
  return (start?'…':'')+chars.slice(0,limit).join('')+(chars.length>limit?'…':'');
}

export function checkMessage(report){
  if(report.phase==='finished'&&report.title===checkNotices.failed)
    return '实验分支合入检查未通过，旧报告未记录具体步骤。详情见发起检查的终端。';
  return report.title;
}
function checkResult(report){
  if(report?.phase!=='finished')return '';
  if(failures.has(report.title))return 'failed';
  if(report.title===checkNotices.interrupted)return 'interrupted';
  return '';
}
export function checkIssue(report){
  return checkLabels[checkResult(report)]||'';
}

export function actorOf(turn){
  if(Object.hasOwn(actorNames,turn.actor??''))return turn.actor;
  if(turn.source==='desktop')return 'codex';
  // Turns published before the field existed name their author in the subject.
  if(turn.source==='codex')return /^【?Claude/.test(turn.message??'')?'claude':'codex';
  return null;
}
// Display attribution only. Publishing, board identities and independent review
// still use actorNames and actorOf, never a name inferred from a subject.
export const writerNames=Object.freeze({...reporters,...actorNames});
const signature='Codex2 · ';
export function signedSubject(subject){
  if(typeof subject!=='string'||!subject.trim()||subject.trim()===signature.trim())throw Error('缺少进展主题');
  return subject.startsWith(signature)?subject:signature+subject;
}
// Only remove the legacy signature when the author is already shown alongside it.
export function displaySubject(writer,subject){
  return writer==='codex2'&&subject?.startsWith(signature)?subject.slice(signature.length):subject;
}
export function writerOf(turn){
  if(turn.source==='codex'&&!turn.actor&&turn.message?.startsWith(signature))return 'codex2';
  return actorOf(turn);
}
export const actorName=turn=>writerNames[writerOf(turn)];
export function updateHeading(turn){
  const writer=writerOf(turn);
  return '来自 '+writerNames[writer]+' · '+displaySubject(writer,turn.message);
}

export const verdictLabels=Object.freeze({pass:'代确认完成',hold:'核对后保留',reject:'核对后退回'});

const saved=t=>t.status==='saved'||t.status==='partial';
export const undoneTurns=turns=>new Set(turns.filter(t=>t.status==='saved'&&t.undoOf).map(t=>t.undoOf));

// The outside assistant that last changed each goal. A later edit by the user or a
// canvas assistant takes the label away again.
export function lastActors(turns){
  const undone=undoneTurns(turns),result=new Map();
  for(const turn of turns){
    if(!saved(turn)||undone.has(turn.id))continue;
    const ids=turn.undoOf||turn.verdict?turn.nodeIds:
      (turn.changes??[]).flatMap(op=>op.type==='upsert'?[op.id]:op.type==='record'?[op.nodeId]:[]);
    const actor=writerOf(turn);
    for(const id of ids??[])if(actor)result.set(id,{actor,at:turn.at,verdict:turn.verdict});else result.delete(id);
  }
  return result;
}
