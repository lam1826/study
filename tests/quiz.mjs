import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../dist/server/index.js';
import { loadAddedQuestions } from '../scripts/added-questions.mjs';
// Match the importer's append-only behavior, including additions already
// present in a deployed course snapshot. Content growth does not change tests.
const catalog=JSON.parse(readFileSync('content/course.json','utf8'));
const added=await loadAddedQuestions();
const catalogKeys=new Set(catalog.questions.map(q=>q.chapter+'|'+q.kind+'|'+q.normalized));
const newQuestions=added.questions.filter(q=>!catalogKeys.has(q.chapter+'|'+q.kind+'|'+q.normalized));
const addedIds=new Set(newQuestions.map(q=>q.id));
const expectedQuestions=[...catalog.questions,...newQuestions];
const TOTAL=expectedQuestions.length, QUIZ=expectedQuestions.filter(q=>q.kind==='quiz').length, MULTI=expectedQuestions.filter(q=>Array.isArray(q.correct)).length;
const sqlite=new DatabaseSync(':memory:');
for(const migration of JSON.parse(readFileSync('drizzle/meta/_journal.json','utf8')).entries){
  sqlite.exec(readFileSync('drizzle/'+migration.tag+'.sql','utf8'));
}
// D1 shim. `trips` counts network round trips as on Cloudflare: one per
// statement call, one per batch (however many statements it carries).
let trips=0;
let onBeforeRun;
const db={prepare(query){return {bind(...params){
  const s=sqlite.prepare(query);
  const exec=()=>/^\s*(SELECT|PRAGMA)/i.test(query)?{results:s.all(...params)}:{meta:s.run(...params)};
  return {all:async()=>{trips++;return {results:s.all(...params)};},first:async()=>{trips++;return s.get(...params);},run:async()=>{trips++;onBeforeRun?.(query);return exec();},exec};
}};},async batch(statements){
  trips++;
  sqlite.exec('BEGIN');
  try {const result=statements.map(s=>s.exec());sqlite.exec('COMMIT');return result;}
  catch(e){sqlite.exec('ROLLBACK');throw e;}
}};
const files=new Map();
const {stageSourceUpdate,checkSourceUpdate}=await import('./source-updates.mjs');
const previousSourceQuestion=stageSourceUpdate(sqlite);
const bucket={put:async(k,v)=>files.set(k,v),get:async k=>files.has(k)?{body:files.get(k)}:null,delete:async k=>files.delete(k)};
async function call(path,method='GET',data,identity='u',expected=200){
  const res=await worker.fetch(new Request('https://example.test/'+path,{method,headers:{...(identity?{'oai-authenticated-user-id':identity,'oai-authenticated-user-email':identity==='u'?'owner@example.test':'student@example.test'}:{}),Origin:'https://example.test'},body:data instanceof FormData?data:data===undefined?undefined:JSON.stringify(data)}),{DB:db,BUCKET:bucket,QUIZ_OWNER_EMAIL:'owner@example.test'});
  const text=await res.text();
  assert.equal(res.status,expected,text.slice(0,400));
  return res.headers.get('content-type').includes('application/json')?JSON.parse(text):text;
}
const state=await call('api/state?compact=1');
await checkSourceUpdate(call,sqlite,{DB:db,BUCKET:bucket,QUIZ_OWNER_EMAIL:'owner@example.test'},previousSourceQuestion);
assert.equal(state.questions.length,TOTAL);
assert.equal(state.questions.filter(q=>q.kind==='quiz').length,QUIZ);
assert.equal(state.questions.filter(q=>q.kind==='essay').length,228);
assert.ok(state.questions.every(q=>!('correct' in q)&&!('options' in q)));
assert.ok(state.questions.filter(q=>q.kind==='essay').every(q=>q.prompt));
assert.ok(state.questions.filter(q=>q.kind==='quiz').every(q=>!('prompt' in q)),'unused quiz titles are deferred in compact state');
assert.ok((await call('api/state')).questions.every(q=>q.prompt),'full state retains every question title');
await call('api/state','GET',undefined,'',401);
await call('api/bank','GET',undefined,'other',403);
const bank=await call('api/bank');
const {checkLearning}=await import('./learning.mjs');
await checkLearning(call,sqlite,state,bank);
const courseBank=bank.filter(q=>!addedIds.has(q.id));
assert.equal(courseBank.length,catalog.questions.length);
assert.ok(courseBank.filter(q=>q.kind==='quiz').every(q=>(q.chapter==='lan-2'?q.explanation.includes('Vì sao đúng:'):q.explanation.length>200) && !q.explanation.startsWith('Đáp án theo phần được đánh dấu')));
const multi=bank.filter(q=>Array.isArray(q.correct));
assert.equal(multi.length,MULTI);
assert.equal(courseBank.filter(q=>q.kind==='quiz' && q.options.length===3).length,1);
assert.ok(courseBank.every(q=>q.explanation && (q.sources.length || /Nguồn(?: đối chiếu)?: .+\.docx, câu \d+\./.test(q.explanation))));
// Import markers: course, reviewed explanations, essay guides, added questions
// and the source-question update. Source files have none: they are uploaded.
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM content_imports').get().n,4+1);
const {checkSourceFiles}=await import('./source-files.mjs');
await checkSourceFiles({call,worker,env:{DB:db,BUCKET:bucket,QUIZ_OWNER_EMAIL:'owner@example.test'},files,trips:()=>trips,added,course:catalog});
console.log('PASS: '+added.documents.length+' source files stay out of the worker bundle (<3 MiB) and are stored only after an owner or token upload with matching size and SHA-256; the pending list costs one D1 round trip.');
await call('api/state');
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM questions').get().n,TOTAL);
// A complete chapter includes all seven types of saved option IDs regardless of order.
const cfg={chapter:'distributed-2',tier:'main',mode:'practice',count:15};
const start=await call('api/attempt','POST',cfg);
const attempt=await call('api/attempt/'+start.id);
assert.equal(attempt.items.length,15);
assert.ok(attempt.items.every(q=>q.correct && q.explanation));
assert.equal(attempt.items.filter(q=>q.selectionCount===2).length,4);
await call('api/attempt/'+start.id,'GET',undefined,'other',404);
const keys=new Map(bank.map(q=>[q.id,q.correct]));
const changes=attempt.items.map(q=>({question:q.id,option:Array.isArray(keys.get(q.id))?[...keys.get(q.id)].reverse():keys.get(q.id)}));
const ack=await call('api/attempt/'+start.id+'?compact=1','PATCH',{changes});
assert.deepEqual(ack,{ok:true,id:start.id,finished:null});
assert.ok(JSON.stringify(ack).length<120);
const result=await call('api/attempt/'+start.id,'POST',{});
assert.equal(result.result.score,10);
assert.equal(result.result.correct,15);
assert.ok(!('studyOutcomes' in result.config),'private progress metadata stays out of public attempts');
assert.equal((await call('api/state?compact=1')).progress.learned.length,15);
// Selecting only one of two answers is wrong, not partially correct.
const partial=await call('api/attempt','POST',cfg);
const partialItems=await call('api/attempt/'+partial.id);
const m=partialItems.items.find(q=>q.selectionCount===2);
await call('api/attempt/'+partial.id,'PATCH',{question:m.id,option:[keys.get(m.id)[0]]});
const graded=await call('api/attempt/'+partial.id,'POST',{});
assert.equal(graded.result.wrong,1);
assert.equal(graded.result.unanswered,14);
assert.equal(graded.result.correct,0);
const retry=await call('api/attempt','POST',{...cfg,previous:partial.id,ids:[]});
assert.equal((await call('api/attempt/'+retry.id)).items.length,15);
// Deselecting everything is unanswered; foreign and duplicate options are rejected.
const blank=await call('api/attempt','POST',cfg);
const blankItems=await call('api/attempt/'+blank.id);
const mq=blankItems.items.find(q=>q.selectionCount===2);
await call('api/attempt/'+blank.id,'PATCH',{question:mq.id,option:[]});
await call('api/attempt/'+blank.id,'PATCH',{question:mq.id,option:['foreign']},'u',400);
await call('api/attempt/'+blank.id,'PATCH',{question:mq.id,option:[mq.options[0].id,mq.options[0].id]},'u',400);
assert.equal((await call('api/attempt/'+blank.id,'POST',{})).result.unanswered,15);
const source=JSON.parse(readFileSync('content/course.json','utf8'));
for(const doc of source.documents) sqlite.prepare('INSERT INTO documents VALUES (?,?,?,?,?,?)').run(doc.id,doc.chapter,doc.title,doc.filename,doc.mime,doc.storage_key);
// Admin roundtrip retains both keys and option identities.
const original=multi[0];
await call('api/bank','POST',original);
const edited=(await call('api/bank')).find(q=>q.id===original.id);
assert.deepEqual(edited.correct,original.correct);
assert.deepEqual(edited.options,original.options);
// Source answers and student drafts are isolated.
const essay=bank.find(q=>q.kind==='essay');
assert.ok((await call('api/essay/'+essay.id)).explanation.includes('Nguồn'));
assert.ok(bank.filter(q=>q.kind==='essay').every(q=>q.key_points.length>=2&&q.code&&q.explanation.includes('##')));
await call('api/essay/'+essay.id,'POST',{draft:'Nội dung cá nhân',learned:true});
assert.equal((await call('api/essay/'+essay.id,'GET',undefined,'other')).draft,'');
await call('api/content-import?id=x','PUT',undefined,'',403);
console.log('PASS: '+TOTAL+' imported questions ('+catalog.questions.length+' + '+newQuestions.length+' new), source-marked answers, '+MULTI+' multi-answer questions, batch saves, grading, retry, admin roundtrip, source authorization and private drafts.');

