import { SEED } from './data/seed.js';
import { CASHF, CHANNELS, COLS, DAYS, DEFSUP, EXP, MAX_AUDIT, OUTLETS } from './data/constants.js';
import { bucket, bucketLabel, csvCell, dlong, esc, fmtLocalDT, fromB64, inRange, iso, money, niceStep, num, packs, pct, pd, safePpk, short, toB64, today, uid } from './lib/utils.js';
import { calcPur, computeChannelStats, computeCostModel, computeCostSections, computeDrinksStock, computeOutItems, computeOwnerModel, computeProductStats, computeSale, computeStock, projectMonth } from './lib/calc.js';
import { allowedOutletsFor, buildEffectiveSales, buildPosDayEndPrefill, calcPosOrder, canAccessSection, enqueueSyncOp, findPosConflicts, getOpenPosOrders } from './lib/pos.js';
import { buildMigrationRows, DEFAULT_CLOUD_CONFIG, docToShopRow, shopRowsToData, validateSupabaseConfig } from './lib/cloud.js';
import { closePosForDay, vPos } from './views/pos.js';
import { vSuperAdmin } from './views/admin.js';

const ADMIN_TABS=[['dash','Home'],['pos','POS'],['sales','Sales'],['purchase','Buy'],['stock','Stock'],['outlook','Outlook'],['records','Records'],['setup','Setup'],['staff','Admin']];
let TABS=[];
const $=(s,r=document)=>r.querySelector(s);
const lsGet=(k,d)=>{try{const v=localStorage.getItem(k);return v==null?d:v}catch(e){return d}};
const lsSet=(k,v)=>{try{localStorage.setItem(k,v);return true}catch(e){if(e&&(e.name==='QuotaExceededError'||e.code===22)){toast('Storage almost full! Download a backup and clear old edit history.')}return false}};
const lsDel=k=>{try{localStorage.removeItem(k)}catch(e){}};
function applyTheme(mode){
  const m=(mode==='light'||mode==='dark')?mode:'auto';
  if(m==='auto')delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme=m;
  const b=$('#themeBtn');
  if(b){b.textContent=m==='dark'?'Dark':m==='light'?'Light':'Auto';b.title='Theme: '+b.textContent+' (click to change)'}
  const mc=$('meta[name="theme-color"]');
  if(mc){const dk=m==='dark'||(m==='auto'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);mc.content=dk?'#11161B':'#B85C0A'}
}
applyTheme(lsGet('cpfs-theme','auto'));
if($('#themeBtn'))$('#themeBtn').addEventListener('click',()=>{
  const cur=lsGet('cpfs-theme','auto');
  const next=cur==='auto'?'dark':cur==='dark'?'light':'auto';
  lsSet('cpfs-theme',next);applyTheme(next);
});
let toastT;function toast(m){const t=$('#toast');t.textContent=m;t.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>t.hidden=true,2600)}
/* ---------------- state + store ---------------- */
const S={tab:'dash',data:{products:[],drinks:[],supplies:[],sales:[],purchases:[],counts:[],pos:[],settings:[],audit:[]},mode:'loading',db:null,sb:null,sbProfile:null,sbSub:null,sbProfiles:[],sbInbox:[],loaded:{},role:'admin',who:'Owner',me:null,staffReq:[],staffOk:[],inbox:{},inboxUn:{},st:null,syncQueue:[],syncBusy:false,adminSub:'staff',pos:null,
  dview:'over',stockDate:'',range:'all',from:'',to:'',grain:'day',metric:'sales',cat:'all',recTab:'sales',recSearch:'',recOutlet:'all',recMonth:'',dataset:'daily',
  outlet:lsGet('cpfs-outf','all'),sale:null,pur:null,count:null,editSale:null,editPur:null};
try{const q=JSON.parse(lsGet('cpfs-sync-queue','[]'));if(Array.isArray(q))S.syncQueue=q}catch(e){}
function saveSyncQueue(){lsSet('cpfs-sync-queue',JSON.stringify(S.syncQueue))}
function isNetErr(err){const m=String((err&&err.message)||err||'');return !navigator.onLine||/failed to fetch|networkerror|load failed|fetch|timeout/i.test(m)}
function applyLocalDoc(col,op,id,obj){
  if(!S.data[col])S.data[col]=[];
  if(op==='delete'){S.data[col]=S.data[col].filter(x=>x.id!==id)}
  else{const a=S.data[col],i=a.findIndex(x=>x.id===id);i<0?a.push(obj):a[i]=obj}
  Store.persist();
}
function activeOutletsList(){
  const cfg=(S.data.settings||[]).find(x=>x.id==='outlets');
  if(cfg&&Array.isArray(cfg.list)&&cfg.list.length)return cfg.list;
  return OUTLETS;
}
function allowedOutletList(){
  const all=activeOutletsList();
  if(S.role==='staff'&&S.sbProfile)return allowedOutletsFor(S.sbProfile,all);
  if(S.role==='staff'&&S.st&&S.st.ok&&S.st.ok.outlet&&S.st.ok.outlet!=='any')return [S.st.ok.outlet];
  return all;
}
function defaultOutlet(){
  const allowed=allowedOutletList();
  const saved=lsGet('cpfs-outlet',allowed[0]||OUTLETS[0]);
  return allowed.includes(saved)?saved:(allowed[0]||OUTLETS[0]);
}
async function flushSyncQueue(showToast){
  if(S.syncBusy||!S.sb||!navigator.onLine||!S.syncQueue.length)return;
  S.syncBusy=true;setPill();
  const remaining=[];let okCount=0,failErr=null;
  for(const op of S.syncQueue){
    try{
      if(op.op==='delete'){
        const {error}=await S.sb.from('shop_docs').delete().eq('col',op.col).eq('id',op.id);
        if(error)throw error;
      }else{
        const row=docToShopRow(op.col,op.obj,S.me&&S.me.id);
        const {error}=await S.sb.from('shop_docs').upsert(row,{onConflict:'col,id'});
        if(error)throw error;
      }
      okCount++;
    }catch(err){
      failErr=err;remaining.push(op);
      if(isNetErr(err)){remaining.push(...S.syncQueue.slice(S.syncQueue.indexOf(op)+1));break}
    }
  }
  S.syncQueue=remaining;saveSyncQueue();S.syncBusy=false;setPill();
  if(okCount&&showToast)toast(`Synced ${okCount} offline item(s) to Cloud!`);
  else if(failErr&&showToast)toast('Sync pending: '+(failErr.message||'offline'));
  if(S.tab==='staff'||S.tab==='pos')softRender();
}
window.addEventListener('online',()=>{setPill();if(S.sb)flushSyncQueue(true)});
window.addEventListener('offline',()=>{setPill();toast('You are offline — entries will queue and sync later.')});
const Store={
  quiet:false,
  async _save(col,obj){
    if(S.mode==='supabase'&&S.sb){
      applyLocalDoc(col,'upsert',obj.id,obj);
      if(!navigator.onLine){
        S.syncQueue=enqueueSyncOp(S.syncQueue,{col,id:obj.id,op:'upsert',obj});
        saveSyncQueue();setPill();return;
      }
      try{
        const row=docToShopRow(col,obj,S.me&&S.me.id);
        const {error}=await S.sb.from('shop_docs').upsert(row,{onConflict:'col,id'});
        if(error)throw error;
      }catch(err){
        if(isNetErr(err)){
          S.syncQueue=enqueueSyncOp(S.syncQueue,{col,id:obj.id,op:'upsert',obj});
          saveSyncQueue();setPill();return;
        }
        throw err;
      }
      return;
    }
    if(S.mode==='cloud'){await S.db.collection(col).doc(obj.id).set(JSON.parse(JSON.stringify(obj)));return}
    applyLocalDoc(col,'upsert',obj.id,obj);
  },
  async _remove(col,id){
    if(S.mode==='supabase'&&S.sb){
      applyLocalDoc(col,'delete',id,null);
      if(!navigator.onLine){
        S.syncQueue=enqueueSyncOp(S.syncQueue,{col,id,op:'delete',obj:null});
        saveSyncQueue();setPill();return;
      }
      try{
        const {error}=await S.sb.from('shop_docs').delete().eq('col',col).eq('id',id);
        if(error)throw error;
      }catch(err){
        if(isNetErr(err)){
          S.syncQueue=enqueueSyncOp(S.syncQueue,{col,id,op:'delete',obj:null});
          saveSyncQueue();setPill();return;
        }
        throw err;
      }
      return;
    }
    if(S.mode==='cloud'){await S.db.collection(col).doc(id).delete();return}
    applyLocalDoc(col,'delete',id,null);
  },
  async save(col,obj){
    const before=col==='audit'?null:((S.data[col]||[]).find(x=>x.id===obj.id)||null);
    await this._save(col,obj);
    if(col!=='audit'&&!(S.mode==='supabase'&&S.role==='staff'))logAudit(before?'edit':'add',col,obj.id,before,obj);
  },
  async remove(col,id){
    const before=(S.data[col]||[]).find(x=>x.id===id)||null;
    await this._remove(col,id);
    if(col!=='audit'&&!(S.mode==='supabase'&&S.role==='staff'))logAudit('delete',col,id,before,null);
  },
  persist(){
    if(S.data.audit.length>MAX_AUDIT)S.data.audit=S.data.audit.sort((a,b)=>b.at-a.at).slice(0,MAX_AUDIT);
    lsSet('cpfs-v1',JSON.stringify(S.data));
  },
  async importSeed(){
    const jobs=[];for(const c of ['products','drinks','supplies','sales','purchases'])for(const o of SEED[c]){const x={...o};delete x.k;jobs.push([c,x])}
    this.quiet=true;
    try{for(let i=0;i<jobs.length;i+=8)await Promise.all(jobs.slice(i,i+8).map(([c,o])=>this._save(c,o)))}finally{this.quiet=false}
    await logAudit('load','data','sample',null,{id:'sample',name:'Sample menu loaded ('+jobs.length+' items)'});
    toast('Sample menu loaded');
  }
};
function setPill(){const p=$('#syncPill');if(!p)return;const m=S.mode,q=(S.syncQueue||[]).length,off=!navigator.onLine;
  const ok=(m==='cloud'||m==='supabase'||m==='file')&&!off&&!q;
  const dotCls=off?'bad':ok?'':' off';
  const lbl=S.syncBusy?`Syncing ${q}…`:off?(q?`Offline · ${q} queued`:'Offline mode'):q?`Pending sync (${q})`:m==='supabase'?'Cloud synced · '+(S.role==='staff'?'Staff':'Admin'):m==='cloud'?'Shared across devices':m==='file'?'Staff file · sends by WhatsApp':m==='auth'?'Sign in required':m==='local'?'This device only':'Connecting…';
  p.innerHTML='<i class="dot '+dotCls+'"></i><span>'+lbl+'</span>';
  p.style.cursor=q&&!off?'pointer':'default';
  p.onclick=q&&!off?()=>flushSyncQueue(true):null;
}
function getCloudCfg(){
  if(lsGet('cpfs-cloud-off','')==='1')return null;
  try{const custom=JSON.parse(lsGet('cpfs-cloud-cfg','null'));if(custom&&custom.url&&custom.anonKey)return custom}catch(e){}
  return DEFAULT_CLOUD_CONFIG&&DEFAULT_CLOUD_CONFIG.url&&DEFAULT_CLOUD_CONFIG.anonKey?DEFAULT_CLOUD_CONFIG:null;
}
function setCloudCfg(cfg){
  if(!cfg){lsDel('cpfs-cloud-cfg');lsSet('cpfs-cloud-off','1')}
  else{lsDel('cpfs-cloud-off');lsSet('cpfs-cloud-cfg',JSON.stringify(cfg))}
}
let _sbMod=null;
async function loadSupabaseClient(cfg){
  if(!_sbMod){_sbMod=await import('https://esm.sh/@supabase/supabase-js@2')}
  return _sbMod.createClient(cfg.url,cfg.anonKey,{auth:{persistSession:true,autoRefreshToken:true}});
}
function stopSupabaseRealtime(){if(S.sb&&S.sbSub){try{S.sb.removeChannel(S.sbSub)}catch(e){}S.sbSub=null}}
function startAuthGate(errMsg){
  S.mode='auth';S.role='guest';S.authErr=errMsg||'';
  S.sbProfile=null;S.st=null;S.me=null;
  TABS=[];
  setPill();render();
}
function renderAuthGate(v){
  const tb=$('#tabs');if(tb){tb.hidden=true;tb.innerHTML=''}
  const cfg=getCloudCfg()||{url:'',anonKey:''};
  v.innerHTML=`<div class="auth-gate">
    <div class="hero"><div class="ht"><h1>CP Five Star</h1><p>Sign in with your account to access your assigned counter and tools.</p></div><div class="art">${ART.burger}${ART.cup}</div></div>
    <div class="card">
      <h2 style="margin-bottom:4px">Sign in</h2>
      <div class="small muted" style="margin-bottom:10px">${cfg.url?'Connected to Beach Café Supabase Cloud.':'Configure Cloud Sync to sign in.'}</div>
      ${S.authErr?`<div class="auth-err" id="agErr">${esc(S.authErr)}</div>`:'<div class="auth-err" id="agErr" hidden></div>'}
      <form id="authForm" onsubmit="return false" autocomplete="on">
        <label class="f" style="margin-bottom:8px">Full name (only for new account)<input id="agName" placeholder="e.g. Karim / Md. Hasan Miah" autocomplete="name"></label>
        <label class="f" style="margin-bottom:8px">Email<input id="agEmail" type="email" placeholder="you@example.com" autocomplete="email" required></label>
        <label class="f" style="margin-bottom:12px">Password<input id="agPass" type="password" placeholder="Min 6 characters" autocomplete="current-password" required></label>
        <div class="row">
          <button type="submit" class="btn pri" style="flex:1" data-ag="signin">Sign in</button>
          <button type="button" class="btn" style="flex:1" data-ag="signup">Create account</button>
        </div>
      </form>
      <div class="note" style="margin-top:10px">New staff accounts start as <b>Waiting for approval</b> until the owner approves them and assigns sections &amp; outlets.</div>
    </div>
    <div class="row" style="justify-content:center;margin-top:12px;gap:14px">
      ${S.authErr?'<button type="button" class="btn sm" data-ag="retry">Retry connection</button>':''}
      <button type="button" class="btn sm" data-ag="offline">Use offline on this device only</button>
    </div>
  </div>`;
  const showErr=m=>{const el=$('#agErr');if(el){el.hidden=!m;el.textContent=m||''}};
  const doAuth=async mode=>{
    const email=(($('#agEmail')||{}).value||'').trim();
    const password=(($('#agPass')||{}).value||'');
    const fullName=(($('#agName')||{}).value||'').trim();
    if(!email||password.length<6){showErr('Enter a valid email and password (6+ characters).');return}
    showErr('');
    const btns=[...v.querySelectorAll('[data-ag="signin"],[data-ag="signup"]')];
    btns.forEach(x=>x.disabled=true);
    try{
      if(!S.sb)S.sb=await loadSupabaseClient(cfg);
      const fn=mode==='signup'?S.sb.auth.signUp({email,password,options:fullName?{data:{full_name:fullName}}:undefined}):S.sb.auth.signInWithPassword({email,password});
      const {data,error}=await fn;
      if(error)throw error;
      if(data.session){await attachSupabaseSession(data.session);toast('Signed in!')}
      else{showErr('');toast('Account created! Confirm your email, then sign in.');btns.forEach(x=>x.disabled=false)}
    }catch(err){
      btns.forEach(x=>x.disabled=false);
      showErr(err.message||'Sign in failed. Please check your email and password.');
    }
  };
  const form=$('#authForm');
  if(form)form.onsubmit=e=>{e.preventDefault();doAuth('signin')};
  v.onclick=e=>{
    const b=e.target.closest('[data-ag]');if(!b)return;
    if(b.dataset.ag==='signin')doAuth('signin');
    if(b.dataset.ag==='signup')doAuth('signup');
    if(b.dataset.ag==='retry'){S.mode='loading';TABS=[];render();initSupabase(cfg)}
    if(b.dataset.ag==='offline'){setCloudCfg(null);startLocal();toast('Switched to offline local mode')}
  };
}
async function initSupabase(cfg){
  try{
    const sb=await loadSupabaseClient(cfg);
    S.sb=sb;
    const {data:{session}}=await sb.auth.getSession();
    if(!session){startAuthGate();return false}
    await attachSupabaseSession(session);
    return true;
  }catch(err){console.warn('supabase init',err);startAuthGate('Could not connect to Cloud: '+(err.message||'check internet connection'));return false}
}
const PROFILE_COLS='id,full_name,email,role,outlet,outlets,permissions,active,created_at,updated_at';
const SUB_COLS='id,type,outlet,entry_date,staff_name,payload,status,submitted_by,created_at,reviewed_at';
const MAIN_COLS=COLS.filter(c=>c!=='audit');
function buildStaffTabs(prof){
  const tabs=[];
  if(canAccessSection(prof,'dash'))tabs.push(['s_home','Home']);
  if(canAccessSection(prof,'pos'))tabs.push(['pos','POS']);
  if(canAccessSection(prof,'sales'))tabs.push(['s_sales','Sales']);
  if(canAccessSection(prof,'purchase'))tabs.push(['s_purchase','Buy']);
  if(canAccessSection(prof,'stock'))tabs.push(['s_stock','Stock']);
  tabs.push(['s_hist','History']);
  return tabs;
}
function staffSoftRender(){
  if((S.tab==='s_sales'||S.tab==='s_purchase')&&$('#sForm'))return;
  if(S.tab==='pos'&&$('#posCartPanel')&&S.pos&&Object.keys(S.pos.lines||{}).length+Object.keys(S.pos.drinks||{}).length>0)return;
  render();
}
async function handleDeletedOwnAccount(){
  stopSupabaseRealtime();
  if(S.sb){try{await S.sb.auth.signOut()}catch(e){}}
  if(getCloudCfg()&&/^https?:$/.test(location.protocol)){
    startAuthGate('Your account was removed by the owner.');
    return;
  }
  S.sbProfile=null;S.st=null;S.role='admin';TABS=[...ADMIN_TABS];
  if(!TABS.some(x=>x[0]===S.tab))S.tab='dash';
  startLocal();
  toast('Your account was removed by the owner.');
}
async function applyStaffProfile(prof,notify){
  if(!prof){await handleDeletedOwnAccount();return}
  if(prof.role==='owner'&&prof.active){
    S.sbProfile=prof;S.who=prof.full_name||S.me.name||'Owner';
    S.role='admin';S.mode='supabase';
    TABS=[...ADMIN_TABS];
    await sbLoadOwnerData();
    await flushSyncQueue(true);
    sbSubscribeOwner();
    setPill();render();
    if(notify)toast('You were promoted to Super Admin!');
    return;
  }
  const prevTab=S.tab;
  const prevKey=JSON.stringify([S.sbProfile&&S.sbProfile.active,S.sbProfile&&S.sbProfile.role,S.sbProfile&&S.sbProfile.outlet,S.sbProfile&&S.sbProfile.outlets,S.sbProfile&&S.sbProfile.permissions]);
  const nextKey=JSON.stringify([prof.active,prof.role,prof.outlet,prof.outlets,prof.permissions]);
  const wasActive=Boolean(S.sbProfile&&S.sbProfile.active);
  S.sbProfile=prof;S.who=prof.full_name||S.me.name||'User';S.role='staff';S.mode='supabase';
  TABS=buildStaffTabs(prof);
  const tabRevoked=!TABS.some(x=>x[0]===S.tab);
  if(tabRevoked)S.tab=TABS[0][0];
  if(!S.st||!S.st.sb){
    S.st={uid:S.me.id,sb:true,ok:null,req:null,main:null,stock:null,stats:null,items:[],sale:null,pur:null};
    COLS.forEach(c=>S.loaded[c]=true);
  }
  S.st.ok=prof.active?{status:'active',name:prof.full_name||S.me.name,outlet:prof.outlet||'any',outlets:prof.outlets}:null;
  S.st.req=prof.active?null:{name:prof.full_name||S.me.name,device:'Cloud account'};
  if(prof.active&&(!wasActive||!S.st.main||prevKey!==nextKey)){
    await Promise.all([sbLoadStaffCatalog(),sbLoadStaffPos(),sbLoadStaffItems(),sbLoadStaffStock()]);
  }
  if(S.pos&&!allowedOutletList().includes(S.pos.outlet))S.pos.outlet=defaultOutlet();
  setPill();drawTabs();
  if(notify&&prevKey!==nextKey)toast(prof.active?'Access updated by Admin':'Your account access was paused');
  if(tabRevoked||prevTab!==S.tab||!wasActive!==!prof.active||!prof.active)render();
  else staffSoftRender();
}
async function sbRefreshStaffProfile(showToast){
  if(!S.sb||!S.me||!S.me.id||!navigator.onLine)return;
  try{
    const {data:prof,error}=await S.sb.from('profiles').select(PROFILE_COLS).eq('id',S.me.id).maybeSingle();
    if(error)throw error;
    if(!prof){await handleDeletedOwnAccount();return}
    if(S.role==='admin'&&prof.role==='owner'&&prof.active){S.sbProfile=prof;return}
    await applyStaffProfile(prof,false);
    if(prof.active)await Promise.all([sbLoadStaffCatalog(),sbLoadStaffPos(),sbLoadStaffItems(),sbLoadStaffStock()]);
    if(showToast){render();toast('Synced latest access & data')}
  }catch(err){if(showToast)toast('Could not refresh: '+(err.message||'offline'))}
}
function sbSubscribeStaff(uid){
  stopSupabaseRealtime();
  S.sbSub=S.sb.channel('cpfs-staff-sync-'+uid)
    .on('postgres_changes',{event:'*',schema:'public',table:'profiles',filter:`id=eq.${uid}`},async payload=>{
      if(payload.eventType==='DELETE'){await handleDeletedOwnAccount();return}
      if(payload.new)await applyStaffProfile(payload.new,true);
    })
    .on('postgres_changes',{event:'*',schema:'public',table:'staff_catalog'},async()=>{
      if(S.sbProfile&&S.sbProfile.active){await Promise.all([sbLoadStaffCatalog(),sbLoadStaffStock()]);staffSoftRender()}
    })
    .on('postgres_changes',{event:'*',schema:'public',table:'shop_docs'},async payload=>{
      const ev=payload.eventType,n=payload.new,o=payload.old;
      const col=(n&&n.col)||(o&&o.col);
      if(!['pos','counts','settings'].includes(col))return;
      if(ev==='DELETE'&&o&&S.data[col]){S.data[col]=S.data[col].filter(x=>x.id!==o.id)}
      else if(n&&S.data[col]){const obj={...(n.data||{}),id:n.id};const a=S.data[col],i=a.findIndex(x=>x.id===n.id);i<0?a.push(obj):a[i]=obj}
      if(col==='pos'||col==='counts')await sbLoadStaffStock();
      staffSoftRender();
    })
    .on('postgres_changes',{event:'*',schema:'public',table:'staff_submissions',filter:`submitted_by=eq.${uid}`},async()=>{
      if(S.st&&S.st.sb){await Promise.all([sbLoadStaffItems(),sbLoadStaffStock()]);if(S.tab==='s_hist'||S.tab==='s_home'||S.tab==='s_stock')render()}
    })
    .subscribe();
}
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState!=='visible'||S.mode!=='supabase'||!S.sb||!navigator.onLine)return;
  flushSyncQueue(false);
  if(S.role==='staff')sbRefreshStaffProfile(false);
});
async function attachSupabaseSession(session){
  const u=session.user;S.me={id:u.id,email:u.email||'',name:(u.user_metadata&&u.user_metadata.full_name)||u.email||'User'};
  const {data:prof,error:pErr}=await S.sb.from('profiles').select(PROFILE_COLS).eq('id',u.id).maybeSingle();
  if(pErr||!prof){startAuthGate('Account found, waiting for profile setup. Please contact the owner.');return}
  S.sbProfile=prof;S.who=prof.full_name||S.me.name||'User';
  if(prof.role==='owner'&&prof.active){
    S.role='admin';S.mode='supabase';TABS=[...ADMIN_TABS];
    await sbLoadOwnerData();
    await flushSyncQueue(true);
    sbSubscribeOwner();
    setPill();render();
  }else{
    S.role='staff';S.mode='supabase';
    TABS=prof.active?buildStaffTabs(prof):[];
    if(TABS.length&&!TABS.some(x=>x[0]===S.tab))S.tab=TABS[0][0];
    S.st={uid:u.id,sb:true,ok:prof.active?{status:'active',name:prof.full_name||S.me.name,outlet:prof.outlet||'any',outlets:prof.outlets}:null,req:prof.active?null:{name:prof.full_name||S.me.name,device:'Cloud account'},main:null,stock:null,stats:null,items:[],sale:null,pur:null};
    COLS.forEach(c=>S.loaded[c]=true);
    if(prof.active){await Promise.all([sbLoadStaffCatalog(),sbLoadStaffPos(),sbLoadStaffItems()]);await sbLoadStaffStock();await flushSyncQueue(true)}
    sbSubscribeStaff(u.id);
    setPill();render();
  }
}
function sortCatalogData(){
  const byId=(a,b)=>String(a.id||'').localeCompare(String(b.id||''));
  if(Array.isArray(S.data.products))S.data.products.sort(byId);
  if(Array.isArray(S.data.drinks))S.data.drinks.sort(byId);
  if(Array.isArray(S.data.supplies))S.data.supplies.sort(byId);
}
async function sbLoadStaffStock(outlet){
  if(!S.sb||!S.st||!S.st.sb||!navigator.onLine)return null;
  const target=outlet||((S.st.stockOutlet&&allowedOutletList().includes(S.st.stockOutlet))?S.st.stockOutlet:defaultOutlet());
  try{
    const {data:rows,error}=await S.sb.rpc('get_staff_stock',{p_outlet:target});
    if(error)throw error;
    const map={};
    for(const r of rows||[]){if(r&&r.id)map[r.id]=Number(r.stock)||0}
    S.st.serverStock=S.st.serverStock||{};
    S.st.serverStock[target]={map,at:Date.now()};
    return map;
  }catch(err){console.warn('get_staff_stock',err);return null}
}
async function sbLoadOwnerData(){
  try{
    const [{data:rows,error:rErr},{data:auditRows},{data:profs},{data:subs}]=await Promise.all([
      S.sb.from('shop_docs').select('col,id,data').in('col',MAIN_COLS),
      S.sb.from('shop_docs').select('col,id,data').eq('col','audit').order('updated_at',{ascending:false}).limit(MAX_AUDIT),
      S.sb.from('profiles').select(PROFILE_COLS).order('created_at',{ascending:true}),
      S.sb.from('staff_submissions').select(SUB_COLS).order('created_at',{ascending:false}).limit(100)
    ]);
    if(rErr)throw rErr;
    S.data=shopRowsToData([...(rows||[]),...(auditRows||[])],COLS);
    sortCatalogData();
    S.sbProfiles=profs||[];
    S.sbInbox=subs||[];
    Store.persist();
  }catch(err){
    if(isNetErr(err)){
      let cached=null;try{cached=JSON.parse(lsGet('cpfs-v1','null'))}catch(e){}
      if(cached)Object.assign(S.data,cached);
      if(!Array.isArray(S.data.pos))S.data.pos=[];
      sortCatalogData();
    }else throw err;
  }
  COLS.forEach(c=>S.loaded[c]=true);
}
async function sbLoadStaffPos(){
  try{
    const {data:rows}=await S.sb.from('shop_docs').select('col,id,data').in('col',['pos','counts','settings']);
    S.data.pos=[];S.data.counts=[];S.data.settings=[];
    for(const r of rows||[]){if(S.data[r.col])S.data[r.col].push({...(r.data||{}),id:r.id})}
  }catch(e){}
}
async function sbLoadStaffCatalog(){
  const {data:rows}=await S.sb.from('staff_catalog').select('col,id,item');
  const main={products:[],drinks:[],supplies:[]};
  for(const r of rows||[])if(main[r.col])main[r.col].push(r.item);
  const byId=(a,b)=>String(a.id||'').localeCompare(String(b.id||''));
  main.products.sort(byId);main.drinks.sort(byId);main.supplies.sort(byId);
  S.st.main=main;
  S.data.products=main.products.map(p=>({...p,bpk:0,active:p.active!==false}));
  S.data.drinks=main.drinks.map(x=>({...x,cost:0,active:x.active!==false}));
  S.data.supplies=main.supplies;
  sortCatalogData();
}
async function sbLoadStaffItems(){
  const {data:subs}=await S.sb.from('staff_submissions').select(SUB_COLS).eq('submitted_by',S.st.uid).order('created_at',{ascending:false}).limit(60);
  S.st.items=(subs||[]).map(x=>({id:x.id,type:x.type,staffName:x.staff_name,status:x.status,at:new Date(x.created_at).getTime(),payload:x.payload||{}}));
}
function sbSubscribeOwner(){
  stopSupabaseRealtime();
  S.sbSub=S.sb.channel('cpfs-owner-sync')
    .on('postgres_changes',{event:'*',schema:'public',table:'shop_docs'},payload=>{
      const ev=payload.eventType,n=payload.new,o=payload.old;
      if(ev==='DELETE'&&o&&S.data[o.col]){S.data[o.col]=S.data[o.col].filter(x=>x.id!==o.id);softRender();return}
      if(n&&S.data[n.col]){const obj={...(n.data||{}),id:n.id};const a=S.data[n.col],i=a.findIndex(x=>x.id===n.id);i<0?a.push(obj):a[i]=obj;softRender()}
    })
    .on('postgres_changes',{event:'*',schema:'public',table:'staff_submissions'},async()=>{
      const {data:subs}=await S.sb.from('staff_submissions').select(SUB_COLS).order('created_at',{ascending:false}).limit(100);
      S.sbInbox=subs||[];drawTabs();if(S.tab==='staff')softRender();
    })
    .on('postgres_changes',{event:'*',schema:'public',table:'profiles'},async()=>{
      const {data:profs}=await S.sb.from('profiles').select(PROFILE_COLS).order('created_at',{ascending:true});
      S.sbProfiles=profs||[];
      const mine=S.me&&S.sbProfiles.find(x=>x.id===S.me.id);
      if(S.me&&(!mine||mine.role!=='owner'||!mine.active)){await applyStaffProfile(mine||null,true);return}
      if(S.tab==='staff')softRender();
    })
    .subscribe();
}
async function sbPushLocalData(){
  let local=null;try{local=JSON.parse(lsGet('cpfs-v1','null'))}catch(e){}
  const src=local&&COLS.some(c=>Array.isArray(local[c])&&local[c].length)?local:S.data;
  const rows=buildMigrationRows(src,COLS,S.me&&S.me.id);
  if(!rows.length){toast('No local records to push.');return}
  for(let i=0;i<rows.length;i+=50){
    const {error}=await S.sb.from('shop_docs').upsert(rows.slice(i,i+50),{onConflict:'col,id'});
    if(error)throw error;
  }
  await sbLoadOwnerData();
  toast('Pushed '+rows.length+' records to Supabase Cloud!');
  render();
}
function startLocal(){
  S.mode='local';S.role='admin';TABS=[...ADMIN_TABS];
  if(!TABS.some(x=>x[0]===S.tab))S.tab='dash';
  let d=null;try{d=JSON.parse(lsGet('cpfs-v1','null'))}catch(e){}
  if(d)Object.assign(S.data,d);
  if(!Array.isArray(S.data.pos))S.data.pos=[];
  COLS.forEach(c=>S.loaded[c]=true);setPill();render();
}
async function connect(){
  if(window.__STAFFFILE){startStaffFile();return}
  const cfg=getCloudCfg();
  if(cfg&&cfg.url&&cfg.anonKey&&/^https?:$/.test(location.protocol)){await initSupabase(cfg);return}
  let db=null;try{db=await window.claude?.use?.('db')}catch(e){}
  if(!db){startLocal();return}
  S.db=db;
  let user=null;try{user=await window.claude?.use?.('user')}catch(e){}
  let admin=true;S.me={id:null,name:''};S.isOwner=false;
  if(user){try{S.me=await user.me();S.isOwner=await user.isOwner();admin=await user.canEdit()}catch(e){}}
  if(!admin){startStaff();return}
  S.role='admin';S.mode='cloud';S.loaded={};S.who=(S.me&&S.me.name)||(S.isOwner?'Owner':'Editor');
  for(const c of COLS){
    db.collection(c).onSnapshot(snap=>{
      if(snap.metadata.fromCache&&snap.empty&&!S.loaded[c])return;
      S.data[c]=snap.docs.map(d=>({id:d.id,...d.data()}));S.loaded[c]=true;
      if(COLS.every(k=>S.loaded[k])){setPill();softRender();publishCatalog();runImports()}
    },err=>{console.warn(c,err)});
  }
  adminExtras(db);
  setPill();
}
setTimeout(()=>{
  if(S.mode!=='loading')return;
  if(getCloudCfg()&&/^https?:$/.test(location.protocol))startAuthGate('Connection timed out. Please sign in or retry.');
  else startLocal();
},12000);
function ready(){return COLS.every(c=>S.loaded[c])}
function softRender(){ if(S.role==='staff')return; if(S.tab==='sales'&&S.sale&&$('#salesForm'))return; if(S.tab==='purchase'&&S.pur&&$('#purForm'))return; if(S.tab==='stock'&&S.count&&$('#countForm'))return; render() }

