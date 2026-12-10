// True/false groups and matching exercises are shown in a new order in each
// attempt (statements/rows, and the answers of a matching exercise), without
// changing what is right: keys are option IDs, grading compares sets, and
// `correct` keeps the source order. Called from tests/quiz.mjs.
import assert from 'node:assert/strict';
import { makeEnv } from './worker-round5.mjs';

export async function checkGroupedOrder() {
  const t = await makeEnv();
  await t.ok('api/state?compact=1');
  const bank = new Map((await t.ok('api/bank', {user:'owner'})).map(q => [q.id, q]));
  const chapter = 'requirements-1';
  const total = [...bank.values()].filter(q => q.chapter === chapter && q.kind === 'quiz').length;
  let partsMoved = 0, answersMoved = 0, groups = 0, blanks = 0, sampleAttempt;
  for (let round = 0; round < 25; round++) {
    const {attempt} = await t.ok('api/attempt', {method:'POST', body:{chapter, mode:'practice', tier:'main', count:total}});
    sampleAttempt ??= attempt;
    // The stored snapshot (with keys) is what grading uses; the browser copy has no keys.
    const stored = JSON.parse(t.sqlite.prepare('SELECT items FROM attempts WHERE id=?').get(attempt.id).items);
    assert.deepEqual(attempt.items.filter(q => q.parts).map(q => q.parts.map(p => p.index)), stored.filter(q => q.parts).map(q => q.parts.map(p => p.index)), 'the browser shows the stored order');
    assert.ok(attempt.items.filter(q => q.parts).every(q => !('correct' in q)), 'unchecked groups carry no keys');
    for (const item of stored.filter(q => q.parts)) {
      groups++;
      const source = bank.get(item.id), texts = new Map(source.options.map(o => [o.id, o.text]));
      const key = typeof item.correct === 'string' && item.correct.startsWith('[') ? JSON.parse(item.correct) : item.correct;
      assert.deepEqual(key, source.correct, 'the key keeps the source order');
      assert.deepEqual(item.parts.map(p => p.index).sort((a, b) => a - b), source.parts.map((_, i) => i), 'every statement appears once with its source position');
      for (const part of item.parts) {
        const original = source.parts[part.index];
        assert.equal(part.text, original.text);
        assert.deepEqual([...part.optionIds].sort(), [...original.optionIds].sort(), 'a row keeps its own answers');
        if (item.format === 'trueFalseGroup') assert.deepEqual(part.optionIds.map(id => texts.get(id)), ['Đúng', 'Sai'], 'Đúng / Sai keep their order');
        if (part.optionIds.join() !== original.optionIds.join()) answersMoved++;
      }
      if (item.format === 'matching') {
        const lists = item.parts.map(p => p.optionIds.map(id => texts.get(id)).join('|'));
        const sameSource = source.parts.every(p => p.optionIds.map(id => texts.get(id)).join('|') === source.parts[0].optionIds.map(id => texts.get(id)).join('|'));
        if (sameSource) assert.ok(lists.every(list => list === lists[0]), 'rows of one matching exercise list the answers in the same order');
      }
      if (source.parts.every(p => /^\s*(?:ô\s*)?\(\d+\)/i.test(p.text))) {
        assert.deepEqual(item.parts.map(p => p.index), source.parts.map((_, i) => i), 'rows named after numbered blanks keep their order');
        blanks++;
      } else if (item.parts.some((p, i) => p.index !== i)) partsMoved++;
    }
  }
  assert.ok(blanks > 0, 'the chapter has fill-in-the-blank rows');
  assert.ok(groups >= 25 && partsMoved > (groups - blanks) / 2 && answersMoved > 0, 'statements and matching answers are reordered ('+partsMoved+'/'+groups+' groups moved)');

  // Answering every part with the source key still scores every question.
  const changes = sampleAttempt.items.map(q => ({question:q.id, option:q.parts ? bank.get(q.id).correct : bank.get(q.id).correct}));
  await t.ok('api/attempt/'+sampleAttempt.id, {method:'PATCH', body:{changes}});
  const done = await t.ok('api/attempt/'+sampleAttempt.id, {method:'POST', body:{}});
  assert.equal(done.result.correct, sampleAttempt.items.length, 'all answers right after reordering');

  // A content report on a moved statement names the statement the learner saw.
  const group = sampleAttempt.items.find(q => q.parts && q.parts.some((p, i) => p.index !== i)) || sampleAttempt.items.find(q => q.parts);
  const shown = group.parts.at(-1);
  await t.ok('api/editorial', {method:'POST', body:{id:crypto.randomUUID(), question:group.id, part:shown.index, note:'Kiểm tra ý này.'}});
  const flag = t.sqlite.prepare('SELECT part,part_text FROM editorial_flags WHERE question=?').get(group.id);
  assert.equal(flag.part_text, shown.text, 'the report stores the text of the statement that was shown');
  console.log('PASS: true/false and matching groups change order in '+partsMoved+'/'+groups+' attempts (Đúng/Sai fixed, one answer order per matching exercise, numbered blanks keep their order), keys and source positions unchanged, full marks with the source key, content reports name the shown statement.');
}
