// Server behaviour fixed in round 5 (owner deletions, imports, restore, input
// checks, exam keys, attempt picks, learning due dates). Each scenario uses its
// own database with foreign keys on, as D1 enforces them, and its own worker
// module (a fresh isolate). Called from tests/quiz.mjs.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

let isolates = 0;
const users = {owner:['owner','owner@example.test'], learner:['learner','student@example.test'], other:['other','other@example.test']};
const decode = value => typeof value === 'string' ? value : new TextDecoder().decode(value);

export async function makeEnv() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  for (const migration of JSON.parse(readFileSync('drizzle/meta/_journal.json','utf8')).entries) sqlite.exec(readFileSync('drizzle/'+migration.tag+'.sql','utf8'));
  const t = {trips:0, failBatch:null, sqlite, files:new Map()};
  const db = {prepare(query) {return {bind(...params) {
    const s = sqlite.prepare(query);
    const exec = () => /^\s*(SELECT|PRAGMA)/i.test(query) ? {results:s.all(...params)} : {meta:s.run(...params)};
    return {query, exec, all:async () => {t.trips++; return {results:s.all(...params)};}, first:async () => {t.trips++; return s.get(...params) ?? null;}, run:async () => {t.trips++; return exec();}};
  }};}, async batch(statements) {
    t.trips++;
    if (t.failBatch?.(statements)) throw new Error('D1 batch failed (test)');
    sqlite.exec('BEGIN');
    try {const result = statements.map(s => s.exec()); sqlite.exec('COMMIT'); return result;}
    catch (error) {sqlite.exec('ROLLBACK'); throw error;}
  }};
  const bucket = {
    put:async (key, value) => {t.files.set(key, value instanceof ReadableStream ? new Uint8Array(await new Response(value).arrayBuffer()) : value);},
    get:async key => t.files.has(key) ? {body:t.files.get(key)} : null,
    head:async key => t.files.has(key) ? {key} : null,
    delete:async key => {t.files.delete(key);}
  };
  t.env = {DB:db, BUCKET:bucket, QUIZ_OWNER_EMAIL:'owner@example.test'};
  // A new module instance is a new isolate (content import state included).
  t.reload = async () => {t.worker = (await import('../dist/server/index.js?round5-'+(++isolates))).default;};
  t.call = async (path, {method='GET', body, user='learner', env=t.env}={}) => {
    const [id, email] = users[user];
    const init = {method, headers:{'oai-authenticated-user-id':id, 'oai-authenticated-user-email':email, Origin:'https://example.test'}};
    if (body !== undefined) init.body = typeof body === 'string' || body instanceof FormData ? body : JSON.stringify(body);
    const response = await t.worker.fetch(new Request('https://example.test/'+path, init), env);
    const text = await response.text();
    let data = text;
    try {data = JSON.parse(text);} catch {}
    return {status:response.status, data};
  };
  t.ok = async (path, options, status=200) => {
    const response = await t.call(path, options);
    assert.equal(response.status, status, path+' → '+JSON.stringify(response.data).slice(0,300));
    return response.data;
  };
  await t.reload();
  return t;
}
// console.error lines written while `run` works (expected server logs stay quiet).
async function logged(run) {
  const lines = [], original = console.error;
  console.error = (...args) => lines.push(args.map(String).join(' '));
  try {await run();} finally {console.error = original;}
  return lines;
}
const keyIds = correct => Array.isArray(correct) ? correct : [correct];

export async function checkRound5() {
  await checkLearnerRequests();
  await checkOwnerContent();
  await checkImportResilience();
  await checkRestore();
}

