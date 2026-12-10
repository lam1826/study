function learnRoute(id, review = false) {
  return 'learn/' + encodeURIComponent(id) + (review ? '?mode=review' : '');
}

// Cards due at any time today count as due now: reviews follow calendar days
// (in the learner's own time zone), not the clock time of the last rating.
function learnDayEnd(now = Date.now()) {
  const day = new Date(now);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime() - 1;
}

function learnDate(stamp) {
  return new Date(stamp).toLocaleDateString('vi-VN', {day:'numeric',month:'numeric',year:'numeric'});
}

function learnChapterWork() {
  const work = new Map();
  function add(questionId, kind) {
    const chapter = questionLookup.get(questionId)?.chapter;
    if (!chapter) return;
    if (!work.has(chapter)) work.set(chapter, {quiz:0, essay:0});
    work.get(chapter)[kind]++;
  }
  for (const id of state.progress.unresolved) add(id, 'quiz');
  for (const item of state.essays) if (item.status === 'review' && !item.learned) add(item.question, 'essay');
  return work;
}

function learnWorkLabels(summary, work) {
  return [
    summary?.due && summary.due + ' thẻ cần ôn',
    work?.quiz && work.quiz + ' câu trắc nghiệm còn sai',
    work?.essay && work.essay + ' câu tự luận cần ôn'
  ].filter(Boolean);
}

function learnRow(chapter, route, detail) {
  return `<a class="learn-row" href="#${esc(route)}"><span><strong>${esc(chapter.title)}</strong><small>${esc(detail)}</small></span><span class="learn-arrow" aria-hidden="true">→</span></a>`;
}

function learnHub(chapters, review) {
  const work = learnChapterWork();
  const catalog = state.chapters.filter(chapter => chapters[chapter.id]?.total > 0);
  const hasDifficulty = id => !!(chapters[id]?.again || work.has(id));
  const pending = state.chapters.filter(chapter => learnWorkLabels(chapters[chapter.id], work.get(chapter.id)).length)
    .sort((a, b) => Number(hasDifficulty(b.id)) - Number(hasDifficulty(a.id)) || (chapters[b.id]?.due || 0) - (chapters[a.id]?.due || 0));
  const upcoming = catalog.filter(chapter => chapters[chapter.id].nextDueAt > Date.now())
    .sort((a, b) => chapters[a.id].nextDueAt - chapters[b.id].nextDueAt)[0];
  const latest = catalog.filter(({id}) => chapters[id].rated > 0 && chapters[id].rated < chapters[id].total)
    .sort((left, right) => chapters[right.id].lastAt - chapters[left.id].lastAt)[0];
  const subjects = state.subjects.filter(subject => catalog.some(chapter => chapter.subject === subject.id));
  const progressLabel = stats => stats.rated ? `${stats.rated}/${stats.total} ý đã tự kiểm tra` : `${stats.total} ý để học`;
  const renderSubject = subject => catalog.filter(chapter => chapter.subject === subject).map(chapter =>
    learnRow(chapter, learnRoute(chapter.id, review), progressLabel(chapters[chapter.id]))).join('');
  let priority = '';
  if (review) {
    priority = `<section aria-labelledby="learn-due"><h2 id="learn-due">Cần ôn hôm nay</h2>${pending.length
      ? '<div class="learn-rows">' + pending.map(chapter => learnRow(chapter, learnRoute(chapter.id, true),
        [subjectName(chapter.subject), ...learnWorkLabels(chapters[chapter.id], work.get(chapter.id))].join(' · '))).join('') + '</div>'
      : '<p class="muted">Bạn chưa có thẻ đến hạn hay câu cần làm lại.</p>'}
      ${!pending.length && upcoming ? '<p class="learn-next">Lượt ôn tiếp theo vào <strong>' + esc(learnDate(chapters[upcoming.id].nextDueAt)) + '</strong> · <a href="#' + esc(learnRoute(upcoming.id, true)) + '">' + esc(upcoming.title) + '</a></p>' : ''}</section>`;
  } else if (latest) {
    priority = `<section aria-labelledby="learn-continue"><h2 id="learn-continue">Tiếp tục học</h2><div class="learn-rows">${learnRow(latest, learnRoute(latest.id), subjectName(latest.subject) + ' · ' + progressLabel(chapters[latest.id]))}</div></section>`;
  }
  const chosen = latest?.subject || subjects[0]?.id;
  main.innerHTML = `<div class="learn-surface">${title('Học và củng cố', 'Đọc tóm tắt chương, học từng ý rồi tự nhắc lại bằng lời của bạn.')}
    <nav class="learn-modes" aria-label="Cách học"><a href="#learn" ${review ? '' : 'aria-current="page"'}>Học bài mới</a><a href="#learn/review" ${review ? 'aria-current="page"' : ''}>Củng cố kiến thức</a></nav>
    ${priority}<section class="${priority ? 'learn-section' : ''}" aria-labelledby="learn-choose"><div class="learn-catalog-head"><h2 id="learn-choose">${review ? 'Tự chọn chương để ôn' : 'Chọn chương để học'}</h2>
    ${subjects.length ? field('Môn học', select('learn-subject', subjects.map(subject => opt(subject.id,subject.title,chosen)).join(''))) : ''}</div>
    ${subjects.length ? '<div class="learn-rows" id="learn-chapters">' + renderSubject(chosen) + '</div>' : '<p class="muted">Chưa có chương nào có thẻ học. <a href="#subjects">Mở danh sách môn học</a></p>'}</section></div>`;
  on('[name="learn-subject"]', 'change', (_, element) => {
    main.querySelector('#learn-chapters').innerHTML = renderSubject(element.value);
  });
}

