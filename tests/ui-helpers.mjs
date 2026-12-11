// Checks the pure display helpers in web/answer-key.js against the real course
// content: answer letters after shuffling, explanation splitting, and essay
// sections that must not lose any text. Also the DOM-free helpers of the
// learner views (retry requests, search keys, IDs, learning days, headings).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Values from the vm context have another realm's Array prototype; compare as JSON.
const same = (actual, expected, message) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)), message);
const helpers = {};
vm.createContext(helpers);
vm.runInContext(readFileSync('web/answer-key.js', 'utf8'), helpers);
const {answerIds, answerMatches, lettered, keyLetters, chosenLetters, joinLetters, explanationParts, answerSections, noteParts} = helpers;
{
  assert.equal(helpers.partFeedbackStatus('sai','sai',true).kind,'good','selecting the source answer Sai is a correct learner response');
  assert.equal(helpers.partFeedbackStatus('dung','sai',true).kind,'bad');
  assert.equal(helpers.partFeedbackStatus(undefined,'sai',true).kind,'neutral');
  assert.equal(helpers.partFeedbackStatus(undefined,'sai',false).kind,'answer','showing a source key alone must not claim the learner answered correctly');
  assert.equal(helpers.partFeedbackStatus('sai','sai',true).label,'BẠN TRẢ LỜI ĐÚNG');
  assert.ok(helpers.quizUiIcon('quiz').includes('aria-hidden="true"'));
  console.log('PASS: graded statement labels distinguish learner correctness from the literal Đúng/Sai key and unanswered/key-only states.');
}
// A background quiz must not consume keys while the learner adjusts settings.
// Keep the ordinary shortcuts available after closing the overlay.
{
  const event = {target:{closest:()=>null}};
  assert.equal(helpers.quizShortcutsAllowed(event), true);
  for (const overlay of ['menuOpen', 'appearanceOpen', 'dialogOpen']) {
    assert.equal(helpers.quizShortcutsAllowed(event, {[overlay]:true}), false, overlay);
    assert.equal(helpers.quizShortcutsAllowed(event, {[overlay]:false}), true, overlay);
  }
  for (const modifier of ['defaultPrevented', 'altKey', 'ctrlKey', 'metaKey'])
    assert.equal(helpers.quizShortcutsAllowed({...event, [modifier]:true}), false, modifier);
  assert.equal(helpers.quizShortcutsAllowed({target:{closest:()=>({})}}), false, 'form editing');
  console.log('PASS: quiz shortcuts pause for appearance, menu, dialogs, form editing and consumed/modified keys; resume when closed.');
}
const course = JSON.parse(readFileSync('content/course.json', 'utf8'));
const explanations = JSON.parse(readFileSync('content/explanations.json', 'utf8'));
const guides = JSON.parse(readFileSync('content/essay-guides.json', 'utf8'));
const quiz = course.questions.filter(q => q.kind === 'quiz');
const essays = course.questions.filter(q => q.kind === 'essay');
const keyTexts = q => answerIds(q.correct).map(id => q.options.find(o => o.id === id).text).sort();
const shuffle = items => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [result[i], result[j]] = [result[j], result[i]]; }
  return result;
};

