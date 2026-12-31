// Enlarge the existing conversation in place. Keep the canvas mounted at its
// original size so its ResizeObserver doesn't re-center a manually panned view.
export function setupFullscreen({panel,compact,expandTeam,hideRecords,resize}){
  const button=document.querySelector('#fullscreen');
  const handle=document.querySelector('#handle');
  const log=document.querySelector('#log');
  const team=document.querySelector('#team-details');
  const save=document.querySelector('#save');
  const sync=document.querySelector('#sync-note');
  const viewport=document.querySelector('#viewport');
  const top=document.querySelector('.top');
  const preference='canvas.fullscreen';
  const active=()=>panel.classList.contains('fullscreen');

  function setFullscreen(full,folded=panel.classList.contains('compact')){
    if(active()===full)return;
    const end=log.scrollHeight-log.scrollTop-log.clientHeight<48;
    const edge=log.getBoundingClientRect().top;
    const article=!end&&[...log.querySelectorAll('article')].find(el=>el.getBoundingClientRect().bottom>edge);
    const fraction=article&&(edge-article.getBoundingClientRect().top)/Math.max(1,article.offsetHeight);
    expandTeam(false);
    if(full){
      hideRecords();
      panel.classList.toggle('was-compact',folded);
      if(folded)compact(false);
      handle.insertBefore(save,button);
      handle.after(sync);
      sessionStorage.setItem(preference,folded?'compact':'open');
    }else{
      document.querySelector('#rules').before(save);
      top.after(sync);
      if(panel.classList.contains('was-compact'))compact(true);
      panel.classList.remove('was-compact');
      sessionStorage.removeItem(preference);
    }
    top.inert=viewport.inert=full;
    panel.classList.toggle('fullscreen',full);
    button.setAttribute('aria-pressed',String(full));
    button.setAttribute('aria-label',full?'退出全屏':'全屏对话');
    button.title=full?'退出全屏 (Esc)':'全屏对话';
    resize();
    if(end)log.scrollTop=log.scrollHeight;
    else if(article)log.scrollTop+=article.getBoundingClientRect().top-log.getBoundingClientRect().top+fraction*article.offsetHeight;
  }

  button.onclick=()=>setFullscreen(!active());
  panel.addEventListener('pointerdown',e=>{
    if(active()&&handle.contains(e.target)&&!e.target.closest('button'))e.stopPropagation();
  },true);
  document.addEventListener('keydown',e=>{
    if(!active()||e.key!=='Escape'||e.isComposing||e.repeat||!team.hidden||document.querySelector('dialog[open]'))return;
    e.preventDefault();
    e.stopPropagation();
    setFullscreen(false);
  },true);
  // Links in a change receipt can point to a record attached to the hidden tree.
  document.addEventListener('click',e=>{
    if(active()&&e.target.closest('.record-link'))setFullscreen(false);
  },true);
  const saved=sessionStorage.getItem(preference);
  if(saved)setFullscreen(true,saved==='compact');
}