// Practice feedback uses snapshot keys immediately, but an active exam never
// exposes keys or explanations, even through non-compact save responses.
const examStart=await call('api/attempt','POST',{...cfg,mode:'exam',minutes:10});
const exam=await call('api/attempt/'+examStart.id);
assert.ok(exam.items.every(q=>!('correct' in q)&&!('explanation' in q)));
const examSaved=await call('api/attempt/'+examStart.id,'PATCH',{question:exam.items[0].id,option:exam.items[0].options[0].id});
assert.ok(examSaved.items.every(q=>!('correct' in q)&&!('explanation' in q)));
const examFinished=await call('api/attempt/'+examStart.id,'POST',{});
assert.ok(examFinished.items.every(q=>q.correct && q.explanation));
assert.deepEqual(attempt.items.find(q=>q.selectionCount===2).correct,keys.get(attempt.items.find(q=>q.selectionCount===2).id));
console.log('PASS: instant practice feedback keys, correct multi-answer IDs, exam keys hidden until submission.');
// Partial progress writes must never erase a long draft or another account's work.
const longDraft='Bài tự luận đầy đủ. '.repeat(1500);
await call('api/essay/'+essay.id,'POST',{draft:longDraft,status:'answered'});
await call('api/essay/'+essay.id,'POST',{status:'review',viewed:true});
let restoredEssay=await call('api/essay/'+essay.id);
assert.equal(restoredEssay.draft,longDraft.trim());assert.equal(restoredEssay.status,'review');assert.ok(restoredEssay.answered_at&&restoredEssay.viewed_at);
await call('api/essay/'+essay.id,'POST',{draft:'x'.repeat(500001)},'u',400);
assert.equal((await call('api/essay/'+essay.id)).draft,longDraft.trim());
assert.equal((await call('api/essay/'+essay.id,'GET',undefined,'other')).draft,'');
const completeAnswer='## Nội dung đầy đủ\n'+('Giải thích có căn cứ. '.repeat(2000));
await call('api/bank','POST',{...essay,explanation:completeAnswer,code:'QA-1',key_points:['Nêu khái niệm','Phân tích ví dụ']});
restoredEssay=await call('api/essay/'+essay.id);assert.equal(restoredEssay.explanation,completeAnswer.trim());assert.equal(restoredEssay.key_points.length,2);
await call('api/essay/'+essay.id,'POST',{assessment:[true,false]});assert.deepEqual((await call('api/essay/'+essay.id)).assessment,[true,false]);
await call('api/essay/'+essay.id,'POST',{assessment:[true,false,true]},'u',400);
// Global mistake review contains only unresolved mistakes and clears correct retries.
const reviewStart=await call('api/attempt','POST',{...cfg,mode:'review',count:100});
const review=await call('api/attempt/'+reviewStart.id);const wrongIds=(await call('api/mistakes?chapter='+cfg.chapter)).ids;
assert.ok(review.items.length>0&&review.items.every(q=>wrongIds.includes(q.id)));
await call('api/attempt/'+review.id,'PATCH',{changes:review.items.map(q=>({question:q.id,option:keys.get(q.id)}))});
await call('api/attempt/'+review.id,'POST',{});assert.equal((await call('api/mistakes?chapter='+cfg.chapter)).ids.length,0);
await call('api/attempt','POST',{...cfg,mode:'review'},'u',400);
// Ordering and editing cannot cross subjects; nonempty chapters are protected.
const originalChapters=state.chapters.filter(c=>c.subject==='distributed').map(c=>c.id);
await call('api/chapters/order','PATCH',{subject:'distributed',ids:[...originalChapters].reverse()});
assert.deepEqual((await call('api/state')).chapters.filter(c=>c.subject==='distributed').map(c=>c.id),[...originalChapters].reverse());
await call('api/chapters/order','PATCH',{subject:'distributed',ids:['history-1',...originalChapters.slice(1)]},'u',400);
await call('api/chapters/distributed-1','DELETE',undefined,'u',409);
await call('api/chapters/distributed-1','PATCH',{title:'Chương QA',overview:'## Kiến thức\nÝ chính'});
await call('api/subjects/distributed','PATCH',{title:'Phát triển ứng dụng phân tán',description:'Môn học về hệ thống phân tán',icon:'◇'});
await call('api/subjects/distributed','DELETE',undefined,'u',409);
await call('api/documents/'+source.documents[0].id,'PATCH',{title:'Tài liệu QA'});
await call('api/backups','GET',undefined,'other',403);
// A backup preserves every file body and restores original records without deleting new ones.
for(const d of source.documents)files.set(d.storage_key,'original-file-'+d.id);
const backup=await call('api/backups','POST',{});
const manifest=await call('api/backups/'+backup.id);
assert.ok(manifest.data.learning_cards.some(row=>row.owner==='learning-fixture' && row.rating==='again'));
sqlite.prepare('DELETE FROM learning_cards WHERE owner=?').run('learning-fixture');
assert.equal(Object.keys(manifest.files).length,catalog.documents.length+added.documents.length);
assert.equal(manifest.data.questions.length,TOTAL);
await call('api/essay/'+essay.id,'POST',{draft:'bị thay đổi',status:'learning'});
await call('api/chapters/distributed-1','PATCH',{title:'Đổi sau sao lưu',overview:''});
const restoredNow=await call('api/backups/'+backup.id+'/restore','POST',{});
assert.equal(restoredNow.skipped,0);
assert.equal((await call('api/learning','GET',undefined,'learning-fixture')).chapters['requirements-1'].again,1);
// Learner work never moves backwards: the draft written after the backup stays.
assert.equal((await call('api/essay/'+essay.id)).draft,'bị thay đổi');
assert.equal((await call('api/state')).chapters.find(c=>c.id==='distributed-1').title,'Chương QA');
const restoredDoc=sqlite.prepare('SELECT storage_key FROM documents WHERE id=?').get(source.documents[0].id);
assert.equal(files.get(restoredDoc.storage_key),'original-file-'+source.documents[0].id);
assert.equal((await call('api/backups')).length,2);
assert.equal((await call('api/state')).questions.length,TOTAL);
console.log('PASS: long essays without truncation, partial autosave, checklist, account isolation, global mistake resolution, chapter protection/order, complete file backup and checkpointed restore.');
const chapterAnswers=await call('api/essay-answers?chapter=distributed-1','GET',undefined,'other');
assert.equal(chapterAnswers.length,36);
assert.ok(chapterAnswers.every(q=>Array.isArray(q.key_points)&&Array.isArray(q.sources)));
assert.equal(chapterAnswers.find(q=>q.id===essay.id).explanation,completeAnswer.trim());
assert.ok(chapterAnswers.every(q=>q.explanation&&!('draft' in q)&&!('correct' in q)));
assert.equal((await call('api/essay-answers?chapter=history-1')).length,0);
await call('api/essay-answers?chapter=missing','GET',undefined,'u',404);
await call('api/essay-answers?chapter=distributed-1','GET',undefined,'',401);
console.log('PASS: chapter answer view only exposes that chapter’s essay model answers to signed-in learners.');
// Study answer view keeps source option IDs, supports multiple correct answers,
// stays within its chapter, and never changes attempts or scores.
const attemptsBefore=sqlite.prepare('SELECT count(*) AS n FROM attempts').get().n;
let answerTotal=0;
for(const chapter of state.chapters){
 const answers=await call('api/quiz-answers?chapter='+chapter.id,'GET',undefined,'other');
 const expected=bank.filter(q=>q.kind==='quiz'&&q.chapter===chapter.id);
 assert.equal(answers.length,expected.length);answerTotal+=answers.length;
 for(const q of answers){const source=expected.find(x=>x.id===q.id);assert.deepEqual(q.correct,source.correct);assert.deepEqual(q.options,source.options);assert.ok(q.explanation);assert.equal(q.chapter,chapter.id);assert.ok(!('draft' in q));}
}
assert.equal(answerTotal,QUIZ);
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM attempts').get().n,attemptsBefore);
await call('api/quiz-answers?chapter=missing','GET',undefined,'u',404);
await call('api/quiz-answers?chapter=distributed-2','GET',undefined,'',401);
console.log('PASS: all '+QUIZ+' quiz answer keys and option IDs match the bank, chapter scope, learner access and no progress mutations.');

