const json = (data, status = 200) => Response.json(data, {status, headers:{'Cache-Control':'no-store'}});
const uid = () => crypto.randomUUID();
const parse = JSON.parse;
// A malformed "[..." string from a client is just an unknown option ID.
const pickList = value => { try { const list = parse(value); return Array.isArray(list) ? list : [value]; } catch { return [value]; } };
const selectedIds = value => Array.isArray(value) ? value : !value ? [] : typeof value==='string' && value.startsWith('[') ? pickList(value) : [value];
const matchesAnswer = (answer, correct) => {
  const a=selectedIds(answer), b=selectedIds(correct);
  return a.length===b.length && a.length>0 && a.every(id=>b.includes(id));
};
const decodedCorrect = value => selectedIds(value).length>1 ? selectedIds(value) : value;
const needed = (condition, message, status = 400) => { if (!condition) throw Object.assign(new Error(message), {status}); };
const str = (value, max = 16000) => typeof value === 'string' ? value.trim().slice(0,max) : '';
// Imported/edited question text is refused, not cut, when it is too long.
const textWithin = (value, max, label) => {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  needed(text.length <= max, label+' vượt giới hạn '+max+' ký tự; chưa lưu, không cắt bớt.');
  return text;
};
const invalidInput = 'Dữ liệu gửi lên không hợp lệ.';
// Malformed JSON, null, primitives (and arrays unless allowed) are the
// client's mistake: 400 with one message, never a 500.
async function jsonBody(request, allowList = false) {
  let data;
  try { data = await request.json(); } catch { needed(false, invalidInput); }
  needed(data !== null && typeof data === 'object' && (allowList || !Array.isArray(data)), invalidInput);
  return data;
}
async function formBody(request) {
  try { return await request.formData(); } catch { needed(false, invalidInput); }
}
const norm = value => value.normalize('NFC').toLocaleLowerCase('vi').replace(/\s+/g,' ');
const list = async statement => (await statement.all()).results;
const shuffle = items => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};
// "Tất cả": each tier in proportion to its pool (rounded, within what
// exists), shuffled within the tier, main questions before extra ones.
function tierPick(questions, count) {
  const main=shuffle(questions.filter(q=>q.tier==='main')), extra=shuffle(questions.filter(q=>q.tier!=='main'));
  const total=Math.min(count,questions.length);
  const mainShare=Math.min(main.length,Math.round(total*main.length/questions.length));
  const extraShare=Math.min(extra.length,total-mainShare);
  return [...main.slice(0,total-extraShare),...extra.slice(0,extraShare)];
}
// Binary questions use their fixed labels as options, including in saved quizzes.
function truthPair(options) {
  return options.length === 2 && ['Đúng','Sai'].every(label => options.some(option => option.text === label));
}
function attemptOptions(options) {
  if (!truthPair(options)) return shuffle(options);
  return options[0].text === 'Đúng' ? options : options.reverse();
}
const fileKinds = {pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',txt:'text/plain; charset=utf-8',md:'text/plain; charset=utf-8',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'};
const graded = (attempt,items,answers) => {
  const correct = items.filter(q => matchesAnswer(answers[q.id],q.correct)).length;
  const unanswered = items.filter(q => !selectedIds(answers[q.id]).length).length;
  return {correct, unanswered, wrong:items.length-correct-unanswered, total:items.length, seconds:Math.max(0, Math.round((Math.min(attempt.deadline || attempt.finished, attempt.finished)-attempt.created)/1000)), score:Math.round(correct/items.length*100)/10};
};
const publicAttempt = result => {
  const {studyOutcomes:internalOutcomes,...config}=parse(result.config);
  // Practice can grade locally as soon as an option is selected. Exam keys
  // remain server-only until submission (including PATCH responses).
  const reveal=!!result.finished || config.mode!=='exam';
  return {
    ...result, config,
    flags:parse(result.flags), answers:parse(result.answers),
    result:result.result ? parse(result.result) : null,
    items:parse(result.items).map(({correct,explanation,...q})=>{
      const selectionCount=selectedIds(correct).length;
      if (reveal && (!q.parts || result.finished || config.checked?.[q.id])) {
        return {...q,correct:decodedCorrect(correct),explanation:explanation?.startsWith('Đáp án theo phần được đánh dấu') && courseExplanations[q.id] ? courseExplanations[q.id] : explanation,selectionCount};
      }
      // Part explanations stay hidden; `index` (source position) only names the part in content reports.
      if (q.parts) q.parts=q.parts.map(({text,optionIds,index})=>({text,optionIds,...(index===undefined?{}:{index})}));
      return {...q,selectionCount};
    })
  };
};

