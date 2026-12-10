const essayStatuses=['unseen','learning','viewed','answered','mastered','review'];
const longText=(value,max=500000)=>{needed(typeof value==='string','Dữ liệu không hợp lệ.');needed(value.length<=max,'Nội dung vượt giới hạn '+max+' ký tự; chưa lưu, không cắt bớt.');return value.trim();};
async function unresolvedQuestions(db,owner,chapter) {
  const rows=await list(db.prepare('SELECT '+progressColumns(true)+' FROM attempts WHERE owner=? AND finished IS NOT NULL'+(chapter?' AND chapter=?':'')+' ORDER BY created ASC,rowid ASC').bind(...(chapter?[owner,chapter]:[owner])));
  return studyProgress(rows).unresolved;
}
async function studyApi(request,env,path,owner,isAdmin) {
  const method=request.method, [group,id,action]=path.split('/');
  const sql=(q,...args)=>env.DB.prepare(q).bind(...args);
  // Read-only views fetch the existence check and rows in one D1 round trip.
  const pair=async(first,second)=>(await env.DB.batch([first,second])).map(result=>result.results||[]);
  if(group==='editorial'){
    if(method==='POST'&&!id){
      const d=await jsonBody(request);
      const original=str(d.question,100),legacy=retiredParts.get(original);
      const q=await sql('SELECT id,chapter,prompt,options FROM questions WHERE id=?',legacy?.groupId||original).first();
      needed(q,'Câu hỏi này đã được chuyển hoặc xóa.',404);
      const part=legacy?.partIndex??d.part??-1, parts=showChoices(q).parts||[];
      needed(Number.isInteger(part)&&part>=-1&&part<parts.length,'Ý được chọn không thuộc câu hỏi.');
      const note=longText(d.note||'',2000);needed(note,'Hãy ghi điều cần kiểm tra.');
      needed(typeof d.id==='string'&&/^[a-f0-9-]{36}$/i.test(d.id),'Phiếu rà soát không hợp lệ.');
      await sql('INSERT INTO editorial_flags (id,owner,question,part,chapter,prompt,part_text,note,created) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',d.id,owner,q.id,part,q.chapter,q.prompt,parts[part]?.text||'',note,Date.now()).run();
      return json({ok:true});
    }
    needed(isAdmin,'Chỉ chủ trang được xử lý ghi chú.',403);
    if(method==='GET'&&!id){
      const url=new URL(request.url),closed=url.searchParams.get('status')==='closed',page=Math.max(0,Math.min(100000,Math.floor(Number(url.searchParams.get('page'))||0)));
      const rows=await list(sql('SELECT f.id,f.question,f.chapter,f.part,f.prompt,f.part_text,f.note,f.created,f.closed,f.resolution,q.sources,q.kind FROM editorial_flags f LEFT JOIN questions q ON q.id=f.question WHERE f.closed IS '+(closed?'NOT NULL':'NULL')+' ORDER BY f.created DESC,f.id LIMIT 21 OFFSET ?',page*20));
      return json({more:rows.length>20,items:rows.slice(0,20).map(r=>({...r,sources:parse(r.sources||'[]')}))});
    }
    if(method==='PATCH'&&id){
      const d=await jsonBody(request), resolution=longText(d.resolution||'',2000);
      needed(resolution,'Ghi lại kết quả đối chiếu trước khi đóng.');
      const done=await sql('UPDATE editorial_flags SET closed=?,resolution=? WHERE id=? AND closed IS NULL',Date.now(),resolution,id).run();
      needed(done.meta?.changes,'Ghi chú đã đóng hoặc không tồn tại.',409);return json({ok:true});
    }
  }
  if(group==='question-edits'&&id&&method==='GET'){
    needed(isAdmin,'Chỉ chủ trang được xem lịch sử biên tập.',403);
    if(action){
      const edit=await sql('SELECT rowid,previous_json FROM question_edits WHERE id=? AND question=?',action,id).first();needed(edit,'Không tìm thấy lần chỉnh sửa.',404);
      const [[next],[current]]=await pair(sql('SELECT previous_json FROM question_edits WHERE question=? AND rowid>? ORDER BY rowid LIMIT 1',id,edit.rowid),sql('SELECT * FROM questions WHERE id=?',id));
      const readable=row=>row&&({...showChoices(row),correct:decodedCorrect(row.correct),key_points:parse(row.key_points),sources:parse(row.sources)});
      return json({before:readable(parse(edit.previous_json)),after:readable(next?parse(next.previous_json):current)||null});
    }
    return json(await list(sql('SELECT id,created,reason FROM question_edits WHERE question=? ORDER BY rowid DESC LIMIT 20',id)));
  }
  if(group==='quiz-answers'&&method==='GET'){
    const chapter=new URL(request.url).searchParams.get('chapter');
    // Exam keys never reach the browser before submission: while the learner
    // has an open exam in this chapter the key page is refused (same round trip).
    const [found,rows,openExam=[]]=(await env.DB.batch([sql('SELECT id FROM chapters WHERE id=?',chapter),sql("SELECT id,chapter,tier,prompt,options,correct,explanation,sources FROM questions WHERE chapter=? AND kind='quiz' ORDER BY CASE tier WHEN 'main' THEN 0 ELSE 1 END,rowid",chapter),
      ...(isAdmin?[]:[sql("SELECT id FROM attempts WHERE owner=? AND chapter=? AND finished IS NULL AND deadline>? AND json_extract(config,'$.mode')='exam' LIMIT 1",owner,chapter,Date.now())])])).map(result=>result.results||[]);
    needed(found.length,'Không tìm thấy chương.',404);
    needed(!openExam.length,'Bạn đang làm bài thi của chương này. Đáp án mở sau khi nộp bài.',403);
    const active=visibleQuestions(rows);
    if (chapter?.startsWith('requirements-')) active.sort((a,b)=>(sourcePositions.get(a.id)??Infinity)-(sourcePositions.get(b.id)??Infinity));
    return json(active.map(q=>({...showChoices(q),correct:decodedCorrect(q.correct),sources:parse(q.sources)})));
  }
  if(group==='essay-answers'&&method==='GET'){
    const chapter=new URL(request.url).searchParams.get('chapter');
    const [found,rows]=await pair(sql('SELECT id FROM chapters WHERE id=?',chapter),sql("SELECT id,code,tier,prompt,explanation,key_points,sources FROM questions WHERE chapter=? AND kind='essay' ORDER BY CASE tier WHEN 'main' THEN 0 ELSE 1 END,rowid",chapter));
    needed(found.length,'Không tìm thấy chương.',404);
    return json(rows.map(q=>({...q,key_points:parse(q.key_points),sources:parse(q.sources)})));
  }
  if(group==='essay'&&id){
    const [[q],[old]]=await pair(sql("SELECT * FROM questions WHERE id=? AND kind='essay'",id),sql('SELECT * FROM essays WHERE owner=? AND question=?',owner,id));needed(q,'Không tìm thấy câu tự luận.',404);
    if(method==='GET')return json({...q,key_points:parse(q.key_points),sources:parse(q.sources),draft:old?.draft||'',learned:old?.learned||0,status:old?.learned?'mastered':old?.status||'unseen',viewed_at:old?.viewed_at,answered_at:old?.answered_at,updated_at:old?.updated_at||0,assessment:parse(old?.assessment||'[]')});
    if(method==='POST'){
      const data=await jsonBody(request), oldRevision=old?.updated_at||0, now=Math.max(Date.now(),oldRevision+1);
      if(data.account!==undefined)needed(data.account===owner,'Đăng nhập lại vào tài khoản của bản nháp để đồng bộ.',403);
      const status=data.status??(data.learned!==undefined?(data.learned?'mastered':'learning'):old?.status||'unseen');needed(essayStatuses.includes(status),'Trạng thái không hợp lệ.');
      if(data.draft!==undefined){needed(typeof data.draft==='string','Dữ liệu không hợp lệ.');needed(data.draft.length<=500000,'Bài viết vượt giới hạn 500.000 ký tự.');}
      const draft=data.draft===undefined?old?.draft||'':data.baseRevision===undefined?longText(data.draft):data.draft;
      const assessment=data.assessment===undefined?parse(old?.assessment||'[]'):data.assessment;
      const points=parse(q.key_points);needed(Array.isArray(assessment)&&assessment.length<=points.length&&assessment.every(v=>typeof v==='boolean'),'Bảng tự đánh giá không hợp lệ.');
      const viewed=data.viewed?old?.viewed_at||now:old?.viewed_at||null;
      const answered=draft.trim()?old?.answered_at||now:old?.answered_at||null;
      const conflict=()=>json({error:'Bài tự luận đã thay đổi trên thiết bị khác. Chọn bản cần giữ.',revision:oldRevision},409);
      if(data.baseRevision!==undefined && data.baseRevision!==oldRevision){
        if(draft===(old?.draft||'') && status===(old?.status||'unseen') && JSON.stringify(assessment)===(old?.assessment||'[]') && (!data.viewed||old?.viewed_at))return json({ok:true,updated_at:oldRevision,status,viewed_at:old?.viewed_at,answered_at:old?.answered_at});
        return conflict();
      }
      const saved=await sql('INSERT INTO essays (owner,question,draft,learned,status,viewed_at,answered_at,assessment,updated_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,question) DO UPDATE SET draft=excluded.draft,learned=excluded.learned,status=excluded.status,viewed_at=excluded.viewed_at,answered_at=excluded.answered_at,assessment=excluded.assessment,updated_at=excluded.updated_at WHERE essays.updated_at=?',owner,id,draft,status==='mastered'?1:0,status,viewed,answered,JSON.stringify(assessment),now,oldRevision).run();
      if(!saved.meta?.changes)return conflict();
      return json({ok:true,updated_at:now,status,viewed_at:viewed,answered_at:answered});
    }
  }
  if(group==='mistakes'&&method==='GET')return json({ids:await unresolvedQuestions(env.DB,owner,new URL(request.url).searchParams.get('chapter'))});
  if(['subjects','chapters','documents'].includes(group)&&['PATCH','DELETE'].includes(method)){
    needed(isAdmin,'Chỉ chủ website có quyền quản lý nội dung.',403);
    if(group==='chapters'&&id==='order'&&method==='PATCH'){
      const {subject,ids}=await jsonBody(request);needed(typeof subject==='string','Thứ tự phải chứa đủ chương của cùng môn.');const actual=await list(sql('SELECT id FROM chapters WHERE subject=?',subject));
      needed(Array.isArray(ids)&&new Set(ids).size===ids.length&&ids.length===actual.length&&actual.every(c=>ids.includes(c.id)),'Thứ tự phải chứa đủ chương của cùng môn.');
      await env.DB.batch(ids.map((id,i)=>sql('UPDATE chapters SET position=? WHERE id=? AND subject=?',i,id,subject)));return json({ok:true});
    }
    if(group==='documents'&&method==='DELETE')return null;
    const existing=await sql('SELECT * FROM '+group+' WHERE id=?',id).first();needed(existing,'Không tìm thấy mục.',404);
    if(method==='PATCH'){
      const d=await jsonBody(request),title=str(d.title,180);needed(title,'Hãy nhập tên.');
      if(group==='subjects')await sql('UPDATE subjects SET title=?,description=?,icon=? WHERE id=?',title,longText(d.description||'',20000),str(d.icon||'▤',8),id).run();
      if(group==='chapters')await sql('UPDATE chapters SET title=?,overview=? WHERE id=?',title,longText(d.overview||'',100000),id).run();
      if(group==='documents')await sql('UPDATE documents SET title=? WHERE id=?',title,id).run();
    }else{
      if(group==='subjects')needed(!(await sql('SELECT id FROM chapters WHERE subject=? LIMIT 1',id).first()),'Môn còn chương; hãy chuyển hoặc xóa các chương trống trước.',409);
      if(group==='chapters')for(const table of ['questions','documents','attempts'])needed(!(await sql('SELECT id FROM '+table+' WHERE chapter=? LIMIT 1',id).first()),'Chương còn câu hỏi, tài liệu hoặc lịch sử. Không xóa để tránh mất dữ liệu.',409);
      // The marker keeps a later content revision from re-creating it.
      await env.DB.batch([sql('DELETE FROM '+group+' WHERE id=?',id),sql('INSERT OR IGNORE INTO content_imports (revision,imported_at) VALUES (?,?)',(group==='chapters'?'deleted-chapter:':'deleted-subject:')+id,Date.now())]);
    }return json({ok:true});
  }
  if(group==='backups'){
    needed(isAdmin,'Chỉ chủ website được sao lưu và khôi phục.',403);
    const portable=await portableBackupApi(request,env,path,owner);
    if(portable)return portable;
    const tables=backupTables;
    if(method==='GET'&&!id)return json(await list(sql('SELECT id,title,created,file_count FROM backups ORDER BY created DESC')));
    if(method==='POST'&&!id){
      const id=uid(),key='backups/'+id+'/data.json';
      const snapshot=await env.DB.batch(tables.map(t=>sql('SELECT * FROM '+t)));
      const data=Object.fromEntries(tables.map((t,i)=>[t,snapshot[i].results]));
      const files={};
      for(const doc of data.documents){const object=await env.BUCKET.get(doc.storage_key);needed(object,'Thiếu tệp nguồn: '+doc.filename,409);const copy='backups/'+id+'/'+doc.id;await env.BUCKET.put(copy,object.body);files[doc.id]=copy;}
      const manifest={version:1,created:Date.now(),data,files};await env.BUCKET.put(key,JSON.stringify(manifest));
      await sql('INSERT INTO backups VALUES (?,?,?,?,?,?)',id,manifest.created,owner,'Bản sao '+new Date(manifest.created).toISOString(),key,data.documents.length).run();return json({ok:true,id});
    }
    const backup=await sql('SELECT * FROM backups WHERE id=?',id).first();needed(backup,'Không tìm thấy bản sao.',404);
    const object=await env.BUCKET.get(backup.storage_key);needed(object,'Không tìm thấy dữ liệu sao lưu.',404);
    if(method==='GET')return new Response(object.body,{headers:{'Content-Type':'application/json','Content-Disposition':'attachment; filename="viet-quiz-backup-'+id+'.json"','Cache-Control':'no-store'}});
    if(method==='POST'&&action==='restore'){
      let manifest;try{manifest=await new Response(object.body).json();}catch{manifest=null;}
      needed(manifest?.version===1&&validBackupTables(manifest.data)&&Array.isArray(manifest.data.documents)&&manifest.files&&typeof manifest.files==='object','Bản sao không tương thích.');
      // Everything that can be checked comes before the recovery point: row
      // keys, conflicts with current titles/prompts, and the backup's files.
      const [subjects,chapters,questions,documents]=(await env.DB.batch([sql('SELECT id,title FROM subjects'),sql('SELECT id,subject,title FROM chapters'),sql('SELECT id,chapter,kind,normalized FROM questions'),sql('SELECT id,chapter,storage_key FROM documents')])).map(result=>result.results||[]);
      const plan=restorePlan(manifest.data,{subjects,chapters,questions,documents}),infos=new Map();
      for(const table of tables){const info=await list(sql('PRAGMA table_info('+table+')'));restoreStatements(sql,table,info,plan.data[table]??[]);infos.set(table,info);}
      for(const doc of plan.data.documents)needed(Object.hasOwn(manifest.files,doc.id)&&await r2Exists(env,manifest.files[doc.id]),'Thiếu tệp trong bản sao.',409);
      // Keep a recovery point before restoring; imported records merge by ID.
      const checkpoint=await studyApi(new Request(new URL('/api/backups',request.url),{method:'POST',headers:request.headers}),env,'backups',owner,isAdmin);needed(checkpoint.ok,'Không tạo được bản sao trước khôi phục.',409);
      const created=[],replaced=[],current=new Map(documents.map(d=>[d.id,d.storage_key])),holders=new Map(documents.map(d=>[d.storage_key,d.id]));
      try{
        // A file whose bytes are already stored keeps its key; other files are
        // stored once under their SHA-256 (or per document if that key is taken).
        for(const doc of plan.data.documents){
          const file=await env.BUCKET.get(manifest.files[doc.id]);needed(file,'Thiếu tệp trong bản sao.',409);
          const bytes=await new Response(file.body).arrayBuffer(),hash=await sha256Hex(bytes),now=current.get(doc.id);
          if(now!==undefined&&await storedSha256(env,now)===hash){doc.storage_key=now;continue;}
          const shared='restored/sha256/'+hash,holder=holders.get(shared);
          const key=holder===undefined||holder===doc.id?shared:'restored/'+backup.id+'/'+encodeURIComponent(doc.id);
          if(!(await r2Exists(env,key))){await env.BUCKET.put(key,bytes,key===shared?{sha256:hash}:undefined);created.push(key);}
          if(now!==undefined)replaced.push(now);
          holders.set(key,doc.id);doc.storage_key=key;
        }
        await env.DB.batch(tables.flatMap(table=>restoreStatements(sql,table,infos.get(table),plan.data[table]??[])));
      }catch(error){
        // A failed restore leaves no new files behind.
        await Promise.all(created.map(key=>env.BUCKET.delete(key).catch(()=>{})));
        throw error;
      }
      // Replaced files are in the recovery point; nothing refers to them now.
      for(const key of replaced)if(!/^(backups|portable)\//.test(key))await env.BUCKET.delete(key).catch(()=>{});
      return json({ok:true,skipped:plan.skipped.length,skippedRows:plan.skipped.slice(0,50)});
    }
  }
  return null;
}