async function checkLearnerRequests() {
  const A = await makeEnv();
  const state = await A.ok('api/state?compact=1');

  // "Tất cả": each tier in proportion, shuffled within the tier, main first.
  for (let round = 0; round < 5; round++) {
    const items = (await A.ok('api/attempt', {method:'POST', body:{chapter:'history-1', tier:'all', mode:'practice', count:20}})).attempt.items;
    assert.equal(items.map(q => q.tier[0]).join(''), 'm'.repeat(15)+'e'.repeat(5), 'history-1 (30 main, 10 extra): 15 main then 5 extra');
  }
  const whole = (await A.ok('api/attempt', {method:'POST', body:{chapter:'history-1', tier:'all', mode:'exam', minutes:5, count:40}})).attempt.items;
  assert.equal(whole.map(q => q.tier[0]).join(''), 'm'.repeat(30)+'e'.repeat(10));
  assert.equal(new Set(whole.map(q => q.id)).size, 40);
  assert.equal((await A.ok('api/attempt', {method:'POST', body:{chapter:'history-1', tier:'all', mode:'practice', count:3}})).attempt.items.map(q => q.tier[0]).join(''), 'mme');
  assert.equal((await A.ok('api/attempt', {method:'POST', body:{chapter:'lan-6', tier:'all', mode:'practice', count:5}})).attempt.items.length, 5, 'a chapter with extra questions only');
  console.log('PASS: "Tất cả" picks each tier in proportion (history-1, 20 → 15 main then 5 extra; full count main then extra).');

  // Exam keys stay on the server while the learner's exam in that chapter is open.
  const exam = (await A.ok('api/attempt', {method:'POST', body:{chapter:'lan-3', tier:'main', mode:'exam', minutes:10, count:5}})).attempt;
  const before = A.trips;
  const locked = await A.call('api/quiz-answers?chapter=lan-3');
  assert.equal(A.trips - before, 1, 'the exam check shares the round trip');
  assert.equal(locked.status, 403);
  assert.deepEqual(locked.data, {error:'Bạn đang làm bài thi của chương này. Đáp án mở sau khi nộp bài.'});
  assert.ok((await A.ok('api/quiz-answers?chapter=lan-4')).length > 0, 'other chapters stay open');
  assert.ok((await A.ok('api/quiz-answers?chapter=lan-3', {user:'other'})).length > 0, 'other learners are not affected');
  await A.ok('api/attempt', {method:'POST', user:'owner', body:{chapter:'lan-3', tier:'main', mode:'exam', minutes:10, count:2}});
  assert.ok((await A.ok('api/quiz-answers?chapter=lan-3', {user:'owner'})).length > 0, 'the owner is not locked');
  // Answers can still change during an exam (the first-answer lock is for practice).
  const examQ = exam.items.find(q => !q.parts);
  await A.ok('api/attempt/'+exam.id, {method:'PATCH', body:{question:examQ.id, option:examQ.options[0].id}});
  await A.ok('api/attempt/'+exam.id, {method:'PATCH', body:{question:examQ.id, option:examQ.options[1].id}});
  assert.equal((await A.ok('api/attempt/'+exam.id)).answers[examQ.id], examQ.options[1].id);
  await A.ok('api/attempt/'+exam.id, {method:'POST', body:{}});
  assert.ok((await A.ok('api/quiz-answers?chapter=lan-3')).length > 0, 'open again after submission');
  const expired = (await A.ok('api/attempt', {method:'POST', body:{chapter:'lan-5', tier:'main', mode:'exam', minutes:10, count:2}})).attempt;
  await A.ok('api/quiz-answers?chapter=lan-5', {}, 403);
  A.sqlite.prepare('UPDATE attempts SET deadline=? WHERE id=?').run(Date.now()-1, expired.id);
  await A.ok('api/quiz-answers?chapter=lan-5');
  console.log('PASS: chapter answer keys are refused (403, one D1 round trip) while the learner has an open exam there; the owner, other learners and other chapters are unaffected.');

  // Legacy PATCH: the first answer to a practice question is final, as in the sync path.
  const practice = (await A.ok('api/attempt', {method:'POST', body:{chapter:'lan-4', tier:'main', mode:'practice', count:5}})).attempt;
  const single = practice.items.find(q => !q.parts && q.selectionCount === 1);
  const [first, second] = single.options;
  await A.ok('api/attempt/'+practice.id+'?compact=1', {method:'PATCH', body:{question:single.id, option:first.id}});
  const refused = await A.ok('api/attempt/'+practice.id+'?compact=1', {method:'PATCH', body:{question:single.id, option:second.id}});
  assert.equal(refused.answers[single.id], first.id, 'the full attempt is returned with the kept answer');
  assert.deepEqual(await A.ok('api/attempt/'+practice.id+'?compact=1', {method:'PATCH', body:{question:single.id, option:first.id}}), {ok:true, id:practice.id, finished:null});
  await A.ok('api/attempt/'+practice.id+'?compact=1', {method:'PATCH', body:{question:single.id, option:[]}});
  assert.equal((await A.ok('api/attempt/'+practice.id)).answers[single.id], first.id);

  // Malformed input is a 400 with a message, never a 500.
  const essayId = state.questions.find(q => q.kind === 'essay').id;
  const invalid = 'Dữ liệu gửi lên không hợp lệ.';
  const cases = [
    ['api/profile', 'POST', '{bad', 'learner', invalid], ['api/profile', 'POST', 'null', 'learner', invalid], ['api/attempt', 'POST', '', 'learner', invalid],
    ['api/attempt', 'POST', {mode:'practice', tier:'main', count:5}, 'learner', 'Cấu hình bài làm không hợp lệ.'],
    ['api/attempt', 'POST', {chapter:true, mode:'practice', tier:'main', count:5}, 'learner', 'Cấu hình bài làm không hợp lệ.'],
    ['api/attempt/'+practice.id, 'PATCH', 'null', 'learner', invalid],
    ['api/attempt/'+practice.id, 'PATCH', {changes:[null]}, 'learner', invalid],
    ['api/attempt/'+practice.id, 'PATCH', {sync:1, changes:[null]}, 'learner'],
    ['api/attempt/'+practice.id, 'PATCH', {question:single.id, option:'[bad'}, 'learner'],
    ['api/attempt/'+practice.id, 'PATCH', {sync:1, changes:[{question:single.id, option:'[bad'}]}, 'learner'],
    ['api/attempt/'+practice.id, 'PATCH', {sync:1, changes:[{question:single.id, option:first.id, base:'[bad'}]}, 'learner'],
    ['api/essay/'+essayId, 'POST', '{bad', 'learner', invalid], ['api/essay/'+essayId, 'POST', {draft:5}, 'learner', 'Dữ liệu không hợp lệ.'],
    ['api/editorial', 'POST', 'null', 'learner', invalid],
    ['api/editorial', 'POST', {id:crypto.randomUUID(), question:single.id, note:{}}, 'learner', 'Dữ liệu không hợp lệ.'],
    ['api/subjects', 'POST', '{bad', 'owner', invalid], ['api/chapters', 'POST', {title:'x'}, 'owner', 'Môn học không tồn tại.'],
    ['api/chapters/order', 'PATCH', {ids:[]}, 'owner'], ['api/chapters/order', 'PATCH', '[]', 'owner', invalid],
    ['api/subjects/lan', 'PATCH', {title:'LAN', description:5}, 'owner', 'Dữ liệu không hợp lệ.'],
    ['api/bank', 'POST', '{bad', 'owner', invalid], ['api/bank/preview', 'POST', '', 'owner', invalid],
    ['api/bank', 'POST', [{chapter:'lan-3', kind:'quiz', tier:'main', prompt:'y', options:['a','b'], correct:'[bad'}], 'owner'],
    ['api/backups/portable/import', 'POST', 'null', 'owner', invalid],
    ['api/backups/portable/import', 'POST', {data:{profiles:[], subjects:[], chapters:[], documents:[null], questions:[], attempts:[], essays:[], content_imports:[]}, files:{a:'b'}, created:1}, 'owner'],
    ['api/documents', 'POST', '{}', 'owner', invalid], ['api/source-documents/lms-history-4-20261202', 'POST', '{}', 'owner', invalid]
  ];
  await logged(async () => {
    for (const [path, method, body, user, message] of cases) {
      const response = await A.call(path, {method, body, user});
      assert.equal(response.status, 400, method+' '+path+' '+JSON.stringify(body).slice(0,80)+' → '+JSON.stringify(response.data));
      if (message) assert.equal(response.data.error, message, path);
    }
  }).then(lines => assert.deepEqual(lines, [], 'no server error is logged for client mistakes'));
  console.log('PASS: malformed JSON, null bodies, wrong types and non-multipart uploads get 400 with a message (no 500); the practice first answer is final on the legacy save path too.');

  // A self-test list is kept in the attempt, so "Làm lại bài" repeats the same questions.
  const picks = state.questions.filter(q => q.chapter === 'lan-3' && q.kind === 'quiz').slice(0,3).map(q => q.id);
  const drill = (await A.ok('api/attempt', {method:'POST', body:{chapter:'lan-3', tier:'all', mode:'practice', count:3, questionIds:picks}})).attempt;
  assert.deepEqual(drill.config.questionIds, picks);
  await A.ok('api/attempt/'+drill.id, {method:'POST', body:{}});
  const again = (await A.ok('api/attempt', {method:'POST', body:{...drill.config, previous:drill.id}})).attempt;
  assert.deepEqual(again.items.map(q => q.id).sort(), [...picks].sort());
  // A retry keeps the old tier, but an explicit list is never filtered by tier
  // nor picked in proportion.
  const mixed = [...state.questions.filter(q => q.chapter === 'lan-3' && q.kind === 'quiz' && q.tier === 'extra').slice(0,2), ...state.questions.filter(q => q.chapter === 'lan-3' && q.kind === 'quiz' && q.tier === 'main').slice(0,1)].map(q => q.id);
  for (const tier of ['main', 'extra', 'all']) {
    const listed = (await A.ok('api/attempt', {method:'POST', body:{chapter:'lan-3', tier, mode:'practice', count:mixed.length, questionIds:mixed}})).attempt;
    assert.deepEqual(listed.items.map(q => q.id).sort(), [...mixed].sort(), tier);
    assert.deepEqual(listed.config.questionIds, mixed);
  }
  // After a perfect review the same questions can be practised again by ID.
  const wrongRun = (await A.ok('api/attempt', {method:'POST', body:{chapter:'distributed-2', tier:'main', mode:'practice', count:2}})).attempt;
  await A.ok('api/attempt/'+wrongRun.id, {method:'PATCH', body:{changes:wrongRun.items.map(q => ({question:q.id, option:q.options.find(o => !keyIds(q.correct).includes(o.id)).id}))}});
  await A.ok('api/attempt/'+wrongRun.id, {method:'POST', body:{}});
  const review = (await A.ok('api/attempt', {method:'POST', body:{chapter:'distributed-2', tier:'all', mode:'review', count:100}})).attempt;
  assert.equal(review.items.length, 2);
  await A.ok('api/attempt/'+review.id, {method:'PATCH', body:{changes:review.items.map(q => ({question:q.id, option:q.correct}))}});
  assert.equal((await A.ok('api/attempt/'+review.id, {method:'POST', body:{}})).result.correct, 2);
  await A.ok('api/attempt', {method:'POST', body:{chapter:'distributed-2', tier:'all', mode:'review', count:2}}, 400);
  const reviewIds = review.items.map(q => q.id);
  const practised = (await A.ok('api/attempt', {method:'POST', body:{chapter:'distributed-2', tier:'all', mode:'practice', count:2, questionIds:reviewIds, previous:review.id}})).attempt;
  assert.deepEqual(practised.items.map(q => q.id).sort(), [...reviewIds].sort());
  console.log('PASS: an explicit question list is stored in the attempt (retry repeats it) and resolved review questions can be practised again by ID.');

  // Learning: "due" follows the end of the learner's day (dueBefore, clamped to 36 h).
  const path = 'api/learning/lan-3';
  const card = (await A.ok(path)).lesson.cards[0];
  const rated = await A.ok(path, {method:'PATCH', body:{cardId:card.id, rating:'remembered', previousUpdatedAt:0}});
  const dueAt = rated.progress[card.id].dueAt;
  assert.equal((await A.ok('api/learning')).chapters['lan-3'].due, 0);
  assert.equal((await A.ok('api/learning?dueBefore='+(dueAt+60000))).chapters['lan-3'].due, 1);
  const setDue = at => A.sqlite.prepare('UPDATE learning_cards SET due_at=? WHERE owner=? AND card=?').run(at, 'learner', card.id);
  setDue(Date.now() + 40*3600000);
  assert.equal((await A.ok('api/learning?dueBefore='+(Date.now() + 100*3600000))).chapters['lan-3'].due, 0, 'at most 36 hours ahead');
  const laterToday = Date.now() + 2*3600000;
  setDue(laterToday);
  const early = await A.ok(path, {method:'PATCH', body:{cardId:card.id, rating:'remembered', previousUpdatedAt:rated.progress[card.id].updatedAt}});
  assert.equal(early.progress[card.id].dueAt, laterToday, 'without dueBefore a card due later is practised early');
  const reviewed = await A.ok(path, {method:'PATCH', body:{cardId:card.id, rating:'remembered', previousUpdatedAt:early.progress[card.id].updatedAt, dueBefore:Date.now() + 3*3600000}});
  assert.ok(reviewed.progress[card.id].dueAt > Date.now() + 2.9*86400000, 'a card due today is reviewed: the next interval is 3 days');
  assert.equal(reviewed.chapter.due, 0);
  console.log('PASS: learning cards are due by the end of the learner\'s day (dueBefore, clamped to now..36 h), for counts and for advancing a review.');
}

