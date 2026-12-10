// Preview and commit intentionally use exactly the same record validator.
function validateImportParts(q){
  const options=new Map((Array.isArray(q.options)?q.options:[]).map(o=>[o?.id,o?.text]));
  const correct=new Set(Array.isArray(q.correct)?q.correct:[]);
  q.parts.forEach((p,i)=>{
    const ids=p?.optionIds;
    needed(typeof p?.text==='string' && p.text.trim(), 'Ý '+(i+1)+' thiếu nội dung.');
    needed(Array.isArray(ids)&&ids.length>=2&&ids.every(id=>options.get(id))&&ids.filter(id=>correct.has(id)).length===1, 'Ý '+(i+1)+' cần phương án và đúng một đáp án.');
    const labels=ids.map(id=>options.get(id));
    needed(new Set(labels).size===labels.length && (q.format!=='trueFalseGroup'||(labels.length===2&&labels[0]==='Đúng'&&labels[1]==='Sai')),'Kiểm tra lựa chọn của ý '+(i+1)+'.');
  });
}
async function importBankRecords(request,db,preview){
  const sql=(query,...params)=>db.prepare(query).bind(...params);
  const data=await jsonBody(request,true),records=Array.isArray(data)?data:[data];
  needed(records.length>0&&records.length<=100,'Mỗi lần nhập từ 1 đến 100 câu.');
  const editing=!Array.isArray(data) && !!data.id;
  needed(!editing || typeof data.id==='string','Dữ liệu gửi lên không hợp lệ.');
    // Chapters, uploaded documents, the prompts already in these chapters and
    // the edited question load in one round trip.
    const recordChapters=[...new Set(records.map(q=>q?.chapter).filter(chapter=>typeof chapter==='string'))];
    const [chapterRows,docRows,storedRows,[found]=[]]=(await db.batch([
      sql('SELECT id FROM chapters'),sql('SELECT id,chapter FROM documents'),
      sql('SELECT chapter,kind,normalized FROM questions WHERE chapter IN (SELECT value FROM json_each(?))',JSON.stringify(recordChapters)),
      ...(editing ? [sql("SELECT q.*,COALESCE((SELECT id FROM question_edits WHERE question=q.id ORDER BY rowid DESC LIMIT 1),'') AS editVersion FROM questions q WHERE q.id=?",data.id)] : [])
    ])).map(result=>result.results||[]);
    const chapters = new Set(chapterRows.map(c=>c.id));
    // Source files listed by the content count before they are uploaded (the
    // pages skip them until then); an uploaded row names its own chapter.
    const docs = new Map([...sourceDocuments().map(d=>[d.id,d.chapter]),...docRows.map(d=>[d.id,d.chapter])]);
    const identity=(q)=>q && typeof q==='object' && chapters.has(q.chapter) && typeof q.prompt==='string' ? JSON.stringify([q.chapter,q.kind,norm(q.prompt.trim())]) : null;
    const existing=new Set(storedRows.map(q=>JSON.stringify([q.chapter,q.kind,q.normalized])));
    const prior = editing ? found || null : null;
    if (editing) needed(prior,'Không tìm thấy câu hỏi.',404);
    if(prior&&data.editVersion!==undefined)needed(prior.editVersion===data.editVersion,'Câu hỏi đã được sửa ở nơi khác. Sao chép phần vừa soạn rồi mở lại phiên bản mới để đối chiếu.',409);
    const previous=prior && showChoices(prior);
    const previousOptions=previous?.options || [];
    if (previous?.parts) needed(data.parts,'Giữ các ý khi sửa câu hỏi nhóm.');
    const makeStatement=(q,i)=>{
      needed(q && typeof q==='object','Câu hỏi phải là một đối tượng JSON.');
      const label='Câu '+(i+1)+': ';
      const prompt = textWithin(q.prompt,16000,label+'nội dung câu hỏi'), kind = q.kind, tier = q.tier;
      needed(prompt && chapters.has(q.chapter) && ['quiz','essay'].includes(kind) && ['main','extra'].includes(tier),'Kiểm tra nội dung, môn/chương và phân loại của câu '+(i+1)+'.');
      if(q.parts && Array.isArray(q.parts)) validateImportParts(q);
      const grouped = q.parts || q.format ? bankGroup(q,label) : null;
      const options = grouped ? grouped.options : kind === 'quiz' && Array.isArray(q.options) ? q.options.map((option,k) => {
        const text=textWithin(typeof option==='string'?option:option?.text,3000,label+'phương án '+(k+1));
        return {id:previousOptions.find(o=>o.text===text)?.id || uid(), text};
      }) : [];
      const correctIndices = Array.isArray(q.correctIndices) ? q.correctIndices : Number.isInteger(q.correctIndex) ? [q.correctIndex] : selectedIds(q.correct).map(id=>q.options?.findIndex?.(option=>option?.id===id));
      if (kind === 'quiz' && !grouped) needed(options.length>=2 && options.length<=6 && options.every(o=>o.text) && new Set(options.map(o=>norm(o.text))).size===options.length && correctIndices.length>0 && new Set(correctIndices).size===correctIndices.length && correctIndices.every(i=>Number.isInteger(i)&&options[i]),'Câu '+(i+1)+' cần 2–6 phương án khác nhau và ít nhất một đáp án đúng.');
      const correctIds = grouped ? grouped.parts.map(p=>p.optionIds.find(id=>q.correct.includes(id))) : correctIndices.map(i=>options[i]?.id).filter(Boolean);
      const sources = Array.isArray(q.sources) ? [...new Set(q.sources)] : [];
      // IDs already on the edited question (same chapter) stay as they are;
      // only newly added ones must be source files of this chapter.
      const kept = new Set(prior && prior.chapter===q.chapter ? parse(prior.sources||'[]') : []);
      needed(sources.every(id=>typeof id==='string' && (kept.has(id) || docs.get(id)===q.chapter)),'Tài liệu nguồn phải thuộc cùng chương.');
      const explanation = longText(q.explanation||'');
      const code=str(q.code??prior?.code??'',100)||(kind==='essay'?'TL-'+uid().slice(0,8):'');
      const points=q.key_points??parse(prior?.key_points||'[]');
      needed(Array.isArray(points)&&points.length<=100&&points.every(v=>typeof v==='string'&&v.trim()&&v.length<=10000),'Các ý chính phải là danh sách văn bản.');
      if (kind === 'essay') needed(explanation,'Câu tự luận cần nội dung trả lời tham khảo.');
      const fields = [q.chapter,kind,tier,prompt,norm(prompt),explanation,JSON.stringify(grouped || options),correctIds.length>1?JSON.stringify(correctIds):correctIds[0] ?? null,JSON.stringify(sources),code,JSON.stringify(points)];
      if (!Array.isArray(data) && q.id) return sql("UPDATE questions SET chapter=?,kind=?,tier=?,prompt=?,normalized=?,explanation=?,options=?,correct=?,sources=?,code=?,key_points=? WHERE id=? AND COALESCE((SELECT id FROM question_edits WHERE question=? ORDER BY rowid DESC LIMIT 1),'')=?",...fields,q.id,q.id,prior.editVersion);
      return sql('INSERT INTO questions (id,chapter,kind,tier,prompt,normalized,explanation,options,correct,sources,code,key_points) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'+(Array.isArray(data)?' ON CONFLICT(chapter,kind,normalized) DO NOTHING':''),uid(),...fields);
    };

  if(preview){
    needed(Array.isArray(data),'Gửi một danh sách câu cần xem trước.');
    const seen=new Set(existing);
    return json({rows:records.map((q,i)=>{
      // A prompt already in the bank is a duplicate before anything else,
      // so an exported file reads as "already there", not as invalid.
      const key=identity(q);
      if(key && existing.has(key)) return {status:'duplicate',key};
      try{
        makeStatement(q,i);
        const duplicate=seen.has(key);seen.add(key);
        return {status:duplicate?'duplicate':'ready',key};
      }catch(error){return {status:'invalid',error:error.message};}
    })});
  }
  // A list skips records already in the bank before validating the rest
  // (each new record must still be valid); in-list repeats are ignored below.
  const fresh=records.map((q,i)=>[q,i]).filter(([q])=>!Array.isArray(data) || !existing.has(identity(q)));
  const statements=fresh.map(([q,i])=>makeStatement(q,i));
  if(prior){
    const reason=longText(data.editReason||'Cập nhật nội dung câu hỏi.',2000);
    statements.push(sql('INSERT INTO question_edits (id,question,created,reason,previous_json) SELECT ?,?,?,?,? WHERE changes()>0',uid(),prior.id,Date.now(),reason,JSON.stringify(prior)));
  }
  const result=statements.length ? await db.batch(statements) : [];
  if(prior)needed(result[0].meta?.changes,'Có bản sửa mới hơn. Mở lại câu hỏi để đối chiếu.',409);
  return json({saved:result.slice(0,fresh.length).reduce((n,row)=>n+(row.meta.changes||0),0),duplicates:records.length-fresh.length});
}
