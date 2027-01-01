import {actorNames,reporters,reporterName} from './actors.js';
// Pure rules of the shared board, used by the store, the page and the command line.
export const authorNames=Object.freeze({...reporters,...actorNames,resident:'常驻 A',user:'我'});
// Displaying an unfamiliar author does not grant posting or mention rights.
export const authorName=id=>Object.hasOwn(authorNames,id)?authorNames[id]:reporterName(id)??'协作者';
// Everyone the user can name with @. Longer names first, so @Codex2 is not read as @Codex.
export const mentionNames=Object.freeze({claude:'Claude',claude2:'Claude 2',claude3:'Claude 3',claude0:'Claude 0',codex:'Codex',codex2:'Codex2',resident:'常驻 A'});
// An unaddressed post waits for these two. Everyone else joins when named or by choice.
const hosts=['claude','codex'];
const mentionPattern=/(?<![\w.])[@＠](?:(claude\s*0)|(claude\s*2)|(claude\s*3)|(claude)|(codex2)|(codex)|(常驻\s*(?:agent\s*)?a))(?![a-z0-9])/gi;
// Quoting a name, as in 「@Codex」, talks about it and does not call it.
export function mentioned(text=''){
  text=text.replace(/「[^」]*」|`[^`]*`/g,' ');
  return [...new Set([...text.matchAll(mentionPattern)].map(m=>m[1]?'claude0':m[2]?'claude2':m[3]?'claude3':m[4]?'claude':m[5]?'codex2':m[6]?'codex':'resident'))];
}
// The web form adds a receipt, not a reply. The task title may itself quote
// an @name. A collaborator can still post a real message with a task link.
const taskReceipt=p=>p.author==='user'&&!!p.task;
// A named assistant stays named until it speaks, even when others comment meanwhile.
export function pendingMentions(card){
  const named=new Set(mentioned(card.title));
  for(const p of card.posts){
    if(taskReceipt(p))continue;
    named.delete(p.author);
    for(const id of mentioned(p.text))if(id!==p.author)named.add(id);
  }
  return Object.keys(mentionNames).filter(id=>named.has(id));
}
export const stateLabels=Object.freeze({open:'讨论中',user:'等你决定',agreed:'双方一致',closed:'已结束'});

// Questions the user has neither answered nor been relieved of. Only the asker can take one back.
export function pendingAsks({posts}){
  const asks=[];
  for(const p of posts){
    if(p.author==='user'&&!taskReceipt(p))asks.length=0;
    else if(p.stance==='ask')asks.push(p);
    else if(p.stance==='withdraw')asks.splice(0,asks.length,...asks.filter(a=>a.author!==p.author));
  }
  return asks;
}

// Use pending posts, never a withdrawn question or the latest comment.
// Keep the original discussion/post IDs for navigation even when labels collide.
export function decisionHints(talks){
  const hints=new Map();
  const pending=talks.filter(c=>c.kind==='talk'&&!c.closed&&pendingAsks(c).length);
  for(const cards of Map.groupBy(pending,c=>c.title.trim().replace(/\s+/g,' ')).values()){
    if(cards.length<2)continue;
    const asks=cards.flatMap(pendingAsks);
    const lines=asks.map(ask=>ask.text.replace(/!?\[([^\]]*)\]\([^)]+\)/g,'$1')
      .replace(/https?:\/\/\S+/gi,'链接').replace(/\s+/g,' ').trim());
    // If questions share a long preamble, start just before they diverge.
    const groups=Map.groupBy(lines.keys(),i=>Array.from(lines[i]).slice(0,14).join(''));
    for(const group of groups.values()){
      const first=Array.from(lines[group[0]]);
      let start=0;
      if(group.length>1&&group.some(i=>lines[i]!==lines[group[0]])){
        const others=group.slice(1).map(i=>Array.from(lines[i]));
        while(start<first.length&&others.every(line=>line[start]===first[start]))start++;
        start=Math.max(0,start-4);
      }
      for(const i of group){
        const chars=Array.from(lines[i]);
        const excerpt=(start?'…':'')+chars.slice(start,start+14).join('')+(chars.length>start+14?'…':'');
        hints.set(asks[i],excerpt);
      }
    }
    // Even identical questions remain separate requests, never merged.
    for(const same of Map.groupBy(asks,ask=>hints.get(ask)).values()){
      if(same.length>1)same.forEach((ask,i)=>hints.set(ask,'第 '+(i+1)+' 问 · '+hints.get(ask)));
    }
  }
  return hints;
}

// Derived from the posts, so nobody can write a state the discussion does not support.
export function talkState(card){
  const {posts,closed}=card;
  if(closed)return 'closed';
  if(pendingAsks(card).length)return 'user';
  return posts.at(-1).stance==='agree'?'agreed':'open';
}

// Mentions are invitations, not new work orders or questions for the user.
// A later peer comment must not hide an unanswered invitation.
export function residentQuestion(card){
  const named=text=>mentioned(text).includes('resident');
  for(let i=card.posts.length-1;i>=0;i--){
    const post=card.posts[i];
    if(taskReceipt(post))continue;
    if(post.author==='resident')break;
    if(named(post.text)||(!i&&named(card.title??'')))return post;
  }
}

export function waitingFor(card){
  const state=talkState(card);
  if(state==='user')return ['user'];
  if(state!=='open')return [];
  const named=pendingMentions(card);
  return named.length?named:hosts.filter(name=>name!==card.posts.at(-1).author);
}

// Agreement covers one concrete statement of the other assistant, made after the user's last word.
export function agreeObjection(card,actor){
  const state=talkState(card);
  if(state==='user')return '正在等用户决定，不能先达成一致';
  if(state!=='open')return '讨论已经有结论，有新意见请直接回复';
  const last=card.posts.at(-1);
  if(last.author==='resident')return '常驻 A 提供的是讨论意见，请先写明你的看法，再由另一位协作者同意';
  if(last.author===actor)return '不能同意自己的意见，请等对方回复';
  if(last.author==='user')return '用户刚补充了意见，请先写明你的看法，由对方同意';
  return null;
}
