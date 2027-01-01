import {createCanvas} from './canvas.js';
import {everyGoal,createState,timeline,daysOf,endOf,stepAt,timeAt,below,writersAt,playDelay} from './replay-model.js';

const actorColors={codex:'#3a54b4',codex2:'#6f8df0',claude:'#c4552d',claude2:'#e08a3c',claude3:'#a8406f',claude0:'#7a4a2b',resident:'#0b8071',canvas:'#4aa3a0',user:'#1d2b28',system:'#7d8a86'};
const kindNames={added:'新增',parentId:'移动',title:'改名',status:'状态',inferred:'推测标记',note:'说明',due:'期限',edge:'关联',record:'记录'};
const STALE=20*60_000,EDGE=9,LABEL=46,LANE=15;
const savedKey='canvas.replay.3',settings=['canvas.folded','canvas.view','canvas.showInferred','canvas.hiddenStatuses','canvas.flatTopics','canvas.showLinks'];
const when=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const hour=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
const lasting=ms=>ms<72e5?Math.round(ms/6e4)+' 分钟':ms<1728e5?Math.round(ms/36e5)+' 小时':Math.round(ms/864e5)+' 天';
const quietNames={note:'改了说明，图没有变化',record:'加了记录，图没有变化',link:'改了关联',mention:'提到它，没有直接改动'};
const date=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric'}),weekday=new Intl.DateTimeFormat('zh-CN',{weekday:'short'});
const el=(parent,tag,text='',cls='')=>{const e=document.createElement(tag);e.className=cls;e.textContent=text;parent.append(e);return e};
const button=(parent,text,click,cls='')=>{const b=el(parent,'button',text,cls);b.type='button';b.onclick=click;return b};
// The replay starts from the reader's own folds and filters, and keeps its changes to itself.
const memory=()=>{const kept=new Map();return {getItem:k=>kept.get(k)??null,setItem:(k,v)=>kept.set(k,String(v)),
  all:()=>[...kept],load(all){kept.clear();for(const [k,v] of all)kept.set(k,v)},
  copy(from,keys){for(const k of keys){const v=from.getItem(k);if(v===null)kept.delete(k);else kept.set(k,v)}}}};

