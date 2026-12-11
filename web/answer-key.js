// Pure helpers shared by the quiz, answer and essay views. No DOM access:
// tests/ui-helpers.mjs loads this file in a Node vm to check them.
const optionLetters = 'ABCDEF';
function quizUiIcon(name) {
  const paths = {
    home:'<path d="m3 10 9-7 9 7M5 9v12h5v-7h4v7h5V9"/>',
    subjects:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    learn:'<path d="M3 4h6c2 0 3 2 3 2s1-2 3-2h6v15h-6c-2 0-3 2-3 2s-1-2-3-2H3ZM12 6v15"/>',
    quiz:'<circle cx="12" cy="12" r="9"/><path d="m7 12 3 3 7-7"/>',
    essay:'<path d="m15 4 5 5M4 20l5-1L21 7l-4-4L5 15z"/>',
    docs:'<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h6"/>',
    stats:'<path d="M4 3v18h17M8 17v-5M13 17V8M18 17V4"/>',
    settings:'<circle cx="12" cy="12" r="3"/><path d="m9 3-1 3-3 1-2 5 2 5 3 1 1 3h6l1-3 3-1 2-5-2-5-3-1-1-3z"/>',
    check:'<path d="m5 12 4 4L19 6"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    menu:'<path d="M4 6h16M4 12h16M4 18h16"/>'
  };
  return '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(paths[name==='admin'?'settings':name] || paths.learn)+'</svg>';
}
// The verdict describes the learner's answer, independently of whether the
// correct source option is literally named “Đúng” or “Sai”.
function partFeedbackStatus(picked, key, reviewPick) {
  if (!reviewPick) return {kind:'answer', label:'ĐÁP ÁN ĐÚNG'};
  if (!picked) return {kind:'neutral', label:'CHƯA TRẢ LỜI'};
  return picked === key ? {kind:'good', label:'BẠN TRẢ LỜI ĐÚNG'} : {kind:'bad', label:'BẠN TRẢ LỜI SAI'};
}
function answerIds(value) {
  return Array.isArray(value) ? value : value ? [value] : [];
}
function answerMatches(value, correct) {
  const a = answerIds(value), b = answerIds(correct);
  return a.length > 0 && a.length === b.length && a.every(id => b.includes(id));
}
const truthChoices = ['Đúng', 'Sai'];
function hasParts(question) {
  return Array.isArray(question?.parts) && question.parts.length > 0;
}
function groupLabel(question) {
  return question.format === 'matching' ? 'Ghép đáp án' : 'Đúng / Sai';
}
function choosePart(question, selected, optionId) {
  const part = question.parts.find(part => part.optionIds.includes(optionId));
  if (!part) return answerIds(selected);
  return [...answerIds(selected).filter(id => !part.optionIds.includes(id)), optionId];
}
function isAnswered(question, value) {
  const ids = answerIds(value);
  if (!hasParts(question)) return ids.length > 0;
  return question.parts.every(part => part.optionIds.some(id => ids.includes(id)));
}
function groupRows(question, value) {
  const options = new Map(question.options.map(option => [option.id, option]));
  const chosen = answerIds(value), keys = answerIds(question.correct);
  return question.parts.map(part => ({
    part,
    options:part.optionIds.map(id => options.get(id)).filter(Boolean),
    picked:part.optionIds.find(id => chosen.includes(id)),
    key:part.optionIds.find(id => keys.includes(id))
  }));
}
// Some source files number their questions ("Câu 6. Hãy kéo…"). Attempts and
// answer pages show questions in their own order and number them, so the
// source number is left out of the title (the stored text is unchanged).
function questionTitle(prompt) {
  return String(prompt ?? '').replace(/^\s*Câu\s+\d+\s*[.:)]\s*/i, '');
}
function isTrueFalse(question) {
  const options = question?.options;
  return options?.length === 2 && truthChoices.every(label => options.some(option => option.text === label));
}
// Letters follow the order the options are shown in. The key is matched by
// option ID, so a shuffled attempt keeps each key with its own text.
function lettered(question) {
  const keys = answerIds(question.correct);
  const binary = isTrueFalse(question);
  return question.options.map((option, index) => ({id:option.id, text:option.text, letter:binary ? '' : optionLetters[index], correct:keys.includes(option.id)}));
}
function keyLetters(question) {
  return lettered(question).filter(option => option.correct).map(option => option.letter === '' ? option.text : option.letter);
}
function chosenLetters(question, value) {
  const chosen = answerIds(value);
  return lettered(question).filter(option => chosen.includes(option.id)).map(option => option.letter === '' ? option.text : option.letter);
}
function joinLetters(letters) {
  return letters.length > 1 ? letters.slice(0, -1).join(', ') + ' và ' + letters.at(-1) : letters[0] || '';
}
function plainKey(value) {
  return String(value || '').normalize('NFC').toLocaleLowerCase('vi').replace(/[\s.,;:()"“”]+/g, ' ').trim();
}
// Search text without accents or case: "phan tan" finds "Phân tán" whether the
// text was typed as composed (NFC) or decomposed (NFD) Unicode.
function searchKey(value) {
  return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd').trim();
}
// An unfinished exam past its deadline is not "in progress": opening it shows
// the graded result.
function attemptExpired(entry, now = Date.now()) {
  return !entry.finished && !!entry.deadline && entry.deadline <= now;
}
// Body of the request that repeats a finished attempt. A review ("Ôn câu sai")
// or a drill of listed questions repeats its own questions as practice (review
// would refuse questions that are no longer wrong); "Luyện lại câu chưa đúng"
// lists the missed ones, so repeating that drill keeps the same questions.
// `known(id)` = the question still exists in the chapter: deleted ones are
// left out of a repeat; old attempts with retired IDs let the server pick.
function retryRequest(attempt, wrong, known = () => true) {
  const config = attempt.config || {};
  const base = {chapter:attempt.chapter, tier:config.tier || 'all', previous:attempt.id};
  const timed = mode => mode === 'exam' ? {minutes:config.minutes} : {};
  if (wrong) {
    const missed = attempt.items.filter(q => !answerMatches(attempt.answers?.[q.id], q.correct)).map(q => q.id);
    return missed.length && missed.every(known) ? {...base, mode:'practice', count:missed.length, questionIds:missed}
      : {...base, mode:'practice', ids:[], count:attempt.items.length};
  }
  const mode = config.mode === 'review' ? 'practice' : config.mode || 'practice';
  const ids = config.mode === 'review' || Array.isArray(config.questionIds) ? attempt.items.map(q => q.id).filter(known) : [];
  if (ids.length) return {...base, mode, count:ids.length, questionIds:ids, ...timed(mode)};
  return {...base, mode, count:Math.min(100, config.count || attempt.items.length || 1), ...timed(mode)};
}
// Splits a quiz explanation into the reasoning and its source. A line
// "Đáp án đúng: …" is left out only when it restates every stored key text;
// otherwise it stays visible so a mismatch is never hidden.
function explanationParts(text, keyTexts = []) {
  const why = [], source = [];
  let inSource = false, keyLineSeen = false;
  for (const line of String(text || '').replace(/\r/g, '').split('\n')) {
    const sourceLine = line.match(/^\s*(?:Nguồn đối chiếu|Nguồn)\s*:\s*(.*)$/);
    if (sourceLine) { inSource = true; if (sourceLine[1].trim()) source.push(sourceLine[1].trim()); continue; }
    if (inSource) { if (line.trim()) source.push(line.trim()); continue; }
    const keyLine = line.match(/^\s*Đáp án đúng\s*:\s*(.*)$/);
    if (keyLine && !keyLineSeen) {
      keyLineSeen = true;
      const stated = plainKey(keyLine[1]);
      if (keyTexts.length && keyTexts.every(textValue => stated.includes(plainKey(textValue)))) continue;
    }
    why.push(line.replace(/^\s*Vì sao đúng\s*:\s*/, ''));
  }
  return {why:why.join('\n').trim(), source:source.join(' ')};
}
// Splits one explanation paragraph into its reasoning and a note, so the note
// can be shown in its own "Lưu ý" block. A note starts at a sentence that
// begins with "Lưu ý:" or warns about the question bank itself (a key kept
// although disputed, a question worded too broadly, a figure without a source)
// and runs to the end of the paragraph. Display only: joining the parts with a
// space gives the paragraph back, so no text is ever dropped.
const noteStart = /^Lưu ý\s*:|đáp án gốc|đáp án đã cung cấp|khóa chấm|câu hỏi gốc|không nên (?:suy rộng|học thuộc|ghi nhớ)/;
function noteParts(paragraph) {
  const text = String(paragraph || '').trim();
  const starts = [0, ...Array.from(text.matchAll(/[.!?…]\s+/g), match => match.index + match[0].length)];
  const at = starts.findIndex((start, i) => noteStart.test(text.slice(start, starts[i + 1] ?? text.length)));
  if (at < 0) return [{kind:'text', text}];
  const before = text.slice(0, starts[at]).trim();
  return (before ? [{kind:'text', text:before}] : []).concat({kind:'note', text:text.slice(starts[at]).trim()});
}
// Groups a Markdown model answer by its "###" headings so the reading view can
// lead with the answer and keep sources quiet. Unknown headings stay "other".
function answerSections(text) {
  const kindOf = title => /^Trả lời/i.test(title) ? 'main' : /^Giải thích/i.test(title) ? 'explain' : /^Ví dụ/i.test(title) ? 'example' : /^Nguồn/i.test(title) ? 'source' : 'other';
  const sections = [];
  let current = {title:'', kind:'main', lines:[]}, fence = false;
  const close = () => { if (current.title || current.lines.join('').trim()) sections.push(current); };
  for (const line of String(text || '').replace(/\r/g, '').split('\n')) {
    if (line.startsWith('```')) fence = !fence;
    const heading = !fence && line.match(/^#{1,4}\s+(.+?)\s*$/);
    const inlineSource = !fence && line.match(/^\s*\*\*Nguồn(?: đối chiếu)?:?\*\*:?\s*(.*)$/);
    if (heading) {
      close();
      const title = heading[1].replace(/\*\*/g, '');
      current = {title, kind:kindOf(title), lines:[]};
    } else if (inlineSource) {
      close();
      current = {title:'Nguồn đối chiếu', kind:'source', lines:[inlineSource[1]]};
    } else current.lines.push(line);
  }
  close();
  return sections.map(section => ({title:section.title, kind:section.kind, body:section.lines.join('\n').trim()}));
}
// Shared by answer-selection and question-navigation shortcuts. A settings
// popup owns the keyboard until it closes; form editing and other overlays do too.
function quizShortcutsAllowed(event, {menuOpen=false, appearanceOpen=false, dialogOpen=false}={}) {
  return !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey
    && !menuOpen && !appearanceOpen && !dialogOpen
    && !event.target.closest?.('input, textarea, select, [contenteditable="true"]');
}