// 1. Letters follow the shown order; the key travels with its option text.
assert.equal(quiz.length, 191);
assert.equal(quiz.filter(q => Array.isArray(q.correct)).length, 16);
for (let round = 0; round < 200; round++) {
  for (const q of quiz) {
    const shown = {...q, options:shuffle(q.options)};
    const options = lettered(shown);
    same(options.map(o => o.letter), 'ABCDEF'.slice(0, q.options.length).split(''));
    same(options.filter(o => o.correct).map(o => o.text).sort(), keyTexts(q), q.id);
    const letters = keyLetters(shown);
    assert.equal(letters.length, answerIds(q.correct).length);
    for (const letter of letters) assert.ok(keyTexts(q).includes(shown.options['ABCDEF'.indexOf(letter)].text));
  }
}
const multi = quiz.find(q => Array.isArray(q.correct));
assert.ok(answerMatches([...multi.correct].reverse(), multi.correct), 'order of a multi-answer selection does not matter');
assert.ok(!answerMatches([multi.correct[0]], multi.correct), 'one of two answers is not correct');
assert.ok(!answerMatches([...multi.correct, multi.options.find(o => !multi.correct.includes(o.id)).id], multi.correct), 'an extra option is not correct');
assert.ok(!answerMatches([], multi.correct));
same(chosenLetters({options:multi.options, correct:multi.correct}, [multi.options[3].id, multi.options[0].id]), ['A', 'D']);
assert.equal(joinLetters(['A']), 'A');
assert.equal(joinLetters(['A', 'D']), 'A và D');
assert.equal(joinLetters(['A', 'B', 'D']), 'A, B và D');
// True/false uses the same stored option IDs as other quizzes. A saved attempt
// with a different option order still reports “Đúng” / “Sai” in its verdict.
const truth = {options:[{id:'no', text:'Sai'},{id:'yes', text:'Đúng'}], correct:'no'};
assert.ok(helpers.isTrueFalse(truth));
same(keyLetters(truth), ['Sai']);
same(chosenLetters(truth, 'yes'), ['Đúng']);
assert.ok(!helpers.isTrueFalse({options:[{text:'Đúng'},{text:'Khác'}]}));
assert.ok(!helpers.isTrueFalse({options:[{text:'Sai'},{text:'Sai'}]}));
const grouped = {parts:[{text:'Ý a',optionIds:['a1','a2']},{text:'Ý b',optionIds:['b1','b2']}],correct:['a2','b2'],options:['a1','a2','b1','b2'].map((id,index)=>({id,text:index%2?'Sai':'Đúng'}))};
const draft=helpers.choosePart(grouped,[], 'a1');
assert.ok(!helpers.isAnswered(grouped,draft));
const full=helpers.choosePart(grouped,draft,'b2');
assert.ok(helpers.isAnswered(grouped,full));
const revised=helpers.choosePart(grouped,full,'a2');
same(revised,['b2','a2']);
assert.ok(answerMatches(revised,grouped.correct));
same(helpers.groupRows(grouped,full).map(({picked,key})=>[picked,key]),[['a1','a2'],['b2','b2']]);
console.log('PASS: answer letters and keys stay with their option text across 200 shuffles of all 191 questions (16 multi-answer).');

// 2. Explanations: reasoning and source split, nothing else dropped.
let restated = 0;
for (const q of quiz) {
  const text = explanations[q.id];
  const parts = explanationParts(text, keyTexts(q));
  assert.ok(parts.why.length > (q.chapter==='lan-2'?40:80), q.id);
  assert.ok(parts.source.length > 5, 'every reviewed explanation keeps its source: ' + q.id);
  if (/^Đáp án đúng:/m.test(text)) { restated++; assert.ok(!parts.why.includes('Đáp án đúng:'), q.id); }
  // Every word of the original survives, except the restated key line and labels.
  const original = text.replace(/^Đáp án đúng:.*$/m, '').replace(/Vì sao đúng:|Nguồn đối chiếu:/g, '');
  const kept = (parts.why + ' ' + parts.source).replace(/\s+/g, ' ').trim();
  assert.equal(kept.replace(/\s/g, ''), original.replace(/\s/g, ''), 'explanation text preserved: ' + q.id);
}
assert.equal(restated, 60);
// A key line that disagrees with the stored key stays visible.
const odd = explanationParts('Đáp án đúng: Một nội dung khác.\n\nVì sao đúng: Lý do.\n\nNguồn đối chiếu: Bài 1.pdf, tr. 2.', ['Nội dung đúng']);
assert.ok(odd.why.startsWith('Đáp án đúng: Một nội dung khác.'));
assert.equal(odd.source, 'Bài 1.pdf, tr. 2.');
// Legacy explanations ("Nguồn:") still split.
assert.equal(explanationParts('• A\n\nNguồn: Bài-1.docx, câu 1.').source, 'Bài-1.docx, câu 1.');
console.log('PASS: 191 explanations split into reasoning + source without losing text; a mismatching key line is never hidden.');