// Built on the first visit, so the page carries a second canvas only once it is wanted.
export function createReplay(options){
  const open=()=>{if(location.hash!=='#replay')return;window.removeEventListener('hashchange',open);build(options)};
  window.addEventListener('hashchange',open);open();
}
function build({request,labels,browse,current}){
  const panel=document.querySelector('#replay'),$=s=>panel.querySelector(s);
  panel.innerHTML=`<button type="button" class="rp-skip">跳到时间轴</button><div class="rp-stage">
      <div class="rp-picture"></div>
      <p class="rp-status" role="status">正在读取历史…</p>
      <div class="rp-view"><button type="button" class="rp-same" title="回放里的展开、筛选和位置另外保存。点这里重新按画布现在的样子显示">恢复画布布局</button><button type="button" class="rp-only" aria-pressed="false" title="默认显示全部主题和目标。打开后，沿用画布里隐藏主题、状态和推测的设置">只看画布显示的</button><button type="button" class="rp-follow" aria-pressed="false" title="自动展开并对准正在修改的目标">镜头跟随</button></div>
      <button type="button" class="rp-asker" aria-expanded="false" aria-controls="rp-ask"><span>向历史提问</span></button>
      <section class="rp-ask" id="rp-ask" role="dialog" aria-label="向历史提问" hidden><header><h3>向历史提问</h3><button type="button" class="rp-close" aria-label="关闭">×</button></header>
        <div class="rp-log" aria-live="polite"><p class="rp-hint"></p></div>
        <form><input type="text" maxlength="500" autocomplete="off" aria-label="向历史提问" placeholder="例如：昨晚 Claude 2 做了什么？">
        <div><select class="rp-when" aria-label="查哪段时间"><option value="">全部历史</option><option value="day"></option></select><small class="rp-scope"></small><button type="submit" class="rp-send">提问</button></div></form></section>
    </div>
    <aside class="rp-side"><section class="rp-now" aria-label="这一刻"></section><section class="rp-goal" aria-label="选中的目标" hidden></section>
</aside>
    <footer class="rp-bar">
      <div class="rp-calendar"><nav class="rp-days" aria-label="选择日期"></nav><input type="date" class="rp-date" aria-label="跳到某一天" hidden><button type="button" class="rp-whole" aria-pressed="false" title="把所有日期放在同一条时间轴上">全部日期</button></div>
      <div class="rp-controls"><button type="button" class="rp-prev" aria-label="上一次更新">‹</button><button type="button" class="rp-play">播放</button><button type="button" class="rp-next" aria-label="下一次更新">›</button>
        <span class="rp-speeds" role="group" aria-label="播放速度"></span>
        <span>最近更新 <strong class="rp-time"></strong></span><span class="rp-count"></span><span class="rp-gap"></span><span class="rp-none" role="status"></span>
        <label>只看 <select class="rp-actor" aria-label="只看某个作者"><option value="">所有作者</option></select></label>
        <label title="没有更新的时段最多显示 3 分钟"><input type="checkbox" class="rp-compress" checked>压缩空档</label>
        <button type="button" class="rp-from">从这里开始</button><button type="button" class="rp-to">到这里为止</button><button type="button" class="rp-clear" hidden>取消时段</button></div>
      <div class="rp-track"><div class="rp-names" aria-hidden="true"></div><div class="rp-lanes"><canvas aria-hidden="true"></canvas><span class="rp-clock" aria-hidden="true"></span><span class="rp-peek" aria-hidden="true" hidden></span><input type="range" min="0" step="any" value="0" aria-label="时间轴"></div></div>
    </footer>`;
  for(const part of ['.rp-bar','.rp-view'])$(part).inert=true;
  const lanes=$('.rp-lanes canvas'),slider=$('.rp-lanes input'),box=$('.rp-lanes');
  let steps=[],names={},goals=new Map(),state=()=>new Map(),line={pos:[0],total:1},index=-1,head=0;
  let days=[],span=null,whole=false,strip='',noted=false;
  let playing=null,speed=1,actor='',goal=null,focusOnly=null,range={from:null,to:null},follow=false,chosen=false,rest=0,matched=[],rows=[];
  let nodes=new Map(),lit=new Set(),cited=new Set(),folds=[],aspect,sifted=false,wide=0;
  let loading=null,timer,asking=null,noteRun=0,told=new Map(),opened=false,kept=null,log=[];
  const local=memory(),session=memory(),marks=new Map(),flashes=new WeakMap(),calm=matchMedia('(prefers-reduced-motion: reduce)');
  const board=createCanvas($('.rp-picture'),{onFocus:id=>pick(id??goal),onInspect:id=>pick(id,true,false),onFolder(){},onLayout:()=>decorate()},{local,session});
  $('.rp-picture').setAttribute('aria-label','这一刻的画布，拖动空白处或滚轮平移，按住 ⌘ 或 Ctrl 滚动缩放，Home 键查看全图');
  const plane=$('.gc-plane');

  for(const n of [.5,1,2]){const b=button($('.rp-speeds'),n+'×',()=>{speed=n;speeds()});b.dataset.speed=n}
  const speeds=()=>panel.querySelectorAll('[data-speed]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.speed===speed)));
  speeds();

  const nameOf=id=>names[id]??'未记录作者';
  const titleOf=id=>nodes.get(id)?.title??steps.findLast(s=>s.set.some(n=>n.id===id))?.set.find(n=>n.id===id).title??id;
  const matches=s=>(!actor||s.actor===actor)&&(!focusOnly||s.targets.some(id=>focusOnly.has(id))||s.set.some(n=>focusOnly.has(n.id))||s.drop.some(id=>focusOnly.has(id)))
    &&(range.from===null||s.at>=range.from)&&(range.to===null||s.at<=range.to);

  function filter(){
    matched=steps.flatMap((s,i)=>matches(s)?[i]:[]);
    const people=[...new Set(steps.map(s=>s.actor).filter(Boolean))];
    const order=Object.keys(names);people.sort((a,b)=>order.indexOf(a)-order.indexOf(b));rows=people;
    const select=$('.rp-actor');
    if(select.options.length!==people.length+1){
      select.replaceChildren(new Option('所有作者',''),...people.map(p=>new Option(nameOf(p),p)));select.value=actor;
    }
    $('.rp-names').replaceChildren(...people.map(p=>{const s=document.createElement('span');s.textContent=nameOf(p);s.style.setProperty('--c',actorColors[p]??'#7d8a86');return s}));
    $('.rp-clear').hidden=range.from===null&&range.to===null;
    const parts=[];
    if(range.from!==null||range.to!==null)parts.push((range.from===null?'最早':when.format(range.from))+' 到 '+(range.to===null?'最新':when.format(range.to)));
    if(actor)parts.push(nameOf(actor));
    if(focusOnly)parts.push('「'+titleOf(goal)+'」及下级');
    $('.rp-scope').textContent=parts.length?'只查：'+parts.join(' · '):'';
    $('.rp-when').hidden=range.from!==null||range.to!==null;
    ready();drawDays();drawLanes();
  }
  const within=i=>i!==undefined&&i<=span.to?i:undefined;
  const firstHere=()=>within(matched.find(i=>i>=span.from));
  // Without a match the buttons would do nothing. Say why, and leave the way out usable.
  function ready(){
    const here=span&&firstHere()!==undefined;
    $('.rp-play').disabled=!here;for(const b of ['.rp-prev','.rp-next'])$(b).disabled=!matched.length;
    $('.rp-none').textContent=!steps.length||!span||here?'':matched.length?'这一天没有符合条件的更新，请换一天。':'没有符合条件的更新，请换作者或放宽时段。';
  }
  // One day fills the timeline, unless the reader wants every day on one line.
  const dayAt=i=>days.find(d=>i<=d.to);
  function fit(i){
    span=whole?{from:0,to:steps.length-1}:dayAt(i);
    line=timeline(steps,$('.rp-compress').checked,span.from,span.to);slider.max=line.total;
    ready();drawDays();drawLanes();
  }
  function dayName(start){
    const today=new Date().setHours(0,0,0,0),off=Math.round((today-start)/864e5);
    return (off===0?'今天 ':off===1?'昨天 ':'')+date.format(start)+(off===0||off===1?'':' '+weekday.format(start));
  }
  const isoDay=t=>{const x=new Date(t);return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')};
  function drawDays(){
    if(!days.length||!span)return;
    const bar=$('.rp-days'),at=dayAt(Math.max(0,index)),counts=days.map(()=>0);
    let d=0;for(const i of matched){while(i>days[d].to)d++;counts[d]++}
    const now=days.map((day,k)=>dayName(day.start)+'|'+counts[k]).join();
    if(now!==strip){
      strip=now;const held=[...bar.children].indexOf(document.activeElement);
      bar.replaceChildren(...days.map((day,k)=>{
        const b=document.createElement('button');b.type='button';b.setAttribute('aria-label',dayName(day.start)+'，'+counts[k]+' 次更新');el(b,'span',dayName(day.start));el(b,'small',counts[k]+' 次');
        b.classList.toggle('rp-empty',!counts[k]);b.onclick=()=>openDay(day);return b}));
      if(held>=0)bar.children[held]?.focus();
      const pick=$('.rp-date');
      pick.hidden=days.length<8;pick.min=isoDay(days[0].start);pick.max=isoDay(days.at(-1).start);
    }
    const here=days.indexOf(at),chip=bar.children[here];
    [...bar.children].forEach((b,k)=>{if(k===here)b.setAttribute('aria-current','date');else b.removeAttribute('aria-current')});
    $('.rp-whole').setAttribute('aria-pressed',String(whole));
    if(chip&&bar.dataset.at!==String(at.start)){bar.dataset.at=at.start;bar.scrollLeft=chip.offsetLeft-bar.offsetLeft-(bar.clientWidth-chip.offsetWidth)/2}
    // The box names the day on show, except while someone is typing in it.
    if($('.rp-date')!==document.activeElement)$('.rp-date').value=isoDay(at.start);
    $('.rp-when').options[1].textContent='只查 '+dayName(at.start);
  }
  // A past day opens at its beginning, ready to play. The latest one opens at what is newest.
  function openDay(day){
    whole=false;span=null;
    const own=matched.filter(i=>i>=day.from&&i<=day.to);
    go(day===days.at(-1)?own.at(-1)??day.to:own[0]??day.from);
  }
  function settle(){
    goals=everyGoal(steps);state=createState(steps);days=daysOf(steps);span=null;
  }
  // Today's map, plus any goal that has since been removed.
  function map(){
    const now=current();if(!now)return;
    const known=new Set(now.graph.nodes.map(n=>n.id));
    const past=[...goals.keys()].filter(id=>!known.has(id)).map(id=>({...steps.findLast(s=>s.set.some(n=>n.id===id)).set.find(n=>n.id===id)}));
    for(const n of past)if(n.parentId!==null&&!goals.has(n.parentId)&&!known.has(n.parentId))n.parentId=null;
    board.render({graph:{nodes:[...now.graph.nodes,...past],edges:now.graph.edges,records:[]},directory:now.directory,hiddenRoots:sifted?now.hiddenRoots:[],aspect:aspect===undefined?aspect=now.aspect:aspect,focus:goal,preserveView:true});
  }

  function show(i,{from=index,gentle=true}={}){
    if(!steps.length)return;
    i=Math.max(0,Math.min(steps.length-1,i));
    const near=gentle&&i>from&&i-from<=8;
    const day=dayAt(index);index=i;nodes=new Map(state(i));
    if(!span||i<span.from||i>span.to)fit(i);else if(day!==dayAt(i))drawDays();
    if(noted){noted=false;ready()}
    lit=new Set([...steps[i].targets,...steps[i].set.map(n=>n.id)]);
    const changed=new Set(lit);
    if(near)for(let k=from+1;k<i;k++)for(const id of [...steps[k].targets,...steps[k].set.map(n=>n.id)])changed.add(id);
    board.showMoment(nodes);
    // The camera stays put while the goal is already in view, and waits after a move so it can be read.
    if(!drag?.on&&look())rest=performance.now()+700/speed;
    decorate(gentle?changed:null);
    now_();goalCard();
  }
  // Outlines and names sit on the card that is visible, which may stand for a folded branch.
  function decorate(changed){
    if(index<0)return;
    const at=ids=>new Set([...ids].map(id=>board.place(id)?.node).filter(Boolean));
    const now=at(lit),source=at(cited),flash=changed?at(changed):null;
    const kept=focusOnly&&new Set(focusOnly);
    if(kept)for(let p=goals.get(goal)?.parentId;p!=null&&!kept.has(p);p=goals.get(p)?.parentId)kept.add(p);
    for(const [id,{node,status}] of board.cards()){
      node.classList.toggle('rp-lit',now.has(node));
      node.classList.toggle('rp-source',source.has(node));
      node.classList.toggle('rp-dim',!!kept&&!!status&&!kept.has(id));
    }
    // Restarting a CSS animation needs a full style pass over every card. This does not.
    if(flash&&!calm.matches)for(const node of flash){
      flashes.get(node)?.cancel();
      flashes.set(node,node.animate([{boxShadow:'0 0 0 0 #f0703ab0'},{boxShadow:'0 0 0 26px #f0703a00'}],{duration:1300,easing:'ease-out'}));
    }
    // Everyone sits on the goal they last wrote. Several who have been quiet for a while share one label.
    const wanted=new Map(),here=new Map();
    for(const [who,w] of writersAt(steps,index)){
      // Where someone was days ago says nothing about now.
      if(actor&&actor!==who||!nodes.has(w.id)||steps[index].at-w.at>864e5)continue;
      const p=board.place(w.id);if(!p)continue;
      if(!here.has(p.id))here.set(p.id,{p,fresh:[],old:[]});
      here.get(p.id)[steps[index].at-w.at>STALE?'old':'fresh'].push({who,w,text:nameOf(who)+(p.id===w.id?'':' ↓'+(who===steps[index].actor?' '+short(titleOf(w.id)):'')),about:nameOf(who)+' · '+titleOf(w.id)+' · '+when.format(w.at)});
    }
    for(const [id,{p,fresh,old}] of here){
      const all=fresh.sort((a,b)=>b.w.at-a.w.at).map(m=>({...m,color:actorColors[m.who]}));
      if(old.length===1)all.push({...old[0],color:actorColors[old[0].who],stale:true});
      else if(old.length)all.push({who:'quiet '+id,text:old.length+' 位较早来过',about:old.map(m=>m.about).join('\n'),color:'#5c6f69',stale:true});
      all.forEach((m,n)=>wanted.set(m.who,{...m,p,n,rest:n===1?Math.max(0,fresh.length-2):0}));
    }
    for(const [who,mark] of marks)if(!wanted.has(who)){mark.remove();marks.delete(who)}
    for(const [who,{p,n,text,about,color,stale,rest}] of wanted){
      let mark=marks.get(who);
      if(!mark){mark=el(plane,'span','','rp-mark');marks.set(who,mark)}
      mark.style.setProperty('--c',color??'#7d8a86');
      mark.style.left=p.x+'px';mark.style.top=p.y+'px';mark.style.setProperty('--n',n);
      mark.textContent=text;mark.title=about;
      mark.classList.toggle('rp-old',!!stale);mark.classList.toggle('rp-quiet',who.startsWith('quiet '));
      mark.classList.toggle('rp-third',n>1);mark.dataset.rest=rest?' +'+rest:'';
    }
  }
  // A folded branch hides the goal itself, so the one writing now says which it is.
  const short=text=>text.length>16?text.slice(0,15)+'…':text;
  // On screen, and not merely behind the card of a folded branch.
  function inView(id){
    const p=board.place(id);if(p?.id!==id)return false;
    const a=p.node.getBoundingClientRect(),b=$('.rp-picture').getBoundingClientRect();
    return a.left>=b.left&&a.right<=b.left+clear()&&a.top>=b.top&&a.bottom<=b.bottom;
  }
  // The question window covers the right of the picture. Goals are shown in what it leaves free.
  function clear(){
    const b=$('.rp-picture').getBoundingClientRect(),q=$('.rp-ask').getBoundingClientRect();
    return q.width&&q.top<b.bottom&&q.left-b.left>=180?q.left-b.left:b.width;
  }
  let glide;
  function aim(id){
    const picture=$('.rp-picture'),at=()=>new DOMMatrix(plane.style.transform),from=at();
    // Set before the move, or the browser may lay out the new place without a transition.
    clearTimeout(glide);picture.classList.add('rp-gliding');
    // A goal already drawn needs only a pan. Folding the last branch first would shift every card.
    board.follow(id,follow&&board.place(id)?.id!==id?folds:board.folds(),clear()/2);
    const to=at(),far=Math.hypot(to.e-from.e,to.f-from.f)>2*Math.max(picture.clientWidth,picture.clientHeight);
    // Sweeping past many screens is only a blur, so a distant goal fades in where it is.
    if(!far){glide=setTimeout(()=>picture.classList.remove('rp-gliding'),650);return}
    picture.classList.remove('rp-gliding');for(const a of plane.getAnimations())a.finish();
    if(!calm.matches)plane.animate([{opacity:.15},{opacity:1}],{duration:350,easing:'ease-out'});
  }

  const across=value=>EDGE+(wide-EDGE*2)*value/line.total;
  function drawLanes(){
    const w=box.clientWidth,h=rows.length*LANE+18,ratio=devicePixelRatio||1,g=lanes.getContext('2d');
    if(!w||!span)return;
    if(lanes.width!==Math.round(w*ratio)||lanes.height!==Math.round(h*ratio)){lanes.width=Math.round(w*ratio);lanes.height=Math.round(h*ratio);lanes.style.height=box.style.height=h+'px';box.style.setProperty('--lane',h-16+'px')}
    g.setTransform(ratio,0,0,ratio,0,0);g.clearRect(0,0,w,h);
    rows.forEach((r,i)=>{g.fillStyle=i%2?'#fff':'#f3f7f5';g.fillRect(0,i*LANE,w,LANE)});
    g.font='10.5px -apple-system,sans-serif';g.textBaseline='middle';
    let right=-99,day='',quiet=-99;
    for(let i=span.from;i<=span.to;i++){
      const x=across(line.pos[i]);
      // Long pauses get a mark each, unless they are too close together to tell apart.
      if(i>span.from&&steps[i].at-steps[i-1].at>15*60000){const at=(x+across(line.pos[i-1]))/2;if(at-quiet>14){g.fillStyle='#cdd8d3';g.fillRect(at,0,1,h-16);quiet=at}}
      if(x-right<64||x>w-48)continue;
      const d=new Date(steps[i].at).toDateString(),text=d===day||!whole?hour.format(steps[i].at):when.format(steps[i].at);
      day=d;g.fillStyle='#667a73';g.fillText(text,x,h-7);right=x+g.measureText(text).width-20;
    }
    const chosen=new Set(matched);
    for(let i=span.from;i<=span.to;i++){
      const s=steps[i],y=rows.indexOf(s.actor),x=across(line.pos[i]);
      if(y<0){g.fillStyle='#c5d0cb';g.fillRect(x,0,1,h-18);continue}
      g.globalAlpha=chosen.has(i)?.85:.12;g.fillStyle=actorColors[s.actor]??'#7d8a86';
      const size=Math.min(5,2+s.targets.length/2);
      if(s.loose){g.strokeStyle=g.fillStyle;g.strokeRect(x-1.5,y*LANE+4.5,3,LANE-9)}else g.fillRect(x-size/2,y*LANE+3,size,LANE-6);
    }
    g.globalAlpha=1;
    g.fillStyle='#22564a18';
    const edgeOf=i=>i<span.from?0:i>span.to?w:across(line.pos[i]);
    if(range.from!==null)g.fillRect(0,0,edgeOf(steps.findIndex(s=>s.at>=range.from)),h-18);
    if(range.to!==null){const x=edgeOf(steps.findLastIndex(s=>s.at<=range.to));g.fillRect(x,0,w-x,h-18)}
  }
  // Keep a label inside the timeline while its line goes to the very edge.
  function label(tag,value){
    const x=across(value);tag.hidden=!steps.length;if(tag.hidden)return;
    tag.textContent=when.format(timeAt(steps,line.pos,value));
    const at=Math.max(LABEL,Math.min(wide-LABEL,x));tag.style.left=at+'px';tag.style.setProperty('--tip',x-at+'px');
  }
  function place(value){
    label($('.rp-clock'),value);
    head=value;slider.value=value;box.style.setProperty('--at',across(value)+'px');
    slider.setAttribute('aria-valuetext',steps[index]?when.format(steps[index].at)+'，'+nameOf(steps[index].actor):'');
  }
  // Moving through time means looking for what changed, so the camera follows unless the
  // reader turned that off. While the timeline is dragged the map holds still.
  function engage(){if(!chosen&&!follow){folds=board.folds();follow=true;$('.rp-follow').setAttribute('aria-pressed','true')}}
  function look(){const id=steps[index]?.targets.find(id=>nodes.has(id));if(follow&&id&&!inView(id)){aim(id);return true}}
  function go(i,options){stop();engage();cited=new Set();show(i,options);place(line.pos[index])}
  const nextOf=i=>matched.find(k=>k>i),prevOf=i=>matched.findLast(k=>k<i);

  function stop(){if(!playing)return;playing=null;$('.rp-play').textContent='播放'}
  function play(){
    if(playing)return stop();
    if(!span||firstHere()===undefined)return;
    engage();
    if(within(nextOf(index))===undefined)show(firstHere(),{gentle:false});
    cited=new Set();playing={last:performance.now(),from:line.pos[index],spent:0};$('.rp-play').textContent='暂停';requestAnimationFrame(tick);
  }
  function tick(now){if(playing&&advance(now))requestAnimationFrame(tick)}
  // One second covers one minute of the timeline at 1×, about one update. Dragging is the fast way.
  function advance(now){
    let budget=Math.min(100,now-playing.last)*60*speed,target=null;
    playing.last=now;
    if(now<rest)return true;
    for(;;){
      const next=within(nextOf(target??index));
      if(next===undefined){if(target!==null)show(target);place(line.pos[index]);stop();return false}
      const start=line.pos[target??index],gap=line.pos[next]-start,wait=playDelay(gap,$('.rp-compress').checked);
      if(playing.spent+budget<wait){
        playing.spent+=budget;if(target!==null)show(target);
        place(start+gap*playing.spent/wait);return true;
      }
      budget-=wait-playing.spent;playing.spent=0;target=next;
    }
  }

  function now_(){
    const s=steps[index],here=$('.rp-now');
    $('.rp-time').textContent=when.format(s.at);
    const drawn=new Set(board.visibleTasks().map(n=>n.id)),hidden=[...nodes.keys()].filter(id=>!drawn.has(id)).length;
    $('.rp-count').title=hidden?'未显示的是推测目标，或被画布的显示设置隐藏的目标':'';
    $('.rp-count').textContent=nodes.size+' 个目标'+(hidden?'（'+hidden+' 个未显示）':'')+(whole?' · 第 ':' · 当天第 ')+(index-span.from+1)+' / '+(span.to-span.from+1)+' 次';
    const gap=index?s.at-steps[index-1].at:0;
    $('.rp-gap').textContent=s.loose?'这次没有保存整图，画面按更新内容还原':s.archive?'早期存档，前后不连续':gap>15*60000?'之前 '+lasting(gap)+'没有更新':'';
    here.replaceChildren();
    const title=el(here,'h3',s.actor?nameOf(s.actor):s.archive?'早期存档':'未记录作者');title.style.setProperty('--c',actorColors[s.actor]??'#7d8a86');
    el(here,'time',when.format(s.at));
    if(s.title)el(here,'p',s.title,'rp-subject');
    if(s.summary)el(here,'p',s.summary,'rp-summary');
    const list=el(here,'ul');
    const changed=new Map(s.set.map(n=>[n.id,n]));
    const ids=[...new Set([...s.targets,...changed.keys(),...s.drop])];
    for(const id of ids.slice(0,8)){
      const row=el(list,'li'),n=changed.get(id);
      button(row,titleOf(id),()=>pick(id,true));
      el(row,'small',s.drop.includes(id)?'移除':!n?quietNames[s.did?.[id]]??'写了进展，图没有变化':n.was?(labels[n.was]??n.was)+' → '+(labels[n.status]??n.status):n.kinds.includes('added')?'新增 · '+(labels[n.status]??n.status):'改了'+n.kinds.map(k=>kindNames[k]??k).join('、'));
    }
    if(ids.length>8)el(list,'li','另有 '+(ids.length-8)+' 个目标');
    if(!ids.length)el(here,'p','这次保存没有改动目标。','rp-summary');
  }
  function pick(id,keep=false,look=keep){
    goal=id===goal&&!keep?null:id;if(!goal&&focusOnly){focusOnly=null;filter()}
    map();if(look&&goal)aim(goal);decorate();goalCard();
  }
  // The goal the reader picked, or else the one this update was about.
  function goalCard(){
    const card=$('.rp-goal'),s=steps[index],id=goal??s.targets.find(x=>nodes.has(x))??s.targets[0]??s.set[0]?.id;card.hidden=!id;
    if(!id)return;
    const n=nodes.get(id),run=++noteRun;
    // Stepping through a goal's updates rebuilds this card. Keep the list open and the reader's place in it.
    const same=card.dataset.goal===id,open=same&&!!card.querySelector('details')?.open,scroll=same?card.querySelector('details div')?.scrollTop??0:0;
    const held=same?[...card.querySelectorAll('button,summary')].indexOf(document.activeElement):-1,before=same?card.querySelector('.rp-told'):null;
    if(!same)$('.rp-side').scrollTop=0;
    card.dataset.goal=id;card.replaceChildren();
    const top=el(card,'header');el(top,'small',goal?'你选中的目标':'这次改的目标');
    if(goal)button(top,'×',()=>{pick(id);slider.focus()},'rp-close').setAttribute('aria-label','关闭');
    el(card,'h3',titleOf(id));
    const path=[];for(let p=n?.parentId;p!=null&&path.length<9;p=nodes.get(p)?.parentId)path.unshift(titleOf(p));
    if(path.length)el(card,'p','在 '+path.join(' › '),'rp-path');
    el(card,'span',n?(labels[n.status]??n.status)+(n.inferred?' · 推测':''):'这一刻还没有这个目标，或已移除','rp-status-now');
    const actions=el(card,'div','','rp-actions');
    button(actions,focusOnly?'取消只看':'只看它和下级',()=>{if(!goal)pick(id,true,false);focusOnly=focusOnly?null:below(goals,id);filter();goalCard();decorate()});
    button(actions,'打开现在的目标 ↗',()=>{location.hash='board';browse(id)});
    // What it said stays up until the words for the new moment are here, so the column does not jump.
    const box=el(card,'div','','rp-told');if(before)box.replaceChildren(...before.childNodes);
    const touched=steps.flatMap((s,i)=>s.targets.includes(id)||s.set.some(x=>x.id===id)?[i]:[]);
    const past=el(card,'details');el(past,'summary','它的 '+touched.length+' 次更新');
    const fill=()=>{
      if(!past.open||past.children.length>1)return;
      const list=el(past,'div');
      for(const i of touched.toReversed()){
        const b=button(list,when.format(steps[i].at)+' · '+nameOf(steps[i].actor)+' · '+(steps[i].title||'早期存档'),()=>go(i));
        if(i===index)b.setAttribute('aria-current','true');
      }
      list.scrollTop=scroll;
    };
    past.ontoggle=fill;if(open){past.open=true;fill()}
    if(held>=0)card.querySelectorAll('button,summary')[held]?.focus({preventScroll:true});
    const key=id+' '+s.version+' '+s.at;
    const tell=data=>{
      if(run!==noteRun)return;
      box.replaceChildren();const p=data.progress;
      if(p){
        el(box,'h4',p.own?'这次写下的进展':'最近的进展');
        if(!p.own)el(box,'small',when.format(p.at)+' · '+nameOf(p.actor));
        el(box,'p',p.text,'rp-note');
        // Some writers repeat the progress as the summary. Once is enough.
        const twice=p.own&&s.summary.length>60&&p.text.slice(0,60)===s.summary.slice(0,60);
        $('.rp-now .rp-summary')?.toggleAttribute('hidden',twice);
        if(p.evidence){el(box,'h4','依据');el(box,'p',p.evidence,'rp-note')}
      }
      if(data.note){el(box,'h4','当时的说明');el(box,'p',data.note,'rp-note')}
      if(!p&&!data.note&&n)el(box,'p','这时还没有写说明或进展。','rp-summary');
    };
    if(told.has(key))return tell(told.get(key));
    // Dragging passes many moments. Only the one it rests on is read.
    setTimeout(async()=>{
      if(run!==noteRun||panel.hidden)return;
      try{const data=await request('replay/goal?id='+encodeURIComponent(id)+'&version='+s.version+'&at='+s.at+(s.turnId?'&turn='+encodeURIComponent(s.turnId):''));if(told.size>300)told.clear();told.set(key,data);tell(data)}
      catch{if(run===noteRun)box.replaceChildren(Object.assign(document.createElement('p'),{className:'rp-summary',textContent:'说明没有读到。'}))}
    },playing?40:180);
  }

  function size(){wide=box.clientWidth;drawLanes();if(index>=0)place(head)}
  function load(){
    if(loading||panel.hidden)return;
    if(!current()){setTimeout(load,150);return}
    const first=!steps.length,after=steps.at(-1)?.version??-1;
    loading=request('replay?after='+after).then(data=>{
      names=data.actors;
      $('.rp-ask form').hidden=!data.ask;$('.rp-hint').textContent=data.ask?'只根据保存下来的记录回答，每句都附原文，点编号可以跳到那一刻。不会改动画布。':'这个页面没有接通提问。';drawDays();
      for(const part of ['.rp-bar','.rp-view'])$(part).inert=first&&!data.steps.length;
      if(!data.steps.length){if(first)$('.rp-status').textContent='还没有保存过历史。';else $('.rp-status').hidden=true;return}
      const atEnd=index===steps.length-1&&!playing;
      steps.push(...data.steps);settle();$('.rp-status').hidden=true;
      if(first&&kept){goal=goals.has(kept.goal)?kept.goal:null;focusOnly=goal&&kept.only?below(goals,goal):null;actor=kept.actor;range=kept.range;whole=!!kept.whole;if(!steps.some(s=>s.actor===actor))actor=''}
      filter();map();
      const back=first&&kept&&!kept.latest?Math.max(0,steps.findLastIndex(s=>s.at<kept.at||s.at===kept.at&&s.version<=kept.version)):steps.length-1;
      if(first||atEnd)show(back,{gentle:!first});else show(index,{gentle:false});
      place(line.pos[index]);
    }).catch(e=>{$('.rp-status').hidden=false;$('.rp-status').textContent=(steps.length?'新的更新没有读到，':'历史没有读到，')+'会自动重试。'+(e.status?e.message:'')}).finally(()=>{loading=null});
  }

  // Asking. Answers live on this page only.
  function answer(card,question,data){
    card.replaceChildren();el(card,'strong',question);
    const q=data.query,parts=[];
    if(q){
      if(q.from!==null||q.to!==null)parts.push((q.from===null?'最早':when.format(q.from))+' 到 '+(q.to===null?'最新':when.format(q.to)));
      parts.push(...q.actors,...q.goals.map(g=>'「'+g+'」'),...q.kinds,...q.statuses.map(s=>'变成'+s));
      if(q.keywords.length)parts.push('关键词 '+q.keywords.join('、'));
    }
    const sources=new Map(data.sources.map(s=>[s.id,s])),order=new Map();
    const number=id=>{if(!order.has(id))order.set(id,order.size+1);return order.get(id)};
    if(data.status==='ok')for(const s of data.sentences){
      const p=el(card,'p',s.text);
      for(const [id,cites] of Map.groupBy(s.cites,c=>c.id)){
        const quotes=cites.map(c=>c.quote),b=button(p,String(number(id)),()=>openSource(card,sources.get(id),number(id),quotes),'rp-cite');
        b.setAttribute('aria-label','出处 '+number(id));b.title=quotes.join('\n');
      }
    }else{
      el(card,'p',data.total?'记录里没有找到能回答这个问题的内容。':'按下面的条件，一条记录也没有查到。可以换个问法，或放宽时间和作者。');
      if(data.sources.length){el(card,'small','查到的相关记录：');for(const s of data.sources)button(card,when.format(s.at)+' · '+nameOf(s.actor)+' · '+s.text.split('\n')[0].slice(0,60),()=>openSource(card,s),'rp-raw')}
    }
    el(card,'blockquote').hidden=true;
    const foot='查了：'+(parts.join(' · ')||'全部历史')+'。共 '+data.total+' 条，用了 '+data.used+' 条。'+(data.removed?'有 '+data.removed+' 句对不上原文，已去掉。':'');
    el(card,'small',foot);
  }
  function openSource(card,s,n,quotes=[]){
    const box=card.querySelector('blockquote');box.hidden=false;box.replaceChildren();
    el(box,'small',(n?n+' · ':'')+(s.computed?'程序统计':when.format(s.at)+' · '+nameOf(s.actor)));
    const p=el(box,'p');
    // Quotations were matched with line breaks read as spaces. Find them again in the text as saved.
    const found=quotes.map(q=>new RegExp(q.split(' ').map(w=>w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\s+')).exec(s.text))
      .filter(Boolean).sort((a,b)=>a.index-b.index);
    let end=0;
    for(const m of found){if(m.index<end)continue;p.append(s.text.slice(end,m.index));el(p,'mark',m[0]);end=m.index+m[0].length}
    p.append(s.text.slice(end));
    requestAnimationFrame(()=>(p.querySelector('mark')??box).scrollIntoView({block:'center'}));
    const exact=steps.findIndex(x=>x.version===s.version&&x.at===s.at),i=exact<0?steps.findIndex(x=>x.version===s.version):exact;
    if(s.computed||i<0)return;
    go(i);cited=new Set(s.ids);const id=s.ids.find(x=>nodes.has(x));if(id&&!inView(id))aim(id);decorate();
  }
  // The question window floats over the picture and stays out of the way until called.
  const asker=$('.rp-asker'),float=$('.rp-ask');
  function floating(on,focus=true){
    float.hidden=!on;asker.setAttribute('aria-expanded',String(on));
    if(on){asker.classList.remove('rp-news');const last=$('.rp-log').lastElementChild;last?.scrollIntoView({block:'nearest'});if(focus)field.focus();if(index>=0)look()}
    else if(focus)asker.focus();
    waiting();
  }
  const waiting=()=>{asker.firstChild.textContent=float.hidden&&asking?'正在查记录…':asker.classList.contains('rp-news')?'有新回答':'向历史提问'};
  asker.onclick=()=>floating(float.hidden);
  float.querySelector('.rp-close').onclick=()=>floating(false);
  float.onkeydown=e=>{if(e.key==='Escape'&&!e.isComposing){e.stopPropagation();floating(false)}};
  function period(){
    if(range.from!==null||range.to!==null||!$('.rp-when').value||index<0)return {from:range.from,to:range.to};
    const {start}=dayAt(index);return {from:start,to:endOf(start)};
  }
  const form=$('.rp-ask form'),field=form.querySelector('input'),send=$('.rp-send');
  form.onsubmit=async e=>{
    e.preventDefault();
    if(asking){asking.abort();return}
    const question=field.value.trim();if(!question)return;
    const card=el($('.rp-log'),'article');el(card,'strong',question);const wait=el(card,'p','正在查记录…','rp-wait');
    card.scrollIntoView({block:'nearest'});
    const control=asking=new AbortController();control.question=question;send.textContent='停止';field.value='';
    try{
      const r=await fetch('/api/replay/ask',{method:'POST',headers:{'Content-Type':'application/json'},signal:control.signal,
        body:JSON.stringify({question,...period(),actor:actor||null,goal:focusOnly?goal:null})});
      const data=await r.json();if(!r.ok)throw Error(data.error);
      answer(card,question,data);log.push({question,data});log=log.slice(-20);keep();
    }catch(err){
      wait.textContent=control.signal.aborted?'已停止。':err instanceof TypeError||err instanceof SyntaxError?'没有收到结果，请重试。':err.message;
      if(!field.value)field.value=question;
    }finally{asking=null;send.textContent='提问';if(float.hidden)asker.classList.add('rp-news');else card.scrollIntoView({block:'nearest'});waiting()}
  };
  field.onkeydown=e=>{if(e.key==='Enter'&&(e.isComposing||asking))e.preventDefault()};

  $('.rp-skip').onclick=()=>slider.focus();
  $('.rp-play').onclick=play;
  $('.rp-next').onclick=()=>{const i=nextOf(index);if(i!==undefined)go(i)};
  $('.rp-prev').onclick=()=>{const i=prevOf(index);if(i!==undefined)go(i)};
  function following(on){
    follow=on;$('.rp-follow').setAttribute('aria-pressed',String(on));
    if(on){folds=board.folds();look()}
  }
  $('.rp-follow').onclick=()=>{chosen=true;following(!follow)};
  $('.rp-actor').onchange=e=>{stop();actor=e.target.value;filter();decorate()};
  $('.rp-compress').onchange=()=>{stop();if(index<0)return;fit(index);place(line.pos[index])};
  $('.rp-whole').onclick=()=>{stop();whole=!whole;fit(index);now_();place(line.pos[index])};
  // Each digit typed counts as a change. Wait for the whole date before moving anything.
  let typed;
  $('.rp-date').onchange=()=>{
    clearTimeout(typed);
    typed=setTimeout(()=>{
      const [y,m,d]=$('.rp-date').value.split('-').map(Number);
      if(!(y>999)||panel.hidden)return;
      const at=+new Date(y,m-1,d),day=days.find(x=>x.start>=at)??days.at(-1);openDay(day);
      if(day.start!==at){noted=true;$('.rp-none').textContent=dayName(at)+' 没有更新，已跳到 '+dayName(day.start)+'。'}
    },500);
  };
  $('.rp-from').onclick=()=>{if(!steps.length)return;range.from=steps[index].at;if(range.to!==null&&range.to<range.from)range.to=null;filter()};
  $('.rp-to').onclick=()=>{if(!steps.length)return;range.to=steps[index].at;if(range.from!==null&&range.from>range.to)range.from=null;filter()};
  $('.rp-clear').onclick=()=>{range={from:null,to:null};filter();slider.focus()};
  // Dragging sideways moves time. Swiping up or down on a phone still scrolls the page.
  let drag=null,edge=0;
  box.onpointerenter=()=>{edge=box.getBoundingClientRect().left};
  const valueAt=x=>{return line.total*Math.max(0,Math.min(1,(x-edge-EDGE)/(wide-EDGE*2)))};
  const seek=x=>{slider.value=valueAt(x);slider.oninput()};
  box.onpointerleave=()=>{$('.rp-peek').hidden=true};
  const hold=e=>{drag.on=true;panel.classList.add('rp-dragging');box.setPointerCapture(e.pointerId);seek(e.clientX)};
  box.onmousedown=e=>{e.preventDefault();slider.focus({preventScroll:true})};
  box.onpointerdown=e=>{if(e.button||drag||!steps.length)return;edge=box.getBoundingClientRect().left;drag={id:e.pointerId,x:e.clientX,y:e.clientY};if(e.pointerType!=='touch')hold(e)};
  box.onpointermove=e=>{
    if(e.pointerType==='mouse')label($('.rp-peek'),valueAt(e.clientX));
    if(drag?.id!==e.pointerId)return;
    const x=Math.abs(e.clientX-drag.x),y=Math.abs(e.clientY-drag.y);
    if(drag.on)seek(e.clientX);else if(x>6&&x>y)hold(e);
  };
  const release=()=>{
    const moved=drag?.on;drag=null;panel.classList.remove('rp-dragging');
    if(moved){if(aimed!==null){cancelAnimationFrame(aimed);aimed=null;const i=stepAt(line.pos,head);if(i!==index)show(i)}look();decorate()}
  };
  box.onpointerup=e=>{if(drag?.id!==e.pointerId)return;if(!drag.on&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<7)seek(e.clientX);release()};
  box.onpointercancel=release;
  slider.oninput=()=>{stop();engage();cited=new Set();const value=+slider.value;place(value);aimed??=requestAnimationFrame(()=>{aimed=null;const i=stepAt(line.pos,head);if(i!==index)show(i,{gentle:!drag});place(head)})};
  let aimed=null;
  slider.onkeydown=e=>{
    const i={ArrowRight:nextOf(index),ArrowUp:nextOf(index),ArrowLeft:prevOf(index),ArrowDown:prevOf(index),Home:span?.from,End:span?.to,
      PageDown:Math.max(0,index-25),PageUp:Math.min(steps.length-1,index+25)}[e.key];
    if(e.key===' '){e.preventDefault();play();return}
    if(['ArrowRight','ArrowUp','ArrowLeft','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key)){e.preventDefault();if(i!==undefined)go(i)}
  };
  const top=document.querySelector('.top');
  new ResizeObserver(()=>panel.style.setProperty('--rp-top',top.offsetHeight+'px')).observe(top);
  new ResizeObserver(size).observe(box);
  // The place being watched survives a reload and a visit to another page.
  function keep(){
    if(!opened)return;
    const at=steps[index];
    if(!at&&!kept)return;
    // Following or opening a goal unfolds branches without saving them as the reader's own.
    if(!board.temporary()&&!board.branch()&&!board.folder())local.setItem('canvas.folded',JSON.stringify(board.folds()));
    const state={...(at?{at:at.at,version:at.version,latest:index===steps.length-1,actor,goal,only:!!focusOnly,range,aspect}:kept),speed,compress:$('.rp-compress').checked,follow,chosen,sifted,folds,whole,asks:!float.hidden,period:$('.rp-when').value,
      local:local.all(),session:session.all(),log,draft:field.value||asking?.question||''};
    try{sessionStorage.setItem(savedKey,JSON.stringify(state))}
    catch{try{sessionStorage.setItem(savedKey,JSON.stringify({...state,log:[]}))}catch{/* Watching goes on without it. */}}
  }
  // The canvas hides topics and states that are settled today. History shows them all,
  // or the work of whole days would play out on an empty picture.
  function sift(){
    if(sifted)return local.copy(localStorage,['canvas.showInferred','canvas.hiddenStatuses']);
    local.setItem('canvas.showInferred','true');local.setItem('canvas.hiddenStatuses','');
  }
  function redraw(){map();if(index>=0){board.showMoment(nodes);decorate();now_()}}
  $('.rp-only').onclick=()=>{sifted=!sifted;$('.rp-only').setAttribute('aria-pressed',String(sifted));likeCanvas();redraw()};
  function likeCanvas(){
    local.copy(localStorage,settings);session.copy(sessionStorage,['canvas.shownGuesses']);sift();
    let roots=[];try{roots=JSON.parse(localStorage.getItem('canvas.hiddenRoots'))??[]}catch{/* Nothing is hidden then. */}
    // Folds chosen for a few topics would leave the full map too small to read. Start that one from an overview.
    const more=!sifted&&(roots.length>0||!!localStorage.getItem('canvas.hiddenStatuses'));
    if(more)local.copy(memory(),['canvas.folded','canvas.view']);
    // The picture on a phone is shorter than the canvas. Its folds are kept only while the titles stay legible.
    const small=$('.rp-picture').clientWidth<600;
    if(small)local.copy(memory(),['canvas.view']);
    aspect=more||small?null:undefined;
    board.reload(!more&&!small&&localStorage.getItem('canvas.folded')!==null);folds=board.folds();
  }
  // An earlier version of this page, or a full store, may have left something else behind.
  function usable(k){
    const time=t=>t===null||Number.isSafeInteger(t)&&t<8.64e15;
    return !!k&&[k.local,k.session,k.log,k.folds].every(Array.isArray)&&[...k.local,...k.session].every(Array.isArray)&&[.5,1,2].includes(k.speed)
      &&(!k.range||time(k.range.from)&&time(k.range.to))&&(k.version===undefined||!!k.range);
  }
  function reopen(){
    opened=true;
    try{kept=JSON.parse(sessionStorage.getItem(savedKey))}catch{kept=null}
    if(!usable(kept)){kept=null;return likeCanvas()}
    speed=kept.speed;speeds();$('.rp-compress').checked=kept.compress;follow=kept.follow;chosen=!!kept.chosen;sifted=!!kept.sifted;$('.rp-only').setAttribute('aria-pressed',String(sifted));$('.rp-follow').setAttribute('aria-pressed',String(follow));
    local.load(kept.local);session.load(kept.session);board.reload(true);folds=kept.folds;aspect=kept.aspect;
    log=kept.log;field.value=kept.draft;$('.rp-when').value=kept.period==='day'?'day':'';floating(!!kept.asks,false);
    log=log.filter(({question,data})=>{
      const card=el($('.rp-log'),'article');
      try{answer(card,question,data);return true}catch{card.remove();return false}
    });
  }
  $('.rp-same').onclick=()=>{likeCanvas();redraw()};
  window.addEventListener('pagehide',keep);
  function route(){
    const leaving=!panel.hidden&&location.hash!=='#replay';
    panel.hidden=location.hash!=='#replay';
    document.body.classList.toggle('replaying',!panel.hidden);
    clearInterval(timer);
    if(panel.hidden){stop();if(leaving)keep();return}
    if(!opened)reopen();
    if(steps.length&&current()){map();show(index,{gentle:false})}
    size();load();timer=setInterval(()=>{load();keep()},8000);
  }
  window.addEventListener('hashchange',route);route();
}
