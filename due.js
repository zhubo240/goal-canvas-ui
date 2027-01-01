// A goal's deadline is a calendar day such as 2027-01-04, without a time zone. Days are
// counted on the reader's own calendar, so the count changes at their midnight.
const open=new Set(['todo','doing','waiting','blocked']);
export const soonDays=14;

export function validDue(value){
  const m=typeof value==='string'&&/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if(!m)return false;
  const at=new Date(Date.UTC(+m[1],m[2]-1,+m[3]));
  return at.toISOString().slice(0,10)===value;
}

export function daysLeft(due,now=Date.now()){
  const [y,m,d]=due.split('-').map(Number),today=new Date(now);
  return Math.round((Date.UTC(y,m-1,d)-Date.UTC(today.getFullYear(),today.getMonth(),today.getDate()))/86400000);
}

// Nothing is shown once the result is in: a finished goal can no longer be late.
export function dueInfo(node,now=Date.now()){
  if(!node?.due||!open.has(node.status))return null;
  const days=daysLeft(node.due,now),[y,m,d]=node.due.split('-').map(Number);
  const date=(y===new Date(now).getFullYear()?'':y+' 年 ')+m+' 月 '+d+' 日';
  const text=days<0?'已过期 '+-days+' 天':days===0?'今天到期':days===1?'明天到期':days<=soonDays?'还剩 '+days+' 天':date+'到期';
  return {days,date,text,urgent:days<=3};
}

export function dueSoon(nodes,now=Date.now()){
  return nodes.filter(n=>!n.inferred).map(node=>({node,...dueInfo(node,now)}))
    .filter(r=>r.text&&r.days<=soonDays).sort((a,b)=>a.days-b.days);
}
