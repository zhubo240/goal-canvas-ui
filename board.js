import {renderText,discussionEditor,savedShots,thumbnails} from './rich.js';
import {authorName,mentionNames,stateLabels,talkState,waitingFor,pendingAsks,decisionHints} from './talks.js';

function add(parent,tag,text='',cls=''){
  const el=document.createElement(tag);
  el.className=cls;el.textContent=text;parent.append(el);
  return el;
}
const time=at=>new Date(at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const draftKey='canvas.boardDraft';

// The shared board. Cards are updated in place, so a refresh never takes away what the user is typing.
export function createBoard({request,refresh,locate,onDraft}){
  const page=document.querySelector('#whiteboard'),link=document.querySelector('#board-link');
  const offline=add(page,'p','','wb-offline');
  offline.hidden=true;
  offline.setAttribute('role','status');
  let lost=false,askCount=0;
  const wrap=add(page,'div','','wb-wrap');
  const heading=add(wrap,'header','','wb-heading');
  add(heading,'h2','白板');
  add(heading,'p','和各位 Agent 讨论，输入 @ 可以点名。也可以写一条只有你能改的备忘。');
  const participation=add(heading,'p','','wb-resident');
  // Typing @ offers everyone who can take part. The text itself is what counts,
  // so a name can also be typed by hand.
  let menus=0;
  function mentions(input){
    const box=add(input.parentElement,'div','','wb-mentions');
    box.id='wb-mentions-'+(++menus);box.hidden=true;box.setAttribute('role','listbox');box.ariaLabel='点名';
    input.after(box);
    input.setAttribute('aria-controls',box.id);input.setAttribute('aria-autocomplete','list');
    let options=[],at=-1,active=0;
    const hide=()=>{box.hidden=true;options=[];input.removeAttribute('aria-activedescendant')};
    function mark(i){
      active=(i+options.length)%options.length;
      [...box.children].forEach((el,n)=>el.setAttribute('aria-selected',n===active));
      input.setAttribute('aria-activedescendant',box.children[active].id);
    }
    function choose(name){
      const word='@'+name+' ',tail=input.value.slice(input.selectionStart).replace(/^ /,'');
      const value=input.value.slice(0,at)+word+tail;
      if(value.length>input.maxLength){hide();notice.textContent='请先缩短内容，留出点名的位置。';return}
      input.value=value;hide();input.focus();
      input.setSelectionRange(at+word.length,at+word.length);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    function look(){
      const before=input.value.slice(0,input.selectionStart),hit=before.match(/[@＠]([^\s@＠]{0,12})$/);
      if(!hit)return hide();
      at=hit.index;
      const typed=hit[1].toLowerCase();
      options=Object.values(mentionNames).filter(name=>name.toLowerCase().startsWith(typed));
      if(!options.length||options.some(name=>name.toLowerCase()===typed&&options.length===1))return hide();
      box.replaceChildren();
      options.forEach((name,i)=>{
        const item=add(box,'div',name);item.id=box.id+'-'+i;item.setAttribute('role','option');
        item.onpointerdown=e=>{e.preventDefault();choose(name)};
      });
      box.hidden=false;mark(0);
    }
    input.addEventListener('input',look);
    input.addEventListener('blur',hide);
    input.addEventListener('keydown',e=>{
      if(box.hidden||e.isComposing)return;
      if(e.key==='ArrowDown'||e.key==='ArrowUp')mark(active+(e.key==='ArrowDown'?1:-1));
      else if((e.key==='Enter'&&!e.metaKey&&!e.ctrlKey)||e.key==='Tab')choose(options[active]);
      else if(e.key==='Escape')hide();
      else return;
      e.preventDefault();e.stopImmediatePropagation();
    });
  }
  function residents(rows){
    const a=rows?.[0];
    const independent=a?.mode==='independent';
    page.classList.toggle('wb-independent',independent);
    participation.hidden=!a;
    participation.textContent=!a?'':!independent?'常驻 A 在监督试跑中，独立后可参与讨论。':
      a.paused?'常驻 A 已暂停，恢复后再查看点名。':
      (a.current?'常驻 A 正在推进任务。':a.checking?'常驻 A 正在检查工作树。':
        a.due>Date.now()?'常驻 A 下次检查 '+time(a.due)+'。':'常驻 A 等待检查。')+
      '点名后，它会在下一轮优先查看。';
  }
  const notice=add(wrap,'p','','wb-error');notice.setAttribute('role','alert');
  const receipt=add(wrap,'p','','wb-receipt');receipt.setAttribute('role','status');

  const index=add(wrap,'nav','','wb-index');
  index.ariaLabel='待决定和回复草稿';
  index.hidden=true;
  const more=add(index,'button','','wb-more');
  let expanded=false,queued=false;
  more.onclick=()=>{expanded=!expanded;drawIndex()};
  function scheduleIndex(){
    if(queued)return;
    queued=true;
    queueMicrotask(drawIndex);
  }
  function drawIndex(){
    queued=false;
    const entries=[...views.values()].filter(v=>v.shortcut?.textContent)
      .sort((a,b)=>Number(b.pending)-Number(a.pending)||b.rev-a.rev);
    const keep=new Set(entries.map(v=>v.shortcut));
    for(const el of [...index.children])if(el!==more&&!keep.has(el))el.remove();
    index.hidden=!entries.length;
    if(entries.length<=3)expanded=false;
    entries.forEach(({shortcut},i)=>{
      if(index.children[i]!==shortcut)index.insertBefore(shortcut,index.children[i]);
      shortcut.hidden=!expanded&&i>=3;
    });
    more.hidden=entries.length<=3;
    const extra=entries.slice(3),decisions=extra.filter(v=>v.pending).length;
    const labels=[decisions&&'待决定 '+decisions,extra.length>decisions&&'草稿 '+(extra.length-decisions)];
    more.textContent=expanded?'收起列表':'展开其余 · '+labels.filter(Boolean).join(' · ');
    more.setAttribute('aria-expanded',String(expanded));
  }

  add(wrap,'h3','备忘');
  const notes=add(wrap,'div','','wb-notes');
  const blank=add(notes,'form','','wb-note wb-blank'),fresh=add(blank,'textarea');
  fresh.maxLength=2000;fresh.placeholder='写一条备忘，可粘贴图片…';fresh.ariaLabel='新备忘';
  fresh.value=sessionStorage.getItem(draftKey)??'';
  const freshEditor=discussionEditor(fresh,{changed:()=>fresh.oninput()});
  const stick=add(add(blank,'div','','wb-actions'),'button','贴上');

  const talkHead=add(wrap,'div','','wb-row');
  add(talkHead,'h3','讨论');
  const start=add(talkHead,'button','发起讨论');start.type='button';
  const opener=add(wrap,'form','','wb-talk wb-opener');opener.hidden=true;
  const subject=add(opener,'input');subject.maxLength=120;subject.placeholder='想讨论什么';subject.ariaLabel='讨论标题';subject.required=true;
  const first=add(opener,'textarea');first.maxLength=2000;first.placeholder='写下你的问题或想法，可粘贴图片';first.ariaLabel='讨论内容';
  const firstEditor=discussionEditor(first,{changed:()=>first.setCustomValidity('')});
  const openBar=add(opener,'div','','wb-actions');
  const submit=add(openBar,'button','发起','primary'),cancel=add(openBar,'button','取消');cancel.type='button';
  mentions(first);
  const talks=add(wrap,'div','','wb-talks'),none=add(wrap,'p','还没有讨论。','wb-empty');
  const past=add(wrap,'details','','wb-past'),pastTitle=add(past,'summary'),settled=add(past,'div','','wb-talks');
  const views=new Map();
  let answerId,talkId,replyGuard=false,latestCards,goals=new Map(),labels={};

  // Keep editors usable. A reconnect may arrive while a request is still
  // pending, or while the draft needs a missing image or a receipt check.
  const busy=new WeakSet(),guards=new WeakMap();
  function sync(el){
    el.disabled=busy.has(el)||(guards.get(el)?.()??false);
  }
  function guard(el,blocked=()=>lost){
    guards.set(el,blocked);
    el.dataset.boardWrite='';
    sync(el);
  }
  guard(stick,()=>lost||!freshEditor.filled);
  guard(submit);
  function badge(){
    // The inbox alone carries the number. This page lists the questions itself.
    link.title=lost?'连接中断，待决定数量未知':askCount?askCount+' 项讨论等你决定':'协作白板';
  }
  function connection(disconnected,message){
    lost=disconnected;
    offline.hidden=!lost;
    offline.textContent=lost?(message||'连接中断，正在重连')+'。可继续编辑，重连后请手动提交。':'';
    page.classList.toggle('wb-disconnected',lost);
    badge();
    // A reply form lent to the inbox is outside this page.
    for(const el of document.querySelectorAll('[data-board-write]'))sync(el);
  }
  async function act(controls,payload,onError){
    if(lost)return;
    notice.textContent='';receipt.replaceChildren();
    for(const el of controls){busy.add(el);el.disabled=true}
    try{return (await request('board',payload)).card}
    catch(e){
      onError?.(e);
      notice.textContent=payload.action==='task'&&!e.status?'未收到保存结果。保留原名称和位置重试，不会重复开任务。':e.message;
      notice.scrollIntoView({block:'nearest'});
    }
    finally{for(const el of controls){busy.delete(el);sync(el)}await refresh()}
  }
  // Enter alone can be an input method choosing a word.
  const send=form=>e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&!e.isComposing){e.preventDefault();form.requestSubmit()}};

  fresh.oninput=()=>{sessionStorage.setItem(draftKey,fresh.value);sync(stick)};
  fresh.oninput();fresh.onkeydown=send(blank);
  blank.onsubmit=async e=>{
    e.preventDefault();
    if(!freshEditor.filled)return;
    if(await act([stick,fresh],{action:'memo',text:fresh.value,images:freshEditor.images})){fresh.value='';freshEditor.clear()}
  };
  start.onclick=()=>{opener.hidden=false;subject.focus()};
  cancel.onclick=()=>{opener.hidden=true;start.focus()};
  first.onkeydown=send(opener);first.oninput=()=>first.setCustomValidity('');
  opener.onsubmit=async e=>{
    e.preventDefault();
    if(!firstEditor.filled){
      first.setCustomValidity(firstEditor.reading?'图片还在读取，请稍候':'写点内容，或粘贴一张图片');first.reportValidity();
      return;
    }
    if(await act([submit,cancel],{action:'talk',title:subject.value,text:first.value,images:firstEditor.images})){opener.reset();firstEditor.clear();opener.hidden=true}
  };

  function note(card){
    const el=add(notes,'article','','wb-note'),body=add(el,'div','','wb-memo'),pictures=add(el,'div');
    const editor=add(el,'textarea');editor.maxLength=2000;editor.ariaLabel='编辑备忘';
    const tools=discussionEditor(editor);
    const when=add(el,'small'),bar=add(el,'div','','wb-actions');
    const edit=add(bar,'button','编辑'),drop=add(bar,'button','移除'),save=add(bar,'button','保存','primary'),back=add(bar,'button','取消');
    const view={el,rev:-1,update(next){
      if(view.rev===next.rev)return;
      view.rev=next.rev;card=next;renderText(body,next.text);
      pictures.replaceChildren();thumbnails(pictures,savedShots(next.shots));when.textContent=time(next.edited);
    }};
    guard(drop);guard(save);
    let base;
    const editing=flag=>{tools.show(flag);save.hidden=back.hidden=!flag;pictures.hidden=body.hidden=edit.hidden=drop.hidden=flag};
    editing(false);
    edit.onclick=()=>{editor.value=card.text;tools.setImages(savedShots(card.shots));base=card.rev;editing(true);editor.focus()};
    back.onclick=()=>{editing(false);edit.focus()};
    save.onclick=async()=>{
      if(tools.reading)return;
      if(await act([save,back],{action:'memo',id:card.id,rev:base,text:editor.value,images:tools.images}))editing(false);
    };
    drop.onclick=async()=>{
      const gone=await act([drop,edit],{action:'remove',id:card.id,rev:card.rev,removed:true});
      if(!gone)return;
      receipt.replaceChildren('已移除备忘。');
      const undo=add(receipt,'button','撤销');
      guard(undo);
      undo.onclick=()=>act([undo],{action:'remove',id:gone.id,rev:gone.rev,removed:false});
    };
    return view;
  }

  function talk(card){
    const el=add(talks,'article','','wb-talk'),head=add(el,'div','','wb-row');
    const title=add(head,'h4'),state=add(head,'b'),feed=add(el,'div','','wb-feed');
    const waiting=add(el,'small','','wb-waiting'),form=add(el,'form');
    const input=add(form,'textarea');input.rows=2;input.maxLength=2000;input.placeholder='插话或答复，可粘贴图片，输入 @ 点名…';
    const editor=discussionEditor(input,{changed:()=>updateReply()});
    const bar=add(form,'div','','wb-actions'),reply=add(bar,'button','发送','primary'),make=add(bar,'button','开新任务'),end=add(bar,'button','结束讨论');
    make.type=end.type='button';
    guard(end);
    mentions(input);
    const task=add(el,'form','','wb-task');task.hidden=true;
    const name=add(task,'input');name.maxLength=120;name.required=true;name.placeholder='要做什么';name.ariaLabel='任务名称';
    const place=add(task,'select');place.required=true;place.ariaLabel='放在哪里';
    const key='canvas.boardTask.'+card.id;
    let pending;
    try{pending=JSON.parse(sessionStorage.getItem(key))}catch{}
    function remember(value){
      pending=value;
      try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key)}catch{}
    }
    const hint=add(task,'small','上次提交还没收到结果。用原名称和位置重试不会重复创建。');
    hint.hidden=!pending;
    const taskBar=add(task,'div','','wb-actions'),save=add(taskBar,'button','放到画布上','primary'),back=add(taskBar,'button','取消');back.type='button';
    guard(save);
    make.onclick=()=>{
      if(!task.hidden){name.focus();return}
      if(pending)name.value=pending.title;
      const chosen=pending?(pending.parentId??'/'):place.value||localStorage.getItem('canvas.boardParent')||'';
      place.replaceChildren(new Option('放在哪里？',''),new Option('单独成为一个主题','/'));
      const children=new Map();
      for(const n of goals.values()){
        if(n.status==='dropped')continue;
        if(!children.has(n.parentId))children.set(n.parentId,[]);
        children.get(n.parentId).push(n);
      }
      for(const root of children.get(null)??[]){
        const group=add(place,'optgroup');group.label=root.title;
        group.append(new Option(root.title,root.id));
        function append(parent,path){
          for(const n of children.get(parent)??[]){
            group.append(new Option(path+n.title,n.id));
            append(n.id,path+n.title+' / ');
          }
        }
        append(root.id,'　');
      }
      place.value=chosen;if(place.selectedIndex<0)place.value='';
      task.hidden=false;name.focus();
    };
    back.onclick=()=>{remember(null);hint.hidden=true;task.hidden=true;make.focus()};
    task.onsubmit=async e=>{
      e.preventDefault();
      if(save.disabled||!name.value.trim()||!place.value)return;
      const parentId=place.value==='/'?null:place.value,title=name.value.trim();
      if(pending?.title!==title||pending.parentId!==parentId)remember({title,parentId,requestId:crypto.randomUUID()});
      if(await act([save,back,name,place,make],{action:'task',id:card.id,...pending},err=>{
        if(err.status===400||err.status===409)remember(null);
        hint.hidden=!pending;
      })){
        remember(null);hint.hidden=true;
        localStorage.setItem('canvas.boardParent',place.value);
        name.value='';task.hidden=true;make.focus();
      }
    };
    const chips=new Map();
    function tasks(){
      for(const [chip,id] of chips){
        const goal=goals.get(id);
        const label=goal?'任务 · '+goal.title+' · '+(labels[goal.status]??'')+' ↗':'这个任务已不在画布上';
        if(chip.textContent!==label)chip.textContent=label;
        chip.disabled=!goal;
      }
    }
    // One stable target per discussion, even when it changes priority.
    const shortcut=document.createElement('button');
    shortcut.onclick=()=>{
      if(past.contains(el))past.open=true;
      view.answer();
    };
    // Restore the post count so reloading cannot acknowledge a newer question.
    const draft='canvas.boardReply.'+card.id;
    const draftHint=add(form,'small','','wb-draft');
    const message=add(draftHint,'span'),accept=add(draftHint,'button');
    accept.type='button';
    bar.before(draftHint);
    let seen=card.posts.length,pictures=0,restored=false,uncertain=false,sending=false;
    try{
      const saved=JSON.parse(sessionStorage.getItem(draft));
      if(typeof saved?.text==='string'&&saved.text.length<=input.maxLength){
        input.value=saved.text;
        seen=Number.isSafeInteger(saved.seen)&&saved.seen>=0&&saved.seen<=card.posts.length?saved.seen:0;
        pictures=Number.isInteger(saved.pictures)?saved.pictures:0;
        uncertain=saved.sending===true;
        restored=true;
      }
    }catch{}
    const unseen=()=>pendingAsks(card).filter(p=>card.posts.indexOf(p)>=seen);
    const missing=()=>pictures>editor.images.length;
    guard(reply,()=>input.disabled||(!unseen().length&&(lost||uncertain||missing())));
    guard(accept,()=>lost&&uncertain);
    function updateReply(){
      const count=editor.images.length+Number(editor.reading);
      if(editor.images.length>=pictures)pictures=0;
      const empty=!input.value&&!count&&!pictures;
      if(empty){seen=card.posts.length;restored=uncertain=false}
      const data={text:input.value,seen,pictures:Math.max(count,pictures),sending:sending||uncertain};
      let error=false;
      try{
        if(empty)sessionStorage.removeItem(draft);
        else sessionStorage.setItem(draft,JSON.stringify(data));
      }catch{error=true}
      const review=unseen().length;
      reply.textContent=review?'查看新问题':'发送';
      sync(reply);sync(accept);
      accept.hidden=!(uncertain||missing());
      accept.textContent=uncertain?'已核对':'不再补图';
      message.textContent=uncertain?'上次发送结果未知，请先核对讨论记录。':
        missing()?'草稿图片未保存，请重新粘贴（还差 '+(pictures-editor.images.length)+' 张）。':
        error?'无法保存草稿，刷新前请复制文字。':restored?'已恢复本页文字草稿':'';
      draftHint.hidden=!message.textContent;
      const asks=pendingAsks(card);
      const phase=talkState(card),pending=phase==='user';
      const who=[...new Set(asks.map(p=>authorName(p.author)))].join('、');
      const status=pending?'待决定'+(asks.length>1?' '+asks.length+' 问':'')+(review?' · 新增 '+review:''):'';
      const note=uncertain?'发送待核对':missing()?'待补图':!empty?'草稿':'';
      // Only expose status and the read boundary, never text or images.
      if(note!==(view.draft?.note??'')||(note&&seen!==view.draft?.seen)){
        view.draft=note?{note,seen}:undefined;
        if(onDraft)queueMicrotask(onDraft);
      }
      const label=[status,note&&(phase==='closed'||phase==='agreed')&&'已有结论',note].filter(Boolean).join(' · ');
      const description=[view.hint,card.title,pending&&who].filter(Boolean).join(' · ');
      if(shortcut.title!==description||shortcut.dataset.label!==label){
        shortcut.title=description;
        shortcut.dataset.label=label;
        shortcut.dataset.pending=String(pending);
        view.pending=pending;
        shortcut.replaceChildren();
        if(label){
          add(shortcut,'b',label);
          add(shortcut,'span',description);
        }
        scheduleIndex();
      }
    }
    accept.onclick=()=>{
      if(uncertain)uncertain=false;
      else pictures=0;
      updateReply();
      input.focus();
    };
    input.oninput=()=>{restored=false;updateReply()};
    input.onkeydown=send(form);
    form.onsubmit=async e=>{
      e.preventDefault();
      if(input.disabled||!editor.filled)return;
      if(unseen().length){
        if(!host){view.answer(true);return}
        const index=card.posts.indexOf(unseen()[0]);
        seen=index+1;
        updateReply();
        host.review('ask-'+card.id+'-'+index);
        input.focus({preventScroll:true});
        return;
      }
      if(lost||uncertain||missing())return;
      // While an older local server is running, re-read just before submitting.
      if(!replyGuard){
        const before=latestCards;
        input.disabled=reply.disabled=true;
        try{await refresh()}finally{input.disabled=false;sync(reply)}
        if(lost)return;
        if(before===latestCards){
          notice.textContent='未能检查新问题，回复尚未发送。草稿已保留，请稍后重试。';
          host?.failed(notice.textContent);
          notice.scrollIntoView({block:'nearest'});
          return;
        }
        if(unseen().length)return;
      }
      const payload={action:'reply',id:card.id,text:input.value,images:editor.images};
      if(replyGuard)payload.seenPosts=seen;
      sending=true;
      updateReply();
      host?.sending();
      let problem;
      const sent=await act([reply,end,input],payload,e=>{uncertain=!e.status;problem=e.message});
      sending=false;
      if(sent){
        uncertain=false;pictures=0;
        input.value='';editor.clear();
      }
      updateReply();
      if(sent)host?.sent();else host?.failed(problem??'');
    };
    end.onclick=()=>act([reply,end],{action:'close',id:card.id,rev:card.rev});
    // The selected post guides reading only. It never advances the draft's
    // review boundary or changes the discussion-wide scope of a reply.
    let selected,host;
    const nextAsk=document.createElement('button');
    nextAsk.type='button';
    function markQuestion(index){
      feed.querySelector('.wb-selected-ask')?.classList.remove('wb-selected-ask');
      const asks=card.closed?[]:pendingAsks(card);
      const position=asks.indexOf(card.posts[index]);
      selected=position<0?undefined:index;
      const scope=asks.length>1?'发送后将同时答复 '+asks.length+' 个问题':'';
      if(selected===undefined){
        feed.style.removeProperty('--reply-space');
        waiting.textContent=talkState(card)==='open'?'等 '+waitingFor(card).map(authorName).join('、')+' 回复':scope;
        return;
      }
      feed.children[selected].classList.add('wb-selected-ask');
      waiting.textContent=[authorName(asks[position].author)+' · 第 '+(position+1)+' 问',scope].filter(Boolean).join(' · ');
      if(asks.length>1){
        nextAsk.textContent=position+1===asks.length?'回到首问':'下一问';
        waiting.append(nextAsk);
      }
    }
    function scrollToPost(index){
      // The wrapping toolbar and return button can otherwise push the first
      // visible question behind the fixed header on short screens.
      if(selected!==undefined){
        const space=form.getBoundingClientRect().bottom-feed.getBoundingClientRect().bottom;
        feed.style.setProperty('--reply-space',Math.ceil(space)+12+'px');
      }
      const post=feed.children[index];
      if(post)feed.scrollTop=post.offsetTop-feed.firstElementChild.offsetTop;
    }
    nextAsk.onclick=()=>{
      const asks=pendingAsks(card),position=asks.indexOf(card.posts[selected]);
      if(position<0)return;
      markQuestion(card.posts.indexOf(asks[(position+1)%asks.length]));
      scrollToPost(selected);
      form.scrollIntoView({block:'end'});
      nextAsk.focus({preventScroll:true});
    };
    // The inbox borrows this very form, so the draft, pictures and the check
    // for newer questions stay the same wherever the user answers.
    const placeholder=input.placeholder;
    function lend(slot,hooks){
      host=hooks;
      slot.append(form);
      make.hidden=end.hidden=true;
      input.placeholder='写下你的决定，可粘贴图片…';
      input.focus({preventScroll:true});
      return {input,release(){
        if(host!==hooks)return;
        host=null;
        waiting.after(form);
        make.hidden=false;end.hidden=talkState(card)==='closed';
        input.placeholder=placeholder;
      }};
    }
    const view={el,bar,shortcut,rev:-1,tasks,lend,clearSelection:()=>markQuestion(),answer(review=false,question){
      const asks=pendingAsks(card);
      const ask=question?asks.find(p=>'ask-'+card.id+'-'+card.posts.indexOf(p)===question):unseen()[0]??asks.at(-1);
      if(question&&!ask)return false;
      const index=card.posts.indexOf(ask);
      markQuestion(question||review?index:undefined);
      if(review)seen=index+1;
      updateReply();
      scrollToPost(index);
      input.focus({preventScroll:true});
      form.scrollIntoView({block:'end'});
      return true;
    },update(next,hint){
      if(view.rev===next.rev&&view.hint===hint)return;
      view.rev=next.rev;view.hint=hint;card=next;
      const status=talkState(card);
      title.textContent=card.title;input.ariaLabel='回复「'+card.title+'」'+(hint?' · '+hint:'');
      el.dataset.state=status;state.textContent=stateLabels[status];
      updateReply();
      end.hidden=!!host||status==='closed';
      const follow=feed.scrollHeight-feed.clientHeight-feed.scrollTop<60;
      for(const p of card.posts.slice(feed.childElementCount)){
        const item=add(feed,'div','','wb-post');item.dataset.author=p.author;
        const by=add(item,'div','','wb-by');
        add(by,'strong',authorName(p.author));
        if(p.author==='resident'){
          item.dataset.run=p.runId;
          add(by,'span','第 '+p.round+' 轮');
        }
        if(p.stance)add(by,'span',{agree:'同意',ask:'请你决定',withdraw:'撤回提问'}[p.stance]);
        add(by,'time',time(p.at));
        renderText(add(item,'div'),p.text);
        if(p.shots)thumbnails(add(item,'div'),savedShots(p.shots));
        if(p.task){
          const chip=add(item,'button','','wb-goal');chip.type='button';
          chip.onclick=()=>locate(p.task);chips.set(chip,p.task);
        }
        if(p.detail){
          const more=add(item,'details','','wb-detail');
          add(more,'summary','给协作者的细节');
          renderText(add(more,'div'),p.detail);
        }
      }
      tasks();
      markQuestion(selected);
      if(follow&&selected===undefined)feed.scrollTop=feed.scrollHeight;
    }};
    return view;
  }

  function update(state){
    replyGuard=state.boardReplyGuard;
    latestCards=state.board;
    residents(state.residents);
    goals=new Map(state.graph.nodes.map(n=>[n.id,n]));labels=state.statusLabels;
    const cards=state.board??[],ids=new Set(cards.map(c=>c.id));
    const hints=decisionHints(cards);
    for(const [id,view] of views)if(!ids.has(id)){view.el.remove();views.delete(id)}
    for(const card of cards){
      if(!views.has(card.id))views.set(card.id,card.kind==='memo'?note(card):talk(card));
      const view=views.get(card.id);
      const hint=hints.size&&card.kind==='talk'?hints.get(pendingAsks(card).at(-1)):undefined;
      view.update(card,hint);view.tasks?.();
    }
    // Questions for the user come first, then the latest activity. Moving only when needed keeps focus.
    const all=cards.filter(c=>c.kind==='talk').map(card=>({card,status:talkState(card)}))
      .sort((a,b)=>(b.status==='user')-(a.status==='user')||b.card.rev-a.card.rev);
    const place=(parent,rows)=>rows.forEach(({card},i)=>{
      const el=views.get(card.id).el;
      if(parent.children[i]!==el&&!el.contains(document.activeElement))parent.insertBefore(el,parent.children[i]??null);
      else if(el.parentElement!==parent)parent.append(el);
    });
    const active=all.filter(t=>t.status==='open'||t.status==='user'),done=all.filter(t=>!active.includes(t));
    place(talks,active);place(settled,done);
    scheduleIndex();
    none.hidden=active.length>0;none.textContent=done.length?'没有进行中的讨论。':'还没有讨论。';
    past.hidden=!done.length;pastTitle.textContent='已有结论 · '+done.length;
    askCount=active.filter(t=>t.status==='user').length;
    badge();
    if(!page.hidden&&answerId){
      const target=views.get(answerId);
      answerId=null;
      if(target?.el.dataset.state==='user'){
        notice.textContent='';
        if(!target.answer(false,origin?.question)){
          notice.textContent='原问题已不再待答，请核对讨论中的其他问题。';
          notice.scrollIntoView({block:'nearest'});
        }
      }
      else{
        notice.textContent='这条讨论已不再等待你的答复。';
        notice.scrollIntoView({block:'nearest'});
      }
    }
    if(!page.hidden&&talkId){
      const el=views.get(talkId)?.el;talkId=null;
      if(el&&past.contains(el))past.open=true;
      el?.scrollIntoView({block:'start'});
    }
    const run=sessionStorage.getItem('canvas.boardTarget');
    if(!page.hidden&&run){
      sessionStorage.removeItem('canvas.boardTarget');
      const el=[...page.querySelectorAll('.wb-post[data-run]')].find(row=>row.dataset.run===run);
      if(el&&past.contains(el))past.open=true;
      el?.scrollIntoView({block:'center'});
    }
  }
  // A return belongs to one visit, not to the next discussion opened by URL.
  let origin;
  function clearOrigin(){
    if(!origin)return;
    views.get(origin.id)?.clearSelection();
    origin.button.remove();
    origin=null;
  }
  function fromInbox(id,resume,question,onBack){
    clearOrigin();
    const bar=views.get(id)?.bar;
    if(!bar)return;
    const button=add(bar,'button','‹ 返回收件箱');
    button.type='button';
    const visit={id,button,question,key:window.navigation?.currentEntry?.key,onBack};
    origin=visit;
    // The explicit button may itself go back. Only its callback should run.
    button.onclick=()=>{visit.key=null;resume()};
  }
  // Two consecutive whiteboard entries may have identical hashes after the
  // answer URL is normalized. Restore only an actual traversal to the opener.
  window.addEventListener('popstate',()=>{
    const key=window.navigation?.currentEntry?.key;
    if(!key||!origin?.entered||origin.key!==key)return;
    const {onBack}=origin;
    clearOrigin();
    requestAnimationFrame(()=>{
      if(window.navigation.currentEntry.key===key&&!document.querySelector(':modal'))onBack();
    });
  });
  function route(){
    answerId=location.hash.match(/^#whiteboard\/answer\/([a-f0-9-]+)$/)?.[1];
    talkId=location.hash.match(/^#whiteboard\/talk\/([a-f0-9-]+)$/)?.[1];
    if(origin&&(origin.entered||origin.id!==answerId))clearOrigin();
    if(origin)origin.entered=true;
    if(answerId||talkId)history.replaceState(history.state,'','#whiteboard');
    page.hidden=location.hash!=='#whiteboard';
    document.body.classList.toggle('boarding',!page.hidden);
    if(!page.hidden)refresh();
  }
  const top=document.querySelector('.top');
  new ResizeObserver(()=>page.style.setProperty('--ac-top',top.offsetHeight+'px')).observe(top);
  window.addEventListener('hashchange',route);route();
  return {update,residents,connection,fromInbox,draftFor:id=>views.get(id)?.draft,lendReply:(id,slot,hooks)=>views.get(id)?.lend?.(slot,hooks)};
}