// 3. Essay answers: answer first, every line kept, sources recognised.
for (const q of essays) {
  const text = guides[q.id].explanation;
  const sections = answerSections(text);
  same(sections.map(s => s.kind), ['main', 'explain', 'example', 'source'], q.id);
  // Bodies together equal the original minus headings and the source label.
  const bodies = sections.map(s => s.body).join('').replace(/\s/g, '');
  const original = text.replace(/^#{1,4}\s+.*$/gm, '').replace(/^\s*\*\*Nguồn(?: đối chiếu)?:?\*\*:?/m, '').replace(/\s/g, '');
  assert.equal(bodies, original, q.id);
  assert.ok(/^Trả lời/.test(sections[0].title), q.id);
  assert.ok(guides[q.id].key_points.length >= 2);
}
// Content without headings stays one "main" section; code fences are not split.
same(answerSections('Chỉ một đoạn.').map(s => s.kind), ['main']);
assert.equal(answerSections('### Trả lời\n```\n### không phải tiêu đề\n```').length, 1);
console.log('PASS: 228 essay answers keep every line and show answer → explanation → example → source.');

// 4. "Lưu ý:" notes get their own block: a display split only, no text lost.
const squash = value => String(value).replace(/\s/g, '');
const checkNotes = (paragraph, label) => {
  const parts = noteParts(paragraph);
  assert.equal(squash(parts.map(part => part.text).join(' ')), squash(paragraph), 'note split keeps every character: ' + label);
  assert.ok(parts.every(part => ['text', 'note'].includes(part.kind) && part.text), label);
  return parts.filter(part => part.kind === 'note').length;
};
// Notes: the two "Lưu ý:" sentences and seven warnings about the question bank
// itself (disputed key kept, question worded too broadly, figure without source).
const noted = ['83c7d4a2', 'f6c3af57', '8175e08c', 'aedf5225', '44c96e78', 'ff928cd4', '8e50f356', 'db8bda76', '43fef432'];
let quizNotes = 0, quizParagraphs = 0;
const withNotes = [];
for (const q of quiz) {
  const paragraphs = explanationParts(explanations[q.id], keyTexts(q)).why.split(/\n\s*\n/);
  let notes = 0;
  for (const paragraph of paragraphs) { quizParagraphs++; notes += checkNotes(paragraph, q.id); }
  if (notes) withNotes.push(q.id.slice(0, 8));
  quizNotes += notes;
  // A note never takes the whole explanation: some reasoning is always left.
  assert.ok(paragraphs.flatMap(paragraph => noteParts(paragraph)).some(part => part.kind === 'text'), 'reasoning kept: ' + q.id);
}
same(withNotes.sort(), [...noted].sort(), 'explanations with a note');
assert.equal(quizNotes, 9);
same(noteParts('Lý do. Có mâu thuẫn về ngày trong đáp án gốc: A. Giữ nguyên khóa chấm.'), [{kind:'text', text:'Lý do.'}, {kind:'note', text:'Có mâu thuẫn về ngày trong đáp án gốc: A. Giữ nguyên khóa chấm.'}]);
same(noteParts('Mâu thuẫn dân tộc là mâu thuẫn chủ yếu.'), [{kind:'text', text:'Mâu thuẫn dân tộc là mâu thuẫn chủ yếu.'}]);
let essayNotes = 0, essayParagraphs = 0;
for (const q of essays) for (const section of answerSections(guides[q.id].explanation)) for (const paragraph of section.body.split(/\n\s*\n/)) { essayParagraphs++; essayNotes += checkNotes(paragraph, q.id); }
assert.equal(essayNotes, 0);
same(noteParts('Lý do chính. Lưu ý: đây là ghi chú.'), [{kind:'text', text:'Lý do chính.'}, {kind:'note', text:'Lưu ý: đây là ghi chú.'}]);
same(noteParts('Lưu ý: chỉ có ghi chú.'), [{kind:'note', text:'Lưu ý: chỉ có ghi chú.'}]);
same(noteParts('Không lưu ý gì ở đây: chữ thường.'), [{kind:'text', text:'Không lưu ý gì ở đây: chữ thường.'}]);
console.log('PASS: "Lưu ý" notes split from ' + quizParagraphs + ' paragraphs of 191 quiz explanations (9 notes: 2 "Lưu ý:" + 7 question-bank warnings) and ' + essayParagraphs + ' paragraphs of 228 essay answers without losing text.');

// 5. Repeating a finished attempt ("Làm lại bài", "Luyện lại câu chưa đúng").
const {retryRequest, searchKey, attemptExpired} = helpers;
const items = ['q1', 'q2', 'q3'].map(id => ({id, correct:id + '-a', options:[{id:id + '-a'}, {id:id + '-b'}]}));
const finished = (config, answers = {q1:'q1-a', q2:'q2-b'}) => ({id:'old', chapter:'lan-1', items, answers, config});
// A review attempt (even a perfect one) repeats its own questions as practice.
same(retryRequest(finished({mode:'review', tier:'main', count:20}), false),
  {chapter:'lan-1', tier:'main', previous:'old', mode:'practice', count:3, questionIds:['q1', 'q2', 'q3']});
// A drill of listed questions repeats the same list; deleted questions are left out.
same(retryRequest(finished({mode:'practice', tier:'all', count:3, questionIds:['q1', 'q2', 'q3']}), false, id => id !== 'q2'),
  {chapter:'lan-1', tier:'all', previous:'old', mode:'practice', count:2, questionIds:['q1', 'q3']});
// Ordinary practice and exams draw again from the chapter with the same settings.
same(retryRequest(finished({mode:'practice', tier:'extra', count:20}), false), {chapter:'lan-1', tier:'extra', previous:'old', mode:'practice', count:20});
same(retryRequest(finished({mode:'exam', tier:'all', count:10, minutes:15}), false), {chapter:'lan-1', tier:'all', previous:'old', mode:'exam', count:10, minutes:15});
// Missed questions (wrong or unanswered) become an explicit list, so repeating
// that drill keeps them; an unknown (retired) ID lets the server map old IDs.
same(retryRequest(finished({mode:'exam', tier:'all', count:3, minutes:5}), true), {chapter:'lan-1', tier:'all', previous:'old', mode:'practice', count:2, questionIds:['q2', 'q3']});
same(retryRequest(finished({mode:'practice', tier:'all', count:3}), true, id => id !== 'q3'), {chapter:'lan-1', tier:'all', previous:'old', mode:'practice', ids:[], count:3});
// Every request stays within the server's rules: no review with a list, count = list size.
for (const config of [{mode:'review', tier:'all', count:5}, {mode:'practice', tier:'all', count:3, questionIds:['q1']}])
  for (const wrong of [false, true]) {
    const body = retryRequest(finished(config), wrong);
    assert.notEqual(body.mode, 'review');
    if (body.questionIds) { assert.equal(body.count, body.questionIds.length); assert.ok(!body.ids); }
  }
console.log('PASS: retrying a review or a listed drill repeats its questions as practice; other attempts keep their settings.');

// 6. Search ignores accents and case in both Unicode forms; expired exams.
assert.ok(searchKey('Phân tán dữ liệu'.normalize('NFD')).includes(searchKey('phan tan')));
assert.ok(searchKey('Đảng'.normalize('NFC')).includes(searchKey('dang')));
assert.equal(searchKey('Ôn TẬP'), searchKey('on tap'));
assert.ok(attemptExpired({finished:null, deadline:1000}, 1000));
assert.ok(!attemptExpired({finished:null, deadline:2000}, 1000));
assert.ok(!attemptExpired({finished:900, deadline:1000}, 5000));
assert.ok(!attemptExpired({finished:null, deadline:null}, 5000));
console.log('PASS: accent-free search keys (NFC and NFD) and expired-exam detection.');

// 7. IDs without crypto.randomUUID (plain http on a LAN) keep the UUID shape
// the editorial API requires; learning reviews follow the local calendar day.
const sync = {crypto:{getRandomValues:array => globalThis.crypto.getRandomValues(array)}};
vm.createContext(sync);
vm.runInContext(readFileSync('web/attempt-sync.js', 'utf8'), sync);
for (let i = 0; i < 50; i++) assert.match(sync.attemptEditId(), /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
const learn = {};
vm.createContext(learn);
vm.runInContext(readFileSync('web/learn.js', 'utf8'), learn);
const afternoon = new Date(2026, 11, 10, 15, 30).getTime();
assert.equal(learn.learnDayEnd(afternoon), new Date(2026, 11, 10, 23, 59, 59, 999).getTime());
assert.equal(learn.learnDayEnd(new Date(2026, 11, 31, 0, 0).getTime()), new Date(2027, 0, 1).getTime() - 1);
console.log('PASS: fallback IDs match the UUID format; "due today" ends at the local midnight.');

// 8. Answer sub-headings sit one level below the block they are in.
const study = {esc:value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]))};
vm.createContext(study);
vm.runInContext(readFileSync('web/study.js', 'utf8'), study);
assert.match(study.richAnswer('**Ý chính**\nNội dung'), /^<h4 class="answer-subhead">Ý chính<\/h4><p>Nội dung<\/p>$/);
assert.match(study.richAnswer('**Ý chính**', 2), /^<h3 class="answer-subhead">/);
assert.match(study.richAnswer('### Mục\n#### Ý nhỏ', 4), /^<h4>Mục<\/h4><h5>Ý nhỏ<\/h5>$/);
assert.equal(vm.runInContext('studyStatuses.review', study), 'Cần ôn lại');
console.log('PASS: answer sub-headings follow their block level.');

// Source numbering is left out of quiz titles (attempts number questions themselves).
{
  const {questionTitle} = helpers;
  assert.equal(questionTitle('Câu 6. Hãy kéo các mô tả vào đúng cột'), 'Hãy kéo các mô tả vào đúng cột');
  assert.equal(questionTitle('  câu 12: Các phát biểu sau đúng hay sai?'), 'Các phát biểu sau đúng hay sai?');
  assert.equal(questionTitle('Câu 3) Chọn đáp án đúng'), 'Chọn đáp án đúng');
  assert.equal(questionTitle('Câu hỏi nào sau đây đúng?'), 'Câu hỏi nào sau đây đúng?', 'a prompt that merely starts with "Câu" is kept');
  assert.equal(questionTitle('Câu 5 tuổi là'), 'Câu 5 tuổi là', 'a number without a separator is not a label');
  assert.equal(questionTitle(undefined), '');
  console.log('PASS: source numbering ("Câu 6.", "câu 12:", "Câu 3)") is left out of quiz titles; other prompts are unchanged.');
}