// Shuffled attempts keep every option's text with its own ID and the stored
// key on the same IDs, including multi-answer questions.
const bankById=new Map(bank.map(q=>[q.id,q]));
const ids=value=>(Array.isArray(value)?value:[value]).slice().sort();
let shuffledItems=0;
for(let round=0;round<20;round++) for(const chapter of ['distributed-1','distributed-2','history-1']){
  const created=await call('api/attempt','POST',{chapter,tier:'all',mode:'practice',count:100});
  for(const q of created.attempt.items){
    const source=bankById.get(q.id);
    assert.deepEqual(new Map(q.options.map(o=>[o.id,o.text])),new Map(source.options.map(o=>[o.id,o.text])));
    assert.deepEqual(ids(q.correct),ids(source.correct));
    assert.equal(q.selectionCount,ids(source.correct).length);
    shuffledItems++;
  }
}
assert.equal(shuffledItems,20*bank.filter(q=>q.kind==='quiz'&&['distributed-1','distributed-2','history-1'].includes(q.chapter)).length);
console.log('PASS: '+shuffledItems+' shuffled attempt items keep option text, IDs and (multi-)answer keys together.');

// Creating an attempt returns it (no second request); an exam still hides keys.
const createdNow=await call('api/attempt','POST',cfg);
const openedNow=await call('api/attempt/'+createdNow.id);
assert.deepEqual(createdNow.attempt.items,openedNow.items);
assert.deepEqual(createdNow.attempt.config,openedNow.config);
const examNow=await call('api/attempt','POST',{...cfg,mode:'exam',minutes:5});
assert.ok(examNow.attempt.items.every(q=>!('correct' in q)&&!('explanation' in q)&&q.selectionCount>=1));
assert.equal(examNow.attempt.items.filter(q=>q.selectionCount===2).length,4);
// A save that arrives after submission reports the finished attempt, not "saved".
await call('api/attempt/'+examNow.id,'POST',{});
const late=await call('api/attempt/'+examNow.id+'?compact=1','PATCH',{changes:[{question:examNow.attempt.items[0].id,option:examNow.attempt.items[0].options[0].id}]});
assert.ok(late.finished&&late.items.every(q=>q.correct&&q.explanation));
assert.deepEqual(late.answers,{});
console.log('PASS: new attempts are returned on creation; exam keys stay hidden until submission; late saves see the submitted result.');