function requestUser(request,env) {
  const email = request.headers.get('oai-authenticated-user-email') || '';
  const isAdmin = !!env.QUIZ_OWNER_EMAIL && email.toLowerCase() === env.QUIZ_OWNER_EMAIL.toLowerCase();
  return {email,isAdmin};
}

async function learnerState(request,env,owner,compact) {
  const db=env.DB, sql=(query,...args)=>db.prepare(query).bind(...args);
  const {email,isAdmin}=requestUser(request,env);
  // The content import creates the subjects and chapters; a failed import
  // still serves what is stored (and is retried by the next request).
  await ensureCourseContentOrLog(env);
  // One D1 batch = one round trip for the whole catalog and learner state.
  const rows = (await db.batch([
    sql('SELECT * FROM subjects ORDER BY rowid'),sql('SELECT * FROM chapters ORDER BY position,rowid'),
    sql(`SELECT id,chapter,kind,tier,prompt,code,
      CASE WHEN json_extract(options,'$.format')='trueFalseGroup' THEN 1 WHEN json_array_length(options)=2
        AND json_extract(options,'$[0].text') IN ('Đúng','Sai')
        AND json_extract(options,'$[1].text') IN ('Đúng','Sai')
        AND json_extract(options,'$[0].text') <> json_extract(options,'$[1].text')
      THEN 1 ELSE 0 END AS isTrueFalse FROM questions ORDER BY rowid`),
    sql('SELECT id,chapter,title,filename,mime FROM documents ORDER BY rowid'),
    // mode/total/answered/deadline let the home page name the attempt to resume.
    sql(`SELECT id,chapter,created,finished,result,deadline,json_extract(config,'$.mode') AS mode,json_extract(config,'$.currentNumber') AS currentNumber,COALESCE(json_extract(result,'$.total'),json_array_length(items)) AS total,
      CASE WHEN finished IS NULL THEN (SELECT count(*) FROM json_each(attempts.answers) AS a
        WHERE (a.type='text' AND a.value<>'') OR (a.type='array' AND json_array_length(a.value)>=
          coalesce(json_extract(config,'$.partCounts."' || a.key || '"'),1))) END AS answered,
      ${progressColumns(compact)} FROM attempts WHERE owner=? ORDER BY created DESC,rowid DESC`,owner),
    sql('SELECT question,learned,status,viewed_at,answered_at,updated_at FROM essays WHERE owner=?',owner),sql('SELECT name FROM profiles WHERE id=?',owner)
  ])).map(result => result.results || []);
  const [subjects,chapters,questions,documents,history,essays,[profile]] = rows;
  let name = request.headers.get('oai-authenticated-user-full-name') || '';
  if (request.headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') {
    try {name=decodeURIComponent(name);} catch {name='';}
  }
  const progress=studyProgress(history.filter(entry=>entry.finished).reverse());
  progress.learned.push(...essays.filter(essay=>essay.learned).map(essay=>essay.question));
  const summaries = history.map(({items, answers, outcomes, result, ...entry}) => {
    return {...entry, result:result && parse(result), ...(compact ? {} : {answers:answers && parse(answers), items:items && parse(items)})};
  });
  const catalog=visibleQuestions(questions);
  if (compact) for (const q of catalog) {
    // Quiz titles are used on the learner's mistake list. Essays also
    // need titles and codes in their chapter lists and home shortcuts.
    if (q.kind==='quiz' && !Object.hasOwn(progress.mistakes,q.id)) delete q.prompt;
    if (!q.code) delete q.code;
    if (!q.isTrueFalse) delete q.isTrueFalse;
  }
  return {subjects, chapters, questions:catalog, documents, history:summaries, essays,
    progress, user:{name:profile?.name || name || 'bạn', email, isAdmin, storageId:owner}};
}

