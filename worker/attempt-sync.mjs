// Merge only the fields touched by a device. Two devices can work on different
// statements of one parent without either replacing the whole group's answer.
function comparePicks(a, b) {
  const first=selectedIds(a), second=selectedIds(b);
  return first.length===second.length && first.every(id=>second.includes(id));
}
function reconcilePick(question, base, mine, theirs) {
  if (!question.parts) {
    const conflict=!comparePicks(theirs,base) && !comparePicks(theirs,mine) && !comparePicks(base,mine);
    return {value:comparePicks(mine,base) ? theirs ?? [] : mine, conflict};
  }
  const value=[];
  let conflict=false;
  for (const part of question.parts) {
    const pick=answer=>part.optionIds.find(id=>selectedIds(answer).includes(id));
    const before=pick(base), local=pick(mine), remote=pick(theirs);
    if (remote!==before && local!==before && remote!==local) conflict=true;
    const chosen=local===before ? remote : local;
    if (chosen) value.push(chosen);
  }
  return {value,conflict};
}

async function syncAttemptChanges(db, entry, owner, payload) {
  const items=JSON.parse(entry.items), changes=payload.changes;
  needed(Array.isArray(changes) && changes.length<=100 && (changes.length || payload.position) && changes.every(change=>change && typeof change==='object'),'Thay đổi bài làm không hợp lệ.');
  needed(!payload.position || items.some(q=>q.id===payload.position),'Vị trí câu không thuộc bài này.');
  needed(new Set(changes.map(c=>c?.question)).size===changes.length,'Câu bị lặp trong một lần lưu.');
  for (let retry=0; retry<5; retry++) {
    if (entry.finished || (entry.deadline && Date.now()>=entry.deadline)) return null;
    const config=JSON.parse(entry.config), answers=JSON.parse(entry.answers), flags=new Set(JSON.parse(entry.flags));
    const accepted={}, conflicts=[];
    let reveal=false;
    for (const change of changes) {
      const {question,option,checked,flag}=change, q=items.find(item=>item.id===question);
      needed(q,'Câu hỏi không thuộc bài làm.');
      if (checked) needed(q.parts && option!==undefined && config.mode!=='exam','Chỉ kiểm tra được câu nhóm ở chế độ luyện tập.');
      if (option!==undefined) {
        const picks=selectedIds(option);
        needed((typeof option==='string' || Array.isArray(option)) && new Set(picks).size===picks.length && picks.every(value=>q.options.some(o=>o.id===value)) && (selectedIds(q.correct).length>1 || picks.length<=1),'Phương án không hợp lệ.');
        if (q.parts) needed(Array.isArray(option) && q.parts.every(part=>part.optionIds.filter(id=>picks.includes(id)).length<=1),'Mỗi ý chỉ được chọn một phương án.');
        // The base is an answer this server sent, so it names known options only.
        needed(selectedIds(change.base).every(value=>q.options.some(o=>o.id===value)),'Thay đổi bài làm không hợp lệ.');
        const remote=answers[question] ?? [];
        const merged=reconcilePick(q,change.base,option,remote);
        const practiceSingleLocked=config.mode!=='exam' && !q.parts && selectedIds(q.correct).length===1 && selectedIds(remote).length>0 && !comparePicks(remote,option);
        if (config.checked?.[question] || practiceSingleLocked) {
          // A checked practice group is immutable even if an older tab races the reveal.
          accepted[question]=remote;
          reveal=true;
        } else {
          if (merged.conflict) conflicts.push({question,remote,local:merged.value});
          answers[question]=merged.value;
          accepted[question]=merged.value;
          if (checked) {
            needed(selectedIds(merged.value).length===q.parts.length,'Hãy trả lời đủ các ý trước khi kiểm tra.');
            (config.checked??={})[question]=1;
            reveal=true;
          }
        }
      }
      if (typeof flag==='boolean') {
        if (flag) flags.add(question); else flags.delete(question);
      }
    }
    if (conflicts.length) return json({error:'Một đáp án đã thay đổi trên thiết bị khác. Hãy chọn phiên bản muốn giữ.',conflicts},409);
    // A lagging navigation event must not replace a newer remote position.
    // Accept moves from the known parent, repeats, and brand new attempts.
    const previous=config.currentQuestion || items[0]?.id;
    if (payload.position && (!payload.basePosition || previous===payload.basePosition || previous===payload.position)) {
      config.currentQuestion=payload.position;
      config.currentNumber=items.findIndex(q=>q.id===payload.position)+1;
    }
    const updated={answers:JSON.stringify(answers),flags:JSON.stringify([...flags]),config:JSON.stringify(config)};
    const commit=await db.prepare('UPDATE attempts SET answers=?,flags=?,config=? WHERE id=? AND owner=? AND finished IS NULL AND (deadline IS NULL OR deadline>?) AND answers=? AND flags=? AND config=?').bind(updated.answers,updated.flags,updated.config,entry.id,owner,Date.now(),entry.answers,entry.flags,entry.config).run();
    if (commit.meta.changes) {
      if (reveal) return json(publicAttempt({...entry,...updated}));
      return json({ok:true,id:entry.id,finished:null,accepted,flags:[...flags],currentQuestion:config.currentQuestion || items[0]?.id});
    }
    entry=await db.prepare('SELECT * FROM attempts WHERE id=? AND owner=?').bind(entry.id,owner).first();
    needed(entry,'Không tìm thấy bài làm.',404);
  }
  return json({error:'Bài đang được cập nhật. Hãy thử đồng bộ lại.'},409);
}
