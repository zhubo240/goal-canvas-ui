// A small, non-executable Markdown extension. Only these three views exist,
// and all model-supplied labels go through textContent, never HTML or CSS.
const names={流程:'执行流程',结构:'系统结构',阶段:'实施阶段'};

export function parsePlanMap(source){
  if(!source || source.length>5000)return null;
  const views=[];
  let view;
  for(const raw of source.split(/\r?\n/)){
    const line=raw.trim();
    if(!line)continue;
    const header=line.match(/^\[(流程|结构|阶段)\]$/);
    if(header){
      const kind=header[1];
      if(views.some(v=>v.kind===kind))return null;
      view={kind,rows:[],count:0};
      views.push(view);
      continue;
    }
    const item=line.match(/^([-+])\s*(.+)$/);
    if(!view||!item||++view.count>10)return null;
    const [title,detail='']=item[2].split(/[|｜]/).map(part=>part.trim());
    if(!title||title.length>50||detail.length>120||/[|｜].*[|｜]/.test(item[2]))return null;
    const parallel=item[1]==='+';
    if(parallel&&view.kind==='阶段')return null;
    if(!parallel||!view.rows.at(-1)?.parallel)view.rows.push({parallel,items:[]});
    const row=view.rows.at(-1);
    if(row.items.length>=4)return null;
    row.items.push({title,detail});
  }
  if(!views.length||views.some(v=>v.count<2||v.rows.some(r=>r.parallel&&r.items.length<2)))return null;
  return views;
}

function add(parent,tag,cls,text){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text)el.textContent=text;
  parent.append(el);
  return el;
}
let serial=0;
function build(views,active){
  const box=document.createElement('section');
  box.className='pm-map';
  const bar=add(box,'div','pm-tabs');
  bar.setAttribute('role','tablist');
  bar.setAttribute('aria-label','计划视图');
  const tabs=[],panels=[];
  function activate(i,focus=false){
    box.dataset.view=views[i].kind;
    tabs.forEach((tab,j)=>{
      tab.setAttribute('aria-selected',String(i===j));
      tab.tabIndex=i===j?0:-1;
      panels[j].hidden=i!==j;
    });
    if(focus)tabs[i].focus({preventScroll:true});
  }
  for(const [i,view] of views.entries()){
    const tab=add(bar,'button','',names[view.kind]);
    tab.type='button';
    tab.setAttribute('role','tab');
    tab.id='pm-tab-'+(++serial);
    const panel=add(box,'div','pm-sheet');
    panel.id='pm-view-'+serial;
    panel.tabIndex=0;
    panel.setAttribute('role','tabpanel');
    panel.setAttribute('aria-labelledby',tab.id);
    tab.setAttribute('aria-controls',panel.id);
    tab.onclick=()=>activate(i);
    tab.onkeydown=e=>{
      const count=tabs.length;
      const next={ArrowLeft:(i+count-1)%count,ArrowRight:(i+1)%count,Home:0,End:count-1}[e.key];
      if(!Number.isInteger(next))return;
      e.preventDefault();e.stopPropagation();
      activate(next,true);
    };
    tabs.push(tab);panels.push(panel);
    const timeline=view.kind==='阶段';
    panel.classList.toggle('pm-road',timeline);
    for(const [step,{parallel,items}] of view.rows.entries()){
      const row=add(panel,'div',parallel?'pm-row pm-split':'pm-row');
      if(parallel){
        row.style.setProperty('--arms',items.length);
        row.setAttribute('role','group');
        row.setAttribute('aria-label','并列分支');
      }
      for(const {title,detail} of items){
        const item=add(row,'div','pm-item');
        if(timeline)add(item,'span','pm-num',String(step+1));
        const copy=add(item,'div','pm-copy');
        add(copy,'strong','',title);
        if(detail)add(copy,'span','',detail);
      }
    }
  }
  activate(Math.max(0,views.findIndex(v=>v.kind===active)));
  return box;
}

// Preserve the selected tab while the rest of a reply streams in.
export function renderMarkdown(el,html){
  const previous=Array.from(el.querySelectorAll?.('.pm-map')??[],m=>m.dataset.view);
  el.innerHTML=html;
  let i=0;
  for(const code of el.querySelectorAll?.('pre > code.language-plan-map')??[]){
    const views=parsePlanMap(code.textContent);
    if(views)code.parentElement.replaceWith(build(views,previous[i++]));
  }
}