// D1 round trips per request (each is a network hop on Cloudflare).
const roundTrips=async(...args)=>{const before=trips;const result=await call(...args);return {count:trips-before,result};};
assert.equal((await roundTrips('api/state?compact=1')).count,1);
assert.equal((await roundTrips('api/essay/'+essay.id)).count,1);
assert.equal((await roundTrips('api/quiz-answers?chapter=distributed-1')).count,1);
assert.equal((await roundTrips('api/essay-answers?chapter=distributed-1')).count,1);
const timedCreate=await roundTrips('api/attempt','POST',cfg);
assert.equal(timedCreate.count,2);
assert.equal((await roundTrips('api/attempt/'+timedCreate.result.id)).count,1);
const first=timedCreate.result.attempt.items[0];
const patched=await roundTrips('api/attempt/'+timedCreate.result.id+'?compact=1','PATCH',{changes:[{question:first.id,option:first.options[0].id}]});
assert.equal(patched.count,2);
assert.deepEqual(patched.result,{ok:true,id:timedCreate.result.id,finished:null});
const timedSubmit=await roundTrips('api/attempt/'+timedCreate.result.id,'POST',{});
assert.equal(timedSubmit.count,2);
assert.deepEqual(timedSubmit.result,await call('api/attempt/'+timedCreate.result.id),'a fast submit returns the saved snapshot including flags and config');
const concurrent=await call('api/attempt','POST',{...cfg,count:1});
const only=concurrent.attempt.items[0];
onBeforeRun=query=>{
  if (!query.startsWith('UPDATE attempts SET finished=')) return;
  onBeforeRun=undefined;
  sqlite.prepare('UPDATE attempts SET answers=?, flags=? WHERE id=? AND finished IS NULL').run(JSON.stringify({[only.id]:only.correct}),JSON.stringify([only.id]),concurrent.id);
};
const concurrentResult=await call('api/attempt/'+concurrent.id,'POST',{});
assert.equal(concurrentResult.result.correct,1);
assert.deepEqual(concurrentResult.flags,[only.id]);
assert.deepEqual(concurrentResult.answers,{[only.id]:only.correct});
console.log('PASS: one D1 round trip for state, essay, quiz/essay answer pages and opening an attempt; two for creating or saving.');

