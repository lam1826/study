import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

export function stageSourceUpdate(sqlite) {
  const previous = JSON.parse(readFileSync('tests/fixtures/source-updates/requirements-2-before.json','utf8'));
  sqlite.prepare('INSERT INTO subjects (id,title) VALUES (?,?)').run('requirements','Phân tích và quản lý yêu cầu');
  sqlite.prepare('INSERT INTO chapters (id,subject,title) VALUES (?,?,?)').run('requirements-2','requirements','Bài 2. Khám phá nhu cầu và tháp yêu cầu');
  sqlite.prepare('INSERT INTO questions (id,chapter,kind,tier,prompt,normalized,explanation,options,correct,sources) VALUES (?,?,?,?,?,?,?,?,?,?)').run(
    previous.id,previous.chapter,previous.kind,previous.tier,previous.prompt,previous.normalized,previous.explanation,
    JSON.stringify({format:previous.format,parts:previous.parts,options:previous.options}),JSON.stringify(previous.correct),JSON.stringify(previous.sources));
  const snapshot = {...previous};
  const now = Date.now();
  sqlite.prepare('INSERT INTO attempts (id,owner,chapter,created,finished,config,items,answers,result) VALUES (?,?,?,?,?,?,?,?,?)').run(
    'before-requirements-correction','source-update-fixture',previous.chapter,now,now,JSON.stringify({mode:'exam',count:1}),
    JSON.stringify([snapshot]),JSON.stringify({[previous.id]:previous.correct}),JSON.stringify({total:1,correct:1,wrong:0,unanswered:0,score:10}));
  return previous;
}

export async function checkSourceUpdate(call,sqlite,env,previous) {
  const firstChapter = await call('api/quiz-answers?chapter=requirements-1');
  const furps = firstChapter.find(q=>q.prompt.startsWith('Mô hình FURPS+'));
  assert.equal(furps.options.find(option=>option.id===furps.correct).text,'4 loại');
  const sdlc = firstChapter.find(q=>q.prompt.startsWith('Câu 18.'));
  assert.equal(sdlc.options.find(o=>o.id===sdlc.correct[3]).text,'Sai');
  const thirdChapter = await call('api/quiz-answers?chapter=requirements-3');
  const flow = thirdChapter.find(q=>q.prompt.startsWith('Câu 26.'));
  assert.deepEqual(flow.correct.map(id=>flow.options.find(option=>option.id===id).text),['Activity','Gateway','Event']);
  const boundary = thirdChapter.find(q=>q.prompt.startsWith('Sequence Flow trong BPMN'));
  assert.deepEqual(boundary.correct.map(id=>boundary.options.find(o=>o.id===id).text),['Sub-process','Pool']);
  const plan = thirdChapter.find(q=>q.prompt.startsWith('Câu 4.'));
  assert.equal(plan.options.find(o=>o.id===plan.correct[0]).text,'Sai');
  const rows = await call('api/quiz-answers?chapter=requirements-2');
  const need = rows.find(q=>q.prompt.startsWith('Câu 4.'));
  assert.equal(need.options.find(o=>o.id===need.correct[1]).text,'Sai');
  const current = rows.find(q=>q.id===previous.id);
  assert.ok(current);
  assert.equal(current.prompt,previous.prompt);
  assert.deepEqual(current.options,previous.options,'stable option IDs remain valid in old saved answers');
  assert.deepEqual(current.correct,current.parts.map((part,i)=>part.optionIds[[0,0,1,0][i]]));
  assert.notDeepEqual(current.correct,previous.correct);
  const audit = sqlite.prepare('SELECT previous_json FROM question_edits WHERE question=?').all(previous.id);
  assert.equal(audit.length,1);
  assert.deepEqual(JSON.parse(JSON.parse(audit[0].previous_json).correct),previous.correct);
  const historical = await call('api/attempt/before-requirements-correction','GET',undefined,'source-update-fixture');
  assert.deepEqual(historical.items[0].correct,previous.correct);
  assert.equal(historical.result.score,10);

  // Simulate a later owner edit and an unrelated dataset revision being retried.
  const personalized = 'Ghi chú do chủ trang sửa sau cập nhật.';
  sqlite.prepare('UPDATE questions SET explanation=? WHERE id=?').run(personalized,previous.id);
  const marker = sqlite.prepare("SELECT revision FROM content_imports WHERE revision LIKE 'added-%'").get();
  sqlite.prepare('DELETE FROM content_imports WHERE revision=?').run(marker.revision);
  const fresh = (await import('../dist/server/index.js?source-update-retry')).default;
  const response = await fresh.fetch(new Request('https://example.test/api/state?compact=1',{headers:{'oai-authenticated-user-id':'source-update-fixture'}}),env);
  assert.equal(response.status,200);
  assert.equal(sqlite.prepare('SELECT explanation FROM questions WHERE id=?').get(previous.id).explanation,personalized);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM question_edits WHERE question=?').get(previous.id).n,1);
  sqlite.prepare('UPDATE questions SET explanation=? WHERE id=?').run(current.explanation,previous.id);
  console.log('PASS: the deployed source key is corrected once, with an archived previous row, stable IDs, intact historical results and later owner edits preserved.');
}
