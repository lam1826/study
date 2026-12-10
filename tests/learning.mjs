import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

export async function checkLearning(call, sqlite, state, bank) {
  const authored = JSON.parse(readFileSync('content/learning-lessons.json','utf8'));
  const seededChapters = state.chapters.filter(chapter => bank.some(q => q.chapter === chapter.id));
  const sources = new Map(bank.map(q => [q.id,q]));
  const catalog = (await call('api/learning')).chapters;
  assert.deepEqual(Object.keys(catalog).sort(), seededChapters.map(chapter => chapter.id).sort());
  for (const chapter of seededChapters) {
    const {lesson,progress} = await call('api/learning/'+chapter.id);
    assert.ok(lesson.summary.trim().length > 30);
    assert.equal(lesson.cards.length, authored[chapter.id].cards.length);
    assert.ok(lesson.cards.length >= 2);
    assert.equal(new Set(lesson.cards.map(card=>card.id)).size, lesson.cards.length);
    for (const card of lesson.cards) {
      const q = sources.get(card.questionId);
      assert.equal(q?.chapter, chapter.id, 'each card points to an active source question in its own chapter');
      assert.equal(card.kind, q.kind);
      assert.ok([card.title,card.idea,card.prompt,card.answer].every(v => typeof v === 'string' && v.trim()));
    }
    assert.equal(catalog[chapter.id].rated,0);
    assert.deepEqual(progress,{});
  }
  await call('api/learning','GET',undefined,'',401);
  await call('api/learning/missing','GET',undefined,'u',404);
  const chapterId = 'requirements-1', path = 'api/learning/'+chapterId;
  const learner = 'learning-fixture', other = 'second-learning-fixture';
  const {lesson} = await call(path);
  const card = lesson.cards[0], cardId = card.id;
  const rate = (rating,previousUpdatedAt) => ({cardId,rating,previousUpdatedAt,account:learner});
  await call(path,'PATCH',null,learner,400);
  await call(path,'PATCH',rate('guessed',0),learner,400);
  await call(path,'PATCH',{...rate('again',0),cardId:'missing'},learner,404);
  await call(path,'PATCH',rate('again',0),other,403);
  const first = await call(path,'PATCH',rate('again',0),learner);
  assert.equal(first.chapter.due,1);
  assert.equal(first.chapter.again,1);
  assert.equal(first.chapter.rated,1);
  assert.equal(first.progress[cardId].rating,'again');
  const retry = await call(path,'PATCH',rate('again',0),learner);
  assert.deepEqual(retry,first);
  await call(path,'PATCH',rate('remembered',0),learner,409);
  const saved = await call(path,'PATCH',rate('remembered',first.progress[cardId].updatedAt),learner);
  const remembered = saved.progress[cardId];
  assert.equal(saved.chapter.due,0);
  assert.equal(saved.chapter.rated,1);
  assert.ok(Math.abs(remembered.dueAt - remembered.updatedAt - 86400000) < 30);
  assert.deepEqual((await call(path,'GET',undefined,learner)).progress,saved.progress);
  assert.deepEqual((await call(path,'GET',undefined,other)).progress,{});
  const early = await call(path,'PATCH',rate('remembered',remembered.updatedAt),learner);
  assert.equal(early.progress[cardId].dueAt,remembered.dueAt);
  sqlite.prepare('UPDATE learning_cards SET due_at=? WHERE owner=? AND chapter=? AND card=?').run(Date.now()-1,learner,chapterId,cardId);
  assert.equal((await call('api/learning','GET',undefined,learner)).chapters[chapterId].due,1);
  const later = await call(path,'PATCH',rate('remembered',early.progress[cardId].updatedAt),learner);
  assert.ok(Math.abs(later.progress[cardId].dueAt-later.progress[cardId].updatedAt-3*86400000) < 30);
  const lapse = await call(path,'PATCH',rate('again',later.progress[cardId].updatedAt),learner);
  assert.equal(lapse.chapter.due,1);
  console.log('PASS: guided chapters, live source links, account isolation, concurrent edits, retry, due dates, early reviews and lapses.');
}