async function api(request, env, path, owner) {
  const db = env.DB;
  const sql = (query,...args) => db.prepare(query).bind(...args);
  const method = request.method;
  const {isAdmin} = requestUser(request,env);
  const group = path.split('/')[0];
  const managesContent = group === 'bank' || (['subjects', 'chapters', 'documents'].includes(group) && method !== 'GET');
  if (managesContent) needed(isAdmin, 'Chỉ chủ website có quyền quản lý nội dung.', 403);
  if (method !== 'GET') needed(request.headers.get('Origin') === new URL(request.url).origin,'Yêu cầu phải đến từ trang ôn tập.',403);
  if(group==='source-documents') {
    // Owner-only: list the content's source files not on the site yet, or
    // store one of them after checking its size and SHA-256.
    needed(isAdmin,'Chỉ chủ website có quyền quản lý nội dung.',403);
    const id=decodeURIComponent(path.split('/')[1]||'');
    if(!id && method==='GET') return json({pending:await pendingSourceDocuments(env)});
    if(id && method==='POST') {
      const doc=sourceDocuments().find(d=>d.id===id);
      needed(doc,'Tài liệu này không có trong danh sách tệp nguồn.',404);
      const file=(await formBody(request)).get('file');
      needed(file instanceof File && file.size>0,'Chọn tệp gốc của tài liệu.');
      const result=await storeSourceDocument(env,doc,await file.arrayBuffer());
      needed(!result.error,result.error,result.status);
      return json(result);
    }
    return json({error:'Không tìm thấy chức năng.'},404);
  }
  if(group==='learning') return learningApi(request,env,path,owner);
  const extended=await studyApi(request,env,path,owner,isAdmin);
  if(extended) return extended;
  const body = () => jsonBody(request);
  const chaptersExist = async chapter => needed(await sql('SELECT id FROM chapters WHERE id=?',chapter).first(),'Chương không tồn tại.',404);
  if (path === 'state' && method === 'GET') {
    const compact=new URL(request.url).searchParams.get('compact')==='1';
    return json(await learnerState(request,env,owner,compact));
  }
  if (path === 'profile' && method === 'POST') {
    const name = str((await body()).name,80);
    needed(name,'Hãy nhập tên hiển thị.');
    await sql('INSERT INTO profiles VALUES (?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name',owner,name).run();
    return json({ok:true});
  }
  if ((path === 'subjects' || path === 'chapters') && method === 'POST') {
    const data = await body(), title = str(data.title,180);
    needed(title,'Hãy nhập tên.');
    if (path === 'subjects') await sql('INSERT INTO subjects (id,title) VALUES (?,?)',uid(),title).run();
    else {
      needed(typeof data.subject==='string' && await sql('SELECT id FROM subjects WHERE id=?',data.subject).first(),'Môn học không tồn tại.');
      await sql('INSERT INTO chapters (id,subject,title,position) VALUES (?,?,?,(SELECT COALESCE(MAX(position),-1)+1 FROM chapters WHERE subject=?))',uid(),data.subject,title,data.subject).run();
    }
    return json({ok:true});
  }
  if (group==='bank' && method==='GET' && path!=='bank') return readBankView(request,db,path);
  if (path === 'bank' && method === 'GET') {
    return json(visibleQuestions(await list(sql('SELECT * FROM questions ORDER BY rowid'))).map(q=>({...showChoices(q),correct:decodedCorrect(q.correct),sources:parse(q.sources),key_points:parse(q.key_points)})));
  }
  if ((path==='bank'||path==='bank/preview')&&method==='POST') return importBankRecords(request,db,path==='bank/preview');
  const [,id] = path.split('/');
  if (group === 'bank' && id && method === 'DELETE') {
    // One round trip: archive the row in the edit history, leave a marker so
    // a later content revision does not re-create it, and remove learners'
    // essay drafts explicitly (D1 would cascade them silently) to count them.
    const now=Date.now();
    const [,,drafts,removed]=await db.batch([
      sql('INSERT INTO question_edits (id,question,created,reason,previous_json) SELECT ?,id,?,?,'+questionArchiveSQL+' FROM questions WHERE id=?',uid(),now,'Chủ trang đã xóa câu hỏi.',id),
      sql('INSERT OR IGNORE INTO content_imports (revision,imported_at) SELECT ?,? WHERE EXISTS (SELECT 1 FROM questions WHERE id=?)','deleted-question:'+id,now,id),
      sql('DELETE FROM essays WHERE question=?',id),
      sql('DELETE FROM questions WHERE id=?',id)
    ]);
    return json({ok:true,deleted:removed.meta?.changes||0,learnerRecords:drafts.meta?.changes||0});
  }
  if (path==='attempt' && method==='POST') {
    const data=await body();
    needed(typeof data.chapter==='string' && ['practice','exam','review'].includes(data.mode) && ['main','extra','all'].includes(data.tier) && Number.isInteger(data.count) && data.count>=1 && data.count<=100,'Cấu hình bài làm không hợp lệ.');
    if (data.mode==='exam') needed(Number.isInteger(data.minutes) && data.minutes>=1 && data.minutes<=180,'Thời gian thi từ 1 đến 180 phút.');
    if (Array.isArray(data.ids)) needed(data.previous,'Cần chọn bài để ôn lại.');
    // Optional explicit question list (self-test "Luyện lại các câu đoán sai"):
    // unique IDs of quiz questions in this chapter, practice/exam only.
    if (data.questionIds!==undefined) needed(Array.isArray(data.questionIds) && data.questionIds.length>=1 && data.questionIds.length<=100 && data.questionIds.every(qid=>typeof qid==='string' && qid) && new Set(data.questionIds).size===data.questionIds.length && data.mode!=='review' && !Array.isArray(data.ids) && data.count===data.questionIds.length,'Danh sách câu hỏi không hợp lệ.');
    // Chapter, question pool and the previous attempt load in one round trip.
    const [chapterRows,questionRows,previousRows=[]]=(await db.batch([
      sql('SELECT id FROM chapters WHERE id=?',data.chapter),
      sql("SELECT id,tier,prompt,options,correct,explanation,sources FROM questions WHERE chapter=? AND kind='quiz'",data.chapter),
      ...(data.previous ? [sql('SELECT chapter,items,answers,finished FROM attempts WHERE id=? AND owner=?',String(data.previous),owner)] : [])
    ])).map(result=>result.results || []);
    needed(chapterRows.length,'Chương không tồn tại.',404);
    const previous=previousRows[0];
    let qs=visibleQuestions(questionRows);
    if(data.mode==='review'){const wrong=new Set(await unresolvedQuestions(db,owner,data.chapter));qs=qs.filter(q=>wrong.has(q.id)&&(data.tier==='all'||q.tier===data.tier));}
    else if (Array.isArray(data.ids)) {
      needed(previous && previous.chapter===data.chapter && previous.finished!==null,'Không tìm thấy bài đã chấm.',404);
      const answers=parse(previous.answers);
      const misses=new Set(parse(previous.items).filter(q=>!matchesAnswer(answers[q.id],q.correct)).map(q=>canonicalId(q.id)));
      qs=qs.filter(q=>misses.has(q.id));
    } else if (Array.isArray(data.questionIds)) {
      const wanted=new Set(data.questionIds);
      qs=qs.filter(q=>wanted.has(q.id));
      needed(qs.length===wanted.size,'Có câu hỏi không thuộc chương này.');
    } else if (data.tier!=='all') qs=qs.filter(q=>q.tier===data.tier);
    needed(qs.length,'Chương này chưa có câu hỏi phù hợp.');
    // Explicit lists (wrong answers of a previous attempt, a self-test) keep
    // a plain shuffle; "Tất cả" mixes tiers in proportion, main first.
    const ordered=data.tier==='all' && !Array.isArray(data.ids) && !Array.isArray(data.questionIds);
    const pick=ordered ? tierPick(qs,data.count) : shuffle(qs).slice(0,data.count);
    // Options are shuffled as whole {id,text} objects: the key stays on the option ID.
    const items=pick.map(q=>({...showChoices(q,true),sources:parse(q.sources)}));
    if (previous) {
      const prior=parse(previous.items);
      if(items.length>1 && items.every((q,i)=>q.id===prior[i]?.id)) {
        // A repeated order is rotated; "Tất cả" rotates within each tier.
        const mains=ordered ? items.filter(q=>q.tier==='main').length : items.length;
        const rotate=(from,to)=>{ if(to-from>1) items.splice(to-1,0,items.splice(from,1)[0]); };
        rotate(0,mains); rotate(mains,items.length);
      }
      for(const q of items) {
        const old=prior.find(x=>x.id===q.id);
        if(old && !q.parts && !truthPair(q.options) && q.options.every((o,i)=>o.id===old.options[i]?.id)) q.options.push(q.options.shift());
      }
    }
    const attempt=uid(), now=Date.now(), deadline=data.mode==='exam'?now+data.minutes*60000:null;
    const grouped=items.filter(q=>q.parts);
    const config=JSON.stringify({chapter:data.chapter,tier:data.tier,mode:data.mode,count:data.count,minutes:data.minutes,
      // Kept so that "Làm lại bài" can ask for the same questions again.
      ...(Array.isArray(data.questionIds) ? {questionIds:data.questionIds} : {}),
      ...(grouped.length ? {partCounts:Object.fromEntries(grouped.map(q=>[q.id,q.parts.length]))} : {})});
    await sql('INSERT INTO attempts (id,owner,chapter,created,deadline,config,items) VALUES (?,?,?,?,?,?,?)',attempt,owner,data.chapter,now,deadline,config,JSON.stringify(items)).run();
    // Return the new attempt so the browser can open it without a second request.
    return json({id:attempt, attempt:publicAttempt({id:attempt,owner,chapter:data.chapter,created:now,deadline,config,items:JSON.stringify(items),answers:'{}',flags:'[]',finished:null,result:null})});
  }
  if (group==='attempt' && id) {
    let entry=await sql('SELECT * FROM attempts WHERE id=? AND owner=?',id,owner).first();
    needed(entry,'Không tìm thấy bài làm.',404);
    let reread=false, saved=false, fullResponse=false;
    if (method==='PATCH' && !entry.finished && (!entry.deadline || Date.now()<entry.deadline)) {
      const payload=await body();
      if (payload.sync===1) {
        const response=await syncAttemptChanges(db,entry,owner,payload);
        if (response) return response;
        // The deadline or a submission raced this patch. GET returns the
        // authoritative finished result and grades any newly expired exam.
        return api(new Request(request.url,{headers:request.headers}),env,path,owner);
      }
      const changes=Array.isArray(payload.changes)?payload.changes:[payload];
      needed(changes.length>0 && changes.length<=100,'Mỗi lượt lưu tối đa 100 câu.');
      needed(changes.every(change=>change && typeof change==='object'),invalidInput);
      const items=parse(entry.items), updates=[], stored=parse(entry.answers);
      for(const {question,option,flag,checked} of changes) {
        const q=items.find(q=>q.id===question);
        needed(q,'Câu hỏi không thuộc bài làm.');
        if (checked) needed(q.parts && option!==undefined && parse(entry.config).mode!=='exam','Chỉ kiểm tra được câu nhóm khi luyện tập.');
        if (option!==undefined) {
          const selected=selectedIds(option);
          needed((typeof option==='string'||Array.isArray(option)) && new Set(selected).size===selected.length && selected.every(id=>q.options.some(o=>o.id===id)) && (selectedIds(q.correct).length>1 || selected.length<=1),'Phương án không hợp lệ.');
          if (q.parts) {
            needed(Array.isArray(option) && q.parts.every(part=>part.optionIds.filter(key=>selected.includes(key)).length<=1),'Mỗi ý chỉ được chọn một phương án.');
            if (checked) needed(selected.length===q.parts.length,'Hãy trả lời đủ các ý trước khi kiểm tra.');
            const checkPath='$.checked."'+question+'"';
            const lock=checked ? ',config=json_set(config,?,1)' : '';
            updates.push(sql('UPDATE attempts SET answers=json_set(answers,?,json(?))'+lock+' WHERE id=? AND owner=? AND finished IS NULL AND (deadline IS NULL OR deadline>?) AND json_extract(config,?) IS NULL',
              '$."'+question+'"',JSON.stringify(selected),...(checked?[checkPath]:[]),id,owner,Date.now(),checkPath));
            if (checked || parse(entry.config).checked?.[question]) fullResponse=true;
          } else {
            // Practice: the first answer to a single-answer question is final,
            // as in the sync path; the guard also covers another tab's answer.
            const lockable=parse(entry.config).mode!=='exam' && selectedIds(q.correct).length===1;
            const answerPath='$."'+question+'"';
            if (lockable && selectedIds(stored[question]).length) {
              if (!comparePicks(stored[question],option)) fullResponse=true;
            } else updates.push(sql('UPDATE attempts SET answers=json_set(answers,?,json(?)) WHERE id=? AND owner=? AND finished IS NULL AND (deadline IS NULL OR deadline>?)'+(lockable ? " AND COALESCE(json_extract(answers,?),'') IN ('','[]')" : ''),
              answerPath,JSON.stringify(option),id,owner,Date.now(),...(lockable ? [answerPath] : [])));
          }
        }
        if (typeof flag==='boolean') {
          updates.push(sql('UPDATE attempts SET flags=(SELECT json_group_array(value) FROM (SELECT value FROM json_each(flags) WHERE value<>? UNION ALL SELECT ? WHERE ?=1)) WHERE id=? AND owner=? AND finished IS NULL AND (deadline IS NULL OR deadline>?)',question,question,flag?1:0,id,owner,Date.now()));
        }
      }
      if (updates.length) {
        // Every guarded UPDATE changes one row while the attempt is open; a
        // zero means it was submitted elsewhere, so read the final state.
        saved=(await db.batch(updates)).every(result=>result.meta?.changes>0);
        reread=true;
        if (!saved) fullResponse=true;
      }
    }
    if (!entry.finished && (method==='POST' || (entry.deadline && Date.now()>=entry.deadline))) {
      for (let retry=0; retry<5; retry++) {
        if (entry.finished) break;
        const finished=Date.now();
        const items=parse(entry.items), answers=parse(entry.answers);
        const summary=graded({...entry,finished},items,answers);
        const outcomes=studyOutcomes(items,answers);
        // Compare all user-editable fields so the finished response can use
        // this snapshot directly. A save from another tab triggers a reread.
        const result=await sql("UPDATE attempts SET finished=?,result=?,config=json_set(config,'$.studyOutcomes',json(?)) WHERE id=? AND owner=? AND finished IS NULL AND answers=? AND flags=? AND config=?",finished,JSON.stringify(summary),JSON.stringify(outcomes),id,owner,entry.answers,entry.flags,entry.config).run();
        if (result.meta.changes) {
          entry={...entry,finished,result:JSON.stringify(summary)};
          break;
        }
        needed(retry<4,'Bài làm vừa thay đổi. Hãy nộp lại.',409);
        entry=await sql('SELECT * FROM attempts WHERE id=? AND owner=?',id,owner).first();
      }
      reread=false; saved=false;
    }
    if(method==='PATCH' && !fullResponse && saved && new URL(request.url).searchParams.get('compact')==='1') return json({ok:true,id:entry.id,finished:null});
    if(reread) entry=await sql('SELECT * FROM attempts WHERE id=? AND owner=?',id,owner).first();
    if(method==='PATCH' && !fullResponse && !entry.finished && new URL(request.url).searchParams.get('compact')==='1') return json({ok:true,id:entry.id,finished:null});
    return json(publicAttempt(entry));
  }
  if (path==='documents' && method==='POST') {
    const form=await formBody(request), file=form.get('file'), chapter=form.get('chapter'), title=str(form.get('title'),180), existing=form.get('id');
    needed(typeof chapter==='string' && (existing===null || typeof existing==='string'),invalidInput);
    await chaptersExist(chapter);
    const ext=file?.name?.split('.').pop().toLowerCase();
    needed(title && file instanceof File && file.size>0 && file.size<=15*1024*1024 && Object.hasOwn(fileKinds,ext),'Chọn tài liệu hợp lệ, tối đa 15 MB.');
    const prior=existing && await sql('SELECT * FROM documents WHERE id=?',existing).first();
    if(existing) needed(prior && prior.chapter===chapter,'Tài liệu không thuộc chương này.');
    const key=uid();
    await env.BUCKET.put(key,await file.arrayBuffer());
    try {
      if (prior) await sql('UPDATE documents SET title=?,filename=?,mime=?,storage_key=? WHERE id=?',title,file.name,fileKinds[ext],key,existing).run();
      else await sql('INSERT INTO documents VALUES (?,?,?,?,?,?)',uid(),chapter,title,file.name,fileKinds[ext],key).run();
    } catch(error) {
      await env.BUCKET.delete(key);
      throw error;
    }
    if(prior) await env.BUCKET.delete(prior.storage_key);
    return json({ok:true});
  }
  if(group==='documents' && id) {
    const doc=await sql('SELECT * FROM documents WHERE id=?',id).first();
    needed(doc,'Không tìm thấy tài liệu.',404);
    if(method==='DELETE') {
      await sql('DELETE FROM documents WHERE id=?',id).run();
      await env.BUCKET.delete(doc.storage_key);
      return json({ok:true});
    }
    if(method==='GET') {
      const object=await env.BUCKET.get(doc.storage_key);
      needed(object,'Không tìm thấy tệp.',404);
      const attachment=new URL(request.url).searchParams.has('download') || doc.mime.includes('wordprocessingml');
      return new Response(object.body,{headers:{'Content-Type':doc.mime,'Content-Disposition':(attachment?'attachment':'inline')+"; filename*=UTF-8''"+encodeURIComponent(doc.filename).replace(/'/g,'%27'),'Content-Security-Policy':"default-src 'none'; sandbox",'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store'}});
    }
  }
  return json({error:'Không tìm thấy chức năng.'},404);
}

export default {async fetch(request,env,ctx) {
  const path=new URL(request.url).pathname;
  const owner=request.headers.get('oai-authenticated-user-id');
  try {
    if(path==='/api/content-import') return await importSourceDocument(request,env);
    if(path==='/' && ctx?.waitUntil) ctx.waitUntil(ensureCourseContent(env).catch(error=>console.error('Content import failed',error)));
    if(path.startsWith('/api/')) {
      if(!owner) return json({error:'Vui lòng đăng nhập ChatGPT để tiếp tục.'},401);
      return await api(request,env,path.slice(5),owner);
    }
    if(path==='/') {
      // Stream the shell (with links to the cached CSS/JS) before reading the
      // learner's state, then append the state in the same response.
      const [head,tail]=assets['/'].split('<!--BOOT_STATE-->');
      const {readable,writable}=new TransformStream();
      const writer=writable.getWriter(), encoder=new TextEncoder();
      // A closed tab must not surface as an unhandled stream error.
      const write=chunk=>writer.write(encoder.encode(chunk)).catch(()=>{});
      const send=(async()=>{
        try {
          write(head);
          let boot;
          try {
            boot=owner ? await learnerState(request,env,owner,true) : {signedOut:true};
          } catch(error) {
            console.error(error);
            boot={error:error.status ? error.message : 'Không thể tải dữ liệu học tập. Hãy thử lại.'};
          }
          const serialized=JSON.stringify(boot).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
          await write('<script type="application/json" id="initial-state">'+serialized+'</script>'+tail);
        } finally { await writer.close().catch(()=>{}); }
      })();
      ctx?.waitUntil?.(send);
      return new Response(readable,{headers:{'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store'}});
    }
    if(Object.hasOwn(assets,path)) {
      const type=path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'text/html';
      const versionedAsset = /^\/(style|app|admin)\.[a-f0-9]{12}\.(css|js)$/.test(path);
      return new Response(assets[path],{headers:{'Content-Type':type+'; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':versionedAsset ? 'public, max-age=31536000, immutable' : 'no-cache'}});
    }
    return new Response('Không tìm thấy trang.',{status:404});
  } catch(error) {
    if(error.status) return json({error:error.message},error.status);
    // JSON.parse of something the client sent (the body or a JSON string field).
    if(error instanceof SyntaxError) return json({error:invalidInput},400);
    if(String(error).includes('UNIQUE constraint')) return json({error:'Tên hoặc câu hỏi này đã có trong cùng nhóm.'},409);
    console.error(error);
    return json({error:'Không thể lưu hoặc tải dữ liệu. Hãy thử lại.'},500);
  }
}};
