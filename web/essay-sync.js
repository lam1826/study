// Each browser page writes its own recoverable outbox. A second tab can recover
// an abandoned page without removing entries another tab has changed since.
function draftOutboxPrefix(id){
  const owner=state?.user?.storageId;
  return owner?'vietquiz:essay:'+encodeURIComponent(owner)+':'+encodeURIComponent(id)+':':null;
}
function clearEssayIdentity(){
  for(const s of draftSessions.values()){clearTimeout(s.timer);s.notify=null;s.renderRemote=null;}
  draftSessions.clear();clearStudyCaches();
}
function pendingEssayIds(){
  const owner=state?.user?.storageId;
  if(!owner)return [];
  const prefix='vietquiz:essay:'+encodeURIComponent(owner)+':',ids=new Set();
  try{
    for(let i=0;i<localStorage.length;i++){
      const key=localStorage.key(i);
      if(!key?.startsWith(prefix))continue;
      const id=decodeURIComponent(key.slice(prefix.length).split(':')[0]);
      if(questionLookup.has(id))ids.add(id);
    }
  }catch{}
  return [...ids];
}
async function recoverPendingEssays(){
  if(!navigator.onLine)return;
  const owner=state?.user?.storageId;
  for(const id of pendingEssayIds()){
    if(owner!==state?.user?.storageId)return;
    if(location.hash.split('?')[0]==='#essayitem/'+id)continue;
    try{await flushEssay(await loadEssay(id));}catch{}
  }
}
function recoverEssayOutbox(id){
  const prefix=draftOutboxPrefix(id);
  if(!prefix)return null;
  try{
    const entries=[];
    for(let i=0;i<localStorage.length;i++){
      const key=localStorage.key(i);
      if(!key?.startsWith(prefix))continue;
      const raw=localStorage.getItem(key);
      try{const record=JSON.parse(raw);if(record.pending&&Object.keys(record.pending).length&&Number.isSafeInteger(record.revision))entries.push({raw,key,record});}catch{}
    }
    entries.sort((a,b)=>b.record.at-a.record.at);
    return entries[0]||null;
  }catch{return null;}
}
function persistEssayOutbox(session){
  const pending={...session.inFlight,...session.pending},prefix=draftOutboxPrefix(session.q.id);
  if(!prefix||session.owner!==state.user.storageId){session.local=false;return;}
  try{
    session.localKey||=prefix+attemptEditId();
    if(Object.keys(pending).length){
      localStorage.setItem(session.localKey,JSON.stringify({revision:session.revision,pending,at:Date.now()}));
    }else{
      localStorage.removeItem(session.localKey);
    }
    // Only retire the exact abandoned record we copied once its replacement is safe.
    const old=session.recovered;
    if(old&&localStorage.getItem(old.key)===old.raw)localStorage.removeItem(old.key);
    session.recovered=null;session.local=true;
  }catch{session.local=false;}
}
async function flushEssay(session){
  clearTimeout(session.timer);
  if(session.owner!==state?.user?.storageId)return;
  if(session.remote||session.saving||!Object.keys(session.pending).length)return session.saving;
  if(!navigator.onLine){session.error='';session.notify?.();return;}
  session.error='';
  session.saving=(async()=>{
    while(Object.keys(session.pending).length){
      const patch=session.pending;
      session.pending={};session.inFlight=patch;
      try{
        const saved=await api('essay/'+session.q.id,{...patch,baseRevision:session.revision,account:session.owner});
        if(session.owner!==state?.user?.storageId)return;
        session.revision=saved.updated_at;
        Object.assign(session.q,{updated_at:saved.updated_at,viewed_at:saved.viewed_at,answered_at:saved.answered_at});
        setEssayProgress(session.q.id,{viewed_at:saved.viewed_at,answered_at:saved.answered_at});
        session.inFlight=null;persistEssayOutbox(session);
      }catch(error){
        session.pending={...patch,...session.pending};session.inFlight=null;persistEssayOutbox(session);
        if(error.status===409){
          try{session.remote=await api('essay/'+session.q.id);}catch{}
          session.error=session.remote?'Có hai phiên bản. Chọn bản bạn muốn giữ.':'Chưa đọc được phiên bản trên tài khoản. Hãy thử lại.';
        }else session.error=error.message;
        break;
      }
    }
  // A synced draft also leaves the home page's "Bản nháp trên thiết bị".
  })().finally(()=>{session.saving=null;session.notify?.();refreshHomeDrafts();});
  session.notify?.();return session.saving;
}
async function recheckActiveEssay(){
  const id=location.hash.match(/^#essayitem\/([^?]+)/)?.[1],s=id&&draftSessions.get(id);
  if(!s||!navigator.onLine||s.saving||s.remote||Object.keys(s.pending).length)return;
  try{
    const fresh=await api('essay/'+id);
    if(s.saving||s.remote||Object.keys(s.pending).length||fresh.updated_at<=s.revision)return;
    s.revision=fresh.updated_at;Object.assign(s.q,fresh);s.renderRemote?.();s.notify?.();
  }catch{}
}
window.addEventListener('beforeunload',event=>{
  if([...draftSessions.values()].some(s=>!s.local&&(s.saving||Object.keys(s.pending).length))){event.preventDefault();event.returnValue='';}
});
window.addEventListener('online',()=>{
  for(const session of draftSessions.values())if(Object.keys(session.pending).length)flushEssay(session);
  recoverPendingEssays();
  recheckActiveEssay();
});
window.addEventListener('focus',recheckActiveEssay);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')recheckActiveEssay();});