/* ---------------- calculations (delegated to src/lib/calc.js) ---------------- */
const getFees=()=>S.data.settings.find(x=>x.id==='fees')||{};
const prod=id=>S.data.products.find(p=>p.id===id);
const drk=id=>S.data.drinks.find(d=>d.id===id);
const calcSale=s=>computeSale(s,S.data.drinks,getFees());
const effectiveSales=()=>buildEffectiveSales(S.data.sales,S.data.pos,S.data.products,S.data.drinks);
const stockOf=(asOf,excl,outlet)=>computeStock({...S.data,sales:effectiveSales()},asOf,excl,outlet);
const stockOfDrinks=(asOf,excl,outlet)=>computeDrinksStock({...S.data,sales:effectiveSales()},asOf,excl,outlet);
const productStats=sales=>computeProductStats(sales,S.data.products,S.data.drinks);
const costModel=(sales,purs)=>computeCostModel(sales,purs,S.data.drinks,getFees());
const channelStats=sales=>computeChannelStats(sales,S.data.drinks,getFees());
const costSections=M=>computeCostSections(M,S.data.supplies);
const ownerModel=sales=>computeOwnerModel(sales,S.data.drinks,getFees());
const outItems=B=>computeOutItems(B);
const project=(B,items,year,m0)=>projectMonth(B,items,year,m0,S.out);
/* ---------------- range helpers ---------------- */
function rangeDates(){
  const all=effectiveSales().map(s=>s.date).sort();const last=all.length?all[all.length-1]:today();
  let from='0000-00-00',to='9999-99-99';
  if(S.range==='custom'){from=S.from||from;to=S.to||to}
  else if(S.range!=='all'){
    const e=pd(last);let st;
    if(S.range==='month'){st=new Date(e.getFullYear(),e.getMonth(),1)}
    else{st=new Date(e);st.setDate(st.getDate()-(Number(S.range)-1))}
    from=iso(st);to=last;
  }
  return{from,to};
}
/* ---------------- tabs ---------------- */
function drawTabs(){
  const tb=$('#tabs');
  if(!tb)return;
  if(S.mode==='loading'||S.mode==='auth'||!TABS.length){tb.hidden=true;tb.innerHTML='';return}
  tb.hidden=false;
  const pn=S.role==='admin'?pendingItems().length:0;
  tb.innerHTML=TABS.map(([k,l])=>`<button data-tab="${k}" ${S.tab===k?'aria-current="page"':''}>${l}${k==='staff'&&pn?` <span class="bdg">${pn}</span>`:''}</button>`).join('');
}
$('#tabs').addEventListener('click',e=>{const b=e.target.closest('button');if(b)go(b.dataset.tab)});
function go(t){
  S.tab=t;
  if(location.hash!=='#'+t)history.replaceState(null,'','#'+t);
  render();window.scrollTo(0,0);
  if(S.mode==='supabase'&&S.role==='staff'&&(t==='s_stock'||t==='s_home'||t==='pos'))sbLoadStaffStock().then(m=>{if(m&&S.tab===t)staffSoftRender()});
}
function render(){
  drawTabs();const v=$('#view');
  if(S.mode==='auth'){renderAuthGate(v);return}
  if(S.mode==='loading'){v.innerHTML='<div class="card empty" style="max-width:420px;margin:40px auto">Connecting to Cloud…<div class="note">Please wait a moment while we verify your account.</div></div>';return}
  if(S.role==='staff'){if(S.tab==='pos'&&canAccessSection(S.sbProfile,'pos')){vPos(v);return}renderStaff(v);return}
  if(!ready()){v.innerHTML='<div class="empty">Loading your shop data…<div class="note">If this takes long, the shared database may be unavailable. The app will switch to this device after a few seconds.</div></div>';return}
  const fn={dash:vDash,pos:vPos,sales:vSales,purchase:vPurchase,stock:vStock,outlook:vOutlook,records:vRecords,setup:vSetup,staff:vSuperAdmin}[S.tab]||vDash;
  fn(v);
}
window.addEventListener('hashchange',()=>{const t=location.hash.slice(1);if(TABS.some(x=>x[0]===t)&&t!==S.tab){S.tab=t;render()}});
const hashTab=location.hash.slice(1);if(TABS.some(x=>x[0]===hashTab))S.tab=hashTab;

async function saveFile(name,data,mime){
  try{const dl=await window.claude?.use?.('downloads');if(dl){await dl.save({filename:name,data});return}}catch(e){}
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:mime||'text/plain'}));a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500);
}
function seedBanner(){
  const cloudCfg=getCloudCfg();
  const cloudBanner=cloudCfg&&S.mode==='local'&&/^https?:$/.test(location.protocol)?`<div class="draft-bar" style="background:var(--accent-soft);border-color:var(--accent)"><span><b>Cloud Sync is ready!</b> Sign in to sync sales, stock &amp; profit live across all devices.</span><span class="sp"></span><button type="button" class="btn sm pri" data-act="goCloudLogin">Sign in / Create account</button></div>`:'';
  if(S.data.sales.length||S.data.products.length)return cloudBanner;
  return cloudBanner+`<div class="banner"><h3>Start with a sample menu</h3><p class="muted" style="margin:4px 0 10px">Loads a starter list of CP products, drinks and supplies with example prices. Change the names and prices in Setup. No sales or purchase data is included.</p><button class="btn pri" data-act="seed">Load sample menu</button></div>`;
}
document.addEventListener('click',e=>{
  if(e.target.closest('[data-act="goCloudLogin"]')){go('setup');setTimeout(()=>{const el=$('#sbEmail');if(el)el.scrollIntoView({behavior:'smooth',block:'center'})},80)}
});
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-act="seed"]');if(!b)return;
  b.disabled=true;b.textContent='Loading…';
  try{await Store.importSeed();if(S.mode==='local')render()}catch(err){b.disabled=false;b.textContent='Load sample menu';toast('Could not load sample menu: '+(err.message||'error'))}
});

/* ---------------- dashboard ---------------- */
const ART={
 drum:'<svg viewBox="0 0 64 64" aria-hidden="true"><ellipse cx="26" cy="26" rx="17" ry="14" transform="rotate(-35 26 26)" fill="#D58A3C"/><ellipse cx="21" cy="20" rx="8" ry="4.5" transform="rotate(-35 21 20)" fill="#EDB36B" opacity=".85"/><path d="M38 38 L51 51" stroke="#F3E6D0" stroke-width="5" stroke-linecap="round"/><circle cx="54" cy="48" r="4" fill="#F3E6D0"/><circle cx="48" cy="54" r="4" fill="#F3E6D0"/></svg>',
 burger:'<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M8 30c0-12 10-20 24-20s24 8 24 20z" fill="#D9872F"/><circle cx="22" cy="20" r="1.6" fill="#F6D9A8"/><circle cx="32" cy="15" r="1.6" fill="#F6D9A8"/><circle cx="42" cy="21" r="1.6" fill="#F6D9A8"/><path d="M6 34q5 6 10 0t10 0 10 0 10 0 8 0v4H6z" fill="#5FAE4E"/><rect x="8" y="38" width="48" height="8" rx="4" fill="#6B3E26"/><path d="M8 48h48c0 8-6 12-14 12H22c-8 0-14-4-14-12z" fill="#D9872F"/></svg>',
 cup:'<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M40 3l-4 14" stroke="#C23B3B" stroke-width="3" stroke-linecap="round"/><rect x="14" y="16" width="36" height="7" rx="3" fill="#E8EDF1"/><path d="M17 23h30l-4 34a3 3 0 0 1-3 3H24a3 3 0 0 1-3-3z" fill="#C23B3B"/><path d="M19 34h26l-1 8H20z" fill="#F6F1E8"/></svg>',
 fries:'<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="16" y="6" width="6" height="24" rx="2" fill="#F2C14E" transform="rotate(-8 19 18)"/><rect x="25" y="3" width="6" height="26" rx="2" fill="#F5CE65"/><rect x="34" y="5" width="6" height="25" rx="2" fill="#F2C14E" transform="rotate(7 37 17)"/><rect x="42" y="10" width="6" height="22" rx="2" fill="#F5CE65" transform="rotate(14 45 21)"/><path d="M13 26h38l-4 32a3 3 0 0 1-3 3H20a3 3 0 0 1-3-3z" fill="#C23B3B"/><path d="M22 34l20 0" stroke="#F6F1E8" stroke-width="3" stroke-linecap="round"/></svg>'
};
const LOGO='<svg viewBox="0 0 64 64" width="40" height="40" aria-hidden="true"><rect width="64" height="64" rx="14" fill="var(--accent)"/><polygon points="32,10 38.6,25.8 55.6,27.1 42.7,38.2 46.6,54.8 32,46 17.4,54.8 21.3,38.2 8.4,27.1 25.4,25.8" fill="var(--accent-fg)"/></svg>';
function heroHtml(){return `<div class="hero"><div class="ht"><h1>CP Five Star Smart Manager</h1><p>Sales, stock, cost and profit in one place. A Beach Café franchise outlet in Kolatoli, Cox's Bazar.</p></div><div class="art">${ART.drum}${ART.burger}${ART.cup}${ART.fries}</div></div>`}

