// Idempotent source import. Dataset lives outside schema migrations.
let contentReady;
const explanationsRevision='explanations-2026-11-16-v1', essayGuidesRevision='study-guides-2026-11-17-v1';
export async function ensureCourseContent(env) {
  if (contentReady) return contentReady;
  // A new isolate checks every revision in one D1 round trip; each import
  // still re-checks its own marker, so concurrent isolates stay idempotent.
  contentReady = (async () => {
    const revisions = [courseContent.revision, explanationsRevision, essayGuidesRevision, addedQuestions.revision];
    const done = new Set((await env.DB.prepare('SELECT revision FROM content_imports WHERE revision IN (?,?,?,?)').bind(...revisions).all()).results.map(row => row.revision));
    if (!done.has(revisions[0])) await importCourse(env);
    if (!done.has(revisions[1])) await updateExplanations(env);
    if (!done.has(revisions[2])) await updateEssayGuides(env);
    if (!done.has(revisions[3])) await importAddedQuestions(env);
  })().catch(error => {contentReady = null; throw error;});
  return contentReady;
}
// Pages that read the catalog stay usable when an import step fails: the
// error is logged, the rows already stored are served, and the next request
// retries (a failed import is forgotten above).
export async function ensureCourseContentOrLog(env) {
  try { await ensureCourseContent(env); }
  catch (error) { console.error('Content import failed', error); }
}
// The original subjects: created by the first import, described once. Only
// empty texts are filled, so the owner's own wording stays.
const courseSubjects = [
  {id:'history', title:'Lịch sử Đảng Cộng sản Việt Nam', description:'Các giai đoạn lịch sử, chủ trương và vai trò lãnh đạo của Đảng.', icon:'▤'},
  {id:'lan', title:'Công nghệ mạng LAN', description:'Mạng chuyển mạch, VLAN, cấu hình và vận hành mạng LAN.', icon:'⌘'},
  {id:'distributed', title:'Phát triển ứng dụng phân tán', description:'Mô hình giao tiếp, API và vận hành ứng dụng phân tán.', icon:'◇'}
];
const courseTextUpdates = sql => [
  ...Object.entries(chapterOverviews).map(([id,overview])=>sql("UPDATE chapters SET overview=? WHERE id=? AND overview=''",overview,id)),
  ...courseSubjects.map(s=>sql("UPDATE subjects SET description=?,icon=? WHERE id=? AND description=''",s.description,s.icon,s.id))
];
// Owner deletions leave markers in content_imports ('deleted-question:<id>',
// 'deleted-chapter:<id>', 'deleted-subject:<id>'; no schema change), so a later
// content revision never brings a deleted item back. Returns null when the
// revision is already imported, else the markers (same D1 round trip).
async function pendingImport(env, revision) {
  const [done, deleted] = (await env.DB.batch([
    env.DB.prepare('SELECT revision FROM content_imports WHERE revision=?').bind(revision),
    env.DB.prepare("SELECT revision FROM content_imports WHERE revision LIKE 'deleted-%'").bind()
  ])).map(result => result.results || []);
  if (done.length) return null;
  const markers = new Set(deleted.map(row => row.revision));
  return {subject:id => markers.has('deleted-subject:'+id), chapter:id => markers.has('deleted-chapter:'+id), question:id => markers.has('deleted-question:'+id)};
}
// The full question row as archived in question_edits (owner edits, source
// corrections and deletions use the same shape).
const questionArchiveColumns = ['id','chapter','kind','tier','prompt','normalized','explanation','options','correct','sources','code','key_points'];
const questionArchiveSQL = 'json_object(' + questionArchiveColumns.map(column => "'"+column+"',"+column).join(',') + ')';
async function importCourse(env) {
  const sql = (q,...args) => env.DB.prepare(q).bind(...args);
  const deleted = await pendingImport(env, courseContent.revision);
  if (!deleted) return;
  const subjects = courseSubjects.filter(s=>!deleted.subject(s.id)), chapters = courseContent.chapters.filter(c=>!deleted.chapter(c.id));
  if (subjects.length) await env.DB.batch(subjects.map(s=>sql('INSERT OR IGNORE INTO subjects (id,title) VALUES (?,?)',s.id,s.title)));
  // A chapter needs its subject row (D1 enforces the foreign key).
  if (chapters.length) await env.DB.batch(chapters.map(c=>sql('INSERT INTO chapters (id,subject,title) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM subjects WHERE id=?) ON CONFLICT(id) DO UPDATE SET title=excluded.title ON CONFLICT DO NOTHING',c.id,c.subject,c.title,c.subject)));
  const statements = courseContent.questions.filter(q=>!deleted.question(q.id)).map(q=>sql('INSERT INTO questions (id,chapter,kind,tier,prompt,normalized,explanation,options,correct,sources) SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM chapters WHERE id=?) ON CONFLICT DO NOTHING',q.id,q.chapter,q.kind,q.tier,q.prompt,q.normalized,q.explanation,JSON.stringify(q.options),Array.isArray(q.correct)?JSON.stringify(q.correct):q.correct,JSON.stringify(q.sources),q.chapter));
  for(let start=0;start<statements.length;start+=50) await env.DB.batch(statements.slice(start,start+50));
  await sql('INSERT OR IGNORE INTO content_imports VALUES (?,?)',courseContent.revision,Date.now()).run();
}
// Questions added after the first import (content/added-questions.json): main
// questions from quiz files that were not imported yet and advanced "extra"
// questions written from the textbooks. Inserted once under their own
// revision. A question whose prompt already exists in its chapter is left as
// it is; a chapter that already exists keeps its title; questions for a
// chapter that could not be created (e.g. the same title under another id)
// are skipped instead of failing the import. A subject whose title the owner
// already uses under another id is skipped too (UNIQUE subjects.title), and
// so are its chapters. Items the owner deleted are never re-created.
async function importAddedQuestions(env) {
  const sql = (q,...args) => env.DB.prepare(q).bind(...args);
  const revision = addedQuestions.revision;
  const deleted = await pendingImport(env, revision);
  if (!deleted) return;
  const subjects = addedQuestions.subjects.filter(s => !deleted.subject(s.id));
  if (subjects.length) await env.DB.batch(subjects.map(s => sql('INSERT OR IGNORE INTO subjects (id,title,description) VALUES (?,?,?)',s.id,s.title,s.description)));
  // A chapter needs its subject row (D1 enforces the foreign key).
  const newChapters = addedQuestions.chapters.filter(c => !deleted.chapter(c.id));
  if (newChapters.length) await env.DB.batch(newChapters.map(c=>sql('INSERT OR IGNORE INTO chapters (id,subject,title) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM subjects WHERE id=?)',c.id,c.subject,c.title,c.subject)));
  const chapters = new Set((await sql('SELECT id FROM chapters').all()).results.map(row=>row.id));
  // Source files are not part of the bundle (see sourceDocuments). Questions
  // keep their source IDs as written: the pages skip IDs not uploaded yet.
  const statements = addedQuestions.questions.filter(q=>chapters.has(q.chapter) && !deleted.question(q.id)).map(q=>sql('INSERT INTO questions (id,chapter,kind,tier,prompt,normalized,explanation,options,correct,sources) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING',
    q.id,q.chapter,q.kind,q.tier,q.prompt,q.normalized,q.explanation,JSON.stringify(q.parts ? {format:q.format,parts:q.parts,options:q.options} : q.options),Array.isArray(q.correct)?JSON.stringify(q.correct):q.correct,JSON.stringify(q.sources)));
  for(let start=0;start<statements.length;start+=50) await env.DB.batch(statements.slice(start,start+50));
  await applySourceQuestionUpdates(env);
  // Correct known previous text only; preserve explanations edited by the
  // owner. All corrections and the revision marker share one round trip.
  await env.DB.batch([
    ...addedQuestions.explanationCorrections.filter(({id}) => Object.hasOwn(courseExplanations,id))
      .map(({id, previous}) => sql('UPDATE questions SET explanation=? WHERE id=? AND explanation=?',courseExplanations[id],id,previous)),
    sql('INSERT OR IGNORE INTO content_imports VALUES (?,?)',revision,Date.now())
  ]);
}
async function applySourceQuestionUpdates(env) {
  const update = addedQuestions.questionUpdates;
  if (!update) return;
  const marker = update.revision;
  const sql = (query,...params) => env.DB.prepare(query).bind(...params);
  if (await sql('SELECT revision FROM content_imports WHERE revision=?',marker).first()) return;
  const archive = questionArchiveSQL;
  const pending = "NOT EXISTS (SELECT 1 FROM content_imports WHERE revision=?)";
  const statements = [];
  for (const q of addedQuestions.questions.filter(question => update.chapters.includes(question.chapter))) {
    const options = JSON.stringify(q.parts ? {format:q.format,parts:q.parts,options:q.options} : q.options);
    const correct = Array.isArray(q.correct) ? JSON.stringify(q.correct) : q.correct;
    const sources = JSON.stringify(q.sources);
    const changed = 'NOT (prompt=? AND options=? AND correct=? AND explanation=? AND sources=?)';
    const values = [q.prompt,options,correct,q.explanation,sources];
    // Archive and correction commit together. A concurrent isolate sees the
    // same marker and cannot reapply a source release after an owner edit.
    statements.push(sql('INSERT INTO question_edits (id,question,created,reason,previous_json) SELECT ?,id,?,?,'
      +archive+' FROM questions WHERE id=? AND '+pending+' AND '+changed,
      uid(),Date.now(),update.reason,q.id,marker,...values));
    statements.push(sql('UPDATE questions SET prompt=?,normalized=?,options=?,correct=?,explanation=?,sources=? WHERE id=? AND '+pending,
      q.prompt,q.normalized,options,correct,q.explanation,sources,q.id,marker));
  }
  statements.push(sql('INSERT OR IGNORE INTO content_imports VALUES (?,?)',marker,Date.now()));
  await env.DB.batch(statements);
}
// Source files named by the content (course.json and content/added/index.json).
// The worker carries only their fingerprints: each file is uploaded once, by
// the owner in Quản trị → Tài liệu or with the import token below, and stored
// only if its size and SHA-256 match. Files from content/added keep the R2 key
// the earlier bundled import used, so files already on the site still match.
export function sourceDocuments() {
  return [...courseContent.documents, ...(addedQuestions.documents || []).map(doc => ({...doc, storage_key:'sources/'+doc.sha256}))];
}
// Listed files whose chapter exists but which are not on the site yet.
// One D1 round trip after the content import check.
export async function pendingSourceDocuments(env) {
  await ensureCourseContentOrLog(env);
  const [present, chapters] = (await env.DB.batch([
    env.DB.prepare('SELECT id FROM documents').bind(), env.DB.prepare('SELECT id,title FROM chapters').bind()
  ])).map(result => result.results || []);
  const stored = new Set(present.map(row => row.id)), titles = new Map(chapters.map(row => [row.id, row.title]));
  return sourceDocuments().filter(doc => !stored.has(doc.id) && titles.has(doc.chapter))
    .map(({id, chapter, title, filename, size, sha256}) => ({id, chapter, chapterTitle:titles.get(chapter), title, filename, size, sha256}));
}
// Returns {ok, id} or {error, status}; never stores a file that does not match.
export async function storeSourceDocument(env, doc, bytes) {
  if (bytes.byteLength !== doc.size) return {error:'Kích thước tệp không đúng.', status:400};
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
  if (hash !== doc.sha256) return {error:'Nội dung tệp không khớp nguồn.', status:400};
  await ensureCourseContentOrLog(env);
  const [present, chapter, keyUsed] = (await env.DB.batch([
    env.DB.prepare('SELECT id FROM documents WHERE id=?').bind(doc.id), env.DB.prepare('SELECT id FROM chapters WHERE id=?').bind(doc.chapter),
    env.DB.prepare('SELECT id FROM documents WHERE storage_key=?').bind(doc.storage_key)
  ])).map(result => result.results || []);
  if (present.length) return {ok:true, id:doc.id, alreadyImported:true};
  if (!chapter.length) return {error:'Chương của tài liệu chưa có trên website.', status:404};
  // storage_key is UNIQUE: the same file listed under another id (or an older
  // id of this file) keeps its row, and this one gets its own key.
  const key = keyUsed.length ? 'sources/'+doc.id+'/'+doc.sha256 : doc.storage_key;
  await env.BUCKET.put(key, bytes, {httpMetadata:{contentType:doc.mime}});
  const saved = await env.DB.prepare('INSERT OR IGNORE INTO documents (id,chapter,title,filename,mime,storage_key) VALUES (?,?,?,?,?,?)').bind(doc.id,doc.chapter,doc.title,doc.filename,doc.mime,key).run();
  if (!saved.meta?.changes) {
    // A parallel upload of the same file won; anything else is not stored.
    if (await env.DB.prepare('SELECT id FROM documents WHERE id=?').bind(doc.id).first()) return {ok:true, id:doc.id, alreadyImported:true};
    return {error:'Chưa lưu được tài liệu. Hãy thử lại.', status:409};
  }
  return {ok:true, id:doc.id, sha256:hash};
}
export async function importSourceDocument(request,env) {
  // No visitor impersonation: a dedicated service secret only authorizes these
  // exact source files, checked against their SHA-256 fingerprints.
  const header = request.headers.get('Authorization') || '';
  const expected = env.CONTENT_IMPORT_TOKEN ? 'Bearer '+env.CONTENT_IMPORT_TOKEN : '';
  // The expiry must be a number (ms since epoch); anything else never opens the route.
  const expires = Number(env.CONTENT_IMPORT_EXPIRES_AT);
  if (!expected || !Number.isFinite(expires) || Date.now()>=expires || header.length!==expected.length) return Response.json({error:'Không được phép.'},{status:403});
  let mismatch=0;
  for(let i=0;i<expected.length;i++) mismatch |= header.charCodeAt(i)^expected.charCodeAt(i);
  if(mismatch) return Response.json({error:'Không được phép.'},{status:403});
  const id = new URL(request.url).searchParams.get('id');
  const doc = sourceDocuments().find(d=>d.id===id);
  if(!doc || request.method!=='PUT') return Response.json({error:'Tài liệu không hợp lệ.'},{status:400});
  const length = Number(request.headers.get('Content-Length'));
  if(length!==doc.size) return Response.json({error:'Kích thước tệp không đúng.'},{status:400});
  const result = await storeSourceDocument(env, doc, await request.arrayBuffer());
  return Response.json(result.error ? {error:result.error} : result, {status:result.status || 200});
}

