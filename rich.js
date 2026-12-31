import {renderMarkdown} from './plan-map.js';
import MarkdownIt from './markdown.js';
const md = new MarkdownIt({html:false, breaks:true, linkify:true}).disable('image');
md.validateLink = href => {
  const url = URL.parse(href);
  return !!url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
};
md.renderer.rules.link_open = (tokens,i,options,env,self) => {
  tokens[i].attrSet('target','_blank');
  tokens[i].attrSet('rel','noopener noreferrer');
  return self.renderToken(tokens,i,options);
};
// Some Codex versions write their own question markup into the answer. Show the content only.
export function plainQuestions(text){
  return text.replace(/^:::question_for_user\b[^\n]*(?:\n([\s\S]*?)^:::[ \t]*$|\n?)/gm,(_,body='')=>body);
}
export function renderText(el,text){
  el.classList.add('rich');
  renderMarkdown(el,md.render(plainQuestions(text)));
}

export function questionExcerpt(text){
  const preview=document.createElement('div');
  renderText(preview,text.slice(0,400));
  return preview.textContent.trim().replace(/\s+/g,' ');
}

// Keep Markdown as the shared draft format for the chat, board and plan review.
export function formatTools(input,bar,preview,refresh,limit){
  function tool(label,title,run){
    const b=document.createElement('button');
    b.type='button';b.textContent=label;b.title=title;b.ariaLabel=title;
    b.onclick=()=>{if(!input.disabled)run()};
    bar.append(b);
    return b;
  }
  for(const [label,title,left,right] of [
    ['B','加粗','**','**'],['I','斜体','*','*'],['H','标题','## '],
    ['•','列表','- '],['❞','引用','> '],['<>','行内代码','`','`'],['链接','链接','[','](https://)']
  ]){
    tool(label,title,()=>{
      const start=input.selectionStart,end=input.selectionEnd;
      const raw=input.value.slice(start,end)||title;
      const prefix=!right&&start&&input.value[start-1]!=='\n'?'\n'+left:left;
      const content=right?raw:raw.split('\n').join('\n'+left);
      const value=prefix+content+(right||'');
      if(input.maxLength>=0&&input.value.length+value.length-end+start>input.maxLength)return limit();
      input.setRangeText(value,start,end,'end');
      input.focus();
      const from=start+prefix.length;
      if(label==='链接'&&end>start)input.setSelectionRange(from+content.length+2,start+value.length-1);
      else input.setSelectionRange(from,from+content.length);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
  }
  const toggle=tool('预览','预览',()=>{
    preview.hidden=!preview.hidden;
    toggle.setAttribute('aria-pressed',String(!preview.hidden));
    refresh();input.focus();
  });
  toggle.setAttribute('aria-pressed','false');
  return toggle;
}

// Thumbnails of pasted or saved pictures. Pass `remove` to let the user take one out.
export function thumbnails(parent,urls,remove){
  urls.forEach((url,i)=>{
    const item=document.createElement('span'),link=document.createElement('a'),img=document.createElement('img');
    item.className='shot';link.href=url;link.target='_blank';link.rel='noopener';
    img.alt='截图';img.src=url;link.append(img);item.append(link);parent.append(item);
    // Browsers refuse to open a data URL in a new tab.
    if(url.startsWith('data:'))link.onclick=e=>{
      e.preventDefault();
      const dialog=document.createElement('dialog'),full=document.createElement('img');
      dialog.className='shot-view';full.src=url;full.alt='截图预览';
      dialog.append(full);document.body.append(dialog);
      dialog.onclick=()=>dialog.close();
      dialog.onclose=()=>dialog.remove();
      dialog.showModal();
    };
    if(!remove)return;
    const drop=document.createElement('button');
    drop.type='button';drop.textContent='×';drop.ariaLabel='移除截图';
    drop.onclick=()=>remove(i);item.append(drop);
  });
}
export const savedShots=shots=>Array.from({length:shots?.count??0},(_,i)=>'/api/screenshots/'+shots.id+'/'+i);

// Every multi-line field takes pictures through this one function.
export function pasteImages(input,strip,{changed,hint}){
  let urls=[],reading=false,generation=0;
  const size=url=>url.startsWith('data:')?atob(url.split(',')[1]).length:0;
  function show(next=urls){
    urls=[...next];strip.replaceChildren();
    thumbnails(strip,urls,i=>{
      if(input.disabled)return;
      show(urls.filter((_,j)=>j!==i));input.focus();
    });
    changed();
  }
  input.addEventListener('paste',async e=>{
    const files=[...e.clipboardData.files].filter(f=>f.type.startsWith('image/'));
    if(!files.length)return;
    e.preventDefault();
    if(reading)return hint('正在读取截图，请稍后再粘贴');
    if(files.some(f=>!['image/png','image/jpeg','image/webp'].includes(f.type)))return hint('支持 PNG、JPEG 和 WebP 图片');
    if(urls.length+files.length>4||files.reduce((n,f)=>n+f.size,0)+urls.reduce((n,u)=>n+size(u),0)>8388608)return hint('最多 4 张截图，合计不超过 8 MB');
    const mine=generation;
    reading=true;hint('');changed();
    try{
      const added=await Promise.all(files.map(file=>new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);
      })));
      if(mine===generation)urls=[...urls,...added];
    }catch{hint('截图读取失败，请重新粘贴')}
    finally{reading=false;show()}
  });
  return {
    get urls(){return urls},get reading(){return reading},
    set(next){generation++;show(next)}
  };
}

// The one editor for discussions, notes and plans: Markdown tools, preview and pictures.
// `changed` runs when the pictures change. Typing still raises `input` as usual.
export function discussionEditor(input,{changed=()=>{},images=[]}={}){
  const bar=document.createElement('div'),preview=document.createElement('div');
  const strip=document.createElement('div'),note=document.createElement('small');
  bar.className='discussion-tools';bar.setAttribute('role','group');bar.ariaLabel='文本格式';
  preview.className='discussion-preview';preview.hidden=true;
  strip.className='discussion-shots';note.className='discussion-hint';note.setAttribute('role','status');
  input.before(bar);input.after(preview,strip,note);
  const refresh=()=>{
    if(!preview.hidden)renderText(preview,input.value);
  };
  const toggle=formatTools(input,bar,preview,refresh,()=>{
    input.focus();input.setCustomValidity('已达到讨论内容长度上限');input.reportValidity();input.setCustomValidity('');
  });
  let ready=false;
  const shots=pasteImages(input,strip,{changed:()=>ready&&changed(),hint:text=>{note.textContent=text}});
  shots.set(images);ready=true;
  input.addEventListener('input',refresh);
  input.addEventListener('keydown',e=>{
    if(e.isComposing||!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey)return;
    const key=e.key.toLowerCase();
    if(key!=='b'&&key!=='i')return;
    e.preventDefault();bar.querySelector(key==='b'?'[title=加粗]':'[title=斜体]').click();
  });
  const fold=()=>{preview.replaceChildren();preview.hidden=true;toggle.setAttribute('aria-pressed','false')};
  return {
    get images(){return shots.urls},get reading(){return shots.reading},
    // Something to send: words, or pictures that have finished loading.
    get filled(){return !shots.reading&&!!(input.value.trim()||shots.urls.length)},
    setImages:shots.set,
    show(visible){
      input.hidden=bar.hidden=strip.hidden=note.hidden=!visible;
      if(!visible)fold();
    },
    clear(){fold();note.textContent='';shots.set([])}
  };
}