function rangeBar(){
  const opts=[['7','7 days'],['30','30 days'],['90','90 days'],['month','Latest month'],['all','All data'],['custom','Custom']];
  return `<div class="row" style="margin-bottom:12px"><div class="chips" role="group" aria-label="Period">${opts.map(([k,l])=>`<button class="chip" data-range="${k}" aria-pressed="${S.range===k}">${l}</button>`).join('')}</div>
  <label class="f" style="flex-direction:row;align-items:center;gap:6px;margin-left:auto">Outlet<select id="oFilter" style="width:auto"><option value="all" ${S.outlet==='all'?'selected':''}>All outlets</option>${OUTLETS.map(o=>`<option ${S.outlet===o?'selected':''}>${o}</option>`).join('')}</select></label>${S.range==='custom'?`<input id="rFrom" type="date" value="${S.from}" style="width:150px"><input id="rTo" type="date" value="${S.to}" style="width:150px">`:''}</div>`;
}
const kpi=(l,v,s)=>`<div class="card kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
/* ---------------- outlets, owner money, stock counts ---------------- */
const byOutlet=x=>S.outlet==='all'||(x.outlet||OUTLETS[0])===S.outlet;
/* ================= audit trail, staff access, staff app ================= */
const cut=(o,n=2000)=>{let s='';try{s=JSON.stringify(o)}catch(e){}return s.length>n?s.slice(0,n)+'…':s};
const COLNAME={sales:'sales report',purchases:'purchase',counts:'stock count',pos:'POS order',products:'product',drinks:'drink',supplies:'supply item',settings:'settings',staffok:'staff access',data:'data'};
const ACTNAME={add:'Added',edit:'Edited',delete:'Deleted',import:'Imported staff',block:'Blocked',approve:'Approved',remove:'Removed',load:'Loaded'};
const fmtAt=t=>new Date(t).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
function auditLabel(col,o){
  if(!o)return '';
  try{
    if(col==='sales'){return `${o.date} · ${o.outlet||OUTLETS[0]} · ${money(calcSale(o).sales)}`}
    if(col==='purchases'){return `${o.date} · ${o.outlet||OUTLETS[0]} · ${money(calcPur(o).total)}`}
    if(col==='counts'){return `${o.date} · ${(prod(o.pid)||drk(o.pid)||{}).name||o.pid}`}
  }catch(e){}
  return o.name||o.id||'';
}
async function logAudit(action,col,id,before,after){
  if(Store.quiet)return;
  try{
    const A=after||{},B=before||{},ch=[];
    if(before&&after){for(const k of new Set([...Object.keys(A),...Object.keys(B)]))if(k!=='id'&&JSON.stringify(A[k])!==JSON.stringify(B[k]))ch.push(k);if(!ch.length)return}
    const ctx=S.auditCtx||{};
    await Store._save('audit',{id:uid('a'),at:Date.now(),who:ctx.who||S.who||'Owner',uid:(S.me&&S.me.id)||null,action:ctx.action||action,col,rid:id,label:auditLabel(col,after||before),changed:ch,before:before?cut(before):'',after:after?cut(after):''});
  }catch(e){console.warn('audit',e)}
}
const clip=(x,n=70)=>{let s=typeof x==='string'?x:JSON.stringify(x);if(s===undefined)s='–';return s.length>n?s.slice(0,n)+'…':s};
function histDetail(x){
  let B=null,A=null;try{B=x.before?JSON.parse(x.before):null}catch(e){}try{A=x.after?JSON.parse(x.after):null}catch(e){}
  if(B&&A&&x.changed&&x.changed.length)return x.changed.map(k=>`<div><b>${esc(k)}</b>: <span class="muted">${esc(clip(B[k]))}</span> → ${esc(clip(A[k]))}</div>`).join('');
  if(A)return `<div class="muted">${esc(clip(x.after,300))}</div>`;
  if(B)return `<div class="muted">Removed: ${esc(clip(x.before,300))}</div>`;
  return '<div class="muted">No details.</div>';
}

/* ---- admin side: staff subscriptions, auto import, catalog ---- */
function adminExtras(db){
  db.collection('staffreq').onSnapshot(s=>{S.staffReq=s.docs.map(d=>({id:d.id,...d.data()}));watchInboxes();refreshStaffTab()},e=>console.warn('staffreq',e));
  db.collection('staffok').onSnapshot(s=>{S.staffOk=s.docs.map(d=>({id:d.id,...d.data()}));refreshStaffTab();runImports()},e=>console.warn('staffok',e));
}
function watchInboxes(){
  for(const r of S.staffReq){if(S.inboxUn[r.id])continue;
    S.inboxUn[r.id]=S.db.collection('inbox/'+r.id+'/items').onSnapshot(s=>{S.inbox[r.id]=s.docs.map(d=>({id:d.id,...d.data()}));refreshStaffTab();drawTabs();runImports()},e=>console.warn('inbox',e))}
}
function refreshStaffTab(){if(S.role==='admin'&&S.tab==='staff'&&ready()&&!($('#pasteBox')&&$('#pasteBox').value))render()}
const pendingItems=()=>{
  if(S.mode==='supabase')return (S.sbInbox||[]).filter(i=>i.status==='pending').map(i=>({...i,uid:i.submitted_by,staffName:i.staff_name,at:new Date(i.created_at).getTime()}));
  return Object.entries(S.inbox).flatMap(([u,a])=>a.filter(i=>i.status==='pending').map(i=>({...i,uid:u})));
};
const isDupSale=it=>it.type==='sale'&&S.data.sales.some(s=>s.date===(it.payload||{}).date&&(s.outlet||OUTLETS[0])===(it.payload||{}).outlet&&s.id!=='s_'+it.id);
function catalogData(){
  const by=(a,b)=>a.id.localeCompare(b.id);
  const main={products:S.data.products.filter(p=>p.active!==false).sort(by).map(p=>({id:p.id,name:p.name,ppk:p.ppk,spk:p.spk,spc:p.spc,minPk:p.minPk||0})),
    drinks:S.data.drinks.filter(x=>x.active!==false).sort(by).map(x=>({id:x.id,name:x.name,sell:x.sell})),
    supplies:S.data.supplies.slice().sort(by).map(x=>({id:x.id,name:x.name}))};
  const stock={};for(const o of Object.values(stockOf()))stock[o.p.id]=Math.round(o.stock*100)/100;for(const o of Object.values(stockOfDrinks()))stock[o.d.id]=Math.round(o.stock*100)/100;
  return{main,stock};
}
const staffCfg=()=>S.data.settings.find(x=>x.id==='staff')||{};
async function setStaffCfg(patch){await Store._save('settings',{...staffCfg(),id:'staff',...patch})}
function buildStaffFile(){
  const st=staffCfg(),cat=catalogData();
  const F={ver:st.fileVer||1,wa:String(st.wa||'').replace(/\D/g,''),at:Date.now(),main:cat.main,stock:{s:cat.stock,at:Date.now()},stats:catalogStats()};
  const css=[...document.querySelectorAll('style')].map(s=>s.textContent).join('\n');
  const sc=[...document.scripts].find(s=>!s.src&&s.textContent.includes('const SEED={'));
  let js=sc.textContent;
  const sm=js.indexOf('/*__SEED_START__*/'),em=js.indexOf('/*__SEED_END__*/');
  if(sm>=0&&em>sm){js=js.slice(0,sm)+'const SEED=null;'+js.slice(em+16)}
  else{const i=js.indexOf('const SEED={'),j=js.indexOf('\n',i);js=js.slice(0,i)+'const SEED=null;'+js.slice(j)}
  const hdr=document.querySelector('header.top').outerHTML,foot=document.querySelector('footer.credit').outerHTML;
  const data=JSON.stringify(F).replace(/</g,'\\u003c');
  const ico='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#B85C0A"/><polygon points="32,10 38.6,25.8 55.6,27.1 42.7,38.2 46.6,54.8 32,46 17.4,54.8 21.3,38.2 8.4,27.1 25.4,25.8" fill="#FFF"/></svg>');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#B85C0A"><link rel="icon" type="image/svg+xml" href="'+ico+'"><title>CP Five Star Staff Entry</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Noto+Sans+Bengali:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap"><style>'+css+'</style></head><body><div class="wrap">'+hdr+'<nav class="tabs" id="tabs"></nav><main id="view"></main>'+foot+'</div><div id="toast" class="toast" hidden></div><script>window.__STAFFFILE='+data+';<\/script><script>'+js+'<\/script></body></html>';
}

const fmtD=t=>t.getFullYear()+'-'+String(t.getMonth()+1).padStart(2,'0')+'-'+String(t.getDate()).padStart(2,'0');
const dAgo=n=>{const t=new Date(today()+'T00:00:00');t.setDate(t.getDate()-n);return fmtD(t)};
function catalogStats(){
  const from=dAgo(30),daily={},top={},rep=[];
  for(const s of S.data.sales){if(s.date<from)continue;let c;try{c=calcSale(s)}catch(e){continue}
    daily[s.date]=(daily[s.date]||0)+c.sales;
    const items=[];for(const[id,l]of Object.entries(s.lines||{})){const p=prod(id);const n=(p?p.name:id),pcs=num(l.pk)*num(l.ppk||(p&&p.ppk)||1)+num(l.pc);if(pcs>0){items.push([n,pcs]);top[n]=(top[n]||0)+pcs}}
    for(const[id,x]of Object.entries(s.drinks||{})){const m=drk(id);if(num(x.q)>0)items.push([m?m.name:id,num(x.q)])}
    rep.push({t:'s',d:s.date,o:s.outlet||OUTLETS[0],a:Math.round(c.sales),cp:Math.round(c.cpSales),dr:Math.round(c.drSales),x:Math.round(c.cashExp),i:items})}
  for(const u of S.data.purchases){if(u.date<from)continue;let c;try{c=calcPur(u)}catch(e){continue}rep.push({t:'p',d:u.date,o:u.outlet||OUTLETS[0],a:Math.round(c.total)})}
  rep.sort((a,b)=>b.d.localeCompare(a.d));
  return{at:Date.now(),daily:Object.entries(daily).sort(),top:Object.entries(top).sort((a,b)=>b[1]-a[1]).slice(0,8),rep:rep.slice(0,90)};
}
function ownerUpdateText(){
  const c=catalogData(),ack=[...S.data.sales,...S.data.purchases].filter(x=>x.src==='staff'&&/^[su]_w/.test(x.id)&&x.date>=dAgo(60)).map(x=>x.id.slice(3));
  const o={v:1,at:Date.now(),main:c.main,stock:c.stock,stats:catalogStats(),ack};
  return 'CPFS-UPDATE:'+toB64(JSON.stringify(o));
}
function curStock(){
  const st=S.st;if(!st.file)return(st.stock&&st.stock.s)||{};
  const base={...((st.stock&&st.stock.s)||{})},ack=new Set(st.ack||[]);
  for(const it of st.items){if(ack.has(it.id)||it.status==='rejected')continue;const P=it.payload||{};
    for(const[id,l]of Object.entries(P.lines||{})){const p=prod(id);if(!p||!(id in base))continue;
      if(it.type==='sale')base[id]-=num(l.pk)*p.ppk+num(l.pc);else base[id]+=num(l.q)*p.ppk}
    if(it.type==='sale')for(const[id,q]of Object.entries(P.drinks||{})){if(id in base)base[id]-=num(q)}else for(const[id,l]of Object.entries(P.dr||{})){if(id in base)base[id]+=num(l.q)}}
  return base;
}
function applyOwnerUpdate(o,persist){
  const st=S.st;st.main=o.main;st.stock={s:o.stock,at:o.at};st.stats=o.stats;st.ack=o.ack||[];st.updAt=o.at;
  S.data.products=o.main.products.map(p=>({...p,bpk:0,active:true}));S.data.drinks=o.main.drinks.map(x=>({...x,cost:0,active:true}));S.data.supplies=o.main.supplies;
  for(const it of st.items)if(st.ack.includes(it.id))it.status='imported';
  if(persist){try{lsSet('cpfs-file-upd',JSON.stringify(o));lsSet('cpfs-file-items',JSON.stringify(st.items.slice(0,80)))}catch(e){}}
}
async function importCodes(txt){
  const codes=[...txt.matchAll(/CPFS-ENTRY:([A-Za-z0-9+\/=]+)/g)].map(m=>m[1]);
  const minV=staffCfg().minVer||1;let ok=0,old=0,bad=0,nokey=0,dup=0,dupDay=0;
  for(const raw of codes){let o;try{o=JSON.parse(fromB64(raw))}catch(err){bad++;continue}
    if(!o||o.v!==1||!o.e||!o.p||(o.t!=='sale'&&o.t!=='purchase')){bad++;continue}
    if(typeof o.p.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(o.p.date)){bad++;continue}
    if((o.fv||1)<minV){old++;continue}
    const kd=S.data.settings.find(x=>x.id==='key_'+String(o.k||'').toUpperCase());
    if(!kd||kd.status!=='active'){nokey++;continue}
    const P={...o.p};if(kd.outlet&&kd.outlet!=='any')P.outlet=kd.outlet;
    const eid='w'+String(o.e).replace(/[^a-z0-9]/gi,'');
    if(o.t==='sale'&&S.data.sales.some(s=>s.date===P.date&&(s.outlet||OUTLETS[0])===(P.outlet||OUTLETS[0])&&s.id!=='s_'+eid)){dupDay++;continue}
    const r=await importEntry('manual',{id:eid,type:o.t,staffName:kd.name,payload:P});if(r==='already added')dup++;else ok++}
  const parts=[`Added ${ok} ${ok===1?'entry':'entries'}`];if(dup)parts.push(`${dup} already added`);if(dupDay)parts.push(`${dupDay} skipped (report for that date & outlet already exists)`);if(nokey)parts.push(`${nokey} refused (unknown or blocked key)`);if(old)parts.push(`${old} from old files ignored`);if(bad)parts.push(`${bad} not valid`);
  if(!codes.length)return 'No staff entries found in that text';
  return parts.join(', ');
}
const newKey=()=>{const a='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';let k='';const buf=new Uint8Array(6);if(window.crypto&&crypto.getRandomValues)crypto.getRandomValues(buf);else for(let i=0;i<6;i++)buf[i]=Math.floor(Math.random()*256);for(let i=0;i<6;i++)k+=a[buf[i]%a.length];return k};
let catT=null,lastCat='';
function publishCatalog(){
  if(S.role!=='admin'||S.mode!=='cloud'||!ready())return;
  clearTimeout(catT);catT=setTimeout(async()=>{
    const {main,stock}=catalogData();
    const stats=catalogStats();const key=JSON.stringify([main,stock,stats.daily,stats.top,stats.rep]);if(key===lastCat)return;lastCat=key;
    try{await S.db.collection('catalog').doc('main').set({...main,at:Date.now()});await S.db.collection('catalog').doc('stock').set({s:stock,at:Date.now()});await S.db.collection('catalog').doc('stats').set(stats)}catch(e){lastCat='';console.warn('catalog',e)}
  },1500);
}
async function importEntry(uid,it,manual){
  S.doneImp=S.doneImp||new Set();
  if(S.doneImp.has(it.id))return 'already added';S.doneImp.add(it.id);
  const P=it.payload||{},by=it.staffName||'Staff';let msg='';
  S.auditCtx={who:by+' (staff)',action:'import'};
  try{
    if(it.type==='sale'){
      const s=draftToSale({id:'s_'+it.id,outlet:P.outlet,date:P.date,staff:by,lines:Object.fromEntries(Object.entries(P.lines||{}).map(([k,l])=>[k,{pk:l.pk,pc:l.pc,adj:l.adj}])),drinks:Object.fromEntries(Object.entries(P.drinks||{}).map(([k,q])=>[k,{q}])),exp:P.exp||{},cash:P.cash||{},note:P.note||''});
      const posIds=Array.isArray(P.posIds)?[...new Set(P.posIds.filter(Boolean))]:[];
      if(posIds.length){s.src='staff+pos';s.posIds=posIds;s.posCount=posIds.length}else{s.src='staff'}
      await Store.save('sales',s);
      let settledCount=0;
      if(posIds.length){
        const missing=posIds.filter(pid=>!(S.data.pos||[]).some(o=>o&&o.id===pid));
        if(missing.length&&S.mode==='supabase'&&S.sb){
          try{
            const {data:rows}=await S.sb.from('shop_docs').select('col,id,data').eq('col','pos').in('id',missing);
            for(const r of rows||[]){const obj={...(r.data||{}),id:r.id};const a=S.data.pos,i=a.findIndex(x=>x.id===r.id);i<0?a.push(obj):a[i]=obj}
          }catch(e){}
        }
        for(const pid of posIds){
          const ord=(S.data.pos||[]).find(o=>o&&o.id===pid&&!o.settledSaleId);
          if(ord){await Store.save('pos',{...ord,settledSaleId:s.id});settledCount++}
        }
      }
      msg=`${dlong(s.date)} · ${s.outlet} · sales ${money(calcSale(s).sales)}${settledCount?` (${settledCount} POS posted)`:''}`;
    }else{
      const u=draftToPur({id:'u_'+it.id,outlet:P.outlet,date:P.date,staff:by,lines:Object.fromEntries(Object.entries(P.lines||{}).map(([k,l])=>[k,{q:l.q,rate:l.rate}])),sup:Object.fromEntries(Object.entries(P.sup||{}).map(([k,l])=>[k,{q:l.q,rate:l.rate}])),dr:Object.fromEntries(Object.entries(P.dr||{}).map(([k,l])=>[k,{q:l.q,rate:l.rate}])),note:P.note||''});
      u.src='staff';await Store.save('purchases',u);msg=`${dlong(u.date)} · ${u.outlet} · purchase ${money(calcPur(u).total)}`;
    }
  }catch(err){S.doneImp.delete(it.id);throw err}finally{S.auditCtx=null}
  if(uid&&uid!=='manual'){try{await S.db.collection('inbox/'+uid+'/items').doc(it.id).update({status:'imported',importedAt:Date.now(),importedBy:S.who})}catch(e){console.warn(e)}}
  return msg;
}
async function runImports(){
  if(S.role!=='admin'||S.mode!=='cloud'||!ready())return;
  const st=S.data.settings.find(x=>x.id==='staff')||{};if(st.autoImport===false)return;
  if(S.autoBusy){S.again=true;return}
  S.autoBusy=true;
  try{for(const it of pendingItems()){const ok=S.staffOk.find(x=>x.id===it.uid);if(!ok||ok.status!=='active')continue;if(isDupSale(it))continue;
    try{await importEntry(it.uid,it)}catch(e){console.warn('import',e)}}}
  finally{S.autoBusy=false;if(S.again){S.again=false;setTimeout(runImports,300)}}
}
async function staffSet(uid,patch,action){
  const r=S.staffReq.find(x=>x.id===uid)||{},old=S.staffOk.find(x=>x.id===uid)||null;
  const nu={name:r.name||(old&&old.name)||'Staff',outlet:'any',status:'active',...(old||{}),...patch,by:S.who,at:Date.now()};
  await S.db.collection('staffok').doc(uid).set(nu);
  logAudit(action,'staffok',uid,old,nu);
}
function vStaff(v){
  if(S.mode==='supabase'){vStaffSupabase(v);return}
  const LOCAL=S.mode!=='cloud';S.staffReq=S.staffReq||[];S.staffOk=S.staffOk||[];S.inbox=S.inbox||{};
  const st=S.data.settings.find(x=>x.id==='staff')||{},auto=st.autoImport!==false;
  const ids=[...new Set([...S.staffReq.map(x=>x.id),...S.staffOk.map(x=>x.id)])];
  const rows=ids.map(id=>{const r=S.staffReq.find(x=>x.id===id)||{},k=S.staffOk.find(x=>x.id===id),items=S.inbox[id]||[];return{id,r,k,items,status:k?k.status:'waiting'}});
  const pend=pendingItems().sort((a,b)=>b.at-a.at);
  const recent=Object.entries(S.inbox).flatMap(([u,a])=>a.filter(i=>i.status!=='pending').map(i=>({...i,uid:u}))).sort((a,b)=>b.at-a.at).slice(0,12);
  const nameOf=u=>{const k=S.staffOk.find(x=>x.id===u),r=S.staffReq.find(x=>x.id===u);return (k&&k.name)||(r&&r.name)||'Staff'};
  const amt=it=>{try{const P=it.payload||{};if(it.type==='sale')return 'Sales '+money(calcSale(draftToSale({id:'x',outlet:P.outlet,date:P.date,staff:'x',lines:Object.fromEntries(Object.entries(P.lines||{}).map(([k,l])=>[k,{pk:l.pk,pc:l.pc,adj:l.adj}])),drinks:Object.fromEntries(Object.entries(P.drinks||{}).map(([k,q])=>[k,{q}])),exp:P.exp||{},cash:P.cash||{},note:''})).sales);
    let t=0;for(const l of Object.values(P.lines||{}))t+=num(l.q)*num(l.rate);for(const l of Object.values(P.sup||{}))t+=num(l.q)*num(l.rate);for(const l of Object.values(P.dr||{}))t+=num(l.q)*num(l.rate);return 'Purchase '+money(t)}catch(e){return ''}};
  const chip=s=>`<span class="tag ${s==='active'?'ok':s==='blocked'?'out':'low'}">${s==='active'?'Active':s==='blocked'?'Blocked':'Waiting'}</span>`;
  v.innerHTML=`<h2>Staff and devices</h2>
  <div class="card"><b>Add a staff member</b>
   <ol class="ins" style="margin-top:8px"><li>On claude.ai open this app, press <b>Share</b>, add the staff member's email and choose <b>Contributor</b>. Never choose Editor, because Editors can see everything, including profit.</li>
   <li>The staff member opens the link on their phone, types their name and the device name, and presses Request access.</li>
   <li>Their request appears below. Press Approve and choose their outlet.</li></ol>
   <div class="note">To remove someone completely, press Block here and also remove them in the Share menu. Blocking here stops their entries from being accepted. Removing them in Share stops them opening the app at all.</div></div>
  <div class="card sec"><label class="row small"><input type="checkbox" id="autoImp" style="width:auto;min-height:0" ${auto?'checked':''}> Add approved staff entries to my reports automatically when this app is open</label>
   <div class="note">Entries from Active staff are added as sales and purchases without any action. Entries that look like a second report for the same day and outlet always wait for you.</div></div>
  <div class="card sec"><h2>Staff</h2>${rows.length?rows.map(o=>`<div class="srow"><div class="row" style="gap:8px"><b>${esc((o.k&&o.k.name)||o.r.name||'Staff')}</b>${chip(o.status)}<span class="sp"></span><span class="small muted">${o.items.length} entries${o.items.length?' · last '+fmtAt(Math.max(...o.items.map(i=>i.at||0))):''}</span></div>
   <div class="small muted">${esc(o.r.device||'')}${o.r.at?' · asked '+fmtAt(o.r.at):''}</div>
   <div class="row" style="gap:8px;margin-top:6px">${o.k?`<select data-outlet="${o.id}" style="width:auto;flex:1;min-width:130px"><option value="any" ${o.k.outlet==='any'?'selected':''}>Any outlet</option>${OUTLETS.map(x=>`<option ${o.k.outlet===x?'selected':''}>${x}</option>`).join('')}</select>`:''}
   ${o.status==='active'?`<button class="btn sm danger" data-act="stBlock" data-id="${o.id}">Block</button>`:`<button class="btn sm pri" data-act="stApprove" data-id="${o.id}">${o.status==='blocked'?'Unblock':'Approve'}</button>`}<button class="btn sm danger" data-act="stRemove" data-id="${o.id}">Remove</button></div></div>`).join(''):'<div class="empty">No staff yet. Share the app as Contributor and ask them to request access.</div>'}</div>
  <div class="card sec"><h2>Entries waiting${pend.length?` (${pend.length})`:''}</h2>${pend.length?pend.map(it=>{const ok=S.staffOk.find(x=>x.id===it.uid),dup=isDupSale(it);
   return `<div class="srow"><div class="row" style="gap:8px"><b>${esc(it.staffName||nameOf(it.uid))}</b><span class="sp"></span><span class="small muted">${fmtAt(it.at)}</span></div>
   <div>${it.type==='sale'?'Sales':'Purchase'} · ${esc((it.payload||{}).outlet||'')} · ${dlong((it.payload||{}).date||today())} · <b>${esc(amt(it))}</b></div>${dup?'<div class="small bad">A report for this day and outlet already exists</div>':''}${!ok||ok.status!=='active'?'<div class="small bad">Staff not active</div>':''}
   <div class="row" style="gap:8px;margin-top:6px"><button class="btn sm pri" data-act="impOne" data-uid="${it.uid}" data-id="${it.id}">Add to reports</button><button class="btn sm danger" data-act="rejOne" data-uid="${it.uid}" data-id="${it.id}">Reject</button></div></div>`}).join(''):'<div class="empty">Nothing waiting.</div>'}
   ${recent.length?`<div class="small muted" style="margin:10px 0 4px">Recently handled</div>${recent.map(it=>`<div class="orow"><span>${esc(it.staffName||nameOf(it.uid))} · ${it.type==='sale'?'Sales':'Purchase'} · ${dlong((it.payload||{}).date||today())} · ${esc(amt(it))}</span><span class="tag ${it.status==='imported'?'ok':'out'}">${it.status==='imported'?'Added':'Rejected'}</span></div>`).join('')}`:''}</div>
  <div class="card sec"><h2>Staff keys (for the staff file)</h2><div class="note" style="margin:0 0 8px">Give each staff member their own key. Their entries are accepted only while the key is Active, and are saved under the name and outlet you set here. Block a key to stop a lost or shared phone.</div>
   ${S.data.settings.filter(x=>x.id.startsWith('key_')).map(k=>`<div class="srow"><div class="row" style="gap:8px"><b>${esc(k.name)}</b><span class="tag ${k.status==='active'?'ok':'out'}">${k.status==='active'?'Active':'Blocked'}</span><span class="sp"></span><code style="font-size:16px;letter-spacing:1px">${esc(k.id.slice(4))}</code></div><div class="small muted">${esc(k.outlet==='any'||!k.outlet?'Any outlet':k.outlet)}${k.device?' · '+esc(k.device):''}</div>
   <div class="row" style="gap:8px;margin-top:6px"><button class="btn sm ${k.status==='active'?'danger':'pri'}" data-act="keyToggle" data-id="${k.id}">${k.status==='active'?'Block':'Unblock'}</button><button class="btn sm danger" data-act="keyDel" data-id="${k.id}">Remove</button></div></div>`).join('')||'<div class="empty">No keys yet.</div>'}
   <div class="fgrid" style="margin-top:10px"><label class="f">Staff name<input id="kName" placeholder="e.g. Karim"></label><label class="f">Outlet<select id="kOut"><option value="any">Any outlet</option>${OUTLETS.map(o=>`<option>${o}</option>`).join('')}</select></label><label class="f">Phone note<input id="kDev" placeholder="e.g. Samsung A14"></label></div>
   <div class="row" style="margin-top:8px"><button class="btn pri" data-act="keyAdd">Create key</button></div></div>
  <div class="card sec"><h2>Staff entry file (no Share needed)</h2><p class="muted" style="margin:0 0 8px">A small file with only the entry screens. It has no profit, cost or sales data. Send it to staff on WhatsApp. They open it on their phone, fill the report and send it back to you on WhatsApp.</p>
   <label class="f">Your WhatsApp number for replies (with country code, e.g. 8801XXXXXXXXX)<input id="waNum" inputmode="tel" value="${esc(staffCfg().wa||'')}" placeholder="8801XXXXXXXXX"></label>
   <div class="row" style="margin-top:8px"><button class="btn pri" data-act="dlFile">Download staff file</button><button class="btn danger" data-act="oldFiles">Stop old files</button></div>
   <div class="row" style="margin-top:8px"><button class="btn" data-act="copyUpd">Copy daily update message</button></div>
   <div class="note">Daily update: paste this message into the staff WhatsApp group. Staff paste it into their file to refresh stock, prices, the dashboard and which entries were added. You do not need to send the file again.</div>
   <div class="note">The file holds your product list, prices and stock as of the day you download it. Download a new file after you change prices. Stop old files cancels every file you sent before: entries from them are ignored.</div></div>
  <div class="card sec"><h2>Entries sent by WhatsApp</h2><div class="note" style="margin:0 0 8px">Copy the staff messages from WhatsApp and paste them here, one or many at a time. Each is added to your reports.</div>
   <label class="f" style="margin-bottom:8px">Or choose a WhatsApp chat export (.txt, exported without media)<input type="file" id="chatFile" accept=".txt,text/plain"></label>
   <textarea id="pasteBox" rows="4" placeholder="Paste the staff message(s)"></textarea><div class="row" style="margin-top:8px"><button class="btn pri" data-act="impCode">Add entry</button></div></div>`;
  if(LOCAL)[...v.querySelectorAll('.card')].forEach(c=>{const t=(c.querySelector('h2,b')||{}).textContent||'';if(c.querySelector('#autoImp')||/^(Add a staff member|Staff|Entries waiting.*)$/.test(t.trim()))c.remove()});
  v.onchange=async e=>{
    if(e.target.id==='autoImp'){await setStaffCfg({autoImport:e.target.checked});toast(e.target.checked?'Automatic adding is on':'Automatic adding is off');if(e.target.checked)runImports()}
    if(e.target.id==='chatFile'&&e.target.files[0]){const f=e.target.files[0];try{const t=await f.text();toast(await importCodes(t))}catch(err){toast('Could not read that file')}e.target.value='';return}
    if(e.target.id==='waNum'){await setStaffCfg({wa:e.target.value.replace(/\D/g,'')});toast('Number saved')}
    if(e.target.dataset.outlet){try{await staffSet(e.target.dataset.outlet,{outlet:e.target.value},'edit');toast('Outlet saved')}catch(err){toast('Could not save')}}};
  v.onclick=async e=>{const b=e.target.closest('[data-act]');if(!b)return;const a=b.dataset.act,id=b.dataset.id;
    try{
      if(a==='stApprove'){await staffSet(id,{status:'active'},'approve');toast('Access approved');runImports()}
      if(a==='stBlock'){await staffSet(id,{status:'blocked'},'block');toast('Staff blocked')}
      if(a==='stRemove'){armDelete(b,async()=>{const old=S.staffOk.find(x=>x.id===id)||null;await S.db.collection('staffok').doc(id).delete();await S.db.collection('staffreq').doc(id).delete();logAudit('remove','staffok',id,old,null);toast('Removed')})}
      if(a==='impOne'||a==='rejOne'){const it=(S.inbox[b.dataset.uid]||[]).find(x=>x.id===id);if(!it)return;
        if(a==='impOne'){b.disabled=true;const m=await importEntry(b.dataset.uid,it);toast('Added: '+m)}
        else{await S.db.collection('inbox/'+b.dataset.uid+'/items').doc(id).update({status:'rejected',rejectedAt:Date.now(),rejectedBy:S.who});toast('Rejected')}}
      if(a==='dlFile'){await saveFile('CP-Five-Star-Staff-Entry.html',buildStaffFile(),'text/html');toast('Staff file saved. Send it to your staff.')}
      if(a==='oldFiles'){armDelete(b,async()=>{const nv=(staffCfg().fileVer||1)+1;await setStaffCfg({fileVer:nv,minVer:nv});toast('Old files stopped. Download a new file for your staff.')})}
      if(a==='impCode'){const txt=$('#pasteBox').value||'';if(!txt.trim()){toast('Paste the message first');return}
        const m=await importCodes(txt);$('#pasteBox').value='';toast(m);if(S.mode==='local')render()}
      if(a==='copyUpd'){const t=ownerUpdateText();try{await navigator.clipboard.writeText(t);toast('Update copied. Paste it into the staff WhatsApp.')}catch(err){$('#pasteBox').value=t;$('#pasteBox').select();toast('Select the text in the box and copy it')}}
      if(a==='keyAdd'){const n=$('#kName').value.trim();if(!n){toast('Enter the staff name');return}
        await Store.save('settings',{id:'key_'+newKey(),name:n,outlet:$('#kOut').value,device:$('#kDev').value.trim(),status:'active',at:Date.now()});toast('Key created')}
      if(a==='keyToggle'){const k=S.data.settings.find(x=>x.id===id);if(k)await Store.save('settings',{...k,status:k.status==='active'?'blocked':'active'})}
      if(a==='keyDel'){armDelete(b,async()=>{await Store.remove('settings',id);toast('Key removed')})}
    }catch(err){toast('Could not complete: '+(err.message||'try again'))}
  };
}

/* ---- staff side ---- */
const STAFFTABS=[['s_home','Home'],['s_sales','Sales'],['s_purchase','Buy'],['s_stock','Stock'],['s_hist','History']];
const guessDevice=()=>{const u=navigator.userAgent;return /iPhone/.test(u)?'iPhone':/iPad/.test(u)?'iPad':/Android/.test(u)?'Android phone':'Computer'};
const sdKey=k=>'cpfs-sd-'+k+'-'+(S.st&&S.st.uid||'');
function sdLoad(k,def){try{const o=JSON.parse(lsGet(sdKey(k),'null'));if(o)return o}catch(e){}return def}
function sdSave(k,o){lsSet(sdKey(k),JSON.stringify(o))}
function vStaffSupabase(v){
  const profs=(S.sbProfiles||[]).filter(p=>p.role!=='owner');
  const pend=(S.sbInbox||[]).filter(i=>i.status==='pending');
  const recent=(S.sbInbox||[]).filter(i=>i.status!=='pending').slice(0,12);
  v.innerHTML=`<h2>Cloud staff &amp; inbox (Supabase)</h2>
  <div class="card"><b>How to add staff</b><div class="note" style="margin:6px 0 0">Ask staff to open the app, go to <b>Setup → Cloud Sync</b>, and create an account with their email. They appear below as <b>Waiting</b> until you approve them and assign their outlet. Postgres RLS ensures they never see profit, buy prices, or owner withdrawals.</div></div>
  <div class="card sec"><h2>Staff accounts (${profs.length})</h2>${profs.length?profs.map(p=>`<div class="srow"><div class="row" style="gap:8px"><b>${esc(p.full_name||p.email||'Staff')}</b><span class="tag ${p.active?'ok':'low'}">${p.active?'Active':'Waiting / Blocked'}</span><span class="sp"></span><span class="small muted">${esc(p.email||'')}</span></div>
   <div class="row" style="gap:8px;margin-top:6px"><select data-sbout="${p.id}" style="width:auto;flex:1;min-width:130px"><option value="any" ${p.outlet==='any'?'selected':''}>Any outlet</option>${OUTLETS.map(x=>`<option ${p.outlet===x?'selected':''}>${x}</option>`).join('')}</select>
   ${p.active?`<button class="btn sm danger" data-act="sbBlock" data-id="${p.id}">Block</button>`:`<button class="btn sm pri" data-act="sbApprove" data-id="${p.id}">Approve</button>`}</div></div>`).join(''):'<div class="empty">No staff accounts signed up yet.</div>'}</div>
  <div class="card sec"><h2>Entries waiting (${pend.length})</h2>${pend.length?pend.map(it=>`<div class="srow"><div class="row" style="gap:8px"><b>${esc(it.staff_name||'Staff')}</b><span class="sp"></span><span class="small muted">${fmtAt(new Date(it.created_at).getTime())}</span></div>
   <div>${it.type==='sale'?'Sales':'Purchase'} · ${esc(it.outlet||'')} · ${dlong(it.entry_date||today())}</div>
   <div class="row" style="gap:8px;margin-top:6px"><button class="btn sm pri" data-act="sbImp" data-id="${it.id}">Approve &amp; add</button><button class="btn sm danger" data-act="sbRej" data-id="${it.id}">Reject</button></div></div>`).join(''):'<div class="empty">Nothing waiting.</div>'}
   ${recent.length?`<div class="small muted" style="margin:10px 0 4px">Recently handled</div>${recent.map(it=>`<div class="orow"><span>${esc(it.staff_name||'Staff')} · ${it.type==='sale'?'Sales':'Purchase'} · ${esc(it.outlet)} · ${dlong(it.entry_date||today())}</span><span class="tag ${it.status==='imported'?'ok':'out'}">${it.status==='imported'?'Added':'Rejected'}</span></div>`).join('')}`:''}</div>`;
  v.onchange=async e=>{
    if(e.target.dataset.sbout){const {error}=await S.sb.from('profiles').update({outlet:e.target.value,updated_at:new Date().toISOString()}).eq('id',e.target.dataset.sbout);if(error)toast(error.message);else toast('Outlet saved')}
  };
  v.onclick=async e=>{const b=e.target.closest('[data-act]');if(!b)return;const a=b.dataset.act,id=b.dataset.id;
    try{
      if(a==='sbApprove'||a==='sbBlock'){
        const active=a==='sbApprove';const {error}=await S.sb.from('profiles').update({active,updated_at:new Date().toISOString()}).eq('id',id);if(error)throw error;
        const p=S.sbProfiles.find(x=>x.id===id);if(p)p.active=active;toast(active?'Staff approved':'Staff blocked');render();
      }
      if(a==='sbImp'||a==='sbRej'){
        const it=(S.sbInbox||[]).find(x=>x.id===id);if(!it)return;b.disabled=true;
        if(a==='sbImp'){
          const m=await importEntry('manual',{id:'sb_'+id,type:it.type,staffName:it.staff_name||'Staff',payload:it.payload||{}});
          await S.sb.from('staff_submissions').update({status:'imported',reviewed_by:S.me.id,reviewed_at:new Date().toISOString()}).eq('id',id);
          it.status='imported';toast('Added: '+m);render();
        }else{
          await S.sb.from('staff_submissions').update({status:'rejected',reviewed_by:S.me.id,reviewed_at:new Date().toISOString()}).eq('id',id);
          it.status='rejected';toast('Rejected');render();
        }
      }
    }catch(err){b.disabled=false;toast(err.message||'Could not update')}
  };
}
function startStaff(){
  S.role='staff';S.mode='cloud';TABS=STAFFTABS;if(!TABS.some(x=>x[0]===S.tab))S.tab='s_home';
  S.st={uid:S.me&&S.me.id,ok:undefined,req:undefined,main:null,stock:null,items:[],sale:null,pur:null};
  S.loaded={};COLS.forEach(c=>S.loaded[c]=true);
  setPill();
  if(!S.st.uid){S.st.ok=null;S.st.req=null;render();return}
  const db=S.db,u=S.st.uid,soft=()=>{if((S.tab==='s_sales'||S.tab==='s_purchase')&&$('#sForm'))return;render()};
  db.doc('catalog/stats').onSnapshot(s=>{S.st.stats=s.exists?s.data():null;soft()},e=>console.warn(e));
  db.doc('staffok/'+u).onSnapshot(s=>{S.st.ok=s.exists?s.data():null;soft()},e=>{S.st.ok=null;S.st.err='Your access level cannot be checked. Ask the owner to share the app with you as Contributor.';soft()});
  db.doc('staffreq/'+u).onSnapshot(s=>{S.st.req=s.exists?s.data():null;soft()},e=>{S.st.req=null;soft()});
  const apply=()=>{const m=S.st.main;if(m){S.data.products=m.products.map(p=>({...p,bpk:0,active:true}));S.data.drinks=m.drinks.map(x=>({...x,cost:0,active:true}));S.data.supplies=m.supplies}};
  db.doc('catalog/main').onSnapshot(s=>{S.st.main=s.exists?s.data():null;apply();soft()},e=>console.warn(e));
  db.doc('catalog/stock').onSnapshot(s=>{S.st.stock=s.exists?s.data():null;soft()},e=>console.warn(e));
  db.collection('inbox/'+u+'/items').onSnapshot(s=>{S.st.items=s.docs.map(d=>({id:d.id,...d.data()}));soft()},e=>console.warn(e));
}
function startStaffFile(){
  const F=window.__STAFFFILE;S.role='staff';S.mode='file';S.file=F;TABS=STAFFTABS;S.tab='s_home';
  S.loaded={};COLS.forEach(c=>S.loaded[c]=true);
  let me=null,items=[];try{me=JSON.parse(lsGet('cpfs-file-me','null'))}catch(e){}try{items=JSON.parse(lsGet('cpfs-file-items','[]'))}catch(e){}
  S.st={uid:'file',file:true,ok:me?{status:'active',name:me.name,outlet:me.outlet||'any',key:me.key||''}:null,req:null,main:F.main,stock:F.stock,stats:F.stats,ack:[],items,sale:null,pur:null};
  S.data.products=F.main.products.map(p=>({...p,bpk:0,active:true}));S.data.drinks=F.main.drinks.map(x=>({...x,cost:0,active:true}));S.data.supplies=F.main.supplies;
  try{const u=JSON.parse(lsGet('cpfs-file-upd','null'));if(u&&u.at>(F.stock.at||0))applyOwnerUpdate(u,false)}catch(e){}
  setPill();render();
}
function entryMsg(it){
  const code=toB64(JSON.stringify({v:1,t:it.type,e:it.id,n:it.staffName,k:(S.st.ok||{}).key||'',fv:(S.file||{}).ver||1,p:it.payload}));
  const P=it.payload||{};return `CP Five Star ${it.type==='sale'?'sales report':'purchase'} · ${it.staffName} · ${P.outlet} · ${P.date}\nCPFS-ENTRY:${code}`;
}
function codeCard(it,title,intro){
  const msg=entryMsg(it),wa=(S.file&&S.file.wa)||'';
  return `<div class="card sec"><h2>${title}</h2><p class="muted">${intro}</p><textarea id="codeBox" rows="4" readonly>${esc(msg)}</textarea><div class="row" style="margin-top:8px"><button class="btn" data-act="copyCode">Copy</button><a class="btn pri" target="_blank" rel="noopener" href="https://wa.me/${wa}?text=${encodeURIComponent(msg)}">Send on WhatsApp</a></div></div>`;
}
document.addEventListener('click',e=>{
  if(e.target.closest('[data-act="sbRefreshAccess"]')){sbRefreshStaffProfile(true)}
});
function renderStaff(v){
  const st=S.st;
  const outLabel=allowedOutletList();
  const outTxt=st.ok&&st.ok.status==='active'?(outLabel.length===activeOutletsList().length?'All outlets':outLabel.join(', ')):'';
  const refBtn=st.sb?'<button type="button" class="btn sm" style="align-self:flex-start" data-act="sbRefreshAccess">Refresh</button>':'';
  const head=`<div class="hero" style="margin-bottom:12px"><div class="ht"><h1>CP Five Star</h1><p>${st.ok&&st.ok.status==='active'?`Staff entry · ${esc(st.ok.name)}${outTxt?' · '+esc(outTxt):''}`:'Staff entry'}</p></div>${refBtn}<div class="art">${ART.burger}${ART.cup}</div></div>`;
  $('#tabs').hidden=!(st.ok&&st.ok.status==='active');
  if(!st.uid){v.innerHTML=head+'<div class="card"><h2>Sign in needed</h2><p class="muted">The app cannot tell who you are. Open it from claude.ai while signed in, using the email the owner shared it with.</p></div>';return}
  if(st.file&&!st.ok){
    v.innerHTML=head+`<div class="card"><h2>Welcome</h2><div class="fgrid"><label class="f">Your name<input id="rqName" placeholder="Full name"></label><label class="f">Access key from the owner<input id="rqKey" placeholder="e.g. K7P2X9" autocapitalize="characters"></label><label class="f">Your outlet<select id="rqOut"><option value="any">Any outlet</option>${OUTLETS.map(o=>`<option>${o}</option>`).join('')}</select></label></div><div class="row" style="margin-top:10px"><button class="btn pri" data-act="fileStart">Start</button></div><div class="note">Fill in the report, then send it to the owner on WhatsApp. Your assigned outlet is confirmed by your access key when the owner imports it.</div></div>`;
    v.onclick=e=>{if(!e.target.closest('[data-act="fileStart"]'))return;const n=$('#rqName').value.trim(),k=$('#rqKey').value.trim().toUpperCase();if(!n){toast('Enter your name');return}if(k.length<4){toast('Enter the access key the owner gave you');return}const o=$('#rqOut').value;lsSet('cpfs-file-me',JSON.stringify({name:n,outlet:o,key:k}));st.ok={status:'active',name:n,outlet:o,key:k};render()};
    return}
  if(st.ok===undefined||st.req===undefined){v.innerHTML=head+'<div class="empty">Loading…</div>';return}
  if(st.err&&!st.ok){v.innerHTML=head+`<div class="card"><h2>No access</h2><p class="muted">${esc(st.err)}</p></div>`;return}
  if(st.ok&&st.ok.status==='blocked'){v.innerHTML=head+'<div class="card"><h2>Access stopped</h2><p class="muted">The owner has stopped access for this account. Please contact the owner.</p></div>';return}
  if(!(st.ok&&st.ok.status==='active')){
    if(st.req){v.innerHTML=head+`<div class="card"><h2>Waiting for approval</h2><p class="muted">Your request was sent as <b>${esc(st.req.name)}</b> on <b>${esc(st.req.device||'')}</b>. This screen updates automatically once the owner approves you.</p>${st.sb?'<button type="button" class="btn sm" style="margin-top:8px" data-act="sbRefreshAccess">Check approval now</button>':''}</div>`;return}
    v.innerHTML=head+`<div class="card"><h2>Request access</h2><div class="fgrid"><label class="f">Your name<input id="rqName" value="${esc((S.me&&S.me.name)||'')}" placeholder="Full name"></label><label class="f">This device<input id="rqDev" value="${esc(guessDevice())}" placeholder="e.g. Rahim, Samsung phone"></label></div>
     <div class="row" style="margin-top:10px"><button class="btn pri" data-act="rq">Request access</button></div><div class="note">The owner approves each staff member and device name before entries are accepted.</div></div>`;
    v.onclick=async e=>{const b=e.target.closest('[data-act="rq"]');if(!b)return;const n=$('#rqName').value.trim(),d=$('#rqDev').value.trim();if(!n){toast('Enter your name');return}
      b.disabled=true;try{await S.db.doc('staffreq/'+st.uid).set({name:n,device:d,ua:navigator.userAgent.slice(0,120),at:Date.now()});toast('Request sent')}catch(err){b.disabled=false;toast('Could not send. Ask the owner to share the app with you as Contributor.')}};
    return}
  if(!st.main){v.innerHTML=head+'<div class="card"><h2>Not ready</h2><p class="muted">The owner needs to open the app once so your product list can load. Try again in a minute.</p></div>';return}
  ({s_home:vsHome,s_sales:vsSales,s_purchase:vsPurchase,s_stock:vsStock,s_hist:vsHist}[S.tab]||vsHome)(v,head);
}
const lockedOutlet=()=>{const list=allowedOutletList();return list.length===1?list[0]:null};
const outletSel=(id,cur)=>{const list=allowedOutletList();const pick=list.includes(cur)?cur:(list[0]||OUTLETS[0]);return `<label class="f">Outlet name<select id="${id}" ${list.length===1?'disabled':''}>${list.map(o=>`<option ${pick===o?'selected':''}>${esc(o)}</option>`).join('')}</select></label>`};
function staffPendingPosIds(){
  const set=new Set();
  const items=(S.st&&S.st.items)||[];
  for(const it of items){
    if(it.type!=='sale'||it.status==='rejected')continue;
    if(it.status==='pending'){
      for(const pid of (it.payload&&it.payload.posIds)||[])set.add(pid);
    }
  }
  return set;
}
function loadPosIntoStaffSales(date,outlet){
  if(!S.st)return;
  const pendIds=staffPendingPosIds();
  const avail=(S.data.pos||[]).filter(o=>o&&!pendIds.has(o.id));
  const pf=buildPosDayEndPrefill(avail,date,outlet,S.data.products,S.data.drinks,[]);
  if(!pf.count){
    const allOpen=getOpenPosOrders(S.data.pos||[],S.data.sales||[],date,outlet);
    if(allOpen.length&&allOpen.every(o=>pendIds.has(o.id))){toast('All open POS orders for '+outlet+' on '+date+' are already sent and waiting for approval.')}
    else toast('No open POS orders for '+outlet+' on '+date);
    return;
  }
  S.st.sale={
    eid:uid('e'),
    outlet,
    date,
    lines:pf.lines,
    drinks:pf.drinks,
    exp:{...(pf.exp||{})},
    cash:{...pf.cash},
    note:pf.note,
    posIds:pf.posIds,
    posTotal:pf.total
  };
  sdSave('sale',S.st.sale);
  toast(`Loaded ${pf.count} POS order(s) · ${money(pf.total)}. Add daily costs & cash count, then send!`);
  go('s_sales');
}
function sdSale(){return draftToSale({id:null,outlet:S.st.sale.outlet,date:S.st.sale.date,staff:S.st.ok.name||'',lines:Object.fromEntries(Object.entries(S.st.sale.lines).map(([k,l])=>[k,{pk:l.pk,pc:l.pc,adj:l.adj}])),drinks:Object.fromEntries(Object.entries(S.st.sale.drinks).map(([k,x])=>[k,{q:x.q}])),exp:S.st.sale.exp,cash:S.st.sale.cash,note:S.st.sale.note||''})}
function sendFailCard(type,eid,payload){return codeCard({id:eid,type,staffName:S.st.ok.name,payload},'Could not send online','Your entry is saved on this phone. Send this to the owner on WhatsApp and the owner can add it.')}
async function sdSubmit(type,eid,payload,btn){
  const ok=S.st.ok;
  if(S.st.file){const it={id:eid,type,staffName:ok.name,status:'sent',at:Date.now(),payload};S.st.items.unshift(it);try{lsSet('cpfs-file-items',JSON.stringify(S.st.items.slice(0,80)))}catch(e){}S.st.showCode=eid;return true}
  if(S.st.sb&&S.sb){
    const {error}=await S.sb.from('staff_submissions').insert({id:eid,type,outlet:payload.outlet||OUTLETS[0],entry_date:payload.date||today(),staff_name:ok.name||'Staff',payload,status:'pending',submitted_by:S.st.uid});
    if(error){btn.disabled=false;toast('Could not send: '+error.message);return false}
    await sbLoadStaffItems();return true;
  }
  try{
    await S.db.doc('inbox/'+S.st.uid+'/items/'+eid).set({type,staffName:ok.name,status:'pending',at:Date.now(),payload});
    return true;
  }catch(err){
    btn.disabled=false;const f=$('#failBox');if(f){f.innerHTML=sendFailCard(type,eid,payload);f.scrollIntoView({behavior:'smooth'})}
    toast('Could not send online');return false;
  }
}
function vsSales(v,head){
  const st=S.st;if(!st.sale){st.sale=sdLoad('sale',null)||{eid:uid('e'),outlet:defaultOutlet(),date:today(),lines:{},drinks:{},exp:{},cash:{},note:'',posIds:[]}}
  const d=st.sale;if(lockedOutlet())d.outlet=lockedOutlet();else if(!allowedOutletList().includes(d.outlet))d.outlet=defaultOutlet();
  const stock=curStock();const nvv=x=>x==null||x===''||x===0?'':x;const nv0s=x=>x==null||x===''?'':x;
  const pendPosIds=st.sb?staffPendingPosIds():new Set();
  const openPos=st.sb?getOpenPosOrders((S.data.pos||[]).filter(o=>o&&!pendPosIds.has(o.id)),S.data.sales||[],d.date,d.outlet):[];
  const openPosTotal=openPos.reduce((a,o)=>a+calcPosOrder(o,S.data.products,S.data.drinks).total,0);
  const posIds=Array.isArray(d.posIds)?d.posIds:[];
  const pendCount=st.sb?getOpenPosOrders(S.data.pos||[],S.data.sales||[],d.date,d.outlet).filter(o=>pendPosIds.has(o.id)).length:0;
  const posBannerHtml=posIds.length
    ?`<div class="draft-bar" style="background:var(--good-soft);border-color:var(--good)"><span><b>POS loaded (${posIds.length} orders · ${money(d.posTotal||openPosTotal)}):</b> Add today's costs, cash counted &amp; transfers below, then send to Owner.</span><span class="sp"></span>${openPos.length?'<button type="button" class="btn sm" data-act="sdLoadPos">Reload POS</button>':''}<button type="button" class="btn sm" data-act="sdClearPos">Clear</button></div>`
    :(openPos.length?`<div class="draft-bar" style="background:var(--accent-soft);border-color:var(--accent)"><span><b>${openPos.length} open POS order(s) (${money(openPosTotal)})</b> found for ${esc(d.outlet)} on ${esc(d.date)}. Load them instead of retyping!</span><span class="sp"></span><button type="button" class="btn sm pri" data-act="sdLoadPos">Load today's POS</button></div>`:(pendCount?`<div class="draft-bar"><span><b>${pendCount} POS order(s)</b> for ${esc(d.outlet)} on ${esc(d.date)} are already sent and waiting for owner approval.</span></div>`:''));
  v.innerHTML=head+`<form id="sForm" autocomplete="off" onsubmit="return false"><h2>Daily sales report</h2><div class="hstats" id="hStats"></div>
  <div id="posPrefillBar">${posBannerHtml}</div>
  <div class="card"><div class="fgrid">${outletSel('sOutlet',d.outlet)}<label class="f">Sales date<input type="date" id="sDate" value="${d.date}"></label><label class="f">Staff name<input value="${esc(S.st.ok.name||'')}" disabled></label></div><div id="dupWarn" class="note bad" hidden></div></div>
  <div class="sec"><h2>CP food<span class="hv" id="hCp"></span></h2><div class="card">${S.data.products.map(p=>{const l=d.lines[p.id]||{};const has=p.id in stock;
   return `<div class="prow"><div class="h"><b>${esc(p.name)}</b><span class="small" id="lt-${p.id}"></span></div><div class="small muted">${money(p.spk)}/pk (${p.ppk} pcs) · ${money(p.spc)}/pc${has?` · in stock ${packs(Math.max(stock[p.id],0),p.ppk)}`:''} <span id="rm-${p.id}" class="rmn"></span></div>
   <div class="in3"><label class="f">Packets<input type="number" inputmode="decimal" min="0" step="any" data-k="pk" data-id="${p.id}" id="pk-${p.id}" value="${nvv(l.pk)}"></label><label class="f">Loose pcs<input type="number" inputmode="decimal" min="0" step="any" data-k="pc" data-id="${p.id}" id="pc-${p.id}" value="${nvv(l.pc)}"></label><label class="f">Adjust ৳ (+/-)<input type="number" inputmode="decimal" step="any" data-k="adj" data-id="${p.id}" id="adj-${p.id}" value="${nvv(l.adj)}"></label></div></div>`}).join('')}</div></div>
  <div class="sec"><h2>Drinks<span class="hv" id="hDr"></span></h2><div class="card"><div class="fgrid">${S.data.drinks.map(x=>`<label class="f">${esc(x.name)} <span class="small">(${money(x.sell)})</span><input type="number" inputmode="numeric" min="0" step="1" data-dk="${x.id}" id="dr-${x.id}" value="${nvv((d.drinks[x.id]||{}).q)}"></label>`).join('')}</div></div></div>
  <div class="sec"><h2>Daily costs<span class="hv" id="hCost"></span></h2><div class="card">${[['run','Shop running'],['adm','Staff and admin'],['stock','Stock paid in cash today']].map(([g,t])=>`<div class="small muted" style="margin:${g==='run'?0:10}px 0 4px">${t}</div><div class="fgrid">${EXP.filter(e=>e[2]===g).map(([k,l])=>`<label class="f">${l}<input type="number" inputmode="decimal" min="0" step="any" data-ek="${k}" id="ex-${k}" value="${nvv(d.exp[k])}"></label>`).join('')}</div>`).join('')}</div></div>
  <details class="card sec" ${Object.keys(d.cash).length?'open':''}><summary>Cash, dues and transfers</summary><div class="fgrid" style="margin-top:10px">${Object.entries(CASHF).filter(([k])=>!['wdCash','wdBank'].includes(k)).map(([k,l])=>`<label class="f">${l}<input type="number" inputmode="decimal" min="0" step="any" data-ck="${k}" id="ca-${k}" value="${k==='counted'?nv0s(d.cash[k]):nvv(d.cash[k])}"></label>`).join('')}</div><div class="note" id="cashNote"></div></details>
  <div class="sec"><label class="f">Remarks<textarea id="sNote" rows="2">${esc(d.note||'')}</textarea></label></div><div id="failBox"></div></form>
  <div class="sticky-sum"><div class="in"><div class="m">Total sell<b id="sumS">৳0</b></div><div class="m">Costs<b id="sumE">৳0</b></div><div class="m">Expected cash<b id="sumC">৳0</b></div><span class="sp"></span><button class="btn pri" data-act="sdSendSale">${posIds.length?'Send day-end report':'Send report'}</button></div></div>`;
  const dupC=()=>{const n=st.items.filter(i=>i.type==='sale'&&(i.payload||{}).date===d.date&&(i.payload||{}).outlet===d.outlet&&i.status!=='rejected').length;const w=$('#dupWarn');w.hidden=!n;w.textContent=n?`You already sent a report for ${dlong(d.date)} at ${d.outlet}. Sending again adds a second one.`:''};
  const updPosBar=()=>{const box=$('#posPrefillBar');if(!box||!st.sb)return;const pp=staffPendingPosIds();const op=getOpenPosOrders((S.data.pos||[]).filter(o=>o&&!pp.has(o.id)),S.data.sales||[],d.date,d.outlet);const ot=op.reduce((a,o)=>a+calcPosOrder(o,S.data.products,S.data.drinks).total,0);const pi=Array.isArray(d.posIds)?d.posIds:[];const pc=getOpenPosOrders(S.data.pos||[],S.data.sales||[],d.date,d.outlet).filter(o=>pp.has(o.id)).length;box.innerHTML=pi.length?`<div class="draft-bar" style="background:var(--good-soft);border-color:var(--good)"><span><b>POS loaded (${pi.length} orders · ${money(d.posTotal||ot)}):</b> Add today's costs, cash counted &amp; transfers below, then send to Owner.</span><span class="sp"></span>${op.length?'<button type="button" class="btn sm" data-act="sdLoadPos">Reload POS</button>':''}<button type="button" class="btn sm" data-act="sdClearPos">Clear</button></div>`:(op.length?`<div class="draft-bar" style="background:var(--accent-soft);border-color:var(--accent)"><span><b>${op.length} open POS order(s) (${money(ot)})</b> found for ${esc(d.outlet)} on ${esc(d.date)}. Load them instead of retyping!</span><span class="sp"></span><button type="button" class="btn sm pri" data-act="sdLoadPos">Load today's POS</button></div>`:(pc?`<div class="draft-bar"><span><b>${pc} POS order(s)</b> for ${esc(d.outlet)} on ${esc(d.date)} are already sent and waiting for owner approval.</span></div>`:''))};
  const sum=()=>{const s=sdSale(),c=calcSale(s);
    $('#hStats').innerHTML=`<span>Total sell <b>${money(c.sales)}</b></span><span>CP sell <b>${money(c.cpSales)}</b></span><span>Drinks <b>${money(c.drSales)}</b></span><span>Total cost <b>${money(c.cashExp)}</b></span>`;
    $('#hCp').textContent='CP sell '+money(c.cpSales);$('#hDr').textContent='Drinks '+money(c.drSales);$('#hCost').textContent='Total cost '+money(c.cashExp);
    $('#sumS').textContent=money(c.sales);$('#sumE').textContent=money(c.cashExp);$('#sumC').textContent=money(c.expected);
    for(const p of S.data.products){const l=s.lines[p.id];const e=$('#lt-'+p.id);if(e)e.textContent=l?money(l.pk*l.spk+l.pc*l.spc+num(l.adj)):'';const r=$('#rm-'+p.id);if(r){if(l&&p.id in stock){const left=stock[p.id]-(l.pk*p.ppk+l.pc);r.textContent='· left after sale '+packs(left,p.ppk);r.className='rmn'+(left<0?' neg':'')}else{r.textContent='';r.className='rmn'}}}
    const cn=$('#cashNote');if(cn)cn.innerHTML=c.diff!=null?`Expected ${money(c.expected)} · counted ${money(s.cash.counted)} · difference <b class="${Math.abs(c.diff)<1?'good':'bad'}">${money(c.diff)}</b>`:`Expected cash in hand: <b>${money(c.expected)}</b>. Enter the counted cash to see any difference.`};
  $('#sForm').oninput=e=>{const t=e.target;
    if(t.dataset.k){(d.lines[t.dataset.id]=d.lines[t.dataset.id]||{})[t.dataset.k]=t.value}
    else if(t.dataset.dk){(d.drinks[t.dataset.dk]=d.drinks[t.dataset.dk]||{}).q=t.value}
    else if(t.dataset.ek)d.exp[t.dataset.ek]=t.value;else if(t.dataset.ck)d.cash[t.dataset.ck]=t.value;
    else if(t.id==='sOutlet'||t.id==='sDate'){
      const hadPos=Array.isArray(d.posIds)&&d.posIds.length>0;
      if(t.id==='sOutlet'){d.outlet=t.value;lsSet('cpfs-outlet',t.value)}else{d.date=t.value}
      if(hadPos){d.eid=uid('e');d.lines={};d.drinks={};d.exp={};d.cash={};d.note='';d.posIds=[];d.posTotal=0;sdSave('sale',d);toast('Date/outlet changed — cleared loaded POS items');render();return}
      dupC();updPosBar();
    }else if(t.id==='sNote')d.note=t.value;
    sdSave('sale',d);sum()};
  v.onclick=async e=>{const b=e.target.closest('[data-act]');if(!b)return;
    if(b.dataset.act==='sdLoadPos'){loadPosIntoStaffSales(d.date,d.outlet);return}
    if(b.dataset.act==='sdClearPos'){st.sale={eid:d.eid,outlet:d.outlet,date:d.date,lines:{},drinks:{},exp:{},cash:{},note:'',posIds:[]};sdSave('sale',st.sale);render();return}
    if(b.dataset.act==='copyCode'){try{await navigator.clipboard.writeText($('#codeBox').value);toast('Copied')}catch(err){$('#codeBox').select();toast('Press Copy on your keyboard')}}
    if(b.dataset.act==='sdSendSale'){const s=sdSale();
      if(!d.date){toast('Choose the sales date');return}
      if(!Object.keys(s.lines).length&&!Object.keys(s.drinks).length){toast('Enter at least one item sold');return}
      b.disabled=true;
      const payload={outlet:d.outlet,date:d.date,lines:Object.fromEntries(Object.entries(s.lines).map(([k,l])=>[k,{pk:l.pk,pc:l.pc,adj:l.adj}])),drinks:Object.fromEntries(Object.entries(s.drinks).map(([k,x])=>[k,x.q])),exp:s.exp,cash:s.cash,note:s.note,posIds:Array.isArray(d.posIds)?d.posIds:[]};
      if(await sdSubmit('sale',d.eid,payload,b)){try{localStorage.removeItem(sdKey('sale'))}catch(x){}st.sale=null;toast(st.file?'Report ready. Send it on WhatsApp.':'Report sent to the owner');go('s_hist')}}};
  dupC();sum();
}
function vsPurchase(v,head){
  const st=S.st;if(!st.pur){st.pur=sdLoad('pur',null)||{eid:uid('e'),outlet:lockedOutlet()||lsGet('cpfs-outlet',OUTLETS[0]),date:today(),lines:{},sup:{},dr:{},note:''}}
  const d=st.pur;if(!d.dr)d.dr={};if(lockedOutlet())d.outlet=lockedOutlet();const nvv=x=>x==null||x===''||x===0?'':x;
  v.innerHTML=head+`<form id="sForm" autocomplete="off" onsubmit="return false"><h2>Product purchase</h2>
  <div class="card"><div class="fgrid">${outletSel('pOutlet',d.outlet)}<label class="f">Purchase date<input type="date" id="pDate" value="${d.date}"></label></div></div>
  <div class="sec"><h2>CP products</h2><div class="card">${S.data.products.map(p=>{const l=d.lines[p.id]||{};return `<div class="prow"><div class="h"><b>${esc(p.name)}</b><span class="small" id="pl-${p.id}"></span></div>
   <div class="in2"><label class="f">Packets bought<input type="number" inputmode="decimal" min="0" step="any" data-pq="${p.id}" id="pq-${p.id}" value="${nvv(l.q)}"></label><label class="f">Buy rate / packet (৳)<input type="number" inputmode="decimal" min="0" step="any" data-pr="${p.id}" id="prate-${p.id}" value="${nvv(l.rate)}"></label></div></div>`}).join('')}</div></div>
  <div class="sec"><h2>Bags, sauces and supplies</h2><div class="card">${S.data.supplies.map(p=>{const l=d.sup[p.id]||{};return `<div class="prow"><div class="h"><b>${esc(p.name)}</b><span class="small" id="sl-${p.id}"></span></div>
   <div class="in2"><label class="f">Quantity<input type="number" inputmode="decimal" min="0" step="any" data-sq="${p.id}" id="sq-${p.id}" value="${nvv(l.q)}"></label><label class="f">Rate / unit (৳)<input type="number" inputmode="decimal" min="0" step="any" data-sr="${p.id}" id="srate-${p.id}" value="${nvv(l.rate)}"></label></div></div>`}).join('')}</div></div>
  <div class="sec"><h2>Drinks</h2><div class="card">${S.data.drinks.filter(x=>x.active!==false).map(p=>{const l=d.dr[p.id]||{};return `<div class="prow"><div class="h"><b>${esc(p.name)}</b><span class="small" id="dl-${p.id}"></span></div>
   <div class="in2"><label class="f">Units bought<input type="number" inputmode="decimal" min="0" step="any" data-dq="${p.id}" id="dq-${p.id}" value="${nvv(l.q)}"></label><label class="f">Buy rate / unit (৳)<input type="number" inputmode="decimal" min="0" step="any" data-dr="${p.id}" id="drate-${p.id}" value="${nvv(l.rate)}"></label></div></div>`}).join('')}</div></div>
  <div class="sec"><label class="f">Remarks<textarea id="pNote" rows="2">${esc(d.note||'')}</textarea></label></div><div id="failBox"></div></form>
  <div class="sticky-sum"><div class="in"><div class="m">CP products<b id="psC">৳0</b></div><div class="m">Supplies<b id="psS">৳0</b></div><div class="m">Drinks<b id="psD">৳0</b></div><div class="m">Total<b id="psT">৳0</b></div><span class="sp"></span><button class="btn pri" data-act="sdSendPur">Send purchase</button></div></div>`;
  const tot=()=>{let cp=0,sp=0,dd=0;const miss=[];
    for(const p of S.data.products){const l=d.lines[p.id];const q=num(l&&l.q),r=num(l&&l.rate);const e=$('#pl-'+p.id);if(e)e.textContent=q?money(q*r):'';cp+=q*r;if(q&&!r)miss.push(p.name)}
    for(const p of S.data.supplies){const l=d.sup[p.id];const q=num(l&&l.q),r=num(l&&l.rate);const e=$('#sl-'+p.id);if(e)e.textContent=q?money(q*r):'';sp+=q*r;if(q&&!r)miss.push(p.name)}
    for(const p of S.data.drinks){const l=d.dr[p.id];const q=num(l&&l.q),r=num(l&&l.rate);const e=$('#dl-'+p.id);if(e)e.textContent=q?money(q*r):'';dd+=q*r;if(q&&!r)miss.push(p.name)}
    $('#psC').textContent=money(cp);$('#psS').textContent=money(sp);$('#psD').textContent=money(dd);$('#psT').textContent=money(cp+sp+dd);return miss};
  $('#sForm').oninput=e=>{const t=e.target;
    if(t.dataset.pr)(d.lines[t.dataset.pr]=d.lines[t.dataset.pr]||{}).rate=t.value;else if(t.dataset.pq)(d.lines[t.dataset.pq]=d.lines[t.dataset.pq]||{}).q=t.value;
    else if(t.dataset.sr)(d.sup[t.dataset.sr]=d.sup[t.dataset.sr]||{}).rate=t.value;else if(t.dataset.sq)(d.sup[t.dataset.sq]=d.sup[t.dataset.sq]||{}).q=t.value;
    else if(t.dataset.dr)(d.dr[t.dataset.dr]=d.dr[t.dataset.dr]||{}).rate=t.value;else if(t.dataset.dq)(d.dr[t.dataset.dq]=d.dr[t.dataset.dq]||{}).q=t.value;
    else if(t.id==='pOutlet'){d.outlet=t.value;lsSet('cpfs-outlet',t.value)}else if(t.id==='pDate')d.date=t.value;else if(t.id==='pNote')d.note=t.value;
    sdSave('pur',d);tot()};
  v.onclick=async e=>{const b=e.target.closest('[data-act]');if(!b)return;
    if(b.dataset.act==='copyCode'){try{await navigator.clipboard.writeText($('#codeBox').value);toast('Copied')}catch(err){$('#codeBox').select();toast('Press Copy on your keyboard')}}
    if(b.dataset.act==='sdSendPur'){const miss=tot();
      const lines={},sup={},dr={};for(const p of S.data.products){const l=d.lines[p.id];if(l&&num(l.q))lines[p.id]={q:num(l.q),rate:num(l.rate)}}for(const p of S.data.supplies){const l=d.sup[p.id];if(l&&num(l.q))sup[p.id]={q:num(l.q),rate:num(l.rate)}}for(const p of S.data.drinks){const l=d.dr[p.id];if(l&&num(l.q))dr[p.id]={q:num(l.q),rate:num(l.rate)}}
      if(!d.date){toast('Choose the purchase date');return}
      if(!Object.keys(lines).length&&!Object.keys(sup).length&&!Object.keys(dr).length){toast('Enter at least one item bought');return}
      if(miss.length){toast('Enter the rate for '+miss[0]);return}
      b.disabled=true;const payload={outlet:d.outlet,date:d.date,lines,sup,dr,note:d.note||''};
      if(await sdSubmit('purchase',d.eid,payload,b)){try{localStorage.removeItem(sdKey('pur'))}catch(x){}st.pur=null;toast(st.file?'Purchase ready. Send it on WhatsApp.':'Purchase sent to the owner');go('s_hist')}}};
  tot();
}
function sbStaffStockMap(outlet){
  // Prefer exact server-computed stock from public.get_staff_stock(p_outlet)
  const target=outlet||defaultOutlet();
  const srv=S.st&&S.st.serverStock&&S.st.serverStock[target];
  if(srv&&srv.map&&Object.keys(srv.map).length)return srv.map;
  // Offline fallback: latest physical count minus ALL non-void POS orders & non-POS manual sales
  const out={};
  const counts=(S.data.counts||[]).filter(c=>c&&(c.outlet==='all'||!target||c.outlet===target)).sort((a,b)=>String(a.date||'').localeCompare(String(b.date||'')));
  const countDates={};
  for(const c of counts){out[c.pid]=num(c.actual);countDates[c.pid]=c.date||''}
  const countedPosIds=new Set();
  const allPos=(S.data.pos||[]).filter(o=>o&&o.status!=='void'&&(!target||(o.outlet||OUTLETS[0])===target));
  for(const o of allPos){
    countedPosIds.add(o.id);
    for(const[id,l]of Object.entries(o.lines||{})){
      if(!(id in out)||((o.date||'')<=countDates[id]&&countDates[id]))continue;
      const p=prod(id);if(p)out[id]-=num(l.pk)*safePpk(l.ppk||p.ppk)+num(l.pc);
    }
    for(const[id,d]of Object.entries(o.drinks||{})){
      if(!(id in out)||((o.date||'')<=countDates[id]&&countDates[id]))continue;
      out[id]-=num(d.q);
    }
  }
  const subs=(S.st&&S.st.items)||[];
  for(const it of subs){
    if(it.type!=='sale'||it.status==='rejected')continue;
    const P=it.payload||{};
    if(target&&(P.outlet||OUTLETS[0])!==target)continue;
    const linkedPos=Array.isArray(P.posIds)?P.posIds:[];
    if(linkedPos.length&&linkedPos.some(pid=>countedPosIds.has(pid)))continue;
    const dt=P.date||'';
    for(const[id,l]of Object.entries(P.lines||{})){
      if(!(id in out)||(dt<=countDates[id]&&countDates[id]))continue;
      const p=prod(id);if(p)out[id]-=num(l.pk)*safePpk(p.ppk)+num(l.pc);
    }
    for(const[id,q]of Object.entries(P.drinks||{})){
      if(!(id in out)||(dt<=countDates[id]&&countDates[id]))continue;
      out[id]-=num(q);
    }
  }
  return out;
}
function vsStock(v,head){
  const byId=(a,b)=>String(a.id||'').localeCompare(String(b.id||''));
  const outlets=allowedOutletList();
  const selOut=(S.st.stockOutlet&&outlets.includes(S.st.stockOutlet))?S.st.stockOutlet:defaultOutlet();
  const s=S.st.sb&&!(S.st.stock&&S.st.stock.s)?sbStaffStockMap(selOut):curStock();
  const srv=S.st.serverStock&&S.st.serverStock[selOut];
  const hasAny=Object.keys(s).length>0;
  const pList=[...S.data.products].filter(p=>p.active!==false).sort(byId);
  const dList=[...S.data.drinks].filter(x=>x.active!==false).sort(byId);
  v.innerHTML=head+`<div class="row" style="margin-bottom:8px"><h2>Stock remaining${S.st.sb&&outlets.length===1?` · ${esc(selOut)}`:''}</h2><span class="sp"></span>${S.st.sb&&outlets.length>1?`<select id="sStockOut" style="width:auto;min-height:36px;padding:5px 10px">${outlets.map(o=>`<option ${selOut===o?'selected':''}>${esc(o)}</option>`).join('')}</select>`:''}</div><div class="card scroll"><table><thead><tr><th>Product</th><th>Remaining</th><th>Status</th></tr></thead><tbody>${pList.map(p=>{const x=s[p.id];if(x==null)return `<tr><td>${esc(p.name)}</td><td>–</td><td></td></tr>`;const st=x<=0?'out':x<=(p.minPk||0)*p.ppk?'low':'ok';return `<tr><td>${esc(p.name)}</td><td><b>${packs(x,p.ppk)}</b></td><td><span class="tag ${st}">${st==='out'?(x<0?'Check count':'Out'):st==='low'?'Low':'OK'}</span></td></tr>`}).join('')}</tbody></table></div>
  <h2 style="margin-top:14px">Drinks</h2><div class="card scroll"><table><thead><tr><th>Drink</th><th>Remaining</th><th>Status</th></tr></thead><tbody>${dList.map(p=>{const x=s[p.id];if(x==null)return `<tr><td>${esc(p.name)}</td><td>–</td><td></td></tr>`;const min=num(p.minQty||0);const st=x<=0?'out':(min>0&&x<=min?'low':'ok');return `<tr><td>${esc(p.name)}</td><td><b>${Math.round(x*100)/100}</b></td><td><span class="tag ${st}">${st==='out'?(x<0?'Check count':'Out'):st==='low'?'Low':'OK'}</span></td></tr>`}).join('')}</tbody></table></div>
  <div class="note">${S.st.sb?(srv?'Synced live from server (exact match with Admin Stock, zero buy/profit data shared).'+(srv.at?' Updated '+fmtAt(srv.at)+'.':''):(hasAny?'Offline estimate from physical count minus POS orders. Reconnect to sync exact server stock.':'No stock data loaded yet. Tap Refresh or check internet.')):(S.st.stock?'Updated '+fmtAt(S.st.stock.at)+'. ':'')+(S.st.file?'Ask the owner for a new file to refresh these numbers.':'')}</div>`;
  const sel=$('#sStockOut');
  if(sel)sel.onchange=async()=>{S.st.stockOutlet=sel.value;await sbLoadStaffStock(sel.value);render()};
}
function vsHome(v,head){
  const st=S.st,X=st.stats,stock=st.sb&&!(st.stock&&st.stock.s)?sbStaffStockMap(defaultOutlet()):curStock(),ts=today();
  const mine=st.items.filter(i=>i.type==='sale'&&(i.payload||{}).date===ts&&i.status!=='rejected').length;
  const low=S.data.products.filter(p=>p.id in stock&&stock[p.id]<=(p.minPk||0)*p.ppk).map(p=>`<span class="tag ${stock[p.id]<=0?'out':'low'}">${esc(p.name)} ${stock[p.id]<=0?'out':'low'}</span>`).join(' ');
  if(st.sb){
    const allowed=allowedOutletList();
    const todayPos=(S.data.pos||[]).filter(o=>o&&o.date===ts&&o.status!=='void'&&allowed.includes(o.outlet||OUTLETS[0]));
    const openPos=todayPos.filter(o=>!o.settledSaleId);
    const posAmt=todayPos.reduce((a,o)=>a+calcPosOrder(o,S.data.products,S.data.drinks).total,0);
    const posCash=todayPos.filter(o=>(o.payMethod||'cash')==='cash').reduce((a,o)=>a+calcPosOrder(o,S.data.products,S.data.drinks).total,0);
    const canPos=canAccessSection(S.sbProfile,'pos');
    const canSale=canAccessSection(S.sbProfile,'sales');
    v.innerHTML=head+`<h2>Today · ${dlong(ts)}</h2>
    <div class="grid kpis">
      ${kpi('POS Sales Today',money(posAmt),`${todayPos.length} order(s) across allowed outlets`)}
      ${kpi('Cash / Digital',money(posCash),`Digital/Due ${money(posAmt-posCash)}`)}
      ${kpi('Open POS Orders',openPos.length,openPos.length?'Ready for Day-End Report':'All posted / none open')}
      ${kpi('Reports Sent Today',mine,'In History & Owner inbox')}
    </div>
    <div class="card sec">
      <h3>Quick actions</h3>
      <div class="row" style="margin-top:8px">
        ${canPos?'<button type="button" class="btn pri" data-act="shGoPos">Open POS Counter</button>':''}
        ${canSale&&openPos.length?'<button type="button" class="btn" data-act="shDayEnd">Load POS → Day-End Report</button>':(canSale?'<button type="button" class="btn" data-act="shGoSales">Daily Sales Report</button>':'')}
        ${canAccessSection(S.sbProfile,'purchase')?'<button type="button" class="btn" data-act="shGoPur">Purchase Entry</button>':''}
      </div>
    </div>
    <div class="card sec"><h2>Stock to watch</h2>${low||'<div class="muted">Nothing low right now.</div>'}</div>`;
    v.onclick=e=>{
      const b=e.target.closest('[data-act]');if(!b)return;
      if(b.dataset.act==='shGoPos')go('pos');
      if(b.dataset.act==='shGoSales')go('s_sales');
      if(b.dataset.act==='shGoPur')go('s_purchase');
      if(b.dataset.act==='shDayEnd')loadPosIntoStaffSales(ts,defaultOutlet());
    };
    return;
  }
  const dm=X?Object.fromEntries(X.daily):{};
  const yd=dm[dAgo(1)]||0;let l7=0,n30=0,t30=0;for(let i=1;i<=7;i++)l7+=dm[dAgo(i)]||0;for(const[,a]of(X?X.daily:[])){t30+=a;n30++}
  const bars=[...Array(14)].map((_,i)=>{const d=dAgo(13-i);return[d,dm[d]||0]}),mx=Math.max(1,...bars.map(b=>b[1]));
  v.innerHTML=head+`<h2>Today</h2>
  <div class="grid two"><div class="card kpi"><div class="l">Yesterday's sales</div><div class="v">${X?money(yd):'–'}</div></div><div class="card kpi"><div class="l">Last 7 days</div><div class="v">${X?money(l7):'–'}</div><div class="s">${n30?'avg '+money(t30/n30)+'/day':''}</div></div></div>
  <div class="card sec"><h2>Daily sales, last 14 days</h2>${X?`<div style="display:flex;align-items:flex-end;gap:4px;height:96px">${bars.map(([d,a])=>`<div title="${dlong(d)} ${money(a)}" style="flex:1;min-width:0;height:${Math.max(2,Math.round(a/mx*92))}px;background:var(--accent);border-radius:3px 3px 0 0;opacity:${a?1:.25}"></div>`).join('')}</div><div class="small muted" style="display:flex;justify-content:space-between;margin-top:4px"><span>${dlong(bars[0][0])}</span><span>${dlong(bars[13][0])}</span></div>`:'<div class="empty">No data yet.</div>'}</div>
  <div class="card sec"><h2>Best sellers, last 30 days</h2>${X&&X.top.length?X.top.slice(0,5).map(([n,q])=>`<div class="orow"><span>${esc(n)}</span><b>${q} pcs</b></div>`).join(''):'<div class="empty">No data yet.</div>'}</div>
  <div class="card sec"><h2>Stock to watch</h2>${low||'<div class="muted">Nothing low right now.</div>'}</div>
  <div class="card sec"><div class="orow"><span>Sales reports you made today</span><b>${mine}</b></div>${X?`<div class="small muted">Data as of ${fmtAt(X.at)}</div>`:''}</div>
  ${st.file?`<div class="card sec"><h2>Update from owner</h2><p class="muted" style="margin:0 0 8px">When the owner sends a message that starts with CPFS-UPDATE, paste it here to refresh stock, prices and your entry status.</p><textarea id="updBox" rows="3" placeholder="Paste the owner's update message"></textarea><div class="row" style="margin-top:8px"><button class="btn pri" data-act="applyUpd">Apply update</button></div></div>`:''}`;
  v.onclick=e=>{if(!e.target.closest('[data-act="applyUpd"]'))return;const m=($('#updBox').value||'').match(/CPFS-UPDATE:([A-Za-z0-9+\/=]+)/);if(!m){toast('No update found in that text');return}
    let o;try{o=JSON.parse(fromB64(m[1]))}catch(err){toast('That update is not valid');return}
    if(!o||o.v!==1||!o.main){toast('That update is not valid');return}
    if(st.updAt&&o.at<=st.updAt){toast('You already have this update');return}
    applyOwnerUpdate(o,true);toast('Updated');render()};
}
function vsHist(v,head){
  const a=[...S.st.items].sort((x,y)=>(y.at||0)-(x.at||0)).slice(0,60);
  const amt=it=>{try{const P=it.payload||{};if(it.type==='sale')return money(calcSale(draftToSale({id:'x',outlet:P.outlet,date:P.date,staff:'x',lines:Object.fromEntries(Object.entries(P.lines||{}).map(([k,l])=>[k,{pk:l.pk,pc:l.pc,adj:l.adj}])),drinks:Object.fromEntries(Object.entries(P.drinks||{}).map(([k,q])=>[k,{q}])),exp:P.exp||{},cash:P.cash||{},note:''})).sales);let t=0;for(const l of Object.values(P.lines||{}))t+=num(l.q)*num(l.rate);for(const l of Object.values(P.sup||{}))t+=num(l.q)*num(l.rate);for(const l of Object.values(P.dr||{}))t+=num(l.q)*num(l.rate);return money(t)}catch(e){return ''}};
  const X=S.st.stats,sc=S.st.showCode&&S.st.items.find(x=>x.id===S.st.showCode);
  v.innerHTML=head+(sc?codeCard(sc,'Send to the owner','Your entry is ready. Send it to the owner on WhatsApp now. It is only added to the reports after the owner receives it.'):'')+`<h2>My sent entries</h2><div class="card">${a.length?a.map(it=>`<div class="srow"><div class="row" style="gap:8px"><b>${it.type==='sale'?'Sales':'Purchase'} · ${esc((it.payload||{}).outlet||'')}</b><span class="sp"></span><span class="tag ${it.status==='imported'?'ok':it.status==='rejected'?'out':'low'}">${it.status==='imported'?'Added':it.status==='rejected'?'Rejected':S.st.file?'Code ready':'Sent'}</span></div><div class="small muted">${dlong((it.payload||{}).date||today())} · ${amt(it)}</div>${S.st.file?`<button class="btn sm" data-act="resend" data-id="${it.id}" style="margin-top:6px">Send again</button>`:''}</div>`).join(''):'<div class="empty">You have not sent anything yet.</div>'}</div>
  <div class="note">Sent entries cannot be changed here. If something is wrong, tell the owner.</div>
  <h2 style="margin-top:18px">Recent reports (read only)</h2><div class="card">${X&&X.rep.length?X.rep.slice(0,40).map(r=>r.t==='s'?`<details class="srow"><summary><b>${dlong(r.d)}</b> · ${esc(r.o)} · Sales ${money(r.a)}</summary><div class="small muted" style="margin-top:6px">CP sell ${money(r.cp)} · Drinks ${money(r.dr)} · Daily costs ${money(r.x)}</div>${r.i.map(([n,q])=>`<div class="small">${esc(n)}: ${q}</div>`).join('')}</details>`:`<div class="srow"><b>${dlong(r.d)}</b> · ${esc(r.o)} · Purchase ${money(r.a)}</div>`).join(''):'<div class="empty">No reports to show yet.</div>'}</div>`;
  v.onclick=async e=>{const b=e.target.closest('[data-act]');if(!b)return;if(b.dataset.act==='copyCode'){try{await navigator.clipboard.writeText($('#codeBox').value);toast('Copied')}catch(err){$('#codeBox').select();toast('Press Copy on your keyboard')}}if(b.dataset.act==='resend'){S.st.showCode=b.dataset.id;render();window.scrollTo(0,0)}};
}