async function checkOwnerContent() {
  const A = await makeEnv();
  const owner = {user:'owner'};
  await A.ok('api/state?compact=1', owner);
  const bank = await A.ok('api/bank', owner);
  assert.equal((await A.ok('api/state?compact=1')).documents.length, 0, 'no source file uploaded yet: every listed source is pending');

  // Pending source IDs listed by the content are accepted for their chapter.
  const sourced = bank.find(q => q.kind === 'quiz' && !q.parts && q.sources.length);
  const editing = await A.ok('api/bank/item/'+sourced.id+'?edit=1', owner);
  await A.ok('api/bank', {...owner, method:'POST', body:{...editing, explanation:editing.explanation+' (đã sửa)'}});
  const group = bank.find(q => q.parts && q.sources.length);
  const groupEdit = await A.ok('api/bank/item/'+group.id+'?edit=1', owner);
  await A.ok('api/bank', {...owner, method:'POST', body:{...groupEdit, explanation:'Giải thích mới'}});
  const foreign = bank.find(q => q.sources.length && q.chapter !== sourced.chapter).sources[0];
  const fresh = extra => ({chapter:sourced.chapter, kind:'quiz', tier:'extra', prompt:'Câu mới '+crypto.randomUUID(), options:['A','B'], correctIndex:0, explanation:'Giải thích.', ...extra});
  assert.equal((await A.ok('api/bank', {...owner, method:'POST', body:[fresh({sources:[sourced.sources[0]]})]})).saved, 1);
  assert.equal((await A.ok('api/bank', {...owner, method:'POST', body:[fresh({sources:[foreign]})]}, 400)).error, 'Tài liệu nguồn phải thuộc cùng chương.');
  const edited = await A.ok('api/bank/item/'+sourced.id+'?edit=1', owner);
  assert.equal((await A.ok('api/bank', {...owner, method:'POST', body:{...edited, sources:[...edited.sources, foreign]}}, 400)).error, 'Tài liệu nguồn phải thuộc cùng chương.', 'a newly added source is still checked');
  // An exported chapter reads as duplicates (not invalid) and imports as "already there".
  const exported = (await A.ok('api/bank', owner)).filter(q => q.chapter === sourced.chapter);
  const preview = (await A.ok('api/bank/preview', {...owner, method:'POST', body:exported})).rows;
  assert.ok(preview.every(row => row.status === 'duplicate'), JSON.stringify(preview.find(row => row.status !== 'duplicate')));
  assert.deepEqual(await A.ok('api/bank', {...owner, method:'POST', body:exported}), {saved:0, duplicates:exported.length});
  // Over-long text is refused with its limit, never cut.
  const tooLong = [
    [fresh({prompt:'x'.repeat(16001)}), /16000/], [fresh({options:['A','b'.repeat(3001)]}), /phương án 2 vượt giới hạn 3000/],
    [{...groupEdit, id:undefined, prompt:'Nhóm mới '+crypto.randomUUID(), parts:groupEdit.parts.map((part,i) => i ? part : {...part, text:'y'.repeat(16001)})}, /ý 1 vượt giới hạn 16000/]
  ];
  for (const [record, limit] of tooLong) {
    assert.match((await A.ok('api/bank', {...owner, method:'POST', body:[record]}, 400)).error, limit);
    assert.match((await A.ok('api/bank/preview', {...owner, method:'POST', body:[record]})).rows[0].error, limit);
  }
  // The bank list can show both tiers ("Tất cả").
  const listed = async tier => (await A.ok('api/bank/page?chapter=lan-1&tier='+tier, owner)).total;
  const tierCount = tier => A.sqlite.prepare("SELECT count(*) AS n FROM questions WHERE chapter='lan-1'"+(tier ? ' AND tier=?' : '')).get(...(tier ? [tier] : [])).n;
  assert.deepEqual([await listed('main'), await listed('extra'), await listed('all')], [tierCount('main'), tierCount('extra'), tierCount()]);
  assert.ok(tierCount('main') > 0 && tierCount('extra') > 0);
  assert.equal((await A.ok('api/bank/page?chapter=lan-1&tier=all&q=vlan', owner)).total, A.sqlite.prepare("SELECT count(*) AS n FROM questions WHERE chapter='lan-1' AND instr(normalized,'vlan')>0").get().n);
  console.log('PASS: pending source IDs of the chapter are accepted (stored ones kept on edit), exported chapters preview as duplicates and import as such, over-long text is refused with its limit; the bank list accepts tier=all.');

  // Deleting a question archives it, counts learners' drafts and leaves a marker.
  const essay = bank.find(q => q.kind === 'essay');
  await A.ok('api/essay/'+essay.id, {method:'POST', body:{draft:'Bản nháp của người học'}});
  assert.deepEqual(await A.ok('api/bank/'+essay.id, {...owner, method:'DELETE'}), {ok:true, deleted:1, learnerRecords:1});
  const archived = A.sqlite.prepare('SELECT reason,previous_json FROM question_edits WHERE question=?').all(essay.id);
  assert.equal(archived.length, 1);
  assert.equal(JSON.parse(archived[0].previous_json).prompt, essay.prompt);
  assert.equal((await A.ok('api/question-edits/'+essay.id, owner))[0].reason, archived[0].reason);
  assert.deepEqual(await A.ok('api/bank/missing-question', {...owner, method:'DELETE'}), {ok:true, deleted:0, learnerRecords:0});
  assert.ok(!A.sqlite.prepare("SELECT 1 FROM content_imports WHERE revision='deleted-question:missing-question'").get());
  // Owner deletions survive a new content revision (and a re-run course import).
  const addedQuestion = bank.find(q => q.chapter === 'history-4' && q.kind === 'quiz');
  await A.ok('api/bank/'+addedQuestion.id, {...owner, method:'DELETE'});
  A.sqlite.prepare("DELETE FROM questions WHERE chapter='requirements-3'").run();
  await A.ok('api/chapters/requirements-3', {...owner, method:'DELETE'});
  A.sqlite.prepare("DELETE FROM content_imports WHERE revision NOT LIKE 'deleted-%'").run();
  await A.reload();
  const after = await A.ok('api/state?compact=1', owner);
  assert.ok(!after.questions.some(q => q.id === essay.id || q.id === addedQuestion.id), 'deleted questions stay deleted');
  assert.ok(!after.chapters.some(c => c.id === 'requirements-3'), 'a deleted chapter is not re-created');
  assert.equal(A.sqlite.prepare("SELECT count(*) AS n FROM questions WHERE chapter='requirements-3'").get().n, 0);
  assert.ok(after.chapters.some(c => c.id === 'requirements-2') && after.questions.length > 1000, 'everything else is imported again');
  console.log('PASS: owner deletions archive the question, report removed learner drafts and leave markers; a new content revision does not bring a deleted question or chapter back.');

  // A source file whose R2 key is used by another row gets its own key.
  const [doc, second] = JSON.parse(readFileSync('content/added/index.json','utf8')).documents;
  const bytes = readFileSync('content/source-documents/'+doc.filename);
  A.sqlite.prepare('INSERT INTO documents (id,chapter,title,filename,mime,storage_key) VALUES (?,?,?,?,?,?)').run('older-listing', doc.chapter, 'Bản cũ', doc.filename, 'application/pdf', 'sources/'+doc.sha256);
  const form = new FormData(); form.append('file', new File([bytes], doc.filename));
  assert.equal((await A.ok('api/source-documents/'+doc.id, {...owner, method:'POST', body:form})).id, doc.id);
  const stored = A.sqlite.prepare('SELECT storage_key FROM documents WHERE id=?').get(doc.id);
  assert.equal(stored?.storage_key, 'sources/'+doc.id+'/'+doc.sha256);
  assert.deepEqual(Buffer.from(A.files.get(stored.storage_key)), bytes);
  // The import token needs a numeric expiry.
  const secondBytes = readFileSync('content/source-documents/'+second.filename);
  const put = expires => A.worker.fetch(new Request('https://example.test/api/content-import?id='+encodeURIComponent(second.id), {method:'PUT', headers:{Authorization:'Bearer token', 'Content-Length':String(secondBytes.length)}, body:secondBytes}), {...A.env, CONTENT_IMPORT_TOKEN:'token', CONTENT_IMPORT_EXPIRES_AT:expires});
  for (const expires of ['never', '', '2999-01-01T00:00:00Z', undefined]) assert.equal((await put(expires)).status, 403, String(expires));
  assert.equal((await put(String(Date.now() + 60000))).status, 200);
  console.log('PASS: a source file whose storage key is taken is stored under its own key (row verified); the import token needs a numeric expiry.');
}