async function updateExplanations(env) {
  const revision=explanationsRevision;
  const sql=(q,...args)=>env.DB.prepare(q).bind(...args);
  if(await sql('SELECT revision FROM content_imports WHERE revision=?',revision).first()) return;
  const statements=courseContent.questions.filter(q=>q.kind==='quiz' && courseExplanations[q.id]).map(q=>sql('UPDATE questions SET explanation=? WHERE id=? AND normalized=?',courseExplanations[q.id],q.id,q.normalized));
  for(let i=0;i<statements.length;i+=50) await env.DB.batch(statements.slice(i,i+50));
  await env.DB.batch([...courseTextUpdates(sql), sql('INSERT OR IGNORE INTO content_imports VALUES (?,?)',revision,Date.now())]);
}

async function updateEssayGuides(env) {
 const revision=essayGuidesRevision;
 const sql=(q,...args)=>env.DB.prepare(q).bind(...args);
 if(await sql('SELECT revision FROM content_imports WHERE revision=?',revision).first())return;
 await sql("UPDATE essays SET status=CASE WHEN learned=1 THEN 'mastered' WHEN length(trim(draft))>0 THEN 'answered' ELSE status END WHERE status='unseen'").run();
 const statements=courseContent.questions.filter(q=>q.kind==='essay'&&essayGuides[q.id]).map(q=>{const g=essayGuides[q.id];return sql('UPDATE questions SET explanation=?,code=?,key_points=? WHERE id=? AND normalized=?',g.explanation,g.code,JSON.stringify(g.key_points),q.id,q.normalized);});
 for(let i=0;i<statements.length;i+=40)await env.DB.batch(statements.slice(i,i+40));
 await env.DB.batch([...courseTextUpdates(sql), sql('INSERT OR IGNORE INTO content_imports VALUES (?,?)',revision,Date.now())]);
}