// The page streams the shell with cached, content-hashed CSS/JS, then the state.
const page=await call('');
const css=page.match(/<link rel="stylesheet" href="(\/style\.[a-f0-9]{12}\.css)">/)?.[1], js=page.match(/<script src="(\/app\.[a-f0-9]{12}\.js)"[^>]* defer><\/script>/)?.[1];
const adminScript=page.match(/data-admin-src="(\/admin\.[a-f0-9]{12}\.js)"/)?.[1];
assert.ok(adminScript && !page.includes('<script src="'+adminScript+'"'),'admin code loads on demand');
assert.ok(css&&js,'page links hashed assets');
assert.ok(!page.includes('<style>')&&page.indexOf('id="initial-state"')>page.indexOf('<main'));
const boot=JSON.parse(page.match(/<script type="application\/json" id="initial-state">(.*?)<\/script>/s)[1]);
assert.equal(boot.questions.length,TOTAL);
assert.equal(boot.history.length,sqlite.prepare("SELECT count(*) AS n FROM attempts WHERE owner='u'").get().n);
assert.ok(boot.questions.every(q=>!('correct' in q)&&!('explanation' in q)));
const signedOutPage=await call('','GET',undefined,'');
assert.deepEqual(JSON.parse(signedOutPage.match(/id="initial-state">(.*?)<\/script>/s)[1]),{signedOut:true});
for(const asset of [css,js,adminScript]){
  const res=await worker.fetch(new Request('https://example.test'+asset),{DB:db,BUCKET:bucket});
  assert.equal(res.status,200);assert.match(res.headers.get('cache-control'),/immutable/);
  const text=await res.text();
  assert.ok(text.length>1000);
  assert.ok(!text.includes('\r'),'assets are built with LF line endings, so their names do not depend on the checkout');
}
assert.ok(!page.includes('\r'));
// Only the hashed names are served (the page is never cached).
for(const old of ['/app.js','/style.css']) assert.equal((await worker.fetch(new Request('https://example.test'+old),{DB:db,BUCKET:bucket})).status,404);
console.log('PASS: the page streams its shell with immutable hashed CSS/JS (LF, hashed names only) and embeds the private state without answer keys.');
// A fresh isolate checks all content revisions in one query before the state batch.
const coldWorker=(await import('../dist/server/index.js?cold-isolate')).default;
const coldBefore=trips;
const coldState=await coldWorker.fetch(new Request('https://example.test/api/state?compact=1',{headers:{'oai-authenticated-user-id':'u','oai-authenticated-user-email':'owner@example.test'}}),{DB:db,BUCKET:bucket,QUIZ_OWNER_EMAIL:'owner@example.test'});
assert.equal(coldState.status,200);assert.equal((await coldState.json()).questions.length,TOTAL);
assert.equal(trips-coldBefore,2);
console.log('PASS: a cold isolate loads the page state in two D1 round trips (was 11 calls, 5 of them sequential).');
// The home review queue names unfinished attempts: mode, size, answers given, deadline.
const homeExam=await call('api/attempt','POST',{...cfg,mode:'exam',minutes:7,count:5});
await call('api/attempt/'+homeExam.id+'?compact=1','PATCH',{changes:homeExam.attempt.items.slice(0,2).map(q=>({question:q.id,option:q.selectionCount>1?q.options.slice(0,2).map(o=>o.id):q.options[0].id}))});
const homeEntry=(await call('api/state?compact=1')).history.find(entry=>entry.id===homeExam.id);
assert.equal(homeEntry.mode,'exam');assert.equal(homeEntry.total,5);assert.equal(homeEntry.answered,2);assert.ok(homeEntry.deadline>Date.now());assert.equal(homeEntry.finished,null);
assert.ok(!('items' in homeEntry)&&!('answers' in homeEntry),'compact state carries no answer keys');
console.log('PASS: unfinished attempts in the state carry mode, size, answered count and deadline (no keys).');