function ownerHtml(O){
  const m=money,neg=x=>x<0?'bad':'';
  const feeTxt=f=>f?'−'+m(f):'–';
  return `<div class="grid two sec">
   <div class="card kpi"><div class="l">Received by owner</div><div class="v good">${m(O.received)}</div><div class="s">Cash and bank deposit ${m(O.handed)} · bank and platform payments ${m(O.electronic)}</div></div>
   <div class="card kpi"><div class="l">Still due to owner</div><div class="v ${neg(O.totalDue)}">${m(O.totalDue)}</div><div class="s">Cash with shop ${m(O.cashLeft)} · waiting to be paid ${m(O.waiting)}</div></div>
  </div>
  <div class="card sec"><h2>1. Received by owner</h2><div class="small muted" style="margin-bottom:6px">Money that has already reached the owner, after charges.</div><div class="scroll"><table class="own"><thead><tr><th>Source</th><th>Amount</th><th>Charge</th><th>Received</th></tr></thead><tbody>
    <tr><td>Cash handed to owner</td><td>${m(O.wdCash)}</td><td>–</td><td>${m(O.wdCash)}</td></tr>
    <tr><td>Bank deposit to owner</td><td>${m(O.wdBank)}</td><td>–</td><td>${m(O.wdBank)}</td></tr>
    ${O.recvRows.map(r=>`<tr><td>${esc(r.label)}</td><td>${m(r.amt)}</td><td>${feeTxt(r.fee)}</td><td>${m(r.amt-r.fee)}</td></tr>`).join('')}
    <tr class="tot"><td>Total received by owner</td><td></td><td></td><td>${m(O.received)}</td></tr></tbody></table></div>
    <div class="note">bKash, BRAC QR and POS reach the bank the same day. Foodpanda and Foodi pay about 7 days later, so only the amount they have already paid out is counted here.</div></div>
  <div class="card sec"><h2>2. Due to be received by owner</h2><div class="small muted" style="margin-bottom:6px">Money still with the shop or still to arrive.</div><div class="scroll"><table class="own"><thead><tr><th>Item</th><th>Amount</th><th>Charge</th><th>Due</th></tr></thead><tbody>
    <tr class="sech"><td colspan="4">Cash with the shop</td></tr>
    ${O.cashRows.map(r=>`<tr class="item"><td>${esc(r[0])}</td><td></td><td></td><td class="${neg(r[1])}">${m(r[1])}</td></tr>`).join('')}
    <tr class="item"><td>Less: cash and deposit already given</td><td></td><td></td><td>−${m(O.handed)}</td></tr>
    <tr class="tot"><td>Cash still with shop</td><td></td><td></td><td class="${neg(O.cashLeft)}">${m(O.cashLeft)}</td></tr>
    <tr class="sech"><td colspan="4">Waiting to be paid or collected</td></tr>
    ${O.waitRows.map(r=>`<tr class="item"><td>${esc(r.label)}</td><td>${m(r.amt)}</td><td>${feeTxt(r.fee)}</td><td>${m(r.amt-r.fee)}</td></tr>`).join('')}
    <tr class="tot"><td>Total waiting</td><td></td><td></td><td>${m(O.waiting)}</td></tr>
    <tr class="tot"><td>Total due to owner</td><td></td><td></td><td class="${neg(O.totalDue)}">${m(O.totalDue)}</td></tr></tbody></table></div>
    <div class="note">Charges come from the fee % in Setup. Cash given to the owner must be entered as Owner withdrawal (cash) or Owner bank deposit in the daily report, otherwise it still shows as due. Opening cash sums the first report of each outlet in the selected period. A negative waiting amount means collections exceeded new dues booked in this period — select "All data" for true running balances.</div></div>`;
}
function countSessions(){
  const m={};for(const c of S.data.counts){const k=c.sid||('d'+c.date+'_'+(c.outlet||'all'));(m[k]=m[k]||{key:k,sid:c.sid||null,date:c.date,outlet:c.outlet||'all',items:[]}).items.push(c)}
  return Object.values(m).sort((a,b)=>b.date.localeCompare(a.date));
}
function editCount(key){
  const ss=countSessions().find(x=>x.key===key);if(!ss)return;
  const vals={};const idMap={};for(const c of ss.items){idMap[c.pid]=c.id;const p=prod(c.pid);if(!p){if(drk(c.pid))vals[c.pid]={pk:String(num(c.actual))};continue}const ppk=safePpk(p.ppk),a=num(c.actual),pk=Math.floor(a/ppk+1e-9);vals[c.pid]={pk:String(pk),pc:String(Math.round((a-pk*ppk)*100)/100)}}
  S.count={date:ss.date,outlet:ss.outlet||'all',vals,idMap,sid:ss.sid||uid('k'),ids:ss.items.map(c=>c.id),edit:true};
  go('stock');
}
async function deleteCount(key){
  const ss=countSessions().find(x=>x.key===key);
  try{for(const c of(ss?ss.items:[]))await Store.remove('counts',c.id);toast('Stock count deleted');if(S.mode==='local')render()}catch(err){toast('Could not delete')}
}
function armDelete(b,fn){
  if(b.dataset.arm!=='1'){
    b.dataset.arm='1';
    b.dataset.origLabel=b.textContent;
    b.textContent='Confirm?';
    setTimeout(()=>{if(b.isConnected&&b.dataset.arm==='1'){b.dataset.arm='';b.textContent=b.dataset.origLabel||'Delete'}},5000);
    return;
  }
  b.dataset.arm='';
  Promise.resolve().then(fn).catch(err=>{
    if(b.isConnected){b.disabled=false;b.textContent=b.dataset.origLabel||'Delete'}
    toast((err&&err.message)||'Action failed');
  });
}
function countsTable(){
  const ss=countSessions().filter(x=>S.outlet==='all'||x.outlet==='all'||x.outlet===S.outlet);
  return ss.length?`<table><thead><tr><th>Date</th><th>Outlet</th><th>Items counted</th><th>Net correction</th><th></th></tr></thead><tbody>${ss.map(x=>`<tr><td>${dlong(x.date)}</td><td>${x.outlet==='all'?'All outlets':esc(x.outlet)}</td><td>${x.items.length}</td><td>${Math.round(x.items.reduce((a,c)=>a+c.delta,0))} pc</td><td><button class="btn sm" data-act="editC" data-id="${x.key}">Edit</button> <button class="btn sm danger" data-act="delC" data-id="${x.key}">Delete</button></td></tr>`).join('')}</tbody></table>`:'<div class="empty">No stock counts yet. Press Count stock after you count the shelf.</div>';
}