function learnWorkAside(chapter, review) {
  const work = learnChapterWork().get(chapter.id);
  const id = encodeURIComponent(chapter.id);
  const links = [];
  if (work?.quiz) links.push(link('quiz/' + id + '?mode=review', 'Luyện lại ' + work.quiz + ' câu trắc nghiệm còn sai', 'link'));
  if (work?.essay) links.push(link('essay/' + id + '?status=review', 'Ôn ' + work.essay + ' câu tự luận đã đánh dấu', 'link'));
  if (state.documents.some(doc => doc.chapter === chapter.id)) links.push(link('docs/' + id, 'Đọc tài liệu của chương', 'link'));
  links.push(link('chapter/' + id, 'Mở trang chương', 'link'));
  return `<aside class="learn-side"><h2>${review && work ? 'Luyện lại trong chương' : 'Học thêm trong chương'}</h2>${links.map(item => '<div>' + item + '</div>').join('')}</aside>`;
}

function learnSource(card, chapterId) {
  if (!card.questionId) return '';
  const route = card.kind === 'essay' ? 'essayitem/' + encodeURIComponent(card.questionId) + '?mode=answer'
    : 'quizanswers/' + encodeURIComponent(chapterId) + '?q=' + encodeURIComponent(card.questionId);
  return `<p class="learn-source"><a href="#${esc(route)}">Đối chiếu câu ${card.kind === 'essay' ? 'tự luận' : 'trắc nghiệm'} gốc</a></p>`;
}

async function learnPage(rawId, generation) {
  const account = state.user.storageId;
  const [urlId, query = ''] = (rawId || '').split('?');
  if (!urlId || urlId === 'review') {
    const {chapters} = await api('learning?dueBefore=' + learnDayEnd());
    if (generation === viewGeneration && account === state.user.storageId) learnHub(chapters, urlId === 'review');
    return;
  }
  const id = decodeURIComponent(urlId);
  const chapter = chapterLookup.get(id);
  if (!chapter) {
    main.innerHTML = empty('Không tìm thấy chương này.') + link('learn', 'Chọn chương khác');
    return;
  }
  const path = 'learning/' + encodeURIComponent(id);
  const detail = await api(path + '?dueBefore=' + learnDayEnd());
  if (generation !== viewGeneration || account !== state.user.storageId) return;
  learnChapter(chapter, detail, new URLSearchParams(query).get('mode') === 'review', path, generation, account);
}