async function checkImportResilience() {
  const B = await makeEnv();
  await B.ok('api/state?compact=1', {user:'owner'});
  // Before content/added brought "requirements", the owner made a subject with that title.
  B.sqlite.exec("DELETE FROM questions WHERE chapter LIKE 'requirements-%'; DELETE FROM chapters WHERE subject='requirements'; DELETE FROM subjects WHERE id='requirements'; DELETE FROM content_imports WHERE revision LIKE 'added-%';");
  await B.ok('api/subjects', {user:'owner', method:'POST', body:{title:'Phân tích và quản lý yêu cầu'}});
  await B.reload();
  const errors = await logged(async () => {
    const state = await B.ok('api/state?compact=1');
    assert.ok(state.subjects.some(s => s.title === 'Phân tích và quản lý yêu cầu' && s.id !== 'requirements'));
    assert.ok(!state.chapters.some(c => c.subject === 'requirements' || c.id.startsWith('requirements-')));
    await B.ok('api/learning');
  });
  assert.deepEqual(errors, []);
  assert.ok(B.sqlite.prepare("SELECT 1 FROM content_imports WHERE revision LIKE 'added-%'").get(), 'the rest of the import completed');
  // A failing import step is logged; the stored catalog is served and the next request retries.
  B.sqlite.prepare("DELETE FROM content_imports WHERE revision LIKE 'added-%'").run();
  await B.reload();
  B.failBatch = statements => statements.some(s => s.query.startsWith('INSERT OR IGNORE INTO chapters'));
  const failures = await logged(async () => {
    assert.ok((await B.ok('api/state?compact=1')).questions.length > 900);
    assert.ok(Object.keys((await B.ok('api/learning')).chapters).length > 10);
  });
  assert.equal(failures.length, 2);
  assert.match(failures[0], /Content import failed/);
  B.failBatch = null;
  await B.ok('api/state?compact=1');
  assert.ok(B.sqlite.prepare("SELECT 1 FROM content_imports WHERE revision LIKE 'added-%'").get(), 'retried and completed');
  // The legacy seed is gone: a subject the owner removed is not re-created.
  B.sqlite.exec("DELETE FROM questions WHERE chapter LIKE 'lan-%'; DELETE FROM chapters WHERE subject='lan'; DELETE FROM subjects WHERE id='lan';");
  await B.reload();
  const cold = B.trips;
  const state = await B.ok('api/state?compact=1');
  assert.equal(B.trips - cold, 2, 'cold isolate: revision check + state batch');
  assert.ok(!state.subjects.some(s => s.id === 'lan') && !state.chapters.some(c => c.subject === 'lan'));
  const warm = B.trips;
  await B.ok('api/state?compact=1');
  assert.equal(B.trips - warm, 1);
  console.log('PASS: a content subject whose title the owner already uses is skipped (with its chapters) instead of breaking every request; a failing import is logged and retried while the catalog is served; a removed subject is not re-seeded.');
}

