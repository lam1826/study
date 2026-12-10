// Each user edit gets its own key. A second tab cannot erase newer changes
// by writing an old copy of a shared outbox. Only confirmed keys are removed.
function attemptEditId() {
  if(crypto.randomUUID) return crypto.randomUUID();
  // Plain http (a LAN address) has no randomUUID: build the same 8-4-4-4-12
  // version-4 shape, which the editorial notes API checks.
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=bytes[6]&15|64;bytes[8]=bytes[8]&63|128;
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
const attemptWriter=attemptEditId();
let attemptOperationIndex=0;
function attemptStorePrefix(owner,id='') {
  return 'vietquiz:a2:'+encodeURIComponent(owner)+':'+(id ? encodeURIComponent(id)+':' : '');
}
function readAttemptEdits(owner,id) {
  const edits=[], prefix=attemptStorePrefix(owner,id);
  try {
    for(let i=0;i<localStorage.length;i++) {
      const key=localStorage.key(i);
      if(!key?.startsWith(prefix)) continue;
      try {const edit=JSON.parse(localStorage.getItem(key)); if(edit?.key===key && edit.id===id) edits.push(edit);} catch {}
    }
  } catch {}
  return edits.sort((a,b)=>a.time-b.time || a.seq-b.seq || a.key.localeCompare(b.key));
}
function writeAttemptEdit(session,data) {
  const edit={...data,id:session.attempt.id,time:Date.now(),seq:++attemptOperationIndex,writer:attemptWriter};
  edit.key=attemptStorePrefix(session.owner,edit.id)+attemptEditId();
  session.pending.set(edit.key,edit);
  try {localStorage.setItem(edit.key,JSON.stringify(edit));}
  catch {session.volatile.add(edit.key);}
  return edit;
}
function dropAttemptEdits(session,edits) {
  for(const edit of edits) {
    session.pending.delete(edit.key);
    session.volatile.delete(edit.key);
    try {localStorage.removeItem(edit.key);} catch {}
  }
}
function combineAttemptEdits(edits) {
  const choices=new Map();
  let position,basePosition;
  for(const edit of edits) {
    if(edit.position) {
      if(!position) basePosition=edit.basePosition;
      position=edit.position;
    }
    if(!edit.question) continue;
    const choice=choices.get(edit.question)||{question:edit.question};
    if(edit.option!==undefined) {
      if(choice.option===undefined) choice.base=edit.base;
      choice.option=edit.option;
      if(edit.checked) choice.checked=true;
    }
    if(edit.flag!==undefined) choice.flag=edit.flag;
    choices.set(edit.question,choice);
  }
  return {sync:1,changes:[...choices.values()],position,basePosition};
}
function replayAttemptEdits(session) {
  const attempt=session.attempt;
  attempt.answers={...session.confirmed};
  attempt.flags=[...session.flags];
  session.checking.clear();
  session.localPosition=session.position;
  for(const edit of session.pending.values()) {
    if(edit.option!==undefined && !attempt.config.checked?.[edit.question]) {
      attempt.answers[edit.question]=edit.option;
      if(edit.checked) session.checking.add(edit.question);
    }
    if(edit.flag!==undefined) attempt.flags=edit.flag?[...new Set([...attempt.flags,edit.question])]:attempt.flags.filter(id=>id!==edit.question);
    if(edit.position) session.localPosition=edit.position;
  }
}
function acceptAttemptSnapshot(session,saved) {
  session.attempt=saved;
  session.confirmed={...saved.answers};
  session.flags=[...saved.flags];
  session.position=saved.config.currentQuestion||saved.items[0]?.id;
  session.checked=new Set(saved.items.filter(q=>hasParts(q)?saved.config.checked?.[q.id]:q.selectionCount>1&&answerIds(saved.answers[q.id]).length===q.selectionCount).map(q=>q.id));
  if(saved.finished) {
    dropAttemptEdits(session,[...session.pending.values()]);
    session.conflicts=[];
  }
  replayAttemptEdits(session);
}
function updateKnownAttempt(session) {
  const attempt=session.attempt;
  if(state?.user.storageId!==session.owner) return;
  const currentNumber=attempt.items.findIndex(q=>q.id===session.localPosition)+1;
  const summary={id:attempt.id,chapter:attempt.chapter,created:attempt.created,deadline:attempt.deadline,finished:attempt.finished,result:attempt.result,mode:attempt.config.mode,total:attempt.items.length,currentNumber,answered:attempt.items.filter(q=>isAnswered(q,attempt.answers[q.id])).length};
  const existing=state.history.find(entry=>entry.id===attempt.id);
  if(existing) Object.assign(existing,summary);
  else {state.history.push(summary);state.history.sort((a,b)=>b.created-a.created);}
}
function attemptSyncLabel(session) {
  if(session.conflicts.length) return 'Cùng một đáp án đã thay đổi trên hai thiết bị.';
  if(session.volatile.size) return 'Chưa lưu trên thiết bị. Giữ tab này mở cho đến khi đồng bộ.';
  if(session.error) return session.error;
  if([...session.pending.values()].some(edit=>edit.submit)) return 'Chưa xác nhận nộp. Sẽ kiểm tra lại khi có mạng.';
  if(session.pending.size) return navigator.onLine ? 'Đã lưu trên thiết bị · đang đồng bộ…' : 'Đã lưu trên thiết bị · chờ mạng.';
  return 'Đã đồng bộ';
}
function attemptConflictPanel(session) {
  const conflict=session.conflicts[0];
  if(!conflict) return '';
  const q=session.attempt.items.find(item=>item.id===conflict.question);
  if(!q) return '';
  const labels=value=>{
    const ids=answerIds(value), label=id=>q.options.find(option=>option.id===id)?.text||'Chưa chọn';
    return q.parts ? q.parts.map((part,i)=>String.fromCharCode(97+i)+'. '+label(part.optionIds.find(id=>ids.includes(id)))).join(' · ') : ids.map(label).join(', ') || 'Chưa chọn';
  };
  return '<div class="notice sync-conflict" role="group" aria-label="Chọn đáp án muốn giữ"><strong>'+esc(questionTitle(q.prompt))+'</strong><p>Trên thiết bị này: '+esc(labels(conflict.local))+'</p><p>Trên máy chủ: '+esc(labels(conflict.remote))+'</p><div class="actions"><button type="button" data-sync-choice="device">Giữ lựa chọn trên thiết bị này</button><button type="button" data-sync-choice="server">Dùng lựa chọn trên máy chủ</button></div></div>';
}

async function resolveAttemptConflict(session,choice) {
  const conflict=session.conflicts.shift();
  if(!conflict) return;
  const edits=[...session.pending.values()].filter(edit=>edit.question===conflict.question && edit.option!==undefined);
  const checked=edits.some(edit=>edit.checked);
  if(choice==='device') {
    // Record the replacement before clearing the originals in case the browser closes.
    writeAttemptEdit(session,{question:conflict.question,option:conflict.local,base:conflict.remote,checked});
  }
  dropAttemptEdits(session,edits);
  session.confirmed[conflict.question]=conflict.remote;
  replayAttemptEdits(session);
  session.error='';
  if(attemptMounted(session.attempt)) renderQuestion();
  if(!session.conflicts.length) await flushAttempt(session);
}

function updateSaveStatus(session) {
  if(!attemptMounted(session.attempt) || location.hash!=='#attempt/'+session.attempt.id) return;
  const label=main.querySelector('.save-status');
  if(label) {
    label.textContent=attemptSyncLabel(session);
    label.classList.toggle('notice',!!session.error || !!session.volatile.size);
    if(!session.error) main.querySelector('#retry-save')?.remove();
  }
}

async function flushAttempt(session) {
  clearTimeout(session.timer);
  if(session.saving) return session.saving;
  if(session.conflicts.length || !session.pending.size) return;
  session.error='';
  session.saving=(async()=>{
    while(session.pending.size && state?.user.storageId===session.owner) {
      const edits=[...session.pending.values()];
      const changes=edits.filter(edit=>!edit.submit);
      // Keep different writers in separate batches so local coalescing cannot
      // hide a disagreement between two tabs that were both offline.
      let end=changes.findIndex(edit=>edit.writer!==changes[0].writer);
      const batch=changes.slice(0,end<0?changes.length:end);
      const submit=!batch.length;
      session.finishing=submit;
      try {
        if(!navigator.onLine) throw new Error('Mất kết nối mạng.');
        const payload=submit?{}:combineAttemptEdits(batch);
        const saved=await api('attempt/'+session.attempt.id+(submit?'':'?compact=1'),payload,submit?'POST':'PATCH');
        dropAttemptEdits(session,submit?edits:batch);
        const prior=session.attempt;
        const viewed=attemptItems(prior)[attemptIndex]?.id;
        if(saved.items) {
          if(!submit && payload.changes.some(change=>change.option!==undefined && (saved.finished || saved.config.mode!=='exam') && !sameAttemptAnswer(change.option,saved.answers[change.question]))) {
            toast(saved.finished ? 'Bài đã kết thúc. Điểm dùng các đáp án máy chủ nhận trước khi nộp hoặc hết giờ.' : 'Câu đã được kiểm tra trên thiết bị khác. Đã tải lựa chọn đã chấm.');
          }
          acceptAttemptSnapshot(session,saved);
        } else {
          Object.assign(session.confirmed,saved.accepted);
          session.flags=saved.flags;
          session.position=saved.currentQuestion;
          prior.config.currentQuestion=saved.currentQuestion;
          replayAttemptEdits(session);
        }
        if(saved.finished) {
          stateLoadedAt=0;
          loadState(true).catch(()=>{});
        }
        updateKnownAttempt(session);
        if(location.hash==='#attempt/'+prior.id && activeAttempt?.id===prior.id) {
          activeAttempt=session.attempt;
          if(saved.finished) {
            // The submit is done: the result view must not draw its review
            // controls as "still submitting" (disabled until a reload).
            session.finishing=false;
            drawAttempt(saved);
            main.focus({preventScroll:true});
            window.scrollTo(0,0);
          } else if(saved.items || payload.changes.some(c=>c.question===viewed && c.option!==undefined && !sameAttemptAnswer(c.option,saved.accepted?.[viewed]))) {
            renderQuestion();
            if(payload.changes.some(c=>c.question===viewed && c.checked)) showVerdict();
          }
        }
      } catch(error) {
        if(Array.isArray(error.details?.conflicts)) {
          const sent=new Set(batch.map(edit=>edit.key));
          session.conflicts=error.details.conflicts;
          // Input may have changed again while the network request was in flight.
          // Apply those last edits onto the candidate the server already merged.
          for(const problem of session.conflicts) {
            const q=session.attempt.items.find(item=>item.id===problem.question);
            for(const edit of session.pending.values()) {
              if(sent.has(edit.key) || edit.question!==problem.question || edit.option===undefined) continue;
              if(!q.parts) {problem.local=edit.option;continue;}
              const picks=q.parts.map(part=>{
                const get=value=>part.optionIds.find(option=>answerIds(value).includes(option));
                return get(edit.base)===get(edit.option) ? get(problem.local) : get(edit.option);
              });
              problem.local=picks.filter(Boolean);
            }
          }
        }
        session.error=submit || edits.some(edit=>edit.submit) ? 'Chưa xác nhận nộp. Sẽ thử lại khi có mạng.' :
          session.volatile.size ? 'Chưa lưu được. Giữ tab này mở và thử lại.' :
          error.status ? error.message : 'Đã lưu trên thiết bị · chờ kết nối để đồng bộ.';
        if(attemptMounted(session.attempt)) renderQuestion();
        throw error;
      } finally {session.finishing=false;}
    }
  })().finally(()=>{session.saving=null;updateSaveStatus(session);});
  updateSaveStatus(session);
  return session.saving;
}

function sameAttemptAnswer(a,b) {
  const first=answerIds(a), second=answerIds(b);
  return first.length===second.length && first.every(value=>second.includes(value));
}

async function refreshAttemptFromServer() {
  const session=activeAttempt && attemptSessions.get(activeAttempt.id);
  if(!session || !attemptMounted(session.attempt) || session.attempt.finished || document.hidden || !navigator.onLine || session.saving || session.refreshing) return;
  if(session.pending.size){await flushAttempt(session);return;}
  const before=session.attempt, index=attemptIndex, changeCount=attemptOperationIndex;
  session.refreshing=true;
  try {
    const fresh=await api('attempt/'+before.id);
    if(activeAttempt!==before || session.pending.size || session.saving || index!==attemptIndex || changeCount!==attemptOperationIndex || !attemptMounted(before)) return;
    const next=fresh.items.findIndex(q=>q.id===fresh.config.currentQuestion);
    const changed=fresh.finished!==before.finished || JSON.stringify(fresh.answers)!==JSON.stringify(session.confirmed) || JSON.stringify(fresh.flags)!==JSON.stringify(session.flags) || JSON.stringify(fresh.config.checked)!==JSON.stringify(before.config.checked) || next>=0 && next!==index;
    if(!changed) return;
    acceptAttemptSnapshot(session,fresh);
    if(next>=0 && !fresh.finished) attemptIndex=next;
    drawAttempt(session.attempt);
  }finally{session.refreshing=false;}
}

const recoveringAttempts=new Set();
async function recoverOtherAttempts(owner) {
  if(!owner || !navigator.onLine || state?.user.storageId!==owner) return;
  const prefix=attemptStorePrefix(owner), ids=new Set();
  try {
    for(let i=0;i<localStorage.length;i++) {
      const key=localStorage.key(i);
      if(key?.startsWith(prefix)) ids.add(key.slice(prefix.length).split(':')[0]);
    }
  } catch {return;}
  for(const id of ids) {
    if(location.hash==='#attempt/'+id || recoveringAttempts.has(id) || attemptSessions.has(id) || state?.user.storageId!==owner) continue;
    recoveringAttempts.add(id);
    try {
      const saved=await api('attempt/'+id);
      if(state?.user.storageId===owner) await flushAttempt(sessionFor(saved));
    } catch {} finally {recoveringAttempts.delete(id);}
  }
}