// Self-test retry ("Luyện lại các câu đoán sai"): an explicit list of quiz
// questions from one chapter, still two D1 round trips; anything else is refused.
const ownQuiz=bank.filter(q=>q.kind==='quiz'&&q.chapter==='distributed-1'), otherQuiz=bank.find(q=>q.kind==='quiz'&&q.chapter!=='distributed-1');
const ownEssay=bank.find(q=>q.kind==='essay'&&q.chapter==='distributed-1');
const pickedIds=[ownQuiz[3].id,ownQuiz[0].id,ownQuiz.at(-1).id];
const guessRetry=await roundTrips('api/attempt','POST',{chapter:'distributed-1',tier:'all',mode:'practice',count:3,questionIds:pickedIds});
assert.equal(guessRetry.count,2);
assert.deepEqual(guessRetry.result.attempt.items.map(q=>q.id).sort(),[...pickedIds].sort());
for(const q of guessRetry.result.attempt.items){const source=ownQuiz.find(x=>x.id===q.id);assert.ok(q.options.every(o=>source.options.find(x=>x.id===o.id)?.text===o.text));assert.deepEqual(q.correct,source.correct);}
const examRetry=await call('api/attempt','POST',{chapter:'distributed-1',tier:'all',mode:'exam',minutes:5,count:2,questionIds:pickedIds.slice(0,2)});
assert.ok(examRetry.attempt.items.every(q=>!('correct' in q)&&!('explanation' in q)));
const refused=[
  {questionIds:[otherQuiz.id],count:1},
  {questionIds:[ownEssay.id],count:1},
  {questionIds:[pickedIds[0],pickedIds[0]],count:2},
  {questionIds:pickedIds,count:2},
  {questionIds:[],count:1},
  {questionIds:'x',count:1},
  {questionIds:pickedIds,count:3,mode:'review'}
];
for(const extra of refused) await call('api/attempt','POST',{chapter:'distributed-1',tier:'all',mode:'practice',...extra},'u',400);
console.log('PASS: a practice attempt can be built from an explicit list of the chapter’s quiz questions (2 D1 round trips); other chapters, essays, duplicates, a wrong count and review mode are refused.');

// The requirements exam has one score per source question, including each
// true/false table and each matching exercise.
const requirementsChapter='requirements-1';
const reqBank=bank.filter(q=>q.chapter===requirementsChapter);
const adminBase='api/bank/page?tier=main&chapter='+requirementsChapter;
const listGroups=await call(adminBase+'&kind=truth');
assert.equal(listGroups.total,8);
assert.ok(listGroups.items.every(q=>q.format==='truth' && !('correct' in q) && !('options' in q)));
const term=encodeURIComponent('CẦU NỐI GIỮA THẾ GIỚI');
const matchedGroups=await call(adminBase+'&q='+term);
assert.equal(matchedGroups.total,1);
assert.match(matchedGroups.items[0].prompt,/^Câu 7\./);
await call('api/bank/page','GET',undefined,'other',403);
await call('api/bank/item/'+matchedGroups.items[0].id,'GET',undefined,'other',403);
const detail=await call('api/bank/item/'+matchedGroups.items[0].id);
assert.deepEqual(detail,reqBank.find(q=>q.id===detail.id));
const reqState=state.questions.filter(q=>q.chapter===requirementsChapter);
assert.equal(reqState.length,28);
assert.equal(reqState.filter(q=>q.isTrueFalse).length,8);
assert.ok(reqState.every(q=>!('explanation' in q) && !q.parts?.some(p=>'explanation' in p || 'correct' in p)));
assert.ok(state.subjects.some(s=>s.id==='requirements' && s.title==='Phân tích và quản lý yêu cầu'));
const binary=reqBank.filter(q=>q.format==='trueFalseGroup');
const match=reqBank.filter(q=>q.format==='matching');
assert.equal(binary.length,8);
assert.equal(match.length,6);
assert.ok(binary.every(q=>q.parts.length===4) && match.every(q=>q.parts.length===2));
const reqAnswers=await call('api/quiz-answers?chapter='+requirementsChapter,'GET',undefined,'other');
for (const q of [...binary,...match]) {
  const answerKey=reqAnswers.find(row=>row.id===q.id);
  assert.deepEqual(answerKey.parts,q.parts);
  assert.deepEqual(answerKey.correct,q.correct);
  assert.equal(new Set(q.parts.flatMap(part=>part.optionIds)).size,q.options.length);
}
const [binaryItem]=binary, [matchItem]=match, regular=reqBank.find(q=>!q.parts?.length);
await call('api/bank','POST',matchItem);
const roundtripGroup=(await call('api/bank')).find(q=>q.id===matchItem.id);
assert.deepEqual(roundtripGroup.parts,matchItem.parts);
assert.deepEqual(roundtripGroup.correct,matchItem.correct);
const crossed=structuredClone(matchItem);
crossed.parts[1].optionIds[0]=crossed.parts[0].optionIds[0];
await call('api/bank','POST',crossed,'u',400);
await call('api/bank','POST',{...binaryItem,correct:binaryItem.parts[0].optionIds},'u',400);
const paper={chapter:requirementsChapter,mode:'exam',tier:'all',minutes:5,count:3,questionIds:[binaryItem.id,matchItem.id,regular.id]};
const mixed=(await call('api/attempt','POST',paper)).attempt;
function hideGroupedKeys(attempt) {
  for (const q of attempt.items) {
    assert.ok(!('correct' in q) && !('explanation' in q));
    for (const p of q.parts??[]) {
      assert.ok(!('correct' in p) && !('explanation' in p));
      assert.ok(p.text && p.optionIds.every(id=>q.options.some(o=>o.id===id)));
    }
  }
}
hideGroupedKeys(mixed);
hideGroupedKeys(await call('api/attempt/'+mixed.id));
const examBinary=mixed.items.find(q=>q.id===binaryItem.id);
for (const part of examBinary.parts) {
  assert.deepEqual(part.optionIds.map(id=>examBinary.options.find(o=>o.id===id).text),['Đúng','Sai']);
}
const partialGroup=[matchItem.correct[1]];
const examPath='api/attempt/'+mixed.id;
const savedGroup=await call(examPath,'PATCH',{question:matchItem.id,option:partialGroup});
hideGroupedKeys(savedGroup);
const resumed=await call(examPath);
hideGroupedKeys(resumed);
assert.deepEqual(resumed.answers[matchItem.id],partialGroup);
// Reject two answers to the same part, even if both IDs belong to this question.
for (const invalid of [matchItem.parts[0].optionIds.slice(0,2),[matchItem.correct[0],matchItem.correct[0]],[binaryItem.correct[0]]]) {
  await call(examPath,'PATCH',{question:matchItem.id,option:invalid},'u',400);
}
assert.deepEqual((await call(examPath)).answers[matchItem.id],partialGroup);
hideGroupedKeys(await call(examPath,'PATCH',{question:binaryItem.id,option:[...binaryItem.correct].reverse()}));
const scoredGroup=await call(examPath,'POST',{});
assert.deepEqual([scoredGroup.result.total,scoredGroup.result.correct,scoredGroup.result.wrong,scoredGroup.result.unanswered],[3,1,1,1]);
assert.equal(scoredGroup.result.score,3.3);
const compactAfterMistake=await call('api/state?compact=1');
assert.equal(compactAfterMistake.questions.find(q=>q.id===matchItem.id).prompt,matchItem.prompt);
assert.ok(compactAfterMistake.history.every(entry=>!('outcomes' in entry) && !('items' in entry) && !('answers' in entry)));
assert.deepEqual(scoredGroup.items.find(q=>q.id===binaryItem.id).correct,binaryItem.correct);
assert.ok(scoredGroup.items.find(q=>q.id===matchItem.id).parts.every(part=>part.explanation));