function vDash(v){
  const R=rangeDates();
  const effSales=effectiveSales();
  const openPosAll=getOpenPosOrders(S.data.pos||[],S.data.sales||[],null,S.outlet);
  const posConflicts=findPosConflicts(S.data.sales||[],S.data.pos||[]).filter(c=>S.outlet==='all'||c.outlet===S.outlet);
  const sales=effSales.filter(s=>inRange(s.date,R)&&byOutlet(s)),purs=S.data.purchases.filter(u=>inRange(u.date,R)&&byOutlet(u));
  let html=seedBanner()+heroHtml()+rangeBar();
  if(posConflicts.length){
    html+=`<div class="draft-bar" style="border-color:var(--bad);background:var(--bad-soft)"><span><b>Action needed:</b> ${posConflicts.length} day(s) have both a manual Sales Report and open POS orders.</span><span class="sp"></span><button type="button" class="btn sm pri" data-act="goPosOrders">Open POS</button></div>`;
  }else if(openPosAll.length){
    html+=`<div class="draft-bar" style="background:var(--accent-soft);border-color:var(--accent)"><span><b>Live POS:</b> ${openPosAll.length} open POS order(s) are included in today's dashboard &amp; stock automatically (no double-counting).</span><span class="sp"></span><button type="button" class="btn sm pri" data-act="goPosOrders">Manage POS</button></div>`;
  }
  if(!sales.length&&!purs.length){v.innerHTML=html+'<div class="card empty">No sales in this period yet. Add one in <b>POS</b> or <b>Sales</b>.</div>';bindDash();return}
  const M=costModel(sales,purs),nd=M.days.length,ch=channelStats(sales);
  const toCollect=ch.filter(o=>o.ch.kind!=='transfer').reduce((a,o)=>a+o.due-o.col,0);
  const F=getFees(),feeSet=CHANNELS.some(c=>num(F[c.k])>0);
  html+=`<div class="grid kpis">
   ${kpi('Sales',money(M.sales),`${nd} days · avg ${money(M.sales/(nd||1))}/day`)}
   ${kpi('Total cost',money(M.total),`${pct(M.sales?M.total/M.sales:0)} of sales`)}
   ${kpi('Net profit after all costs',`<span class="${M.net<0?'bad':'good'}">${money(M.net)}</span>`,`${pct(M.sales?M.net/M.sales:0)} of sales`)}
   ${kpi('Gross profit',money(M.gross),`${pct(M.sales?M.gross/M.sales:0)} margin`)}
   ${kpi('Running and staff costs',money(M.opex),`${pct(M.sales?M.opex/M.sales:0)} of sales`)}
   ${kpi('Transaction fees',money(M.fees),feeSet?`${pct(M.sales?M.fees/M.sales:0)} of sales`:'Fee % not set yet')}
   ${kpi('Bags, sauces, supplies',money(M.sup),'Bought in this period')}
   ${kpi('Still to collect',money(toCollect),'Platform and customer dues')}
  </div>
  <div class="note">Total cost = food and drinks cost + running and staff costs + transaction fees + bags, sauces and supplies bought. Net profit = sales − total cost.${feeSet?'':' <a href="#setup" style="color:var(--accent)">Set your fee % in Setup</a> so fees are included.'}</div>
  <div class="chips sec" role="group" aria-label="Dashboard view">${[['over','Overview'],['cost','Cost analysis'],['chan','Money channels'],['own','Owner money']].map(([k,l])=>`<button class="chip" data-dv="${k}" aria-pressed="${S.dview===k}">${l}</button>`).join('')}</div>`;
  const st=stockOf(null,null,S.outlet);const dst=stockOfDrinks(null,null,S.outlet);
  const alerts=[...Object.values(st).filter(o=>o.p.active!==false&&o.status!=='ok').map(o=>({name:o.p.name,status:o.status,txt:packs(o.stock,o.p.ppk)})),
    ...Object.values(dst).filter(o=>o.d.active!==false&&o.status!=='ok').map(o=>({name:o.d.name,status:o.status,txt:Math.round(o.stock*100)/100+' unit'}))];
  if(S.dview==='over'){
  html+=`<div class="grid two sec">
   <div class="card" style="grid-column:1/-1"><div class="row"><h2>Sales and profit trend</h2><span class="sp"></span>
     <div class="chips">${[['day','Daily'],['week','Weekly'],['month','Monthly']].map(([k,l])=>`<button class="chip" data-grain="${k}" aria-pressed="${S.grain===k}">${l}</button>`).join('')}</div></div>
     <div class="chartbox" id="trend"></div>
     <div class="legend"><span><i style="background:var(--s-sales)"></i>Sales</span><span><i style="background:var(--s-gross)"></i>Gross profit</span><span><i style="background:var(--s-net)"></i>Net profit after all costs</span></div>
     <div class="note">Supplies bought are spread across the days in proportion to sales.</div></div>
   <div class="card"><div class="row"><h2>Best sellers</h2><span class="sp"></span><div class="chips">${[['sales','By sales'],['profit','By profit'],['qty','By qty']].map(([k,l])=>`<button class="chip" data-metric="${k}" aria-pressed="${S.metric===k}">${l}</button>`).join('')}</div></div>
     <div class="chips" style="margin:8px 0">${[['all','All'],['cp','CP food'],['drink','Drinks']].map(([k,l])=>`<button class="chip" data-cat="${k}" aria-pressed="${S.cat===k}">${l}</button>`).join('')}</div>
     <div class="bars" id="best"></div></div>
   <div class="card"><h2>Average sales by weekday</h2><div class="cols" id="wk"></div><div class="note">Average of the days with a report, Saturday to Friday.</div></div>
   <div class="card"><h2>Sales mix</h2><div class="bars" id="mix"></div>
     <h2 style="margin-top:16px">Stock alerts${S.outlet!=='all'?' ('+esc(S.outlet)+')':''}</h2>${alerts.length?`<div class="bars" style="gap:4px">${alerts.slice(0,8).map(o=>`<div class="row small"><b>${esc(o.name)}</b><span class="sp"></span><span class="tag ${o.status}">${o.status==='out'?'Out':'Low'}</span> ${o.txt}</div>`).join('')}</div><div class="note"><a href="#stock" style="color:var(--accent)">See all stock</a></div>`:'<div class="muted small">All products and drinks above their reorder level.</div>'}</div>
   <div class="card" style="grid-column:1/-1"><h2>Product performance</h2><div class="scroll" id="ptab"></div></div>
  </div>`;
  }else if(S.dview==='cost'){
    const secs=costSections(M);const T=M.total||1;
    html+=`<div class="grid two sec"><div class="card" style="grid-column:1/-1"><h2>Where each ৳100 of sales goes</h2>
      <div class="row" style="margin:6px 0 10px"><span class="muted">Cost</span><b>${money(M.sales?M.total/M.sales*100:0)}</b><span class="muted">·</span><span class="muted">Profit</span><b class="${M.net<0?'bad':'good'}">${money(M.sales?M.net/M.sales*100:0)}</b></div>
      <div class="seg" role="img" aria-label="Share of total cost by section">${secs.filter(x=>x.total>0).map(x=>`<i style="width:${x.total/T*100}%;background:var(${x.c})" title="${esc(x.name)} ${pct(x.total/T)}"></i>`).join('')}</div>
      <div class="legend">${secs.map(x=>`<span><i style="background:var(${x.c})"></i>${esc(x.name)} ${pct(x.total/T)}</span>`).join('')}</div></div>
     <div class="card" style="grid-column:1/-1"><h2>All costs in detail</h2><div class="scroll"><table><thead><tr><th>Cost</th><th>Amount</th><th>% of total cost</th><th>% of sales</th></tr></thead><tbody>
     ${secs.map(x=>`<tr class="sech"><td><i class="sw" style="background:var(${x.c})"></i>${esc(x.name)}</td><td>${money(x.total)}</td><td>${pct(x.total/T)}</td><td>${pct(M.sales?x.total/M.sales:0)}</td></tr>`+x.items.filter(i=>i[1]>0).sort((a,b)=>b[1]-a[1]).map(i=>`<tr class="item"><td>${esc(i[0])}</td><td>${money(i[1])}</td><td>${pct(i[1]/T)}</td><td>${pct(M.sales?i[1]/M.sales:0)}</td></tr>`).join('')).join('')}
     <tr class="tot"><td>Total cost</td><td>${money(M.total)}</td><td>100.0%</td><td>${pct(M.sales?M.total/M.sales:0)}</td></tr>
     <tr class="tot"><td>Net profit after all costs</td><td class="${M.net<0?'bad':'good'}">${money(M.net)}</td><td></td><td>${pct(M.sales?M.net/M.sales:0)}</td></tr></tbody></table></div>
     <div class="note">Transaction fees use the % you set in Setup. Supplies are counted when bought. Running costs come from your daily cost entries.</div></div></div>`;
  }else if(S.dview==='own'){
    html+=ownerHtml(ownerModel(sales));
  }else{
    const rows=ch;const mx=Math.max(...rows.map(o=>Math.max(o.due,o.col,o.amt)),1);
    html+=`<div class="grid two sec"><div class="card" style="grid-column:1/-1"><h2>Money channels</h2><div class="scroll"><table><thead><tr><th>Channel</th><th>Due / sent</th><th>Received</th><th>Still to collect</th><th>Fee %</th><th>Fee</th><th>Net received</th></tr></thead><tbody>
     ${rows.map(o=>{const t=o.ch.kind==='transfer',a=t?o.amt:o.due,r=t?o.amt:o.col,pc=num(F[o.ch.k]);
       return `<tr><td>${esc(o.ch.name)}</td><td>${money(a)}</td><td>${money(r)}</td><td class="${!t&&a-r>0?'bad':''}">${t?'–':money(a-r)}</td><td>${pc?pc+'%':'–'}</td><td>${money(o.fee)}</td><td>${money(r-o.fee)}</td></tr>`}).join('')}
     <tr class="tot"><td>Total</td><td>${money(rows.reduce((x,o)=>x+(o.ch.kind==='transfer'?o.amt:o.due),0))}</td><td>${money(rows.reduce((x,o)=>x+(o.ch.kind==='transfer'?o.amt:o.col),0))}</td><td>${money(toCollect)}</td><td></td><td>${money(M.fees)}</td><td></td></tr></tbody></table></div>
     <div class="note">Platforms and customer dues: "Due" is what was booked in the period and "Received" is what was collected. For bKash, BRAC QR, POS and other transfers, "sent" is the amount moved to the bank. Dues are carried across periods, so use "All data" for the true balance.</div></div>
     <div class="card" style="grid-column:1/-1"><h2>Due compared with received</h2><div class="bars" style="gap:12px">
     ${rows.map(o=>{const t=o.ch.kind==='transfer',a=t?o.amt:o.due,r=t?o.amt:o.col;return `<div><div class="small" style="margin-bottom:3px">${esc(o.ch.name)}</div>
       <div class="bar"><span class="n small muted">${t?'Sent':'Due'}</span><span class="t"><i style="width:${a/mx*100}%;background:var(--s-gross)"></i></span><b>${short(a)}</b></div>
       <div class="bar"><span class="n small muted">Received</span><span class="t"><i style="width:${r/mx*100}%;background:var(--s-net)"></i></span><b>${short(r)}</b></div></div>`}).join('')}</div></div></div>`;
  }
  v.innerHTML=html;bindDash();
  if(S.dview!=='over')return;
  const g=S.grain,bk={};for(const d of M.days){const b=bucket(d,g);(bk[b]=bk[b]||{sales:0,gross:0,net:0});for(const k of['sales','gross','net'])bk[b][k]+=M.byDay[d][k]}
  const keys=Object.keys(bk).sort();
  drawTrend($('#trend'),keys.map(k=>bucketLabel(k,g)),[['Sales','--s-sales',keys.map(k=>bk[k].sales)],['Gross profit','--s-gross',keys.map(k=>bk[k].gross)],['Net profit after all costs','--s-net',keys.map(k=>bk[k].net)]]);
  const PR=productStats(sales);
  const list=Object.values(PR).filter(o=>S.cat==='all'||o.cat===S.cat);
  const mk=S.metric==='qty'?'qty':S.metric==='profit'?'profit':'sales';
  const sorted=[...list].sort((a,b)=>b[mk]-a[mk]);const mx=Math.max(...sorted.map(o=>o[mk]),1);
  $('#best').innerHTML=sorted.slice(0,10).map(o=>`<div class="bar"><span class="n" title="${esc(o.name)}">${esc(o.name)}</span><span class="t"><i style="width:${Math.max(o[mk]/mx*100,1)}%"></i></span><b>${mk==='qty'?Math.round(o.qty)+' pcs':short(o[mk])}</b></div>`).join('')||'<div class="muted">No sales.</div>';
  const wd=[0,0,0,0,0,0,0],wn=[0,0,0,0,0,0,0];for(const d of M.days){const k=(pd(d).getDay()+1)%7;wd[k]+=M.byDay[d].sales;wn[k]++}
  const wa=wd.map((x,i)=>wn[i]?x/wn[i]:0),wm=Math.max(...wa,1);
  $('#wk').innerHTML=wa.map((x,i)=>`<div class="col"><b>${x?short(x):'–'}</b><i style="height:${x/wm*100}%"></i>${DAYS[i]}</div>`).join('');
  $('#mix').innerHTML=[['CP food',M.cp],['Drinks',M.dr]].map(([n,x])=>`<div class="bar"><span class="n">${n}</span><span class="t"><i style="width:${M.sales?x/M.sales*100:0}%"></i></span><b>${pct(M.sales?x/M.sales:0)}</b></div>`).join('');
  const rows=[...Object.values(PR)].sort((a,b)=>b.sales-a.sales);
  $('#ptab').innerHTML=`<table><thead><tr><th>Product</th><th>Sold (pcs)</th><th>Sales</th><th>Profit</th><th>Margin</th></tr></thead><tbody>${rows.map(o=>`<tr><td>${esc(o.name)}</td><td>${Math.round(o.qty)}</td><td>${money(o.sales)}</td><td>${money(o.profit)}</td><td>${pct(o.sales?o.profit/o.sales:0)}</td></tr>`).join('')}</tbody></table>`;
}
function bindDash(){
  const v=$('#view');
  v.onclick=e=>{const b=e.target.closest('[data-range],[data-grain],[data-metric],[data-cat],[data-dv],[data-act="goPosOrders"]');if(!b)return;
    if(b.dataset.act==='goPosOrders'){if(S.pos)S.pos.sub='orders';go('pos');return}
    if(b.dataset.range){S.range=b.dataset.range}if(b.dataset.grain)S.grain=b.dataset.grain;if(b.dataset.metric)S.metric=b.dataset.metric;if(b.dataset.cat)S.cat=b.dataset.cat;if(b.dataset.dv)S.dview=b.dataset.dv;render()};
  v.onchange=e=>{if(e.target.id==='oFilter'){S.outlet=e.target.value;try{localStorage.setItem('cpfs-outf',S.outlet)}catch(x){}render()}if(e.target.id==='rFrom'){S.from=e.target.value;render()}if(e.target.id==='rTo'){S.to=e.target.value;render()}};
}
function drawTrend(el,labels,series){
  const W=el.clientWidth||320,H=250,m={l:42,r:14,t:12,b:26};
  const all=series.flatMap(s=>s[2]);const mx=Math.max(...all,1),mn=Math.min(0,...all);
  const st=niceStep((mx-mn)/4),top=Math.ceil(mx/st)*st,bot=Math.floor(mn/st)*st;
  const n=labels.length,iw=W-m.l-m.r;
  const x=i=>m.l+(n<2?iw/2:i*iw/(n-1)),y=v=>m.t+(top-v)/(top-bot||1)*(H-m.t-m.b);
  let g='';for(let t=bot;t<=top+1e-9;t+=st){g+=`<line x1="${m.l}" x2="${W-m.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)" stroke-width="1"/><text x="${m.l-6}" y="${y(t)+4}" text-anchor="end" font-size="11" fill="var(--muted)">${short(t)}</text>`}
  const every=Math.ceil(n/Math.max(2,Math.floor(iw/62)));
  for(let i=0;i<n;i+=every)g+=`<text x="${x(i)}" y="${H-8}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(labels[i])}</text>`;
  let paths='';
  series.forEach(([nm,col,vals],si)=>{
    const d=vals.map((q,i)=>(i?'L':'M')+x(i).toFixed(1)+' '+y(q).toFixed(1)).join('');
    if(si===0&&n>1)paths+=`<path d="${d}L${x(n-1)} ${y(0)}L${x(0)} ${y(0)}Z" fill="var(${col})" opacity=".10"/>`;
    paths+=`<path d="${d}" fill="none" stroke="var(${col})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    if(n<=31)vals.forEach((q,i)=>paths+=`<circle cx="${x(i)}" cy="${y(q)}" r="2.5" fill="var(${col})" stroke="var(--surface)" stroke-width="1.5"/>`);
    else paths+=`<circle cx="${x(n-1)}" cy="${y(vals[n-1])}" r="3.5" fill="var(${col})" stroke="var(--surface)" stroke-width="2"/>`;
  });
  el.innerHTML=`<svg width="${W}" height="${H}" role="img" aria-label="Sales, gross profit and net profit over time">${g}${paths}<line id="cx" y1="${m.t}" y2="${H-m.b}" stroke="var(--muted)" stroke-dasharray="3 3" visibility="hidden"/><rect x="${m.l}" y="0" width="${iw}" height="${H}" fill="transparent" id="hit"/></svg><div class="tip" hidden></div>`;
  const tip=$('.tip',el),cx=$('#cx',el);
  $('#hit',el).addEventListener('pointermove',e=>{
    const r=e.currentTarget.getBoundingClientRect();const i=n<2?0:Math.max(0,Math.min(n-1,Math.round((e.clientX-r.left)/r.width*(n-1))));
    cx.setAttribute('x1',x(i));cx.setAttribute('x2',x(i));cx.setAttribute('visibility','visible');
    tip.hidden=false;tip.innerHTML=`<b>${esc(labels[i])}</b>`+series.map(s=>`<div><span style="color:var(${s[1]})">●</span> ${s[0]}: ${money(s[2][i])}</div>`).join('');
    const tw=tip.offsetWidth;tip.style.left=Math.min(Math.max(x(i)+10,0),W-tw)+'px';tip.style.top='8px';
  });
  $('#hit',el).addEventListener('pointerleave',()=>{tip.hidden=true;cx.setAttribute('visibility','hidden')});
}
let rzT,lastW=0;new ResizeObserver(()=>{const w=document.body.clientWidth;if(w===lastW)return;lastW=w;clearTimeout(rzT);rzT=setTimeout(()=>{if(S.tab==='dash'&&$('#trend'))render()},200)}).observe(document.body);

/* ---------------- sales entry ---------------- */
function newSaleDraft(){return{id:null,outlet:lsGet('cpfs-outlet',OUTLETS[0]),date:today(),staff:lsGet('cpfs-staff',''),lines:{},drinks:{},exp:{},cash:{},note:''}}
function loadOwnerDraft(k){try{const o=JSON.parse(lsGet('cpfs-owner-'+k,'null'));if(o&&typeof o==='object'&&!o.id)return o}catch(e){}return null}
function saveOwnerDraft(k,d){if(!d||d.id)return;lsSet('cpfs-owner-'+k,JSON.stringify(d))}
function clearOwnerDraft(k){lsDel('cpfs-owner-'+k)}
function draftFromSale(s){return{id:s.id,outlet:s.outlet||OUTLETS[0],date:s.date,staff:s.staff||'',lines:Object.fromEntries(Object.entries(s.lines||{}).map(([k,l])=>[k,{...l}])),drinks:Object.fromEntries(Object.entries(s.drinks||{}).map(([k,d])=>[k,{...d,q0:d.q}])),exp:{...(s.exp||{})},cash:{...(s.cash||{})},note:s.note||''}}
function draftToSale(d){
  const lines={};
  for(const[id,l]of Object.entries(d.lines)){const pk=num(l.pk),pc=num(l.pc),adj=num(l.adj);if(!pk&&!pc&&!adj)continue;const p=prod(id);if(!p)continue;
    lines[id]={pk,pc,adj,ppk:safePpk(l.ppk??p.ppk),bpk:l.bpk??p.bpk,spk:l.spk??p.spk,spc:l.spc??p.spc}}
  const drinks={};for(const[id,x]of Object.entries(d.drinks)){const q=num(x.q);if(!q)continue;const m=drk(id);const keep=x.amt!=null&&num(x.q)===x.q0;drinks[id]={q,amt:keep?x.amt:q*(m?m.sell:0),c:keep&&x.c!=null?x.c:(m?m.cost:0)}}
  const exp={};for(const[k,v]of Object.entries(d.exp))if(num(v))exp[k]=num(v);
  const cash={};for(const[k,v]of Object.entries(d.cash)){if(k==='counted'){if(v!==''&&v!=null&&isFinite(parseFloat(v)))cash[k]=num(v)}else if(num(v))cash[k]=num(v)}
  return{id:d.id||uid('s'),outlet:d.outlet||OUTLETS[0],date:d.date,staff:d.staff.trim(),lines,drinks,exp,cash,note:d.note.trim()};
}
const nv=v=>v==null||v===0?'':v;
const nv0=v=>v==null||v===''?'':v;
function vSales(v){
  let restored=false;
  if(!S.sale){const saved=loadOwnerDraft('sale');if(saved){S.sale=saved;restored=true}else S.sale=newSaleDraft()}
  const d=S.sale,st=stockOf(null,null,d.outlet);
  const ps=S.data.products.filter(p=>p.active!==false||d.lines[p.id]);
  const dr=S.data.drinks.filter(x=>x.active!==false||d.drinks[x.id]);
  const editing=!!d.id;
  const base={};for(const p of S.data.products)base[p.id]=st[p.id]?st[p.id].stock:0;
  const old=editing?S.data.sales.find(x=>x.id===d.id):null;
  if(old)for(const[id,l]of Object.entries(old.lines||{}))if(id in base)base[id]+=num(l.pk)*safePpk(l.ppk)+num(l.pc);
  S.stBase=base;
  const openPosDay=getOpenPosOrders(S.data.pos||[],S.data.sales||[],d.date,d.outlet);
  const posBanner=openPosDay.length&&!editing?`<div class="draft-bar" style="background:var(--accent-soft);border-color:var(--accent)"><span><b>${openPosDay.length} open POS order(s)</b> exist for ${esc(d.outlet)} on ${esc(d.date)}. Close POS into this report instead of typing twice!</span><span class="sp"></span><button type="button" class="btn sm pri" data-act="closePosIntoSales">Close POS → Sales</button></div>`:'';
  v.innerHTML=seedBanner()+posBanner+(restored?'<div class="draft-bar"><span>Unsaved draft restored automatically.</span><span class="sp"></span><button type="button" class="btn sm" data-act="discardSaleDraft">Discard draft</button></div>':'')+`<form id="salesForm" autocomplete="off" onsubmit="return false">
  <div class="row" style="margin-bottom:10px"><h2>${editing?'Edit daily sales report':'Daily sales report'}</h2><span class="sp"></span>${editing?'<button type="button" class="btn sm" data-act="cancelSale">Cancel edit</button>':''}</div>
  <div class="hstats" id="hStats"></div>
  <div class="card"><div class="fgrid"><label class="f">Outlet name<select id="sOutlet">${OUTLETS.map(o=>`<option ${d.outlet===o?'selected':''}>${o}</option>`).join('')}</select></label><label class="f">Sales date<input type="date" id="sDate" value="${d.date}"></label><label class="f">Staff name<input id="sStaff" value="${esc(d.staff)}" placeholder="Who is entering?"></label></div>
   <div id="dupWarn" class="note bad" hidden></div></div>
  <div class="sec"><h2>CP food<span class="hv" id="hCp"></span></h2><div class="card">${ps.map(p=>{const l=d.lines[p.id]||{};const o=st[p.id];
    return `<div class="prow"><div class="h"><b>${esc(p.name)}</b><span class="small" id="lt-${p.id}"></span></div>
     <div class="small muted">${money(l.spk??p.spk)}/pk (${l.ppk??p.ppk} pcs) · ${money(l.spc??p.spc)}/pc${o?` · in stock ${packs(base[p.id],l.ppk??p.ppk)}`:''} <span id="rm-${p.id}" class="rmn"></span></div>
     <div class="in3"><label class="f">Packets<input type="number" inputmode="decimal" min="0" step="any" data-k="pk" data-id="${p.id}" id="pk-${p.id}" value="${nv(l.pk)}"></label>
     <label class="f">Loose pcs<input type="number" inputmode="decimal" min="0" step="any" data-k="pc" data-id="${p.id}" id="pc-${p.id}" value="${nv(l.pc)}"></label>
     <label class="f">Adjust ৳ (+/-)<input type="number" inputmode="decimal" step="any" data-k="adj" data-id="${p.id}" id="adj-${p.id}" value="${nv(l.adj)}"></label></div></div>`}).join('')}</div></div>
  <div class="sec"><h2>Drinks<span class="hv" id="hDr"></span></h2><div class="card"><div class="fgrid">${dr.map(x=>`<label class="f">${esc(x.name)} <span class="small">(${money(x.sell)})</span><input type="number" inputmode="numeric" min="0" step="1" data-dk="${x.id}" id="dr-${x.id}" value="${nv(d.drinks[x.id]?.q)}"></label>`).join('')}</div></div></div>
  <div class="sec"><h2>Daily costs<span class="hv" id="hCost"></span></h2><div class="card">
   ${[['run','Shop running'],['adm','Staff and admin'],['stock','Stock paid in cash today']].map(([g,t])=>`<div class="small muted" style="margin:${g==='run'?0:10}px 0 4px">${t}</div><div class="fgrid">${EXP.filter(e=>e[2]===g).map(([k,l])=>`<label class="f">${l}<input type="number" inputmode="decimal" min="0" step="any" data-ek="${k}" id="ex-${k}" value="${nv(d.exp[k])}"></label>`).join('')}</div>`).join('')}</div></div>
  <details class="card sec" ${Object.keys(d.cash).length?'open':''}><summary>Cash, dues and transfers</summary><div class="fgrid" style="margin-top:10px">
   ${Object.entries(CASHF).map(([k,l])=>`<label class="f">${l}<input type="number" inputmode="decimal" min="0" step="any" data-ck="${k}" id="ca-${k}" value="${k==='counted'?nv0(d.cash[k]):nv(d.cash[k])}"></label>`).join('')}</div>
   <div class="note" id="cashNote"></div></details>
  <div class="sec"><label class="f">Remarks<textarea id="sNote" rows="2">${esc(d.note)}</textarea></label></div>
  </form>
  <div class="sticky-sum"><div class="in"><div class="m">Sales<b id="sumS">৳0</b></div><div class="m">Gross profit<b id="sumG">৳0</b></div><div class="m">Expenses<b id="sumE">৳0</b></div><div class="m">Net profit<b id="sumN">৳0</b></div><div class="m">Expected cash<b id="sumC">৳0</b></div><span class="sp"></span><button class="btn pri" data-act="saveSale">${editing?'Save changes':'Save report'}</button></div></div>`;
  const f=$('#salesForm');
  f.oninput=e=>{const t=e.target;
    if(t.dataset.k){const l=d.lines[t.dataset.id]=d.lines[t.dataset.id]||{};l[t.dataset.k]=t.value}
    else if(t.dataset.dk){const x=d.drinks[t.dataset.dk]=d.drinks[t.dataset.dk]||{};x.q=t.value}
    else if(t.dataset.ek)d.exp[t.dataset.ek]=t.value;
    else if(t.dataset.ck)d.cash[t.dataset.ck]=t.value;
    else if(t.id==='sOutlet'){d.outlet=t.value;lsSet('cpfs-outlet',t.value);dupCheck()}else if(t.id==='sDate'){d.date=t.value;dupCheck()}else if(t.id==='sStaff')d.staff=t.value;else if(t.id==='sNote')d.note=t.value;
    saveOwnerDraft('sale',d);sumSale()};
  v.onclick=async e=>{const b=e.target.closest('[data-act]');if(!b)return;
    if(b.dataset.act==='closePosIntoSales'){await closePosForDay(d.date,d.outlet);return}
    if(b.dataset.act==='saveSale')await saveSale();
    if(b.dataset.act==='discardSaleDraft'){clearOwnerDraft('sale');S.sale=null;render()}
    if(b.dataset.act==='cancelSale'){S.sale=null;render()}};
  v.onchange=null;
  function dupCheck(){const n=S.data.sales.filter(s=>s.date===d.date&&s.id!==d.id&&(s.outlet||OUTLETS[0])===d.outlet).length;const w=$('#dupWarn');w.hidden=!n;w.textContent=n?`A report for ${dlong(d.date)} already exists. Saving adds a second one. Edit the first from Records if you meant to change it.`:''}
  dupCheck();sumSale();
}
function sumSale(){
  const d=S.sale;if(!d||!$('#sumS'))return;
  const s=draftToSale(d);const c=calcSale(s);
  $('#hStats').innerHTML=`<span>Total sell <b>${money(c.sales)}</b></span><span>CP sell <b>${money(c.cpSales)}</b></span><span>Drinks <b>${money(c.drSales)}</b></span><span>Total cost <b>${money(c.cashExp)}</b></span>`;$('#hCp').textContent='CP sell '+money(c.cpSales);$('#hDr').textContent='Drinks '+money(c.drSales);$('#hCost').textContent='Total cost '+money(c.cashExp);
  $('#sumS').textContent=money(c.sales);$('#sumG').textContent=money(c.gross);$('#sumE').textContent=money(c.opex+c.fees);
  const n=$('#sumN');n.textContent=money(c.net);n.className=c.net<0?'bad':'';$('#sumC').textContent=money(c.expected);
  for(const p of S.data.products){const l=s.lines[p.id];const e=$('#lt-'+p.id);if(e)e.textContent=l?money(l.pk*l.spk+l.pc*l.spc+l.adj):'';
    const r=$('#rm-'+p.id);if(r){if(l){const ppk=safePpk(l.ppk??p.ppk),left=(S.stBase?S.stBase[p.id]:0)-(l.pk*ppk+l.pc);r.textContent='· left after sale '+packs(left,ppk);r.className='rmn'+(left<0?' neg':'')}else{r.textContent='';r.className='rmn'}}}
  const cn=$('#cashNote');if(cn)cn.innerHTML=c.diff!=null?`Expected ${money(c.expected)} · counted ${money(s.cash.counted)} · difference <b class="${Math.abs(c.diff)<1?'good':'bad'}">${money(c.diff)}</b>`:`Expected cash in hand: <b>${money(c.expected)}</b>. Enter the counted cash to see any difference.`;
}
async function saveSale(){
  const d=S.sale;const s=draftToSale(d);
  if(!d.date){toast('Choose the sales date');return}
  if(!Object.keys(s.lines).length&&!Object.keys(s.drinks).length){toast('Enter at least one item sold');return}
  if(!s.staff){toast('Enter the staff name');$('#sStaff').focus();return}
  lsSet('cpfs-staff',s.staff);
  const btn=$('[data-act="saveSale"]');btn.disabled=true;
  try{
    await Store.save('sales',s);const c=calcSale(s);
    if(!d.id)clearOwnerDraft('sale');
    toast(`Saved ${dlong(s.date)}: sales ${money(c.sales)}, net ${money(c.net)}`);S.sale=null;S.tab='dash';render();window.scrollTo(0,0);
  }catch(err){btn.disabled=false;toast('Could not save: '+(err.message||'try again'))}
}

/* ---------------- purchase entry ---------------- */
function newPurDraft(){return{id:null,outlet:lsGet('cpfs-outlet',OUTLETS[0]),date:today(),staff:lsGet('cpfs-staff',''),lines:{},sup:{},dr:{},note:'',upd:true}}
const defRate=id=>{const p=S.data.supplies.find(x=>x.id===id);return(p&&p.rate)||lastSupRate(id)||DEFSUP[id]||0};
function lastSupRate(id){const u=[...S.data.purchases].sort((a,b)=>b.date.localeCompare(a.date)).find(x=>x.sup&&x.sup[id]);return u?u.sup[id].rate:0}
function vPurchase(v){
  let restored=false;
  if(!S.pur){const saved=loadOwnerDraft('pur');if(saved){S.pur=saved;restored=true}else S.pur=newPurDraft()}
  const d=S.pur,editing=!!d.id;
  const ps=S.data.products.filter(p=>p.active!==false||d.lines[p.id]);
  v.innerHTML=seedBanner()+(restored?'<div class="draft-bar"><span>Unsaved purchase draft restored automatically.</span><span class="sp"></span><button type="button" class="btn sm" data-act="discardPurDraft">Discard draft</button></div>':'')+`<form id="purForm" autocomplete="off" onsubmit="return false">
  <div class="row" style="margin-bottom:10px"><h2>${editing?'Edit purchase':'Product purchase'}</h2><span class="sp"></span>${editing?'<button type="button" class="btn sm" data-act="cancelPur">Cancel edit</button>':''}</div>
  <div class="card"><div class="fgrid"><label class="f">Outlet name<select id="pOutlet">${OUTLETS.map(o=>`<option ${d.outlet===o?'selected':''}>${o}</option>`).join('')}</select></label><label class="f">Purchase date<input type="date" id="pDate" value="${d.date}"></label><label class="f">Staff name<input id="pStaff" value="${esc(d.staff)}"></label></div></div>
  <div class="sec"><h2>CP products</h2><div class="card">${ps.map(p=>{const l=d.lines[p.id]||{};return `<div class="prow"><div class="h"><b>${esc(p.name)}</b><span class="small" id="pl-${p.id}"></span></div>
    <div class="in2"><label class="f">Buy rate / packet (৳)<input type="number" inputmode="decimal" min="0" step="any" data-pr="${p.id}" id="prate-${p.id}" value="${l.rate??p.bpk}"></label>
    <label class="f">Packets bought<input type="number" inputmode="decimal" min="0" step="any" data-pq="${p.id}" id="pq-${p.id}" value="${nv(l.q)}"></label></div></div>`}).join('')}</div></div>
  <div class="sec"><h2>Bags, sauces and supplies</h2><div class="card">${S.data.supplies.map(p=>{const l=d.sup[p.id]||{};return `<div class="prow"><div class="h"><b>${esc(p.name)}</b><span class="small" id="sl-${p.id}"></span></div>
    <div class="in2"><label class="f">Rate / unit (৳)<input type="number" inputmode="decimal" min="0" step="any" data-sr="${p.id}" id="srate-${p.id}" value="${l.rate??defRate(p.id)}"></label>
    <label class="f">Quantity<input type="number" inputmode="decimal" min="0" step="any" data-sq="${p.id}" id="sq-${p.id}" value="${nv(l.q)}"></label></div></div>`}).join('')}</div></div>
  <div class="sec"><h2>Drinks</h2><div class="card">${S.data.drinks.filter(x=>x.active!==false||d.dr[x.id]).map(p=>{const l=d.dr[p.id]||{};return `<div class="prow"><div class="h"><b>${esc(p.name)}</b><span class="small" id="dl-${p.id}"></span></div>
    <div class="in2"><label class="f">Buy rate / unit (৳)<input type="number" inputmode="decimal" min="0" step="any" data-dr="${p.id}" id="drate-${p.id}" value="${l.rate??p.cost}"></label>
    <label class="f">Units bought<input type="number" inputmode="decimal" min="0" step="any" data-dq="${p.id}" id="dq-${p.id}" value="${nv(l.q)}"></label></div></div>`}).join('')}</div></div>
  <div class="sec"><label class="f">Remarks<textarea id="pNote" rows="2">${esc(d.note)}</textarea></label>
   <label class="row small" style="margin-top:8px"><input type="checkbox" id="pUpd" style="width:auto;min-height:0" ${d.upd?'checked':''}> Update buying prices in Setup when a rate changed</label></div>
  </form>
  <div class="sticky-sum"><div class="in"><div class="m">Packets<b id="psK">0</b></div><div class="m">CP products<b id="psC">৳0</b></div><div class="m">Supplies<b id="psS">৳0</b></div><div class="m">Drinks<b id="psD">৳0</b></div><div class="m">Total<b id="psT">৳0</b></div><span class="sp"></span><button class="btn pri" data-act="savePur">${editing?'Save changes':'Save purchase'}</button></div></div>`;
  $('#purForm').oninput=e=>{const t=e.target;
    if(t.dataset.pr){(d.lines[t.dataset.pr]=d.lines[t.dataset.pr]||{}).rate=t.value}
    else if(t.dataset.pq){(d.lines[t.dataset.pq]=d.lines[t.dataset.pq]||{}).q=t.value}
    else if(t.dataset.sr){(d.sup[t.dataset.sr]=d.sup[t.dataset.sr]||{}).rate=t.value}
    else if(t.dataset.sq){(d.sup[t.dataset.sq]=d.sup[t.dataset.sq]||{}).q=t.value}
    else if(t.dataset.dr){(d.dr[t.dataset.dr]=d.dr[t.dataset.dr]||{}).rate=t.value}
    else if(t.dataset.dq){(d.dr[t.dataset.dq]=d.dr[t.dataset.dq]||{}).q=t.value}
    else if(t.id==='pOutlet'){d.outlet=t.value;lsSet('cpfs-outlet',t.value)}else if(t.id==='pDate')d.date=t.value;else if(t.id==='pStaff')d.staff=t.value;else if(t.id==='pNote')d.note=t.value;else if(t.id==='pUpd')d.upd=t.checked;
    saveOwnerDraft('pur',d);sumPur()};
  v.onclick=async e=>{const b=e.target.closest('[data-act]');if(!b)return;if(b.dataset.act==='savePur')await savePur();if(b.dataset.act==='discardPurDraft'){clearOwnerDraft('pur');S.pur=null;render()}if(b.dataset.act==='cancelPur'){S.pur=null;render()}};
  sumPur();
}
function draftToPur(d){
  const lines={};for(const p of S.data.products){const l=d.lines[p.id];if(!l||!num(l.q))continue;lines[p.id]={q:num(l.q),rate:l.rate===undefined||l.rate===''?p.bpk:num(l.rate),ppk:safePpk(l.ppk??p.ppk)}}
  const sup={};for(const p of S.data.supplies){const l=d.sup[p.id];if(!l||!num(l.q))continue;sup[p.id]={q:num(l.q),rate:(l.rate===undefined||l.rate==='')?defRate(p.id):num(l.rate)}}
  const dr={};for(const p of S.data.drinks){const l=(d.dr||{})[p.id];if(!l||!num(l.q))continue;dr[p.id]={q:num(l.q),rate:(l.rate===undefined||l.rate==='')?num(p.cost):num(l.rate)}}
  return{id:d.id||uid('u'),outlet:d.outlet||OUTLETS[0],date:d.date,staff:d.staff.trim(),lines,sup,dr,note:d.note.trim()};
}
function sumPur(){
  const d=S.pur;if(!d||!$('#psT'))return;const u=draftToPur(d),c=calcPur(u);
  $('#psK').textContent=c.packs;$('#psC').textContent=money(c.cp);$('#psS').textContent=money(c.sup);$('#psD').textContent=money(c.dr);$('#psT').textContent=money(c.total);
  for(const p of S.data.products){const l=u.lines[p.id];const e=$('#pl-'+p.id);if(e)e.textContent=l?money(l.q*l.rate):''}
  for(const p of S.data.supplies){const l=u.sup[p.id];const e=$('#sl-'+p.id);if(e)e.textContent=l?money(l.q*l.rate):''}
  for(const p of S.data.drinks){const l=u.dr[p.id];const e=$('#dl-'+p.id);if(e)e.textContent=l?money(l.q*l.rate):''}
}
async function savePur(){
  const d=S.pur,u=draftToPur(d);
  if(!d.date){toast('Choose the purchase date');return}
  if(!Object.keys(u.lines).length&&!Object.keys(u.sup).length&&!Object.keys(u.dr).length){toast('Enter at least one item bought');return}
  if(!u.staff){toast('Enter the staff name');$('#pStaff').focus();return}
  lsSet('cpfs-staff',u.staff);const btn=$('[data-act="savePur"]');btn.disabled=true;
  try{
    await Store.save('purchases',u);
    if(d.upd)for(const[id,l]of Object.entries(u.lines)){const p=prod(id);if(p&&p.bpk!==l.rate)await Store.save('products',{...p,bpk:l.rate})}
    if(d.upd)for(const[id,l]of Object.entries(u.dr)){const p=drk(id);if(p&&l.rate&&p.cost!==l.rate)await Store.save('drinks',{...p,cost:l.rate})}
    if(d.upd)for(const[id,l]of Object.entries(u.sup)){const p=S.data.supplies.find(x=>x.id===id);if(p&&l.rate&&p.rate!==l.rate)await Store.save('supplies',{...p,rate:l.rate})}
    if(!d.id)clearOwnerDraft('pur');
    toast(`Saved purchase ${money(calcPur(u).total)}`);S.pur=null;S.tab='stock';render();window.scrollTo(0,0);
  }catch(err){btn.disabled=false;toast('Could not save: '+(err.message||'try again'))}
}

/* ---------------- stock ---------------- */
function vStock(v){
  if(S.count){countView(v);return}
  const byId=(a,b)=>String(a.id||'').localeCompare(String(b.id||''));
  const d=S.stockDate||today(),out=S.outlet||'all';
  const st=stockOf(d,null,out);const rows=Object.values(st).filter(o=>o.p.active!==false).sort((a,b)=>byId(a.p,b.p));
  const ds=Object.values(stockOfDrinks(d,null,out)).filter(o=>o.d.active!==false).sort((a,b)=>byId(a.d,b.d));
  const cpV=rows.reduce((a,o)=>a+o.value,0),cpS=rows.reduce((a,o)=>a+o.sval,0),drV=ds.reduce((a,o)=>a+o.value,0),drS=ds.reduce((a,o)=>a+o.sval,0);
  const val=cpV+drV,sval=cpS+drS;const alerts=rows.filter(o=>o.status!=='ok').length+ds.filter(o=>o.status!=='ok').length;
  v.innerHTML=seedBanner()+`<div class="row" style="margin-bottom:10px"><h2>Stock remaining</h2><span class="sp"></span><label class="f" style="flex-direction:row;align-items:center;gap:6px">Outlet<select id="stOutlet" style="width:auto"><option value="all" ${out==='all'?'selected':''}>All outlets</option>${OUTLETS.map(o=>`<option ${out===o?'selected':''}>${o}</option>`).join('')}</select></label><label class="f" style="flex-direction:row;align-items:center;gap:8px">End of day<input type="date" id="stDate" value="${d}" style="width:155px"></label><button class="btn" data-act="startCount">Count stock</button></div>
  <div class="grid kpis">${kpi('Stock value at buy rate',money(val),'Remaining stock × buy price')}${kpi('Stock value at sell rate',money(sval),'Remaining stock × sell price')}${kpi('Need attention',alerts,'Low or out of stock')}${kpi('Items',rows.length+ds.length,rows.length+' CP products · '+ds.length+' drinks')}</div>
  <div class="card scroll sec"><table class="stk"><thead><tr><th>Product</th><th>Total bought</th><th>Total sold</th><th>Remaining at end of day</th><th>Bought that day</th><th>Sold that day</th><th>Start of day</th><th>Count fix</th><th>Avg sold/day</th><th>Cover</th><th>Value at buy rate</th><th>Value at sell rate</th><th>Status</th></tr></thead><tbody>
  ${rows.map(o=>`<tr><td>${esc(o.p.name)}</td><td>${o.tb?packs(o.tb,o.p.ppk):'–'}</td><td>${o.ts?packs(o.ts,o.p.ppk):'–'}</td><td class="rem"><b>${packs(o.stock,o.p.ppk)}</b></td><td>${o.bought?packs(o.bought,o.p.ppk):'–'}</td><td>${o.sold?packs(o.sold,o.p.ppk):'–'}</td><td>${packs(o.open,o.p.ppk)}</td><td>${o.adj?(o.adj>0?'+':'')+Math.round(o.adj)+' pc':'–'}</td><td>${o.avg?Math.round(o.avg)+' pc':'–'}</td><td>${o.cover==null||o.cover<0?'–':Math.round(o.cover)+' d'}</td><td>${money(o.value)}</td><td>${money(o.sval)}</td><td><span class="tag ${o.status}">${o.status==='out'?(o.stock<0?'Check count':'Out'):o.status==='low'?'Low':'OK'}</span></td></tr>`).join('')}</tbody><tfoot><tr class="tot"><td>Total remaining</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td>${money(cpV)}</td><td>${money(cpS)}</td><td></td></tr></tfoot></table></div>
  <div class="sec"><h2>Drinks stock</h2><div class="card scroll"><table class="stk"><thead><tr><th>Drink</th><th>Total bought</th><th>Total sold</th><th>Remaining at end of day</th><th>Bought that day</th><th>Sold that day</th><th>Start of day</th><th>Count fix</th><th>Value at buy rate</th><th>Value at sell rate</th><th>Status</th></tr></thead><tbody>
  ${ds.map(o=>`<tr><td>${esc(o.d.name)}</td><td>${o.tb||'–'}</td><td>${o.ts||'–'}</td><td class="rem"><b>${Math.round(o.stock*100)/100}</b></td><td>${o.bought||'–'}</td><td>${o.sold||'–'}</td><td>${Math.round(o.open*100)/100}</td><td>${o.adj?(o.adj>0?'+':'')+Math.round(o.adj*100)/100:'–'}</td><td>${money(o.value)}</td><td>${money(o.sval)}</td><td><span class="tag ${o.status}">${o.status==='out'?(o.stock<0?'Check count':'Out'):o.status==='low'?'Low':'OK'}</span></td></tr>`).join('')||'<tr><td colspan="11" class="muted">No drinks set up yet. Add drinks in Setup.</td></tr>'}</tbody><tfoot><tr class="tot"><td>Total drinks</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td>${money(drV)}</td><td>${money(drS)}</td><td></td></tr></tfoot></table></div></div>
  <div class="grid two sec"><div class="card"><h2>Total value of remaining products</h2><div class="orow"><span>CP products at buy / sell rate</span><b>${money(cpV)} / ${money(cpS)}</b></div><div class="orow"><span>Drinks at buy / sell rate</span><b>${money(drV)} / ${money(drS)}</b></div><div class="orow"><span>All stock at buy rate</span><b>${money(val)}</b></div><div class="orow"><span>All stock at sell rate</span><b>${money(sval)}</b></div><div class="orow hi"><span>Possible margin if all sold</span><b class="good">${money(sval-val)}</b></div></div>
  <div class="card"><h2>Saved stock counts</h2><div class="scroll">${countsTable()}</div></div></div>
  <div class="note">Total bought and total sold are counted up to the date you choose. Remaining = opening stock + total bought − total sold + count fixes. Starting stock from Setup is included under "All outlets"; run a stock count per outlet to track shelf stock accurately. Drinks support low-stock reorder levels in Setup.</div>`;
  v.onchange=e=>{if(e.target.id==='stDate'){S.stockDate=e.target.value||today();render()}if(e.target.id==='stOutlet'){S.outlet=e.target.value;lsSet('cpfs-outf',S.outlet);render()}};
  v.onclick=e=>{if(e.target.closest('[data-act="startCount"]')){S.count={date:S.stockDate||today(),outlet:S.outlet||'all',vals:{},idMap:{},sid:uid('k'),ids:[]};render();return}
    const b=e.target.closest('[data-act]');if(!b)return;if(b.dataset.act==='editC')editCount(b.dataset.id);if(b.dataset.act==='delC')armDelete(b,()=>deleteCount(b.dataset.id))};
}
function countView(v){
  const byId=(a,b)=>String(a.id||'').localeCompare(String(b.id||''));
  const d=S.count;if(!d.outlet)d.outlet=S.outlet||'all';if(!d.idMap)d.idMap={};
  const rows=Object.values(stockOf(d.date,d.ids,d.outlet)).filter(o=>o.p.active!==false).sort((a,b)=>byId(a.p,b.p));const drows=Object.values(stockOfDrinks(d.date,d.ids,d.outlet)).filter(o=>o.d.active!==false||(d.vals[o.d.id])).sort((a,b)=>byId(a.d,b.d));
  v.innerHTML=`<form id="countForm" onsubmit="return false"><div class="row" style="margin-bottom:10px"><h2>${d.edit?'Edit stock count':'Count stock'}</h2><span class="sp"></span><button type="button" class="btn sm" data-act="cancelCount">Cancel</button></div>
  <div class="card"><div class="fgrid"><label class="f">Outlet<select id="cOutlet"><option value="all" ${d.outlet==='all'?'selected':''}>All outlets</option>${OUTLETS.map(o=>`<option ${d.outlet===o?'selected':''}>${o}</option>`).join('')}</select></label><label class="f">Count date (end of day)<input type="date" id="cDate" value="${d.date}"></label></div><div class="note">Enter what is physically on the shelf or in the freezer at the end of that day. Leave an item empty to skip it.</div></div>
  <div class="card sec">${rows.map(o=>`<div class="prow"><div class="h"><b>${esc(o.p.name)}</b><span class="small muted">System: ${packs(o.stock,o.p.ppk)}</span></div>
   <div class="in2"><label class="f">Packets<input type="number" inputmode="decimal" min="0" step="any" data-cp="${o.p.id}" id="cp-${o.p.id}" value="${(d.vals[o.p.id]||{}).pk??''}"></label><label class="f">Loose pcs<input type="number" inputmode="decimal" min="0" step="any" data-cl="${o.p.id}" id="cl-${o.p.id}" value="${(d.vals[o.p.id]||{}).pc??''}"></label></div></div>`).join('')}</div>
  <div class="sec"><h2>Drinks</h2><div class="card">${drows.map(o=>`<div class="prow"><div class="h"><b>${esc(o.d.name)}</b><span class="small muted">System: ${Math.round(o.stock*100)/100}</span></div>
   <div class="in2"><label class="f">Units on hand<input type="number" inputmode="decimal" min="0" step="any" data-cd="${o.d.id}" id="cd-${o.d.id}" value="${(d.vals[o.d.id]||{}).pk??''}"></label></div></div>`).join('')||'<div class="empty">No drinks set up yet.</div>'}</div></div></form>
  <div class="sticky-sum"><div class="in"><span class="sp"></span><button class="btn pri" data-act="saveCount">Save count</button></div></div>`;
  $('#countForm').oninput=e=>{const t=e.target;if(t.id==='cDate')d.date=t.value;else if(t.id==='cOutlet'){d.outlet=t.value;render()}else if(t.dataset.cd){(d.vals[t.dataset.cd]=d.vals[t.dataset.cd]||{}).pk=t.value}else{const id=t.dataset.cp||t.dataset.cl;const x=d.vals[id]=d.vals[id]||{};x[t.dataset.cp?'pk':'pc']=t.value}};
  v.onclick=async e=>{const b=e.target.closest('[data-act]');if(!b)return;
    if(b.dataset.act==='cancelCount'){S.count=null;render()}
    if(b.dataset.act==='saveCount'){b.disabled=true;
      try{const cur=stockOf(d.date,d.ids,d.outlet);const curD=stockOfDrinks(d.date,d.ids,d.outlet);const sid=d.sid||uid('k');const toSave=[],kept=new Set();
        for(const o of Object.values(cur)){const x=d.vals[o.p.id];if(!x||(x.pk===undefined&&x.pc===undefined)||(x.pk===''&&x.pc===''))continue;
          const ppk=safePpk(o.p.ppk),actual=num(x.pk)*ppk+num(x.pc),cid=d.idMap[o.p.id]||uid('c');kept.add(cid);
          toSave.push({id:cid,sid,outlet:d.outlet,date:d.date,pid:o.p.id,delta:actual-o.stock,actual,note:'Stock count'})}
        for(const o of Object.values(curD)){const x=d.vals[o.d.id];if(!x||x.pk===undefined||x.pk==='')continue;
          const actual=num(x.pk),cid=d.idMap[o.d.id]||uid('c');kept.add(cid);
          toSave.push({id:cid,sid,outlet:d.outlet,date:d.date,pid:o.d.id,delta:actual-o.stock,actual,note:'Stock count'})}
        if(!toSave.length){b.disabled=false;toast('Enter at least one product count');return}
        for(const obj of toSave)await Store.save('counts',obj);
        for(const id of(d.ids||[]))if(!kept.has(id))await Store.remove('counts',id);
        toast(d.edit?`Stock count updated (${toSave.length} items)`:`Stock count saved for ${toSave.length} items`);S.count=null;render()}catch(err){b.disabled=false;toast('Could not save: '+(err.message||'try again'))}}};
}

/* ---------------- outlook ---------------- */
function loadOut(){try{const o=JSON.parse(lsGet('cpfs-out','null'));if(o)return{base:'30',growth:0,over:{},red:{},...o}}catch(e){}return{base:'30',growth:0,over:{},red:{}}}
S.out=loadOut();
const saveOut=()=>lsSet('cpfs-out',JSON.stringify(S.out));
function baseline(){
  const fs=effectiveSales().filter(byOutlet);
  const dates=[...new Set(fs.map(s=>s.date))].sort();
  if(!dates.length)return null;
  const use=S.out.base==='all'?dates:dates.slice(-30);
  const from=use[0],to=use[use.length-1];
  const sales=fs.filter(s=>s.date>=from&&s.date<=to),purs=S.data.purchases.filter(u=>byOutlet(u)&&u.date>=from&&u.date<=to);
  const M=costModel(sales,purs);const n=use.length;const cal=Math.round((pd(to)-pd(from))/864e5)+1;
  return{M,n,cal,from,to,sales};
}
function vOutlook(v){
  const B=baseline();
  if(!B){v.innerHTML=seedBanner()+'<div class="card empty">Add some daily sales reports first. The outlook is built from your recent sales and costs.</div>';return}
  const items=outItems(B),now=new Date(),y=now.getFullYear(),m=now.getMonth();
  const cur=project(B,items,y,m),nx=project(B,items,y,m+1);
  const ym=iso(now).slice(0,7),recorded=effectiveSales().filter(s=>byOutlet(s)&&s.date.slice(0,7)===ym);
  const rec=recorded.length?costModel(recorded,S.data.purchases.filter(u=>byOutlet(u)&&u.date.slice(0,7)===ym)):null;
  const F=getFees(),feeSet=CHANNELS.some(c=>num(F[c.k])>0);
  const card=p=>`<div class="card"><h3>${p.label}</h3><div class="note" style="margin:0 0 8px">${p.days} days</div>
    <div class="orow"><span>Projected sales</span><b>${money(p.sales)}</b></div>
    <div class="orow"><span>Projected total cost</span><b>${money(p.cost)}</b></div>
    <div class="orow"><span>Net profit if nothing changes</span><b class="${p.net<0?'bad':''}">${money(p.net)}</b></div>
    <div class="orow hi"><span>Net profit with your cost plan</span><b class="${p.netPlan<0?'bad':'good'}">${money(p.netPlan)}</b></div>
    <div class="orow"><span>Extra profit from the plan</span><b class="good">${money(p.cost-p.plan)}</b></div></div>`;
  const ctl=cur.rows.filter(r=>r.kind!=='goods'&&r.amt>0).sort((a,b)=>b.amt-a.amt),L=[],sal=cur.sales||1;
  for(const r of ctl.slice(0,3))L.push(`<b>${esc(r.label)}</b> is projected at ${money(r.amt)} a month (${pct(r.amt/sal)} of sales). Cutting it by 10% saves ${money(r.amt*.1)}.`);
  const w=cur.rows.find(r=>r.key==='waste');
  if(w&&w.amt/sal>0.01)L.push(`Waste, loss and discounts take ${pct(w.amt/sal)} of sales. Cooking to demand and counting stock every day are the quickest ways to bring this down.`);
  const fees=cur.rows.filter(r=>r.key.startsWith('fee_')).reduce((a,r)=>a+r.amt,0);
  L.push(feeSet&&fees>0?`Transaction fees come to about ${money(fees)} a month (${pct(fees/sal)} of sales). Moving some platform orders to walk-in or direct payment lowers this.`:'Transaction fee % is not set in Setup, so platform and bank fees are not in these numbers yet.');
  const g=cur.rows[0];L.push(`Food and drink cost is ${pct(g.ratio)} of sales. Raising the price of the lowest-margin items, or buying at a better rate, moves this the most.`);
  const low=Object.values(productStats(B.sales)).filter(o=>o.sales>=B.M.sales*0.01).map(o=>({...o,m:o.profit/o.sales})).sort((a,b)=>a.m-b.m).slice(0,3);
  if(low.length)L.push(`Lowest margins among your regular sellers: ${low.map(o=>`${esc(o.name)} (${pct(o.m)})`).join(', ')}. Check their selling price and portion cost.`);
  v.innerHTML=seedBanner()+`<div class="row" style="margin-bottom:10px"><h2>Outlook for this month and next month${S.outlet!=='all'?' · '+esc(S.outlet):''}</h2><span class="sp"></span><label class="f" style="flex-direction:row;align-items:center;gap:6px">Outlet<select id="outFilter" style="width:auto"><option value="all" ${S.outlet==='all'?'selected':''}>All outlets</option>${OUTLETS.map(o=>`<option ${S.outlet===o?'selected':''}>${o}</option>`).join('')}</select></label></div>
  <div class="card"><div class="row"><div class="chips" role="group" aria-label="Baseline">${[['30','Last 30 report days'],['all','All data']].map(([k,l])=>`<button class="chip" data-base="${k}" aria-pressed="${S.out.base===k}">${l}</button>`).join('')}</div><span class="sp"></span>
   <label class="f" style="flex-direction:row;align-items:center;gap:8px">Sales growth %<input type="number" inputmode="decimal" step="any" data-g="1" value="${S.out.growth}" style="width:90px"></label></div>
   <div class="note">Built from ${B.n} report days (${dlong(B.from)} to ${dlong(B.to)}): average sales ${money(B.M.sales/B.n)} a day, assuming the shop trades every day of the month. ${rec?`Recorded so far this month: ${money(rec.sales)} sales on ${rec.days.length} days.`:'No reports are recorded for this month yet.'}</div></div>
  <div class="grid two sec">${card(cur)}${card(nx)}</div>
  <div class="sec"><h2>Cost plan</h2><div class="note" style="margin:0 0 8px">Change the monthly amount if it does not match reality (for example shop rent), and set how much you want to reduce each cost. Reductions shown are suggestions. Amounts below are for ${cur.label}.</div>
  <div class="card scroll"><table><thead><tr><th>Cost</th><th>Monthly ৳</th><th>Reduce by %</th><th>After plan</th><th>Saving</th></tr></thead><tbody>
  ${cur.rows.map(r=>`<tr><td>${esc(r.label)}</td><td><input type="number" inputmode="decimal" step="any" data-ov="${r.key}" value="${Math.round(r.amt)}" style="width:100px;min-height:36px;padding:5px 8px"></td><td><input type="number" inputmode="decimal" step="any" data-rd="${r.key}" value="${r.red}" style="width:70px;min-height:36px;padding:5px 8px"></td><td>${money(r.planned)}</td><td class="${r.amt-r.planned>0?'good':''}">${money(r.amt-r.planned)}</td></tr>`).join('')}
  <tr class="tot"><td>Total</td><td>${money(cur.cost)}</td><td></td><td>${money(cur.plan)}</td><td class="good">${money(cur.cost-cur.plan)}</td></tr></tbody></table></div>
  <div class="row" style="margin-top:8px"><button class="btn sm" data-act="resetOut">Reset my changes</button></div></div>
  <div class="sec"><h2>Where to look first</h2><div class="card"><ul class="ins">${L.map(x=>`<li>${x}</li>`).join('')}</ul></div></div>
  <div class="note">This is a projection from past figures, not a promise. It improves as you enter more daily reports.</div>`;
  v.onclick=e=>{const b=e.target.closest('[data-base],[data-act="resetOut"]');if(!b)return;
    if(b.dataset.base)S.out.base=b.dataset.base;else S.out={base:S.out.base,growth:0,over:{},red:{}};saveOut();render()};
  v.onchange=e=>{const t=e.target;
    if(t.id==='outFilter'){S.outlet=t.value;lsSet('cpfs-outf',S.outlet);render();return}
    if(t.dataset.g)S.out.growth=num(t.value);else if(t.dataset.ov)S.out.over[t.dataset.ov]=t.value===''?undefined:num(t.value);else if(t.dataset.rd)S.out.red[t.dataset.rd]=t.value===''?undefined:Math.max(0,Math.min(100,num(t.value)));else return;
    saveOut();render()};
}

/* ---------------- records + export ---------------- */
function recMatch(x,q){
  if(S.recOutlet!=='all'&&(x.outlet||OUTLETS[0])!==S.recOutlet)return false;
  if(S.recMonth&&!String(x.date||'').startsWith(S.recMonth))return false;
  if(!q)return true;
  const hay=[x.date,x.outlet||OUTLETS[0],x.staff||'',x.note||'',
    ...Object.keys(x.lines||{}).map(id=>(prod(id)||{}).name||id),
    ...Object.keys(x.drinks||{}).map(id=>(drk(id)||{}).name||id),
    ...Object.keys(x.dr||{}).map(id=>(drk(id)||{}).name||id),
    ...Object.keys(x.sup||{}).map(id=>(S.data.supplies.find(s=>s.id===id)||{}).name||id)
  ].join(' ').toLowerCase();
  return hay.includes(q);
}
function vRecords(v){
  const tabs=[['sales','Sales reports'],['purchases','Purchases'],['counts','Stock counts'],['history','Edit history']];
  const q=(S.recSearch||'').trim().toLowerCase();
  const months=[...new Set([...S.data.sales,...S.data.purchases].map(x=>String(x.date||'').slice(0,7)).filter(Boolean))].sort().reverse();
  let body='',filterHtml='';
  if(S.recTab==='sales'||S.recTab==='purchases'){
    filterHtml=`<div class="fbar"><input type="search" id="recQ" placeholder="Search staff, product, note or date…" value="${esc(S.recSearch||'')}"><select id="recOut"><option value="all" ${S.recOutlet==='all'?'selected':''}>All outlets</option>${OUTLETS.map(o=>`<option ${S.recOutlet===o?'selected':''}>${o}</option>`).join('')}</select><select id="recMo"><option value="" ${!S.recMonth?'selected':''}>All months</option>${months.map(m=>`<option value="${m}" ${S.recMonth===m?'selected':''}>${m}</option>`).join('')}</select>${q||S.recOutlet!=='all'||S.recMonth?'<button class="btn sm" data-act="clearRecF">Clear</button>':''}</div>`;
  }
  if(S.recTab==='sales'){
    const a=S.data.sales.filter(x=>recMatch(x,q)).sort((x,y)=>y.date.localeCompare(x.date)||(x.outlet||OUTLETS[0]).localeCompare(y.outlet||OUTLETS[0])||y.id.localeCompare(x.id));
    body=a.length?`<table><thead><tr><th>Date</th><th>Outlet</th><th>Staff</th><th>Sales</th><th>Gross</th><th>Net</th><th>Cash diff</th><th></th></tr></thead><tbody>${a.map(s=>{const c=calcSale(s);return `<tr><td>${dlong(s.date)}</td><td>${esc(s.outlet||OUTLETS[0])}</td><td>${esc(s.staff)}</td><td>${money(c.sales)}</td><td>${money(c.gross)}</td><td class="${c.net<0?'bad':''}">${money(c.net)}</td><td class="${c.diff!=null&&Math.abs(c.diff)>=1?'bad':''}">${c.diff==null?'–':money(c.diff)}</td><td>${rowBtns('sale',s.id)}</td></tr>`}).join('')}</tbody></table>`:'<div class="empty">No matching sales reports.</div>';
  }else if(S.recTab==='purchases'){
    const a=S.data.purchases.filter(x=>recMatch(x,q)).sort((x,y)=>y.date.localeCompare(x.date)||(x.outlet||OUTLETS[0]).localeCompare(y.outlet||OUTLETS[0])||y.id.localeCompare(x.id));
    body=a.length?`<table><thead><tr><th>Date</th><th>Outlet</th><th>Staff</th><th>Packets</th><th>CP products</th><th>Supplies</th><th>Drinks</th><th>Total</th><th></th></tr></thead><tbody>${a.map(u=>{const c=calcPur(u);return `<tr><td>${dlong(u.date)}</td><td>${esc(u.outlet||OUTLETS[0])}</td><td>${esc(u.staff)}</td><td>${c.packs}</td><td>${money(c.cp)}</td><td>${money(c.sup)}</td><td>${money(c.dr)}</td><td>${money(c.total)}</td><td>${rowBtns('pur',u.id)}</td></tr>`}).join('')}</tbody></table>`:'<div class="empty">No matching purchases.</div>';
  }else if(S.recTab==='history'){
    const total=S.data.audit.length,a=[...S.data.audit].sort((x,y)=>y.at-x.at).slice(0,150);
    body=a.length?`${total>50?`<div class="row" style="margin-bottom:8px"><span class="small muted">Showing latest ${a.length} of ${total} changes (auto-capped at ${MAX_AUDIT}).</span><span class="sp"></span><button class="btn sm danger" data-act="pruneAudit">Trim to latest 50</button></div>`:''}${a.map(x=>`<div class="srow"><div class="row" style="gap:8px"><b>${esc(x.who)}</b><span class="sp"></span><span class="small muted">${fmtAt(x.at)}</span></div><div>${esc(ACTNAME[x.action]||x.action)} ${esc(COLNAME[x.col]||x.col)}${x.label?' · '+esc(x.label):''}</div><button class="btn sm" data-act="hist" data-id="${x.id}" style="margin-top:6px">Details</button><div id="hd-${x.id}" class="small" style="margin-top:6px;word-break:break-word" hidden>${histDetail(x)}</div></div>`).join('')}<div class="note">Download the full list from Export below before trimming.</div>`:'<div class="empty">No changes recorded yet. From now on every add, edit and delete is listed here with who did it and when.</div>';
  }else{
    body=countsTable();
  }
  let openPosBanner='';
  if(S.recTab==='sales'){
    const openPosRec=getOpenPosOrders(S.data.pos||[],S.data.sales||[],null,S.outlet);
    if(openPosRec.length){
      const openTot=openPosRec.reduce((a,o)=>a+calcPosOrder(o,S.data.products,S.data.drinks).total,0);
      openPosBanner=`<div class="draft-bar" style="background:var(--accent-soft);border-color:var(--accent)"><span><b>${openPosRec.length} open POS order(s) (${money(openTot)})</b> are live in Home &amp; Stock, but not yet closed into official Sales Reports.</span><span class="sp"></span><button type="button" class="btn sm pri" data-act="goPosFromRec">Open POS &amp; Close</button></div>`;
    }
  }
  v.innerHTML=seedBanner()+openPosBanner+`<div class="chips" style="margin-bottom:10px">${tabs.map(([k,l])=>`<button class="chip" data-rt="${k}" aria-pressed="${S.recTab===k}">${l}</button>`).join('')}</div>${filterHtml}
  <div class="card scroll">${body}</div>
  <div class="sec"><h2>Export to Excel</h2><div class="card"><div class="row"><label class="f" style="min-width:230px">Table<select id="dsSel">${[['daily','Daily summary (one row per report)'],['lines','Sales by product (one row per product per day)'],['purch','Purchases by product'],['stock','Current stock'],['history','Edit history']].map(([k,l])=>`<option value="${k}" ${S.dataset===k?'selected':''}>${l}</option>`).join('')}</select></label>
   <button class="btn pri" data-act="copyX" style="align-self:flex-end">Copy for Excel</button><button class="btn" data-act="csvX" style="align-self:flex-end">Download CSV</button></div>
   <div class="note">Exports respect the selected outlet filter (${S.outlet==='all'?'All outlets':esc(S.outlet)}). Copy and paste straight into Excel.</div><textarea id="xFallback" rows="6" hidden></textarea></div></div>`;
  v.onclick=async e=>{
    const rt=e.target.closest('[data-rt]');if(rt){S.recTab=rt.dataset.rt;render();return}
    const b=e.target.closest('[data-act]');if(!b)return;const a=b.dataset.act,id=b.dataset.id;
    if(a==='goPosFromRec'){if(S.pos)S.pos.sub='orders';go('pos');return}
    if(a==='clearRecF'){S.recSearch='';S.recOutlet='all';S.recMonth='';render();return}
    if(a==='pruneAudit'){armDelete(b,async()=>{const keep=[...S.data.audit].sort((x,y)=>y.at-x.at).slice(0,50);const drop=S.data.audit.filter(x=>!keep.some(k=>k.id===x.id));
      if(S.mode==='cloud'){for(const x of drop)await Store._remove('audit',x.id)}else{S.data.audit=keep;Store.persist()}toast('Trimmed edit history to latest 50');render()});return}
    if(a==='edit'){const s=S.data.sales.find(x=>x.id===id);S.sale=draftFromSale(s);S.editSale=id;go('sales')}
    if(a==='editP'){const u=S.data.purchases.find(x=>x.id===id);S.pur={id:u.id,outlet:u.outlet||OUTLETS[0],date:u.date,staff:u.staff||'',lines:JSON.parse(JSON.stringify(u.lines||{})),sup:JSON.parse(JSON.stringify(u.sup||{})),dr:JSON.parse(JSON.stringify(u.dr||{})),note:u.note||'',upd:false};go('purchase')}
    if(a==='hist'){const r=document.getElementById('hd-'+id);if(r)r.hidden=!r.hidden;return}
    if(a==='editC'){editCount(id);return}
    if(a==='delC'){armDelete(b,()=>deleteCount(id));return}
    if(a==='del'||a==='delP'){
      armDelete(b,async()=>{try{
        if(a==='del'){
          const linked=(S.data.pos||[]).filter(o=>o&&o.settledSaleId===id);
          await Store.remove('sales',id);
          for(const o of linked)await Store.save('pos',{...o,settledSaleId:null});
          toast(linked.length?`Sales report deleted · ${linked.length} POS order(s) reopened`:'Deleted');
        }else{
          await Store.remove('purchases',id);
          toast('Deleted');
        }
        if(S.mode==='local')render();
      }catch(err){toast('Could not delete')}});return}
    if(a==='copyX'||a==='csvX'){const rows=dataset(S.dataset);
      if(a==='copyX'){const tsv=rows.map(r=>r.map(x=>{let s=String(x??'').replace(/[\t\n\r]+/g,' ');if(/^[=+\-@]/.test(s))s="'"+s;return s}).join('\t')).join('\n');
        try{await navigator.clipboard.writeText(tsv);toast('Copied. Paste into Excel.')}catch(err){const t=$('#xFallback');t.hidden=false;t.value=tsv;t.select();toast('Press Ctrl+C to copy the selected text')}}
      else{const csv=rows.map(r=>r.map(csvCell).join(',')).join('\n');
        try{await saveFile('cp-five-star-'+S.dataset+'-'+today()+'.csv','\uFEFF'+csv,'text/csv');toast('CSV saved')}catch(err){const t=$('#xFallback');t.hidden=false;t.value=rows.map(r=>r.join('\t')).join('\n');toast('Download is not available here. Use Copy for Excel.')}}}
  };
  v.oninput=e=>{if(e.target.id==='recQ'){S.recSearch=e.target.value;const pos=e.target.selectionStart;render();const n=$('#recQ');if(n){n.focus();try{n.setSelectionRange(pos,pos)}catch(x){}}}};
  v.onchange=e=>{if(e.target.id==='dsSel')S.dataset=e.target.value;else if(e.target.id==='recOut'){S.recOutlet=e.target.value;render()}else if(e.target.id==='recMo'){S.recMonth=e.target.value;render()}};
}
const rowBtns=(t,id)=>t==='count'?`<button class="btn sm danger" data-act="delC" data-id="${id}">Delete</button>`:
  `<button class="btn sm" data-act="${t==='sale'?'edit':'editP'}" data-id="${id}">Edit</button> <button class="btn sm danger" data-act="${t==='sale'?'del':'delP'}" data-id="${id}">Delete</button>`;
function dataset(k){
  const r=x=>Math.round(x*100)/100;
  const fSales=S.data.sales.filter(byOutlet).sort((a,b)=>a.date.localeCompare(b.date));
  const fPurs=S.data.purchases.filter(byOutlet).sort((a,b)=>a.date.localeCompare(b.date));
  if(k==='daily'){const h=['Date','Outlet','Staff','CP sales','Drink sales','Total sales','CP cost','Drink cost','Gross profit','Running expenses','Transaction fees','Net profit','Cash paid out','Expected cash','Counted cash','Cash difference','Remarks'];
    return[h,...fSales.map(s=>{const c=calcSale(s);return[s.date,s.outlet||OUTLETS[0],s.staff,r(c.cpSales),r(c.drSales),r(c.sales),r(c.cpCost),r(c.drCost),r(c.gross),r(c.opex),r(c.fees),r(c.net),r(c.cashExp),r(c.expected),(s.cash||{}).counted!=null?(s.cash||{}).counted:'',c.diff==null?'':r(c.diff),s.note||'']})]}
  if(k==='lines'){const o=[['Date','Outlet','Staff','Product','Packets','Loose pcs','Total pcs','Sales','Cost','Profit']];
    for(const s of fSales){
      for(const[id,l]of Object.entries(s.lines||{})){const p=prod(id),ppk=safePpk(l.ppk),pcs=l.pk*ppk+l.pc,sl=l.pk*l.spk+l.pc*l.spc+(l.adj||0),co=pcs*l.bpk/ppk;o.push([s.date,s.outlet||OUTLETS[0],s.staff,p?p.name:id,l.pk,l.pc,pcs,r(sl),r(co),r(sl-co)])}
      for(const[id,d]of Object.entries(s.drinks||{})){const m=drk(id),co=d.q*(d.c!=null?d.c:(m?m.cost:0));o.push([s.date,s.outlet||OUTLETS[0],s.staff,m?m.name:id,'','',d.q,r(d.amt),r(co),r(d.amt-co)])}}
    return o}
  if(k==='history'){return[['When (local)','Who','Action','Type','Record','Changed fields'],...[...S.data.audit].sort((a,b)=>a.at-b.at).map(x=>[fmtLocalDT(x.at),x.who,ACTNAME[x.action]||x.action,COLNAME[x.col]||x.col,x.label||x.rid,(x.changed||[]).join(', ')])]}
  if(k==='purch'){const o=[['Date','Outlet','Staff','Item','Quantity','Rate','Amount']];
    for(const u of fPurs){
      for(const[id,l]of Object.entries(u.lines||{})){const p=prod(id);o.push([u.date,u.outlet||OUTLETS[0],u.staff,p?p.name:id,l.q,l.rate,r(l.q*l.rate)])}
      for(const[id,l]of Object.entries(u.sup||{})){const p=S.data.supplies.find(x=>x.id===id);o.push([u.date,u.outlet||OUTLETS[0],u.staff,p?p.name:id,l.q,l.rate,r(l.q*l.rate)])}
      for(const[id,l]of Object.entries(u.dr||{})){const p=drk(id);o.push([u.date,u.outlet||OUTLETS[0],u.staff,p?p.name:id,l.q,l.rate,r(l.q*l.rate)])}}
    return o}
  const st=stockOf(null,null,S.outlet);return[['Product','Pcs per packet','In stock (pcs)','Packets','Loose pcs','Buy price/packet','Value','Status'],...Object.values(st).map(o=>{const ppk=safePpk(o.p.ppk);return[o.p.name,ppk,r(o.stock),Math.floor(o.stock/ppk),r(o.stock-Math.floor(o.stock/ppk)*ppk),o.p.bpk,r(o.value),o.status]})];
}

/* ---------------- setup ---------------- */
function vSetup(v){
  const ps=[...S.data.products].sort((a,b)=>a.id.localeCompare(b.id)),dk=[...S.data.drinks].sort((a,b)=>a.id.localeCompare(b.id));
  const F=getFees();
  const inp=(col,id,f,val,w)=>`<input type="number" inputmode="decimal" step="any" data-col="${col}" data-id="${id}" data-f="${f}" value="${val??''}" style="width:${w||84}px;min-height:36px;padding:5px 8px">`;
  v.innerHTML=seedBanner()+`<h2>Transaction fees (cost %)</h2><div class="note" style="margin:0 0 8px">Set the % you lose on each channel. These costs are deducted in net profit and in the cost analysis. You can change a % at any time and all reports recalculate.</div>
  <div class="card scroll"><table><thead><tr><th>Channel</th><th>Fee %</th><th>Charged on</th></tr></thead><tbody>
  ${CHANNELS.map(ch=>`<tr><td>${esc(ch.name)}</td><td><input type="number" inputmode="decimal" min="0" max="100" step="any" data-fee="${ch.k}" value="${num(F[ch.k])||''}" placeholder="0" style="width:84px;min-height:36px;padding:5px 8px"></td><td>${ch.kind==='transfer'?'<span class="muted">Amount moved to bank</span>':`<select data-feebase="${ch.k}" style="width:190px;min-height:36px;padding:5px 8px"><option value="due" ${F[ch.k+'Base']!=='col'?'selected':''}>Amount due (orders booked)</option><option value="col" ${F[ch.k+'Base']==='col'?'selected':''}>Amount collected</option></select>`}</td></tr>`).join('')}</tbody></table></div>
  <h2 class="sec">Bags, sauces and supplies</h2><div class="note" style="margin:0 0 8px">Default price per unit, used in the Purchase form. It updates when you buy at a new price.</div>
  <div class="card scroll"><table><thead><tr><th>Item</th><th>Default rate / unit</th><th></th></tr></thead><tbody>
  ${S.data.supplies.map(p=>`<tr><td><input data-col="supplies" data-id="${p.id}" data-f="name" data-t="s" value="${esc(p.name)}" style="width:190px;min-height:36px;padding:5px 8px"></td><td>${inp('supplies',p.id,'rate',p.rate??DEFSUP[p.id]??0,100)}</td><td><button class="btn sm danger" data-act="delItem" data-col="supplies" data-id="${p.id}">Remove</button></td></tr>`).join('')}</tbody></table></div>
  <div class="row" style="margin-top:8px"><button class="btn" data-act="addSup">Add supply item</button></div>
  <h2 class="sec">Products and prices</h2><div class="note" style="margin:0 0 8px">Changing a price affects new reports only. Old reports keep the rates they were saved with.</div>
  <div class="card scroll"><table><thead><tr><th>Product</th><th>Pcs / packet</th><th>Buy / packet</th><th>Sell / packet</th><th>Sell / pc</th><th>Reorder at (packets)</th><th>Opening stock (pcs)</th><th>Active</th><th></th></tr></thead><tbody>
  ${ps.map(p=>`<tr><td><input data-col="products" data-id="${p.id}" data-f="name" data-t="s" value="${esc(p.name)}" style="width:190px;min-height:36px;padding:5px 8px"></td><td>${inp('products',p.id,'ppk',p.ppk,64)}</td><td>${inp('products',p.id,'bpk',p.bpk)}</td><td>${inp('products',p.id,'spk',p.spk)}</td><td>${inp('products',p.id,'spc',p.spc,72)}</td><td>${inp('products',p.id,'minPk',p.minPk??0,64)}</td><td>${inp('products',p.id,'openPcs',p.openPcs??0)}</td><td><input type="checkbox" data-col="products" data-id="${p.id}" data-f="active" ${p.active!==false?'checked':''} style="width:20px;min-height:0"></td><td><button class="btn sm danger" data-act="delItem" data-col="products" data-id="${p.id}">Remove</button></td></tr>`).join('')}</tbody></table></div>
  <div class="row" style="margin-top:8px"><button class="btn" data-act="addProd">Add product</button></div>
  <h2 class="sec">Drinks</h2><div class="card scroll"><table><thead><tr><th>Drink</th><th>Sell price</th><th>Buy cost</th><th>Reorder at (units)</th><th>Active</th><th></th></tr></thead><tbody>
  ${dk.map(d=>`<tr><td><input data-col="drinks" data-id="${d.id}" data-f="name" data-t="s" value="${esc(d.name)}" style="width:210px;min-height:36px;padding:5px 8px"></td><td>${inp('drinks',d.id,'sell',d.sell,72)}</td><td>${inp('drinks',d.id,'cost',d.cost,72)}</td><td>${inp('drinks',d.id,'minQty',d.minQty??0,64)}</td><td><input type="checkbox" data-col="drinks" data-id="${d.id}" data-f="active" ${d.active!==false?'checked':''} style="width:20px;min-height:0"></td><td><button class="btn sm danger" data-act="delItem" data-col="drinks" data-id="${d.id}">Remove</button></td></tr>`).join('')}</tbody></table></div>
  <div class="note">Please verify buy costs and reorder levels before starting daily entries.</div>
  <div class="row" style="margin-top:8px"><button class="btn" data-act="addDrink">Add drink</button></div>
  <h2 class="sec">Backup and restore</h2><div class="card"><div class="row"><button class="btn pri" data-act="backup">Download backup (JSON)</button><label class="btn" style="display:inline-flex;align-items:center;cursor:pointer">Restore backup (JSON)<input type="file" id="restoreFile" accept=".json,application/json" hidden></label></div><div class="note">Always download a backup before restoring. Restoring replaces all current records on this device. Never commit backup JSON files to GitHub.</div><div id="restoreBox" class="draft-bar" style="margin-top:10px" hidden></div></div>
  ${cloudSetupHtml()}`;
  v.onchange=async e=>{const t=e.target;
    try{
      if(t.id==='restoreFile'&&t.files[0]){
        const f=t.files[0];let parsed=null;
        try{parsed=JSON.parse(await f.text())}catch(err){toast('Invalid JSON backup file');t.value='';return}
        if(!parsed||typeof parsed!=='object'||!COLS.some(c=>Array.isArray(parsed[c]))){toast('This file is not a valid CP Five Star backup');t.value='';return}
        S.pendingRestore={};for(const c of COLS)S.pendingRestore[c]=Array.isArray(parsed[c])?parsed[c].filter(x=>x&&typeof x==='object'&&x.id):[];
        const pr=S.pendingRestore,rb=$('#restoreBox');
        if(rb){rb.hidden=false;rb.innerHTML=`<span>Ready to restore: <b>${pr.sales.length}</b> sales, <b>${pr.purchases.length}</b> purchases, <b>${pr.products.length}</b> products, <b>${pr.drinks.length}</b> drinks, <b>${pr.counts.length}</b> counts.</span><span class="sp"></span><button type="button" class="btn sm pri" data-act="confirmRestore">Replace &amp; restore</button><button type="button" class="btn sm" data-act="cancelRestore">Cancel</button>`}
        t.value='';return;
      }
      if(t.dataset.fee){const val=Math.max(0,Math.min(100,num(t.value)));await Store.save('settings',{...getFees(),id:'fees',[t.dataset.fee]:val});toast('Fee saved');return}
      if(t.dataset.feebase){await Store.save('settings',{...getFees(),id:'fees',[t.dataset.feebase+'Base']:t.value});toast('Saved');return}
      if(!t.dataset.col)return;
      let o=S.data[t.dataset.col].find(x=>x.id===t.dataset.id);if(!o)return;
      const val=t.type==='checkbox'?t.checked:t.dataset.t==='s'?t.value.trim():num(t.value);
      if(t.dataset.f==='ppk'&&val<=0){toast('Pieces per packet must be 1 or more');render();return}
      await Store.save(t.dataset.col,{...o,[t.dataset.f]:val});toast('Saved');
    }catch(err){toast('Could not save')}};
  v.onclick=async e=>{const b=e.target.closest('[data-act]');if(!b)return;
    if(b.dataset.act==='addProd'){await Store.save('products',{id:uid('p'),name:'New product',ppk:1,bpk:0,spk:0,spc:0,minPk:0,openPcs:0,active:true});if(S.mode==='local')render()}
    if(b.dataset.act==='addDrink'){await Store.save('drinks',{id:uid('d'),name:'New drink',sell:0,cost:0,minQty:0,active:true});if(S.mode==='local')render()}
    if(b.dataset.act==='addSup'){await Store.save('supplies',{id:uid('s'),name:'New supply',rate:0});if(S.mode==='local')render()}
    if(b.dataset.act==='delItem'){const col=b.dataset.col,id=b.dataset.id;armDelete(b,async()=>{await Store.remove(col,id);toast('Removed');if(S.mode==='local')render()})}
    if(b.dataset.act==='cancelRestore'){S.pendingRestore=null;const rb=$('#restoreBox');if(rb)rb.hidden=true}
    if(b.dataset.act==='confirmRestore'&&S.pendingRestore){
      b.disabled=true;b.textContent='Restoring…';const pr=S.pendingRestore;S.pendingRestore=null;
      try{
        if(S.mode==='cloud'||S.mode==='supabase'){Store.quiet=true;try{for(const c of COLS){for(const old of S.data[c])await Store._remove(c,old.id);for(const obj of pr[c])await Store._save(c,obj)}}finally{Store.quiet=false}}
        else{for(const c of COLS)S.data[c]=pr[c];Store.persist()}
        toast('Backup restored successfully');render();
      }catch(err){b.disabled=false;toast('Could not restore: '+(err.message||'error'))}
    }
    if(b.dataset.act==='sbSaveCfg'){
      const check=validateSupabaseConfig({url:($('#sbUrl')||{}).value,anonKey:($('#sbKey')||{}).value});
      if(!check.ok){toast(check.error);return}
      setCloudCfg(check.config);b.disabled=true;b.textContent='Connecting…';
      try{S.sb=await loadSupabaseClient(check.config);toast('Supabase config saved. Sign in below.');render()}catch(err){toast('Could not load Supabase SDK: '+(err.message||'check network'));render()}
    }
    if(b.dataset.act==='sbClearCfg'){armDelete(b,async()=>{stopSupabaseRealtime();if(S.sb){try{await S.sb.auth.signOut()}catch(x){}}S.sb=null;S.sbProfile=null;setCloudCfg(null);startLocal();toast('Switched to local mode')})}
    if(b.dataset.act==='sbSignIn'||b.dataset.act==='sbSignUp'){
      const cfg=getCloudCfg();if(!cfg){toast('Save Supabase config first');return}
      const email=(($('#sbEmail')||{}).value||'').trim(),password=(($('#sbPass')||{}).value||''),fullName=(($('#sbName')||{}).value||'').trim();
      if(!email||password.length<6){toast('Enter valid email and password (6+ chars)');return}
      b.disabled=true;
      try{
        if(!S.sb)S.sb=await loadSupabaseClient(cfg);
        const fn=b.dataset.act==='sbSignUp'?S.sb.auth.signUp({email,password,options:fullName?{data:{full_name:fullName}}:undefined}):S.sb.auth.signInWithPassword({email,password});
        const {data,error}=await fn;if(error)throw error;
        if(data.session){await attachSupabaseSession(data.session);toast('Connected to Supabase Cloud!')}
        else{toast('Account created! Confirm your email, then sign in.');b.disabled=false}
      }catch(err){b.disabled=false;toast(err.message||'Auth failed')}
    }
    if(b.dataset.act==='sbSignOut'){
      stopSupabaseRealtime();
      if(S.sb){try{await S.sb.auth.signOut()}catch(x){}}
      if(getCloudCfg()&&/^https?:$/.test(location.protocol)){startAuthGate('Signed out.');toast('Signed out')}
      else{S.sbProfile=null;startLocal();toast('Signed out (local mode)')}
    }
    if(b.dataset.act==='sbPush'){b.disabled=true;b.textContent='Syncing…';try{await sbPushLocalData()}catch(err){b.disabled=false;b.textContent='Push local data to Cloud';toast('Sync failed: '+(err.message||'error'))}}
    if(b.dataset.act==='backup'){const j=JSON.stringify(S.data,null,1);try{await saveFile('cp-five-star-backup-'+today()+'.json',j,'application/json');toast('Backup saved')}catch(err){toast('Download is not available here')}}};
}
function cloudSetupHtml(){
  const cfg=getCloudCfg()||{url:'',anonKey:''};
  const isDefault=DEFAULT_CLOUD_CONFIG&&cfg.url===DEFAULT_CLOUD_CONFIG.url;
  const connected=S.mode==='supabase'&&S.sbProfile;
  return `<h2 class="sec">Cloud Sync (Supabase)</h2><div class="card">
   <div class="note" style="margin:0 0 10px">${cfg.url?(isDefault?'Connected to your live <b>Beach Cafe Supabase Cloud</b> project. Sign in on any device to sync live.':'Connected to custom Supabase project.'):'Connect a Supabase project for real login, owner/staff role security (RLS), and live multi-device sync.'} Setup guide: <b>docs/SUPABASE-bn.md</b>.</div>
   ${connected?`<div class="draft-bar" style="margin-top:4px;background:var(--good-soft);border-color:var(--good)"><span>Signed in as <b>${esc(S.me.email||S.who)}</b> (${esc(S.sbProfile.role)})</span><span class="sp"></span>${S.role==='admin'?'<button type="button" class="btn sm pri" data-act="sbPush">Push local data to Cloud</button>':''}<button type="button" class="btn sm" data-act="sbSignOut">Sign out</button></div>`:
   cfg.url?`<div class="fgrid" style="margin-top:4px"><label class="f">Full name (for sign up)<input id="sbName" placeholder="e.g. Md. Hasan Miah"></label><label class="f">Email<input id="sbEmail" type="email" placeholder="owner@example.com"></label><label class="f">Password<input id="sbPass" type="password" placeholder="Min 6 characters"></label></div>
   <div class="row" style="margin-top:8px"><button type="button" class="btn pri" data-act="sbSignIn">Sign in</button><button type="button" class="btn" data-act="sbSignUp">Create account</button></div>
   <div class="note">First account ever created becomes <b>Owner</b> (active immediately). Any later account starts as <b>Staff</b> waiting for owner approval in the Staff tab.</div>`:''}
   <details style="margin-top:12px" ${cfg.url?'':'open'}><summary class="small muted" style="cursor:pointer">Advanced: Supabase project settings</summary>
   <div class="fgrid" style="margin-top:8px"><label class="f">Project URL<input id="sbUrl" placeholder="https://xxxx.supabase.co" value="${esc(cfg.url)}"></label><label class="f">Publishable Key<input id="sbKey" type="password" placeholder="sb_publishable_..." value="${esc(cfg.anonKey)}"></label></div>
   <div class="row" style="margin-top:8px"><button type="button" class="btn sm" data-act="sbSaveCfg">Save config</button>${cfg.url?'<button type="button" class="btn sm danger" data-act="sbClearCfg">Use offline only</button>':''}</div></details>
  </div>`;
}

connect();render();
if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol)&&!window.__STAFFFILE){navigator.serviceWorker.register('./sw.js').catch(()=>{})}