async function checkRestore() {
  const C = await makeEnv();
  const owner = {user:'owner'};
  await C.ok('api/state?compact=1', owner);
  // Learner work and content at backup time.
  const open = (await C.ok('api/attempt', {method:'POST', body:{chapter:'lan-3', tier:'main', mode:'practice', count:3}})).attempt;
  const exam = (await C.ok('api/attempt', {method:'POST', body:{chapter:'lan-4', tier:'main', mode:'exam', minutes:20, count:3}})).attempt;
  const finishedEarly = (await C.ok('api/attempt', {method:'POST', body:{chapter:'lan-5', tier:'main', mode:'practice', count:2}})).attempt;
  await C.ok('api/attempt/'+finishedEarly.id, {method:'POST', body:{}});
  const essayId = C.sqlite.prepare("SELECT id FROM questions WHERE kind='essay' LIMIT 1").get().id;
  const v1 = await C.ok('api/essay/'+essayId, {method:'POST', body:{draft:'bản 1', baseRevision:0}});
  const card = (await C.ok('api/learning/distributed-1')).lesson.cards[0];
  const again = await C.ok('api/learning/distributed-1', {method:'PATCH', body:{cardId:card.id, rating:'again', previousUpdatedAt:0}});
  const upload = (text, id) => {const form = new FormData(); form.append('chapter','lan-3'); form.append('title','Ghi chú'); if (id) form.append('id', id); form.append('file', new File([text], 'ghi-chu.txt')); return C.ok('api/documents', {...owner, method:'POST', body:form});};
  await upload('nội dung gốc');
  const doc = C.sqlite.prepare("SELECT * FROM documents WHERE title='Ghi chú'").get();
  await C.ok('api/subjects', {...owner, method:'POST', body:{title:'Môn tạm'}});
  const temporary = C.sqlite.prepare("SELECT id FROM subjects WHERE title='Môn tạm'").get().id;
  const victim = C.sqlite.prepare("SELECT * FROM questions WHERE chapter='lan-5' AND kind='quiz' AND correct NOT LIKE '[%' LIMIT 1").get();
  const backup = await C.ok('api/backups', {...owner, method:'POST', body:{}});
  const manifest = await C.ok('api/backups/'+backup.id, owner);

  // Newer learner work after the backup.
  await C.ok('api/attempt/'+open.id, {method:'PATCH', body:{changes:open.items.map(q => ({question:q.id, option:q.options[0].id}))}});
  const finished = await C.ok('api/attempt/'+open.id, {method:'POST', body:{}});
  await C.ok('api/attempt/'+exam.id, {method:'PATCH', body:{changes:exam.items.map(q => ({question:q.id, option:q.options[0].id}))}});
  const submitted = await C.ok('api/attempt/'+exam.id, {method:'POST', body:{}});
  await C.ok('api/essay/'+essayId, {method:'POST', body:{draft:'bản 2 (sau sao lưu)', baseRevision:v1.updated_at}});
  await C.ok('api/learning/distributed-1', {method:'PATCH', body:{cardId:card.id, rating:'remembered', previousUpdatedAt:again.progress[card.id].updatedAt}});
  // An attempt the backup holds as finished but that is open here is completed by the restore.
  C.sqlite.prepare('UPDATE attempts SET finished=NULL,result=NULL WHERE id=?').run(finishedEarly.id);
  // The owner re-creates a question and a subject under new IDs with the same text.
  await C.ok('api/bank/'+victim.id, {...owner, method:'DELETE'});
  const options = JSON.parse(victim.options);
  await C.ok('api/bank', {...owner, method:'POST', body:[{chapter:'lan-5', kind:'quiz', tier:victim.tier, prompt:victim.prompt, explanation:victim.explanation, options:options.map(o => o.text), correctIndex:options.findIndex(o => o.id === victim.correct)}]});
  await C.ok('api/subjects/'+temporary, {...owner, method:'DELETE'});
  await C.ok('api/subjects', {...owner, method:'POST', body:{title:'Môn tạm'}});

  // Checks that can fail come before the recovery point.
  const backups = () => C.sqlite.prepare('SELECT count(*) AS n FROM backups').get().n;
  const copy = manifest.files[doc.id], saved = C.files.get(copy);
  C.files.delete(copy);
  await C.ok('api/backups/'+backup.id+'/restore', {...owner, method:'POST', body:{}}, 409);
  assert.equal(backups(), 1, 'no recovery point for a backup that cannot be restored');
  C.files.set(copy, saved);

  const restored = await C.ok('api/backups/'+backup.id+'/restore', {...owner, method:'POST', body:{}});
  assert.equal(backups(), 2);
  assert.deepEqual(restored.skippedRows.map(row => row.table+':'+row.reason).sort(), ['questions:duplicate', 'subjects:duplicate']);
  assert.equal(restored.skipped, 2);
  assert.ok(C.sqlite.prepare('SELECT 1 FROM questions WHERE chapter=? AND normalized=?').get('lan-5', victim.normalized));
  assert.ok(!C.sqlite.prepare('SELECT 1 FROM questions WHERE id=?').get(victim.id));
  const row = id => ({...C.sqlite.prepare('SELECT finished,result FROM attempts WHERE id=?').get(id)});
  assert.deepEqual(row(open.id), {finished:finished.finished, result:JSON.stringify(finished.result)}, 'a finished attempt is not reopened');
  assert.deepEqual(JSON.parse(row(exam.id).result), submitted.result, 'a submitted exam keeps its score');
  assert.ok(row(finishedEarly.id).finished, 'an attempt finished in the backup is completed');
  assert.equal((await C.ok('api/essay/'+essayId)).draft, 'bản 2 (sau sao lưu)');
  assert.equal(C.sqlite.prepare('SELECT rating FROM learning_cards WHERE owner=? AND card=?').get('learner', card.id).rating, 'remembered');
  assert.ok(![...C.files.keys()].some(key => key.startsWith('restored/')), 'an unchanged file keeps its key (no copy)');

  // A file replaced after the backup is stored once by SHA-256; a failed restore leaves nothing new.
  await upload('nội dung mới', doc.id);
  const replacedKey = C.sqlite.prepare('SELECT storage_key FROM documents WHERE id=?').get(doc.id).storage_key;
  C.failBatch = statements => statements.some(s => s.query.startsWith('INSERT INTO documents'));
  const failure = await logged(async () => assert.equal((await C.call('api/backups/'+backup.id+'/restore', {...owner, method:'POST', body:{}})).status, 500));
  assert.equal(failure.length, 1);
  C.failBatch = null;
  assert.ok(![...C.files.keys()].some(key => key.startsWith('restored/')), 'new files of a failed restore are removed');
  assert.equal(C.sqlite.prepare('SELECT storage_key FROM documents WHERE id=?').get(doc.id).storage_key, replacedKey);
  assert.equal(decode(C.files.get(replacedKey)), 'nội dung mới');
  await C.ok('api/backups/'+backup.id+'/restore', {...owner, method:'POST', body:{}});
  const restoredKey = C.sqlite.prepare('SELECT storage_key FROM documents WHERE id=?').get(doc.id).storage_key;
  assert.match(restoredKey, /^restored\/sha256\/[a-f0-9]{64}$/);
  assert.equal(decode(C.files.get(restoredKey)), 'nội dung gốc');
  assert.ok(!C.files.has(replacedKey), 'the replaced file (kept in the recovery point) is removed');
  await C.ok('api/backups/'+backup.id+'/restore', {...owner, method:'POST', body:{}});
  assert.equal([...C.files.keys()].filter(key => key.startsWith('restored/')).length, 1, 'restoring again stores nothing new');
  console.log('PASS: restore never moves learner work backwards (attempts, essays, learning cards), skips and reports rows whose title/prompt now belongs to another row, checks files before the recovery point, reuses stored bytes and cleans up after a failure.');
}