const groupPractice=(await call('api/attempt','POST',{...paper,mode:'practice',count:1,questionIds:[matchItem.id]})).attempt;
const groupPracticePath='api/attempt/'+groupPractice.id;
hideGroupedKeys(groupPractice);
await call(groupPracticePath,'PATCH',{question:matchItem.id,option:partialGroup});
const partialPractice=await call(groupPracticePath);
hideGroupedKeys(partialPractice);
assert.deepEqual(partialPractice.answers[matchItem.id],partialGroup);
await call(groupPracticePath,'PATCH',{question:matchItem.id,option:partialGroup,checked:true},'u',400);
const wrongMatch=matchItem.correct.map((id,i)=>i===0?matchItem.parts[0].optionIds.find(x=>x!==id):id);
await call(groupPracticePath,'PATCH',{question:matchItem.id,option:wrongMatch,checked:true});
const checkedGroup=await call(groupPracticePath);
assert.equal(checkedGroup.config.checked[matchItem.id],1);
assert.deepEqual(checkedGroup.answers[matchItem.id],wrongMatch);
assert.deepEqual(checkedGroup.items[0].correct,matchItem.correct);
assert.ok(checkedGroup.items[0].parts.every(part=>part.explanation));
assert.equal((await call(groupPracticePath,'POST',{})).result.wrong,1);
const blankGroup=(await call('api/attempt','POST',{...paper,count:1,questionIds:[binaryItem.id]})).attempt;
await call('api/attempt/'+blankGroup.id,'PATCH',{question:binaryItem.id,option:[binaryItem.correct[0]]});
await call('api/attempt/'+blankGroup.id,'PATCH',{question:binaryItem.id,option:[]});
assert.equal((await call('api/attempt/'+blankGroup.id,'POST',{})).result.unanswered,1);
console.log('PASS: 28 source questions with 8 true/false groups and 6 matching exercises; partial resume, answer validation, nested exam redaction, practice checking and whole-group scoring.');