function learnChapter(chapter, detail, review, path, generation, account) {
  const {lesson} = detail;
  let progress = detail.progress;
  let session = [], index = 0, phase = 'overview', remembered = 0, again = 0, busy = false;
  const back = link(review ? 'learn/review' : 'learn', review ? '← Củng cố kiến thức' : '← Học và củng cố', 'link');
  const crumb = `<nav class="study-crumbs" aria-label="Điều hướng">${back}</nav>`;
  const header = `<header class="heading"><h1>${esc(chapter.title)}</h1><p class="muted">${esc(subjectName(chapter.subject))}</p></header>`;
  const isDue = card => progress[card.id] && progress[card.id].dueAt <= learnDayEnd();
  const flaggedSources = new Set([...state.progress.unresolved, ...state.essays.filter(item => item.status === 'review' && !item.learned).map(item => item.question)]);
  const needsPractice = card => isDue(card) || flaggedSources.has(card.questionId);
  const rated = () => lesson.cards.filter(card => progress[card.id]);

  function overview() {
    const priority = lesson.cards.filter(needsPractice);
    const seen = rated().length;
    const dates = rated().map(card => progress[card.id].dueAt).filter(time => time > learnDayEnd());
    const next = dates.length ? Math.min(...dates) : null;
    const note = review
      ? priority.length ? `Ưu tiên ${priority.length} ý từ lịch ôn hoặc các câu bạn cần luyện lại.`
        : next ? 'Lượt ôn tiếp theo vào ' + learnDate(next) + '. Bạn cũng có thể ôn trước.' : 'Thử trả lời từ trí nhớ rồi mở gợi ý để đối chiếu.'
      : 'Đọc ý chính, thử giải thích bằng lời của bạn, sau đó so lại với gợi ý.';
    const button = review ? (priority.length ? 'Ôn ' + priority.length + ' ý cần nhớ lại' : 'Tự kiểm tra chương này')
      : seen === 0 ? 'Bắt đầu học từng ý' : seen < lesson.cards.length ? 'Học tiếp ý còn lại' : 'Học lại các ý trong chương';
    return `<div class="learn-split"><section class="card learn-card" aria-labelledby="learn-stage">
      <h2 id="learn-stage" tabindex="-1">${review ? 'Củng cố kiến thức' : 'Tóm tắt chương'}</h2>
      ${!review && lesson.summary ? '<div class="learn-lead">' + richAnswer(lesson.summary) + '</div>' : ''}
      ${lesson.cards.length ? `<p class="muted">${esc(note)}</p>
        ${!review ? '<ol class="learn-steps">' + lesson.cards.map(card => '<li>' + inlineStudy(card.title) + '</li>').join('') + '</ol>' : ''}
        <p class="learn-memory">${seen}/${lesson.cards.length} ý đã tự kiểm tra</p>
        <div class="actions"><button type="button" class="primary" data-learn-start>${esc(button)}</button></div>`
        : '<p class="muted">Chương này chưa có thẻ học. Bạn có thể mở nội dung và tài liệu hiện có ở trang chương.</p>'}
      </section>${learnWorkAside(chapter, review)}</div>`;
  }

  function studyCard() {
    const card = session[index];
    const teaching = phase === 'study', answered = phase === 'answer';
    const position = `Ý ${index + 1} trong ${session.length}`;
    let body;
    if (teaching) {
      body = `<h2 id="learn-stage" class="learn-prompt" tabindex="-1">${inlineStudy(card.title)}</h2>
        <p class="learn-lead">${inlineStudy(card.idea)}</p>
        <div class="actions"><button class="primary" type="button" data-learn-recall>Thử nhớ lại</button></div>
        ${learnSource(card, chapter.id)}`;
    } else {
      body = `<h2 id="learn-stage" class="learn-prompt" tabindex="-1">${inlineStudy(card.prompt)}</h2>${answered
        ? `<section class="learn-answer" aria-labelledby="learn-key"><h3 id="learn-key" tabindex="-1">Gợi ý trả lời</h3><p>${inlineStudy(card.answer)}</p></section>
          <p class="learn-memory">Bạn nhớ được ý này đến đâu?</p><div class="actions"><button class="primary" data-learn-rate="remembered">Đã thuộc</button><button data-learn-rate="again">Cần ôn lại</button></div>
          <p class="learn-message" role="alert"></p>${learnSource(card, chapter.id)}`
        : '<p class="muted">Thử nói câu trả lời bằng lời của bạn trước khi đối chiếu.</p><div class="actions"><button class="primary" type="button" data-learn-reveal>Xem gợi ý trả lời</button></div>'}`;
    }
    const outline = session.map((item, i) => {
      const active = i === index ? ' aria-current="step"' : '';
      const name = teaching ? inlineStudy(item.title) : 'Ý ' + (i + 1);
      const status = i === index ? 'Đang học' : i > index ? 'Chưa đến' : progress[item.id]?.rating === 'again' ? 'Cần ôn lại' : 'Đã thuộc';
      return `<li${active}><strong>${name}</strong><small>${status}</small></li>`;
    }).join('');
    return `<div class="learn-split"><section class="card learn-card learn-reader"><div class="learn-step-line"><p>${teaching ? 'Học từng ý' : 'Tự nhớ lại'}</p><p>${position}</p></div>${body}</section>
      <aside class="learn-side learn-session-outline"><h2>Tiến độ lượt học</h2><ol>${outline}</ol></aside></div>`;
  }

  function recap() {
    const phrases = [remembered && `Đã thuộc ${remembered} ý`, again && `${again} ý cần ôn lại`].filter(Boolean);
    const notes = again
      ? 'Các ý bạn đánh dấu cần ôn lại đã vào danh sách củng cố hôm nay.'
      : 'Bạn có thể xem lịch ôn ở mục Củng cố kiến thức.';
    return `<section class="card learn-card learn-reader"><h2 id="learn-stage" tabindex="-1">Đã hoàn thành lượt ${review ? 'ôn' : 'học'}</h2>
      <p class="learn-lead">${esc(phrases.join(' · '))}.</p><p class="muted">${esc(notes)}</p>
      <div class="actions">${link('learn/review','Về mục củng cố','primary')}${link('learn','Chọn chương khác')}</div></section>`;
  }

  function draw(focus = '') {
    if (generation !== viewGeneration) return;
    const content = phase === 'overview' ? overview() : phase === 'done' ? recap() : studyCard();
    main.innerHTML = `<div class="learn-surface">${crumb}${header}${content}</div>`;
    if (focus) main.querySelector(focus)?.focus();
    on('[data-learn-start]', 'click', () => {
      const preferred = lesson.cards.filter(card => review ? needsPractice(card) : !progress[card.id]);
      if (review) {
        const difficult = card => progress[card.id]?.rating === 'again' || flaggedSources.has(card.questionId);
        preferred.sort((left, right) => Number(difficult(right)) - Number(difficult(left))
          || (progress[left.id]?.dueAt ?? Infinity) - (progress[right.id]?.dueAt ?? Infinity));
      }
      session = preferred.length ? preferred : lesson.cards;
      index = 0;
      phase = review ? 'recall' : 'study';
      draw('#learn-stage');
    });
    on('[data-learn-recall]', 'click', () => {phase = 'recall'; draw('#learn-stage');});
    on('[data-learn-reveal]', 'click', () => {phase = 'answer'; draw('#learn-key');});
    on('[data-learn-rate]', 'click', (_, button) => rate(button.dataset.learnRate));
  }

  async function rate(rating) {
    if (busy) return;
    busy = true;
    const card = session[index];
    const buttons = [...main.querySelectorAll('[data-learn-rate]')];
    buttons.forEach(button => { button.disabled = true; });
    const message = main.querySelector('.learn-message');
    message.textContent = 'Đang lưu…';
    try {
      const saved = await api(path, {account,cardId:card.id,rating,previousUpdatedAt:progress[card.id]?.updatedAt || 0,dueBefore:learnDayEnd()}, 'PATCH');
      if (generation !== viewGeneration) return;
      progress = saved.progress;
      if (rating === 'remembered') remembered++; else again++;
      index++;
      phase = index === session.length ? 'done' : review ? 'recall' : 'study';
      draw('#learn-stage');
    } catch (error) {
      if (generation !== viewGeneration) return;
      if (error.status === 409) {
        try {
          const fresh = await api(path + '?dueBefore=' + learnDayEnd());
          progress = fresh.progress;
          const latest = progress[card.id];
          const current = latest?.rating === 'remembered' ? 'Đã thuộc' : latest?.rating === 'again' ? 'Cần ôn lại' : 'Chưa tự kiểm tra';
          message.textContent = 'Tiến độ đã thay đổi trên thiết bị khác (' + current + '). Chọn lại mức độ bạn muốn lưu.';
        } catch (reloadError) {
          message.textContent = reloadError.message;
        }
      } else message.textContent = error.message + ' Chọn lại mức độ để thử lưu.';
    } finally {
      busy = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  }
  draw();
}
