// Stands in for the local service on the static copy. Decrypts the snapshot in the browser;
// nothing is sent or saved. On GitHub Pages the snapshot comes from the data branch, which
// the local service replaces while it runs; see site-sync.js.
(()=>{
  const store='canvas.siteKey',match=location.hash.match(/^#key=([\w-]{43})(?:&page=([\w/-]+))?$/);
  if(match){
    try{localStorage.setItem(store,match[1])}catch{}
    history.replaceState(null,'',location.pathname+location.search+(match[2]?'#'+match[2]:''));
  }
  let saved;try{saved=localStorage.getItem(store)}catch{}
  const key=match?.[1]??saved,real=window.fetch.bind(window);
  const bytes=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  const host=location.hostname.match(/^([\w-]+)\.github\.io$/),repo=location.pathname.split('/')[1];
  const source=host?'https://raw.githubusercontent.com/'+host[1]+'/'+repo+'/data/snapshot.bin':'./snapshot.bin';
  async function open(){
    if(!key)throw Error('请用完整链接打开，链接末尾带有查看密钥。');
    const r=await real(source,{cache:'no-cache'});
    if(!r.ok)throw Error('内容没有加载成功，请刷新重试。');
    const sealed=await r.arrayBuffer();
    let plain;
    try{
      const k=await crypto.subtle.importKey('raw',bytes(key),'AES-GCM',false,['decrypt']);
      plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:sealed.slice(0,12)},k,sealed.slice(12));
    }catch{throw Error('这条链接的查看密钥不对，请核对链接是否完整。')}
    return new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  }
  const ready=open();
  const label=(text,style)=>{const el=document.createElement('div');el.textContent=text;el.style.cssText=style;document.body.append(el)};
  const loaded=new Promise(r=>addEventListener('DOMContentLoaded',r));
  Promise.all([ready,loaded]).then(([d])=>{
    const at=new Date(d.at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
    label('只读副本 · '+at,'position:fixed;left:50%;bottom:5px;transform:translateX(-50%);z-index:40;padding:3px 10px;border-radius:99px;background:#1f2925;color:#fff;font-size:11px;opacity:.7;pointer-events:none;white-space:nowrap');
    // Pictures are requested by <img>, which the fetch stand-in never sees.
    const fix=()=>{for(const img of document.querySelectorAll('img[src^="/api/screenshots/"]')){const src=d.images[img.getAttribute('src').slice(17)];if(src)img.src=src;else img.removeAttribute('src')}};
    fix();new MutationObserver(fix).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});
  },async e=>{await loaded;label(e.message,'position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:24px;background:#f6f7f4;color:#1f2925;font-size:16px;text-align:center')});
  const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
  window.fetch=async(url,options={})=>{
    const {pathname,searchParams:q}=new URL(url,location.href);
    if(!pathname.startsWith('/api/'))return real(url,options);
    const d=await ready.catch(()=>new Promise(()=>{})),path=pathname.slice(5);
    if(options.method==='POST')return path==='focus'?reply({ok:true}):reply({error:'这是只读副本，操作不会执行，也不会保存。'},409);
    if(path==='state')return reply(q.get('revision')===d.state.revision?{unchanged:true,overview:d.state.overview}:d.state);
    if(path==='workspace')return reply(d.workspace);
    if(path==='workspace/graph'){const g=d.versions[q.get('version')];return g?reply(g):reply({error:'只读副本只带最近 12 个版本。'},404)}
    if(path==='replay'){const after=Number(q.get('after')??-1);return reply({...d.replay,steps:d.replay.steps.filter(s=>s.version>after)})}
    if(path==='replay/goal')return reply({note:'只读副本不带当时的说明，请在本机的回放里看。'});
    if(path==='proposals')return reply(q.get('summary')==='1'?d.summary:d.proposals);
    return reply({error:'只读副本不包含原对话，仍可查看摘要。'},404);
  };
})();