// Recreate the previous version's chapter in the test database. A historical
// attempt keeps its own copy of the flat item and its selected option ID.
const retired=JSON.parse(readFileSync('content/requirements-v1-retired.json','utf8'));
assert.equal(retired.length,34);
const retiredIds=new Set(retired.map(row=>row.id));
const currentGroups=new Map([...binary,...match].map(q=>[q.id,q]));
for (const id of currentGroups.keys()) sqlite.prepare('DELETE FROM questions WHERE id=?').run(id);
for (const q of added.questions.filter(q => q.chapter === requirementsChapter && /, câu 2[0-8]$/.test(q.from))) {
  sqlite.prepare('DELETE FROM questions WHERE id=?').run(q.id);
}
sqlite.prepare('DELETE FROM content_imports WHERE revision=?').run(added.revision);
const insertLegacy=sqlite.prepare('INSERT INTO questions (id,chapter,kind,tier,prompt,normalized,explanation,options,correct,sources) VALUES (?,?,?,?,?,?,?,?,?,?)');
const oldItems=retired.map(({id,normalized,groupId,partIndex})=>{
  const group=currentGroups.get(groupId);
  const part=group.parts[partIndex];
  const options=part.optionIds.map((key,index)=>({id:id+'-'+index,text:group.options.find(o=>o.id===key).text}));
  const correct=options[part.optionIds.indexOf(group.correct[partIndex])].id;
  const legacy={id,chapter:requirementsChapter,kind:'quiz',tier:'main',prompt:normalized,explanation:part.explanation,options,correct,sources:[]};
  insertLegacy.run(id,requirementsChapter,'quiz','main',legacy.prompt,normalized,legacy.explanation,JSON.stringify(options),correct,'[]');
  return legacy;
});
const oldItem=oldItems[0], oldId='v23-legacy-snapshot', oldAnswers={[oldItem.id]:oldItem.correct};
sqlite.prepare('INSERT INTO attempts (id,owner,chapter,created,config,items,answers) VALUES (?,?,?,?,?,?,?)').run(
  oldId,'other',requirementsChapter,Date.now(),JSON.stringify({mode:'practice',count:1}),JSON.stringify([oldItem]),JSON.stringify(oldAnswers)
);
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM questions WHERE chapter=?').get(requirementsChapter).n,43);
const afterUpgrade=(await import('../dist/server/index.js?from-v23')).default;
const upgraded=await afterUpgrade.fetch(new Request('https://example.test/api/state?compact=1',{headers:{'oai-authenticated-user-id':'u','oai-authenticated-user-email':'owner@example.test'}}),{DB:db,BUCKET:bucket,QUIZ_OWNER_EMAIL:'owner@example.test'});
assert.equal(upgraded.status,200);
const visible=(await upgraded.json()).questions.filter(q=>q.chapter===requirementsChapter);
assert.equal(visible.length,28);
assert.ok(visible.every(q=>!retiredIds.has(q.id)));
for (const rows of [await call('api/bank'),await call('api/quiz-answers?chapter='+requirementsChapter)]) {
  const chapterRows=rows.filter(q=>q.chapter===requirementsChapter);
  assert.equal(chapterRows.length,28);
  assert.ok(chapterRows.every(q=>!retiredIds.has(q.id)));
}
for (const id of retiredIds) assert.ok(sqlite.prepare('SELECT 1 FROM questions WHERE id=?').get(id));
const newPool=(await call('api/attempt','POST',{chapter:requirementsChapter,mode:'practice',tier:'all',count:100})).attempt;
assert.equal(newPool.items.length,28);
assert.ok(newPool.items.every(q=>!retiredIds.has(q.id)));
await call('api/attempt','POST',{chapter:requirementsChapter,mode:'practice',tier:'all',count:1,questionIds:[oldItem.id]},'u',400);
const oldPath='api/attempt/'+oldId;
const oldAttempt=await call(oldPath,'GET',undefined,'other');
assert.equal(oldAttempt.items[0].id,oldItem.id);
assert.deepEqual(oldAttempt.items[0].options,oldItem.options);
assert.deepEqual(oldAttempt.answers,oldAnswers);
const oldResult=await call(oldPath,'POST',{},'other');
assert.equal(oldResult.result.correct,1);
assert.equal(oldResult.result.total,1);
const legacyGroupId=retired[0].groupId;
const partiallyLearned=await call('api/state?compact=1','GET',undefined,'other');
assert.ok(!partiallyLearned.progress.learned.includes(oldItem.id) && !partiallyLearned.progress.learned.includes(legacyGroupId),'one correct old statement cannot mark the whole group learned');
const otherParts=oldItems.filter(q=>retired.find(row=>row.id===q.id).groupId===legacyGroupId && q.id!==oldItem.id);
const oldPicks=Object.fromEntries(otherParts.map(q=>[q.id,q.correct]));
sqlite.prepare('INSERT INTO attempts (id,owner,chapter,created,finished,result,config,items,answers) VALUES (?,?,?,?,?,?,?,?,?)').run(
  'v23-other-parts','other',requirementsChapter,Date.now(),Date.now(),JSON.stringify({score:10,total:otherParts.length,correct:otherParts.length,unanswered:0,wrong:0}),JSON.stringify({mode:'practice',count:otherParts.length}),JSON.stringify(otherParts),JSON.stringify(oldPicks)
);
const fullyLearned=await call('api/state?compact=1','GET',undefined,'other');
assert.ok(fullyLearned.progress.learned.includes(legacyGroupId),'correct answers to every original part count toward its canonical parent');
console.log('PASS: upgrading a 43-item v23 bank preserves 34 retired rows and old attempt snapshots; the catalog, admin bank, keys and new attempts expose the 28 source questions.');

// Mixed, partial, blank, retried and grouped submissions above exercise the
// optimized path. Removing only its derived metadata recreates the old path.
const beforeFallback=(await call('api/state?compact=1')).progress;
const previousMistakes=await call('api/mistakes?chapter='+requirementsChapter);
const savedSummary=sqlite.prepare("SELECT json_extract(config,'$.studyOutcomes') AS summary FROM attempts WHERE id=?").get(mixed.id);
assert.ok(Array.isArray(JSON.parse(savedSummary.summary)));
sqlite.exec("UPDATE attempts SET config=json_remove(config,'$.studyOutcomes')");
assert.deepEqual((await call('api/state?compact=1')).progress,beforeFallback);
assert.deepEqual(await call('api/mistakes?chapter='+requirementsChapter),previousMistakes);
assert.equal(sqlite.prepare("SELECT count(*) AS n FROM attempts WHERE json_type(config,'$.studyOutcomes') IS NOT NULL").get().n,0,'reading older submissions does not modify them');
console.log('PASS: per-submission summaries and original snapshots produce identical learned questions, mistake counts and review queues.');

const {checkAttemptSync}=await import('./attempt-sync.mjs');
await checkAttemptSync(call,binaryItem.id,matchItem.id);

const {checkStudyEdits}=await import('./study-edits.mjs');
await checkStudyEdits(call,await call('api/bank'));

// Round 5 server fixes run on their own databases (foreign keys on, as in D1).
const {checkRound5}=await import('./worker-round5.mjs');
await checkRound5();
const {checkGroupedOrder}=await import('./grouped-order.mjs');
await checkGroupedOrder();
