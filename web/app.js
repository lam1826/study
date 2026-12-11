const main = document.querySelector('main');
const adminScript=document.currentScript?.dataset.adminSrc;
let adminCode;
function loadAdminCode() {
  if (!adminCode) adminCode=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=adminScript;
    script.onload=resolve;
    script.onerror=async()=>{
      script.remove();adminCode=null;
      // After a deploy, a page opened earlier still names the old hashed admin
      // file, which no longer exists: only a reload links the new one.
      let gone=false;
      if(navigator.onLine) try {gone=(await fetch(adminScript,{method:'HEAD',cache:'no-store'})).status===404;} catch {}
      reject(gone ? Object.assign(new Error('Website vừa cập nhật. Tải lại trang để mở Quản trị.'),{reload:true})
        : new Error(navigator.onLine?'Chưa tải được mục quản trị. Hãy thử lại.':'Bạn đang ngoại tuyến. Kết nối lại để tải trang này.'));
    };
    document.head.append(script);
  });
  return adminCode;
}
const nav = document.querySelector('#primary-nav');
const links = [['home','⌂','Tổng quan'],['subjects','▤','Môn học'],['learn','▧','Học và củng cố'],['quiz','◈','Trắc nghiệm'],['essay','✎','Tự luận'],['docs','▱','Tài liệu'],['stats','▥','Thống kê'],['settings','⚙','Cài đặt'],['admin','⚙','Quản trị dữ liệu']];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const link = (route,label,cls='') => `<a class="btn ${cls}" href="#${route}">${esc(label)}</a>`;
const opt = (value,label,current) => `<option value="${esc(value)}" ${value===current?'selected':''}>${esc(label)}</option>`;
const field = (label,control) => `<label>${label}${control}</label>`;
const input = (name,value='',type='text',attrs='') => `<input name="${name}" type="${type}" value="${esc(value)}" ${attrs}>`;
const select = (name,options) => `<select name="${name}">${options}</select>`;
const area = (name,value='',attrs='') => `<textarea name="${name}" ${attrs}>${esc(value)}</textarea>`;
const title = (heading,desc='',cls='') => `<div class="heading ${cls}"><h1>${esc(heading)}</h1>${desc?`<p class="muted">${esc(desc)}</p>`:''}</div>`;
const empty = msg => `<div class="card empty">${esc(msg)}</div>`;
const date = value => new Date(value).toLocaleString('vi-VN');
// Main = the questions in the owner's quiz files; extra = advanced questions
// written from the course textbooks.
const tierLabel = tier => tier==='main'?'Câu hỏi chính':'Câu hỏi nâng cao';
const bar = n => `<div class="bar" role="progressbar" aria-label="Tiến độ" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${n}"><i style="width:${n}%"></i></div>`;
let state, toastTimer, tick, viewGeneration=0, attemptIndex=0, wrongOnly=false, lastAttempt='';
let filter={subject:'',chapter:'',tier:'all',search:''};
const quizSettings = {mode:'practice', count:20, minutes:20};
// The mode last picked on the setup page. A link's ?mode= (home "Ôn câu sai")
// applies to that visit only; `quizArrived` marks the first draw of a visit.
let chosenQuizMode = 'practice', quizArrived = false;
const filterMemory = {};
let activeAttempt = null;
let stateRequest = null;
let stateLoadedAt = 0;
let learnedQuestions = new Set();
let chapterLookup = new Map();
let questionLookup = new Map();
let questionsByChapter = new Map();
const attemptSessions = new Map();
function sessionFor(attempt) {
  if(!attemptSessions.has(attempt.id)) {
    // A two-answer question saved with a full selection counts as checked, so
    // it stays revealed and locked after a reload.
    const owner=state.user.storageId, edits=readAttemptEdits(owner,attempt.id);
    const session={attempt,owner,pending:new Map(edits.map(edit=>[edit.key,edit])),saving:null,error:'',finishing:false,checking:new Set(),warned:new Set(),volatile:new Set(),conflicts:[]};
    acceptAttemptSnapshot(session,attempt);
    attemptSessions.set(attempt.id,session);
  }
  return attemptSessions.get(attempt.id);
}
let historyLimit = 20;
let essayLimit = 20;
let essayFilterKey = '';
let adminPanel = 1;

let bootState;
try {bootState=JSON.parse(document.querySelector('#initial-state')?.textContent || 'null');} catch {}
document.querySelector('#initial-state')?.remove();
function applyState(data) {
  if(state && state.user.storageId!==data.user.storageId) {
    for(const session of attemptSessions.values()) clearTimeout(session.timer);
    attemptSessions.clear();
    clearEssayIdentity();
    activeAttempt=null; lastAttempt='';
  }
  state=data;
  stateLoadedAt=Date.now();
  learnedQuestions=new Set(data.progress.learned);
  chapterLookup=new Map(data.chapters.map(chapter=>[chapter.id,chapter]));
  questionLookup=new Map(data.questions.map(question=>[question.id,question]));
  questionsByChapter=new Map();
  for(const question of data.questions){
    if(!questionsByChapter.has(question.chapter)) questionsByChapter.set(question.chapter,[]);
    questionsByChapter.get(question.chapter).push(question);
  }
  setTimeout(()=>recoverOtherAttempts(data.user.storageId).catch(()=>{}),0);
  setTimeout(()=>recoverPendingEssays().catch(()=>{}),0);
  return data;
}
async function loadState(force = false) {
  if(bootState) {
    const initial=bootState;bootState=null;
    if(initial.signedOut) throw Object.assign(new Error('Vui lòng đăng nhập ChatGPT để tiếp tục.'),{status:401});
    if(initial.error) throw new Error(initial.error);
    return applyState(initial);
  }
  if (!force && state && Date.now() - stateLoadedAt < 120000) return state;
  if (stateRequest) return stateRequest;
  stateRequest = api('state?compact=1').then(applyState).finally(() => { stateRequest = null; });
  return stateRequest;
}


async function api(path, data, method = data === undefined ? 'GET' : 'POST') {
  const form = data instanceof FormData;
  let response;
  try {
    const resume=window.quizResume;
    if (method==='GET' && resume?.path===path) {
      delete window.quizResume;
      response=await resume.response;
      if(!response) throw new Error('network');
    } else response = await fetch('/api/' + path, {
      method,
      headers:form || data === undefined ? {} : {'Content-Type':'application/json'},
      body:data === undefined ? undefined : form ? data : JSON.stringify(data),
      signal:AbortSignal.timeout(path.startsWith('backups') ? 300000 : form ? 120000 : 30000)
    });
  } catch (error) {
    // Reading a page and saving work fail differently: only a save may have
    // reached the server before the connection dropped.
    if (method === 'GET') throw new Error(navigator.onLine ? 'Kết nối bị gián đoạn. Hãy thử lại.' : 'Bạn đang ngoại tuyến. Kết nối lại để tải trang này.');
    throw new Error(navigator.onLine
      ? 'Kết nối bị gián đoạn. Hãy thử lại để xác nhận dữ liệu đã lưu.'
      : 'Bạn đang mất kết nối mạng. Kết nối lại để tiếp tục lưu bài.');
  }
  let result;
  try { result = await response.json(); }
  catch { throw new Error('Máy chủ chưa phản hồi đầy đủ. Hãy thử lại.'); }
  if (!response.ok) throw Object.assign(new Error(result.error || 'Đã xảy ra lỗi.'), {status:response.status,details:result});
  return result;
}
function toast(message) {
  document.querySelector('#toast').textContent=message;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>document.querySelector('#toast').textContent='',4500);
}
function on(selector,event,handler) {
  main.querySelectorAll(selector).forEach(el=>el.addEventListener(event,async ev=>{
    try {await handler(ev,el);} catch (error) {toast(error.message);}
  }));
}
function submit(selector,handler) {
  on(selector,'submit',async (ev,form)=>{
    ev.preventDefault();
    if(form.dataset.busy) return;
    form.dataset.busy='1';
    const submitter=ev.submitter;
    if(submitter) submitter.disabled=true;
    try {await handler(new FormData(form),form,submitter);} finally {
      delete form.dataset.busy;
      if(submitter) submitter.disabled=false;
    }
  });
}
function controls(route) {
  const all=route!=='quiz';
  const subjects=state.subjects;
  const subject=all?filter.subject:filter.subject||subjects[0]?.id;
  const chapters=state.chapters.filter(c=>!subject||c.subject===subject);
  // Quiz and essay pickers mark chapters that have nothing of that kind yet
  // and default to the first chapter that does.
  const kind={quiz:'quiz',essay:'essay'}[route];
  const has=id=>!kind||(questionsByChapter.get(id)||[]).some(q=>q.kind===kind);
  const chapter=all?filter.chapter:chapters.some(c=>c.id===filter.chapter)?filter.chapter:(chapters.find(c=>has(c.id))||chapters[0])?.id;
  const hasExtra=route==='quiz'&&state.questions.some(q=>q.chapter===chapter&&q.kind==='quiz'&&q.tier==='extra');
  if(route==='quiz'&&!hasExtra)filter.tier='all';
  return {chapter,html:`<div class="filters content-filters">
    ${field('Môn học',select('subject',(all?opt('','Tất cả môn học',subject):'')+subjects.map(s=>opt(s.id,s.title,subject)).join('')))}
    ${field('Chương',select('chapter',(all?opt('','Tất cả chương',chapter):'')+chapters.map(c=>opt(c.id,c.title+(has(c.id)?'':' — chưa có câu'),chapter)).join('')))}</div>`};
}
function bindFilters() {
  on('.content-filters select','change',(_,el)=>{
    filter[el.name]=el.value;
    if(el.name==='subject') filter.chapter='';
    focusAfterRender='.content-filters [name="'+el.name+'"]';
    // The quiz page keeps its chapter (and the chosen group and mode) in the
    // address, so a reload or the back button opens the chapter shown.
    const chapter=page()==='quiz'&&controls('quiz').chapter;
    if(chapter) {
      const params=new URLSearchParams();
      if(filter.tier!=='all') params.set('tier',filter.tier);
      if(quizSettings.mode!==chosenQuizMode) params.set('mode',quizSettings.mode);
      const query=params.toString(), next='#quiz/'+chapter+(query?'?'+query:'');
      if(next!==location.hash) {location.replace(next);return;}
    }
    render();
  });
}
// A view can name the control to focus once it is drawn; `main` is inert
// while a page loads, so focusing earlier would fail.
let focusAfterRender='';
function focusInMain(selector) {
  const target=main.querySelector(selector);
  if(!target) return false;
  // A control inside a closed "Đổi chương" box: focus the box's summary.
  const closed=target.closest('details:not([open])');
  const element=closed && !target.matches('summary') ? closed.querySelector('summary') : target;
  element.focus({preventScroll:true});
  return document.activeElement===element;
}
function chapterName(id) {return chapterLookup.get(id)?.title || 'Chương';}
function subjectName(id) {return state.subjects.find(sub=>sub.id===id)?.title||'Môn học';}
function matches(q) {
  const chapter=chapterLookup.get(q.chapter);
  return (!filter.subject||chapter?.subject===filter.subject)&&(!filter.chapter||filter.chapter===q.chapter);
}
// Not named history(): a top-level function would replace window.history in
// the shared page script.
function gradedAttempts() {return state.history.filter(a=>a.result);}
function metrics() {
  const h=gradedAttempts();
  const scores=h.map(a=>a.result);
  const answered=scores.reduce((n,s)=>n+s.correct+s.wrong,0);
  const correct=scores.reduce((n,s)=>n+s.correct,0);
  return {h,answered,correct,wrong:answered-correct,accuracy:answered?Math.round(correct/answered*100):0,average:h.length?(scores.reduce((n,s)=>n+s.score,0)/h.length).toFixed(1):'0'};
}
function coverage(chapters) {
  const questions = chapters.flatMap(c=>questionsByChapter.get(c.id)||[]);
  return questions.length
    ? Math.round(questions.filter(question => learnedQuestions.has(question.id)).length / questions.length * 100)
    : 0;
}
// Scores use the Vietnamese decimal comma (7,5/10).
const scoreText = value => String(value).replace('.', ',');
const shortDate = value => { const d = new Date(value), two = n => String(n).padStart(2, '0'); return two(d.getHours()) + ':' + two(d.getMinutes()) + ' ' + two(d.getDate()) + '/' + two(d.getMonth() + 1); };
const chapterShort = chapter => (chapter?.title || 'Chương').split(/[.:]/)[0].trim().slice(0, 32);
// A whole-row link: title, detail line, and the action it leads to.
const taskRow = (href, heading, detail, action, cls = '') => `<a class="task-row ${cls}" href="#${esc(href)}"><span class="row-main"><strong>${heading}</strong><small>${detail}</small></span><span class="row-end">${action}<span aria-hidden="true"> →</span></span></a>`;
function subjectCards(subjects = state.subjects) {
  if (!subjects.length) return '';
  return `<div class="panel subject-list">${subjects.map(subject => {
    const chapters = state.chapters.filter(chapter => chapter.subject === subject.id);
    const questions = chapters.flatMap(c=>questionsByChapter.get(c.id)||[]);
    const quizCount = questions.filter(question => question.kind === 'quiz').length, essayCount = questions.length - quizCount;
    const progress = coverage(chapters);
    return `<a class="task-row subject-row" href="#subject/${esc(subject.id)}">
      <span class="row-main"><strong>${esc(subject.title)}</strong>
      <small>${[chapters.length + ' chương', quizCount && quizCount + ' trắc nghiệm', essayCount && essayCount + ' tự luận'].filter(Boolean).join(' · ')}</small>
      <span class="row-progress">${bar(progress)}<small>${progress}% đã học</small></span></span>
      <span class="row-end">Mở<span aria-hidden="true"> →</span></span></a>`;
  }).join('')}</div>`;
}
const catalogTerms = new Map();
function catalog() {
  return `<div class="course-catalog"><label class="catalog-search">Tìm môn hoặc chương
    <input type="search" id="catalog-query" placeholder="Tên môn, tên chương…" value="${esc(catalogTerms.get(page())||'')}"></label>
    <div class="search-summary" id="catalog-status" role="status"></div>
    <div id="catalog-results"></div></div>`;
}
function bindCatalog() {
  const input = main.querySelector('#catalog-query'), results = main.querySelector('#catalog-results');
  const status = main.querySelector('#catalog-status');
  function update() {
    const term=searchKey(input.value);
    catalogTerms.set(page(),input.value);
    if(!term) {status.textContent=''; results.innerHTML=subjectCards()||empty('Chưa có môn học.'); return;}
    const subjects=state.subjects.filter(s=>searchKey(s.title).includes(term));
    const chapters=state.chapters.filter(c=>searchKey(c.title).includes(term));
    status.textContent=subjects.length||chapters.length ? [subjects.length+' môn',chapters.length+' chương'].join(' · ') : 'Không tìm thấy môn hoặc chương phù hợp.';
    results.innerHTML=subjectCards(subjects)+(chapters.length?`<div class="panel chapter-matches">${chapters.map(c=>taskRow('chapter/'+c.id,esc(c.title),esc(subjectName(c.subject)),'Mở chương')).join('')}</div>`:'');
    if(!subjects.length&&!chapters.length) {
      results.innerHTML='<button type="button" class="link">Xóa tìm kiếm</button>';
      results.firstElementChild.onclick=()=>{input.value='';update();input.focus();};
    }
  }
  input.addEventListener('input',update);
  update();
}
// One row per attempt: mode and score first, then chapter, answers and time.
function historyList(entries) {
  const now=Date.now();
  return entries.length?`<div class="panel">${entries.map(a=>{
    const mode=esc(attemptModes[a.mode]||'Bài làm'), expired=attemptExpired(a,now);
    const head=a.result?`${mode} · ${scoreText(a.result.score)}/10`:`${mode} · ${expired?'hết giờ':'đang làm'}`;
    const detail=a.result?`${a.result.correct}/${a.result.total} câu đúng`:expired?'Hết giờ — xem kết quả':a.total?`${a.answered||0}/${a.total} câu đã trả lời`:'';
    return taskRow('attempt/'+a.id,head,[esc(chapterName(a.chapter)),detail,shortDate(a.created)].filter(Boolean).join(' · '),a.result||expired?'Xem kết quả':'Làm tiếp');
  }).join('')}</div>`:empty('Các bài làm sẽ xuất hiện ở đây.');
}
// Home leads with what to review now: unfinished attempts, unresolved quiz
// mistakes and essays marked for review, each one tap from the work itself.
function home() {
  const now = Date.now(), summary = metrics();
  // All unfinished attempts are counted; the two most recent get a row. An
  // exam past its deadline is not "đang làm dở": it gets its own result rows.
  const unfinished = state.history.filter(entry => !entry.finished && !attemptExpired(entry, now)), open = unfinished.slice(0, 2);
  const expiredExams = state.history.filter(entry => attemptExpired(entry, now));
  const mistakes = new Map(), essaysDue = new Map();
  for (const id of state.progress.unresolved) { const question = questionLookup.get(id); if (question) mistakes.set(question.chapter, (mistakes.get(question.chapter) || 0) + 1); }
  for (const row of state.essays) if (row.status === 'review' && !row.learned) { const question = questionLookup.get(row.question); if (question) essaysDue.set(question.chapter, (essaysDue.get(question.chapter) || 0) + 1); }
  const mistakeTotal = [...mistakes.values()].reduce((a, b) => a + b, 0), essayTotal = [...essaysDue.values()].reduce((a, b) => a + b, 0);
  const section = (heading, rows) => `<section class="home-section"><h2>${heading}</h2><div class="panel">${rows}</div></section>`;
  const pendingDrafts=pendingEssayIds().map(id=>questionLookup.get(id)).filter(Boolean);
  const draftRows=pendingDrafts.map(q=>taskRow('essayitem/'+q.id+'?mode=write',esc(q.prompt||q.code||chapterName(q.chapter)),esc(chapterName(q.chapter)),'Viết tiếp','is-clamped')).join('');
  const resume = open.map(entry => {
    const session = attemptSessions.get(entry.id);
    const total = session ? session.attempt.items.length : entry.total;
    const answered = session ? session.attempt.items.filter(q=>isAnswered(q,session.attempt.answers[q.id])).length : entry.answered || 0;
    const left = entry.deadline ? ' · còn ' + Math.ceil((entry.deadline - now) / 60000) + ' phút' : '';
    const position = entry.currentNumber ? ' · Câu ' + Number(entry.currentNumber) : '';
    return taskRow('attempt/' + entry.id, esc(attemptModes[entry.mode] || 'Bài làm') + ' · ' + esc(chapterName(entry.chapter)) + position,
      (total ? answered + '/' + total + ' câu đã trả lời' : 'Đang làm') + left + ' · bắt đầu ' + shortDate(entry.created), 'Làm tiếp', 'is-resume');
  }).join('') + (unfinished.length > open.length ? taskRow('stats', 'Còn ' + (unfinished.length - open.length) + ' bài đang làm dở khác', 'Xem tất cả trong lịch sử học tập', 'Xem') : '');
  const expiredRows = expiredExams.slice(0, 2).map(entry => taskRow('attempt/' + entry.id, esc(attemptModes[entry.mode] || 'Bài làm') + ' · ' + esc(chapterName(entry.chapter)),
    'Hết giờ — xem kết quả · bắt đầu ' + shortDate(entry.created), 'Xem kết quả')).join('')
    + (expiredExams.length > 2 ? taskRow('stats', 'Còn ' + (expiredExams.length - 2) + ' bài thi hết giờ khác', 'Xem tất cả trong lịch sử học tập', 'Xem') : '');
  const byCount = map => [...map].sort((a, b) => b[1] - a[1]);
  const mistakeRows = byCount(mistakes).map(([chapter, n]) => taskRow('quiz/' + chapter + '?mode=review', esc(chapterName(chapter)), n + ' câu còn sai · ' + esc(subjectName(chapterLookup.get(chapter)?.subject)), 'Ôn câu sai')).join('');
  const essayRows = byCount(essaysDue).map(([chapter, n]) => taskRow('essay/' + chapter + '?status=review', esc(chapterName(chapter)), n + ' câu đánh dấu cần ôn · ' + esc(subjectName(chapterLookup.get(chapter)?.subject)), 'Ôn lại')).join('');
  const lastResult = state.history.find(entry => entry.result);
  const recentEssays = [...state.essays].filter(row => row.updated_at && questionLookup.has(row.question)).sort((a, b) => b.updated_at - a.updated_at).slice(0, 3);
  const recentRows = (lastResult ? taskRow('attempt/' + lastResult.id, 'Kết quả gần nhất: ' + esc(attemptModes[lastResult.mode] || 'Bài làm') + ' · ' + scoreText(lastResult.result.score) + '/10', esc(chapterName(lastResult.chapter)) + ' · ' + lastResult.result.correct + '/' + lastResult.result.total + ' câu đúng · ' + shortDate(lastResult.created), 'Xem lại') : '')
    + recentEssays.map(row => { const question = questionLookup.get(row.question); const status = row.learned ? 'mastered' : row.status || 'unseen';
      return taskRow('essayitem/' + question.id + '?mode='+(row.answered_at?'write':'question'), esc((question.code ? question.code + ' · ' : '') + question.prompt), esc(chapterName(question.chapter)) + ' · ' + studyStatuses[status], row.answered_at?'Viết tiếp':'Mở', 'is-clamped'); }).join('');
  const due = [unfinished.length && unfinished.length + ' bài đang làm dở', pendingDrafts.length && pendingDrafts.length + ' bản nháp trên thiết bị', mistakeTotal && mistakeTotal + ' câu trắc nghiệm còn sai', essayTotal && essayTotal + ' câu tự luận cần ôn'].filter(Boolean);
  const name = state.user.name && state.user.name !== 'bạn' ? state.user.name : 'bạn';
  main.innerHTML = `<div class="home ${!due.length&&!recentRows&&!expiredRows?'home-first':''}" data-drafts="${esc(pendingDrafts.map(q=>q.id).join(','))}">
    <div class="heading home-head"><h1>Chào ${esc(name)}</h1><p class="muted">${due.length ? 'Hôm nay cần ôn: ' + due.join(' · ') + '.' : 'Chọn một môn hoặc tìm chương bạn muốn ôn.'}</p></div>
    <div class="actions home-learn-actions">${link('learn','Học bài mới','primary')}${link('learn/review','Củng cố kiến thức')}</div>
    <div class="home-grid"><div class="home-main">
      ${resume ? section('Làm tiếp', resume) : ''}
      ${expiredRows ? section('Bài thi đã hết giờ', expiredRows) : ''}
      ${draftRows ? section('Bản nháp trên thiết bị',draftRows) : ''}
      ${mistakeRows ? section('Câu trắc nghiệm còn sai', mistakeRows) : ''}
      ${essayRows ? section('Tự luận cần ôn', essayRows) : ''}
      ${recentRows ? section('Học gần đây', recentRows) : ''}
    </div>
    <aside class="home-side"><section class="home-section"><h2>Môn học</h2>${catalog()}</section>
      <p class="home-stats">${summary.h.length ? summary.h.length + ' bài đã nộp · đúng ' + summary.accuracy + '% · điểm trung bình ' + scoreText(summary.average) + '/10' : 'Chưa nộp bài nào.'} <a href="#stats">Xem thống kê</a></p></aside>
    </div></div>`;
  bindCatalog();
}
// A draft synced in the background leaves "Bản nháp trên thiết bị": redraw the
// open home page, keeping focus on the search box or the same link.
function refreshHomeDrafts() {
  const view=main.querySelector('.home');
  if(!state||page()!=='home'||!view||view.dataset.drafts===pendingEssayIds().join(',')) return;
  const active=document.activeElement, href=main.contains(active)&&active.getAttribute('href'), typing=active?.id==='catalog-query';
  home();
  if(typing) {const input=main.querySelector('#catalog-query');input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);}
  else if(href) [...main.querySelectorAll('a[href]')].find(a=>a.getAttribute('href')===href)?.focus({preventScroll:true});
}
function subject(id) {
  const sub=state.subjects.find(s=>s.id===id);
  if(!sub) return main.innerHTML=empty('Không tìm thấy môn học.')+`<div class="actions section">${link('subjects','← Danh sách môn học')}</div>`;
  const chapters=state.chapters.filter(c=>c.subject===id);
  const ready=chapters.filter(c=>{const n=chapterCounts(c.id);return n.quiz||n.essay;}), waiting=chapters.filter(c=>!ready.includes(c));
  main.innerHTML=`<nav class="study-crumbs" aria-label="Điều hướng">${link('subjects','← Môn học','link')}</nav>${title(sub.title,sub.description||'Chọn chương, rồi làm bài hoặc xem đáp án.')}
    <div class="list chapter-list">${ready.map(chapterRow).join('')||empty('Môn này chưa có chương nào có câu hỏi.')}</div>
    ${waiting.length?`<details class="card section empty-chapters"><summary>${waiting.length} chương chưa có câu hỏi</summary><ul>${waiting.map(c=>{const n=chapterCounts(c.id);return `<li><a href="#chapter/${esc(c.id)}">${esc(c.title)}</a>${n.docs?` <small>· ${n.docs} tài liệu</small>`:''}</li>`;}).join('')}</ul></details>`:''}`;
}
function chapterRow(c) {
  const n=chapterCounts(c.id), progress=coverage([c]);
  return `<article class="card chapter-row"><div class="chapter-row-head"><h2><a href="#chapter/${esc(c.id)}">${esc(c.title)}</a></h2><span class="row-progress">${bar(progress)}<small>${progress}% đã học</small></span></div>${chapterActions(c.id,n,false)}</article>`;
}
function chapterCounts(id) {
  const questions=questionsByChapter.get(id)||[];
  const count=(kind,tier)=>questions.filter(q=>q.kind===kind&&(!tier||q.tier===tier)).length;
  return {quiz:count('quiz'), truth:questions.filter(q=>q.isTrueFalse).length, quizExtra:count('quiz','extra'), essay:count('essay'), essayExtra:count('essay','extra'), docs:state.documents.filter(d=>d.chapter===id).length};
}
// Actions grouped by kind (quiz, essay, documents). The chapter page gets one
// primary action; a list of several chapters (subject page) gets none.
function chapterActions(id,n=chapterCounts(id),primary=true) {
  const lead=primary?'primary':'';
  // "30 câu", or "30 chính · 10 nâng cao" once a chapter has advanced questions.
  const split=(total,extra)=>extra?(total-extra)+' chính · '+extra+' nâng cao':total+' câu';
  const row=(label,count,buttons,cls='')=>`<div class="action-row ${cls}"><span class="action-label">${label}<small>${count}</small></span><div class="action-buttons">${buttons}</div></div>`;
  const rows=[
    primary&&row('Học và củng cố','Tóm tắt chương và tự kiểm tra trí nhớ',link('learn/'+id,'Mở bài học')),
    n.quiz&&row('Trắc nghiệm',split(n.quiz,n.quizExtra||0)+(n.truth?' · gồm '+n.truth+' câu đúng/sai':''),link('quiz/'+id,'Làm bài',lead)+link('quizanswers/'+id,'Xem đáp án')),
    n.essay&&row('Tự luận',split(n.essay,n.essayExtra||0),link('essay/'+id,'Học từng câu',n.quiz?'':lead)+link('essayanswers/'+id,'Đáp án cả chương')),
    n.docs&&row('Tài liệu',n.docs+' tệp',link('docs/'+id,'Mở tài liệu','link'),'docs-row')
  ].filter(Boolean);
  return `<div class="chapter-actions">${rows.join('')||'<p class="muted">Chương đang chờ bổ sung nội dung.</p>'}</div>`;
}
function quiz() {
  const selection = controls('quiz');
  const chapter = chapterLookup.get(selection.chapter);
  const pool = (questionsByChapter.get(selection.chapter) || []).filter(question => question.kind === 'quiz');
  // "Ôn câu sai" offers (and counts, also per group) only the chapter's
  // questions that are still wrong.
  const unresolved = new Set(state.progress.unresolved);
  const inMode = () => quizSettings.mode === 'review' ? pool.filter(question => unresolved.has(question.id)) : pool;
  const inChapter = tier => inMode().filter(question => tier === 'all' || question.tier === tier).length;
  // A visit that arrives in "Ôn câu sai" with no mistakes left opens Luyện tập.
  let fallback = false;
  if (quizArrived) {
    quizArrived = false;
    if (quizSettings.mode === 'review' && pool.length && !inChapter('all')) { quizSettings.mode = 'practice'; fallback = true; }
  }
  // A group with nothing to offer here (chosen in another chapter, or no
  // mistakes left in it) falls back to both groups.
  if (filter.tier !== 'all' && !inChapter(filter.tier)) filter.tier = 'all';
  const eligible = inMode().filter(question => filter.tier === 'all' || question.tier === filter.tier);
  const count = eligible.length;
  const truthCount = eligible.filter(question => question.isTrueFalse).length;
  const selectedCount = Math.min(quizSettings.count, count);
  const isExam = quizSettings.mode === 'exam';
  const chapterQuiz = pool.length;
  const reviewEmpty = quizSettings.mode === 'review' && !count && chapterQuiz > 0;
  const modes = [['practice','Luyện tập','Câu một đáp án hiện lời giải khi chọn. Với câu nhiều đáp án hoặc nhiều ý, chọn đủ rồi bấm Kiểm tra đáp án.'],['review','Ôn câu sai','Luyện lại những câu chưa đúng trong chương.'],['exam','Thi thử','Có giới hạn thời gian. Xem đáp án sau khi kết thúc bài.']];
  // Two kinds of questions: main (from the chapter's quiz file) and advanced
  // (written from the textbook). The choice shows once a chapter has both; a
  // group with nothing to offer in the chosen mode cannot be picked.
  const tiers = [['main','Câu hỏi chính','Câu trong file đề của chương.'],['extra','Câu hỏi nâng cao','Câu bổ sung theo giáo trình.'],['all','Cả hai nhóm','Câu chính trước, câu nâng cao sau.']];
  const tierChoice = pool.some(question => question.tier === 'extra') && !reviewEmpty ? `<fieldset class="mode-choices tier-choices"><legend>Nhóm câu hỏi</legend>${tiers.map(([value,label,hint]) => { const n = inChapter(value);
    return `<label class="mode-choice"><input type="radio" name="tier" value="${value}" ${filter.tier === value ? 'checked' : ''} ${n || value === 'all' ? '' : 'disabled'}><span><strong>${label} · ${n}</strong><small>${hint}</small></span></label>`; }).join('')}</fieldset>` : '';
  document.body.classList.add('has-start-bar');
  // The chapter shows as one line; the subject/chapter pickers open on demand.
  main.innerHTML = `<nav class="study-crumbs" aria-label="Điều hướng">${chapter ? link('chapter/'+chapter.id,'← '+chapterShort(chapter),'link') : link('subjects','← Môn học','link')}</nav>
    ${title('Trắc nghiệm', '', 'compact-heading')}
    <section class="card form-card quiz-setup">
      <details class="chapter-pick" ${filter.chapter ? '' : 'open'}>
        <summary><span class="pick-text"><small>${esc(subjectName(chapter?.subject))}</small><strong>${esc(chapter?.title || 'Chọn chương')}</strong></span><span class="pick-change">Đổi chương</span></summary>
        <div class="pick-body">${selection.html}</div>
      </details>
      <form id="start" class="form-section">
        <fieldset class="mode-choices"><legend>Cách làm bài</legend>
          ${modes.map(([value,label,hint]) => `<label class="mode-choice"><input type="radio" name="mode" value="${value}" ${quizSettings.mode === value ? 'checked' : ''}><span><strong>${label}</strong><small>${hint}</small></span></label>`).join('')}
          <p class="mode-hint">${modes.find(([value]) => value === quizSettings.mode)?.[2] || ''}</p>
        </fieldset>
        ${fallback ? '<p class="form-note" role="status">Chương này không còn câu sai cần ôn, nên bài mở ở chế độ Luyện tập.</p>' : ''}
        ${reviewEmpty ? '<div class="card empty" role="status"><p>Bạn không còn câu sai cần ôn trong chương này.</p><div class="actions"><button type="button" class="primary" data-quiz-mode="practice">Luyện tập chương này</button></div></div>' : ''}
        ${tierChoice}
        <div class="filters">
          ${field('Số câu hỏi', input('count', selectedCount || '', 'number', `min="1" max="${Math.min(100, count) || 1}" inputmode="numeric" required ${count ? '' : 'disabled'}`))}
          <label id="time-field" ${isExam ? '' : 'hidden'}>Thời gian thi (phút)
            ${input('minutes', quizSettings.minutes, 'number', `min="1" max="180" inputmode="numeric" required ${isExam ? '' : 'disabled'}`)}
          </label>
        </div>
        ${reviewEmpty ? '' : `<p class="form-note">${count
          ? truthCount ? `${count} câu có thể chọn, gồm ${truthCount} câu đúng/sai. Các ý trong cùng một câu được làm và chấm cùng nhau.` : count + ' câu phù hợp. Thứ tự câu hỏi và phương án thay đổi theo lượt.'
          : 'Chương này đang chờ bổ sung câu hỏi.'}</p>`}
        <div class="start-bar"><button class="primary" ${count ? '' : 'disabled'}>Bắt đầu làm bài →</button>
          ${chapterQuiz ? link('quizanswers/'+selection.chapter+'?tier='+filter.tier,'Xem đáp án') : ''}</div>
      </form>
      <p class="setup-links">${state.user.isAdmin ? link('admin', 'Quản trị câu hỏi', 'link') : ''}${state.documents.some(d=>d.chapter===selection.chapter) ? link('docs/' + selection.chapter, 'Tài liệu của chương', 'link') : ''}</p>
    </section>`;
  bindFilters();
  // The setup is redrawn on each choice: keep keyboard focus on the choice.
  const redraw = selector => { quiz(); main.querySelector(selector)?.focus({preventScroll:true}); };
  on('#start [name=tier]', 'change', (_, element) => {
    filter.tier = element.value;
    redraw('#start [name=tier][value="' + element.value + '"]');
  });
  on('#start [name=mode]', 'change', (_, element) => {
    quizSettings.mode = chosenQuizMode = element.value;
    redraw('#start [name=mode][value="' + element.value + '"]');
  });
  on('[data-quiz-mode]', 'click', (_, button) => {
    quizSettings.mode = chosenQuizMode = button.dataset.quizMode;
    redraw('#start [name=mode][value="' + button.dataset.quizMode + '"]');
  });
  on('#start [name=count], #start [name=minutes]', 'input', (_, element) => {
    if (element.validity.valid) quizSettings[element.name] = Number(element.value);
  });
  submit('#start', async (data,form,button) => {
    const oldLabel=button?.textContent;
    if(button) button.textContent='Đang tạo bài…';
    const startHash=location.hash;
    try {
    const previous = state.history.find(attempt => attempt.chapter === selection.chapter)?.id;
    const result = await api('attempt', {
      chapter:selection.chapter, tier:filter.tier, mode:data.get('mode'),
      count:Number(data.get('count')), minutes:Number(data.get('minutes') || quizSettings.minutes), previous
    });
    // The new attempt comes back with the response; opening it needs no extra request.
    rememberAttempt(result);
    if(location.hash===startHash) location.hash = 'attempt/' + result.id;
    } finally { if(button) button.textContent=oldLabel; }
  });
}
// Readable name for a source document: titles imported from file names
// ("Phát-triển-phân-tán-bài-1", "chapter08") get spaces and their file type.
// The stored title is unchanged; the owner can rename it in Quản trị.
function docLabel(doc) {
  const kind = doc.mime === 'application/pdf' ? 'PDF' : doc.mime?.includes('wordprocessingml') ? 'Word' : doc.mime?.startsWith('image/') ? 'Ảnh' : 'Văn bản';
  const name = String(doc.title || doc.filename || 'Tài liệu').replace(/\.(pdf|docx?|txt|md|png|jpe?g|webp)$/i, '').replace(/[_-]+/g, ' ').replace(/(\p{L})(\d)/gu, '$1 $2').replace(/\s+/g, ' ').trim();
  return name.charAt(0).toLocaleUpperCase('vi') + name.slice(1) + ' · ' + kind;
}
function sourceLinks(ids) {
  return ids.map(id=>state.documents.find(d=>d.id===id)).filter(Boolean).map(doc=>`<a class="btn link" href="#doc/${esc(doc.id)}" target="_blank" rel="noopener">${esc(docLabel(doc))}<span class="sr-only"> (mở ở thẻ mới)</span></a>`).join('');
}
async function attempt(id, generation) {
  const cached = attemptSessions.get(id);
  const fetchAgain=cached && !cached.fresh && !cached.attempt.finished && navigator.onLine && !cached.pending.size;
  const result = cached && !fetchAgain ? cached.attempt : await api('attempt/' + id);
  if (generation !== viewGeneration) return;
  const session=sessionFor(result);
  if(fetchAgain && !session.pending.size) acceptAttemptSnapshot(session,result);
  session.fresh=false;
  if (id !== lastAttempt || fetchAgain) {
    lastAttempt = id;
    attemptIndex = 0;
    if (!result.finished) {
      try {
        const parent=session.localPosition;
        const last=result.config.currentQuestion || session.pending.size ? result.items.findIndex(q=>q.id===parent) : Number(sessionStorage.getItem('quiz-position:'+id));
        if(Number.isInteger(last) && last>=0 && last<result.items.length) attemptIndex=last;
      } catch {}
    }
    wrongOnly = false;
  }
  activeAttempt = session.attempt;
  updateKnownAttempt(session);
  drawAttempt(activeAttempt);
  if(session.pending.size && navigator.onLine) flushAttempt(session).catch(()=>{});
}
const attemptModes = {practice:'Luyện tập', review:'Ôn câu sai', exam:'Thi thử'};
// Keep the new attempt locally (session + history) instead of reloading all state.
function rememberAttempt(result) {
  if (!result.attempt) { stateLoadedAt = 0; return; }
  const session=sessionFor(result.attempt);
  session.fresh=true;
  updateKnownAttempt(session);
}
function attemptItems(attempt) {
  return wrongOnly ? attempt.items.filter(question => !answerMatches(attempt.answers[question.id],question.correct)) : attempt.items;
}
function attemptMounted(attempt) {
  return main.querySelector('#attempt-view')?.dataset.attempt === attempt?.id;
}
// Options with their reveal state. Labels carry the meaning; colour only repeats it.
function optionList(question, chosenValue, revealed, disabled) {
  const chosen = answerIds(chosenValue);
  return lettered(question).map(option => {
    const picked = chosen.includes(option.id);
    const state = revealed ? option.correct ? 'is-key' : picked ? 'is-wrong' : 'is-dim' : picked ? 'is-chosen' : '';
    const status = revealed
      ? option.correct ? '✓ Đáp án đúng' + (picked ? ' · Bạn chọn' : '') : picked ? '✕ Bạn chọn · Sai' : ''
      : picked ? '● Đã chọn' : '';
    return `<button type="button" class="option ${state}" aria-pressed="${picked}" data-option="${esc(option.id)}" ${disabled ? 'disabled' : ''}>
      ${option.letter ? `<span class="option-letter" aria-hidden="true">${option.letter}</span>` : ''}
      <span class="option-text">${esc(option.text)}${status ? `<span class="option-status">${status}</span>` : ''}</span>
    </button>`;
  }).join('');
}
// Keep each source statement or blank attached to its own answer choices.
// Native radios handle arrow keys within each part and Tab between parts.
function groupedOptions(question, value, revealed, locked, context, reviewPick) {
  const truth = question.format === 'trueFalseGroup';
  const hint = revealed ? '' : `<p class="group-hint">${truth?'Chọn Đúng hoặc Sai cho từng nhận định.':'Trên trang, chọn một đáp án trên mỗi dòng để ghép.'}</p>`;
  return hint + `<div class="group-parts">` + groupRows(question, value).map(({part, options, picked, key}, i) => {
    const name = esc(context + '-' + question.id + '-' + i);
    const buttons = options.map(option => {
      const selected = picked === option.id;
      const state = revealed && option.id === key ? 'is-key' : revealed && selected ? 'is-wrong' : selected ? 'is-chosen' : '';
      const status = !revealed ? '' : option.id === key ? 'Đáp án đúng' + (selected && reviewPick ? ' · Bạn chọn' : '') : selected ? 'Bạn chọn · Sai' : '';
      return `<label class="part-choice ${state}"><input type="radio" name="${name}" value="${esc(option.id)}" data-part-choice data-question="${esc(question.id)}" ${selected?'checked':''} ${locked?'disabled':''}><span>${esc(option.text)}${status?`<small class="part-choice-status">${status}</small>`:''}</span></label>`;
    }).join('');
    const keyText = options.find(option => option.id === key)?.text;
    const feedback = partFeedbackStatus(picked,key,reviewPick);
    const pickedText = options.find(option=>option.id===picked)?.text;
    const explanation = part.explanation ? noteParts(part.explanation).map(note=>`<p class="part-explanation${note.kind==='note'?' part-note':''}">${esc(note.text)}</p>`).join('') : '';
    return `<fieldset class="quiz-part${revealed?' is-reviewed':''}" data-part-number="${i}" tabindex="-1"><legend><span class="part-number">${String.fromCharCode(97+i)}</span><span class="part-text">${esc(part.text)}</span></legend>
      <div class="part-choices ${truth?'binary':''}">${buttons}</div>
      ${revealed && keyText ? `<div class="part-result"><div class="part-verdict ${feedback.kind}"><strong>${quizUiIcon(feedback.kind==='bad'?'close':'check')}${feedback.label}</strong><div class="part-verdict-detail">${reviewPick?`<span>Bạn chọn: <b>${esc(pickedText || 'Chưa trả lời')}</b></span>`:''}<span>Đáp án đúng: <b>${esc(keyText)}</b></span></div></div>${explanation}</div>`:''}${editorialMarkButton(question,part.index ?? i)}</fieldset>`;
  }).join('') + '</div>';
}
function focusQuizPart(card,index) {
  if(!/^\d+$/.test(String(index))) return;
  const part=card?.querySelector('[data-part-number="'+index+'"]');
  if(!part) return;
  part.focus({preventScroll:true});
  part.scrollIntoView({block:'start'});
}
main.addEventListener('click',event=>{
  const button=event.target.closest('[data-review-part]');
  if(button) focusQuizPart(button.closest('.question-card, .quiz-answer-card'),button.dataset.reviewPart);
});
// One colour per kind of content, the same on every page, always with a
// written label: Đáp án (green), Giải thích (blue), Ví dụ (amber),
// Lưu ý (orange), Nguồn (grey).
const contentKinds = {answer:'Đáp án', explain:'Giải thích', example:'Ví dụ', note:'Lưu ý', source:'Nguồn'};
// `title` is trusted HTML (already escaped); it is shown under the label only
// when it says more than the label itself ("Trả lời trọng tâm", "Vì sao…").
function contentBlock(kind, level, title, body) {
  const label = contentKinds[kind] || '';
  const plainTitle = title ? title.replace(/<[^>]+>/g, '') : '';
  const extra = plainTitle && !(label && plainKey(plainTitle).startsWith(plainKey(label)));
  const head = extra && label ? `<p class="cblock-tag">${label}</p><h${level} class="cblock-title">${title}</h${level}>`
    : `<h${level} class="cblock-tag">${label || title || ''}</h${level}>`;
  return `<section class="cblock cblock-${label ? kind : 'other'}">${head}${body}</section>`;
}
function contentLegend() {
  return `<details class="legend-fold"><summary>Chú giải màu</summary><p class="content-legend">${Object.entries(contentKinds).map(([kind, label]) => `<span class="legend-chip cblock-${kind}">${label}</span>`).join('')}</p></details>`;
}
// Reasoning ("Vì sao … đúng?"), any "Lưu ý:" note and the sources of a quiz
// question, as separate labelled blocks. Text is only regrouped, never cut.
function whyBlock(question, level = 3) {
  const keys = lettered(question).filter(option => option.correct);
  const parts = explanationParts(question.explanation, keys.map(option => option.text));
  const letters = joinLetters(keys.map(option => option.letter));
  let reasoning = '', notes = '';
  for (const paragraph of parts.why ? parts.why.split(/\n\s*\n/) : []) {
    for (const part of noteParts(paragraph)) {
      if (part.kind === 'note') notes += `<p>${esc(part.text)}</p>`;
      else reasoning += `<p>${esc(part.text)}</p>`;
    }
  }
  const heading = hasParts(question) ? 'Giải thích' : isTrueFalse(question) && keys.length === 1
    ? 'Vì sao nhận định này ' + keys[0].text.toLocaleLowerCase('vi') + '?'
    : 'Vì sao ' + (letters ? (keys.length > 1 ? 'các đáp án ' : 'đáp án ') + letters : 'đáp án này') + ' đúng?';
  const links = sourceLinks(question.sources || []);
  const explain = reasoning || !hasParts(question) ? contentBlock('explain', level, heading, reasoning || '<p>Chưa có giải thích cho câu này.</p>') : '';
  return explain
    + (notes ? contentBlock('note', level, '', notes) : '')
    + (parts.source || links ? contentBlock('source', level, '', (parts.source ? `<p>${esc(parts.source)}</p>` : '') + (links ? `<div class="actions source-links">${links}</div>` : '')) : '');
}
function verdict(question, value, completed) {
  if (hasParts(question)) {
    const rows = groupRows(question, value);
    const right = rows.filter(row => row.picked && row.picked === row.key).length;
    const missed = rows.map((row,index)=>row.picked===row.key&&row.picked ? '' : `<button type="button" class="part-link" data-review-part="${index}">Ý ${String.fromCharCode(97+index)}</button>`).join('');
    return `<div class="verdict ${right===rows.length?'good':'neutral'}"><p role="status"><strong>Đúng ${right}/${rows.length} ý</strong> <span>Điểm câu này ${right===rows.length?1:0}/1.</span></p>${missed?`<div class="part-links"><span>Xem lại</span>${missed}</div>`:''}</div>`;
  }
  const picked = chosenLetters(question, value), key = joinLetters(keyLetters(question));
  if (!picked.length) return `<div class="verdict neutral" role="status"><strong>— Chưa trả lời</strong><span>Đáp án đúng: ${key}.</span></div>`;
  return answerMatches(value, question.correct)
    ? `<div class="verdict good" role="status"><strong>${quizUiIcon('check')}BẠN TRẢ LỜI ĐÚNG</strong><span>Bạn chọn: ${joinLetters(picked)}. Đáp án đúng: ${key}.</span></div>`
    : `<div class="verdict bad" role="status"><strong>${quizUiIcon('close')}BẠN TRẢ LỜI SAI</strong><span>Bạn chọn: ${joinLetters(picked)}. Đáp án đúng: ${key}.</span></div>`;
}
function drawAttempt(attempt) {
  clearInterval(tick);
  activeAttempt = attempt;
  const completed = !!attempt.finished;
  const result = attempt.result;
  document.body.classList.toggle('taking-quiz', !completed);
  document.body.classList.toggle('review-quiz', completed);
  const items = attemptItems(attempt);
  if (attemptIndex >= items.length) attemptIndex = 0;
  const previousSheet = main.querySelector('#answer-sheet');
  const sheetOpen = previousSheet ? previousSheet.open : matchMedia('(min-width: 681px)').matches;
  // Results read like a tutor's note: the score, one line of what to do next,
  // and reviewing the missed questions as the main action.
  const missed = completed ? result.wrong + result.unanswered : 0;
  const advice = !completed ? '' : !missed ? 'Bạn trả lời đúng tất cả. Có thể thử Thi thử hoặc chuyển sang chương khác.'
    : result.score >= 8 ? `Rất tốt. Xem lại ${missed} câu chưa đúng để chắc chắn trước khi thi.`
    : result.score >= 5 ? `Khá. Đọc phần “Vì sao” của ${missed} câu chưa đúng rồi luyện lại riêng các câu đó.`
    : `Cần ôn thêm. Bắt đầu với ${missed} câu chưa đúng: đọc phần “Vì sao”, rồi luyện lại riêng các câu này.`;
  const summary = completed ? `<section class="result-panel card" aria-labelledby="result-title">
      <h1 id="result-title" tabindex="-1">Kết quả <span class="score">${scoreText(result.score)}<small>/10</small></span></h1>
      <p class="result-line">${result.correct}/${result.total} câu đúng (${Math.round(result.correct/result.total*100)}%)${result.wrong ? ' · ' + result.wrong + ' sai' : ''}${result.unanswered ? ' · ' + result.unanswered + ' chưa trả lời' : ''} · ${Math.floor(result.seconds / 60)} phút ${result.seconds % 60} giây</p>
      <p class="result-advice">${advice}</p>
      <p class="result-version">Chấm theo bản đề và đáp án lúc bắt đầu bài · ${esc(date(attempt.created))}</p>
      <div class="actions result-actions">
        ${missed ? `<button id="wrong-only" class="${wrongOnly ? '' : 'primary'}" aria-pressed="${wrongOnly}">${wrongOnly ? 'Xem toàn bài' : 'Xem lại ' + missed + ' câu chưa đúng'}</button><button id="retry-wrong" class="${wrongOnly ? 'primary' : ''}">Luyện lại câu chưa đúng</button>` : ''}
        <button id="retry" class="${missed ? '' : 'primary'}">Làm lại bài</button>${link('chapter/'+attempt.chapter,'Về chương','link')}
      </div>
      ${missed ? `<details class="result-review"><summary>Chọn câu hoặc ý cần ôn</summary><div class="review-list">${attempt.items.map((q,i)=>{
        const picked=attempt.answers[q.id];
        if(answerMatches(picked,q.correct)) return '';
        const steps=hasParts(q)?groupRows(q,picked).map((row,part)=>row.picked&&row.picked===row.key?'':`<button type="button" data-review-question="${esc(q.id)}" data-missed-part="${part}" aria-label="Câu ${i+1}, ý ${String.fromCharCode(97+part)}">Ý ${String.fromCharCode(97+part)}</button>`).join(''):'';
        return `<div><button type="button" data-review-question="${esc(q.id)}">Câu ${i+1}</button>${steps}</div>`;
      }).join('')}</div></details>` : ''}
    </section>` : '';
  main.innerHTML = `<div id="attempt-view" data-attempt="${esc(attempt.id)}">${summary}
    <div class="attempt-bar ${!completed && attempt.deadline ? 'has-timer' : ''}">
      <div class="attempt-meta">${completed ? `<strong>${attemptModes[attempt.config.mode] || 'Bài làm'} · Xem lại</strong>` : `<h1 class="attempt-heading">${attemptModes[attempt.config.mode] || 'Bài làm'}</h1>`}<small class="attempt-chapter">${esc(chapterName(attempt.chapter))}</small><small id="attempt-count"></small></div>
      <div class="attempt-progress" aria-hidden="true"><div class="bar"><i id="attempt-fill"></i></div></div>
      ${!completed && attempt.deadline ? '<p class="timer" id="timer" role="timer" aria-label="Thời gian còn lại"></p>' : ''}
      ${completed ? '' : '<button id="finish" type="button">Nộp bài</button>'}
    </div>
    ${items.length ? `<div class="quizgrid">
      <div class="question-column">
      <section class="card question-card" id="question-card"></section>
      <nav class="question-actions" aria-label="Chuyển câu">
        <button type="button" id="prev" data-key-prev><span class="nav-long">← Câu trước</span><span class="nav-short">← Trước</span></button>
        <button type="button" class="question-position" id="question-position" aria-live="polite" aria-controls="answer-sheet" aria-describedby="question-map-hint" title="Mở danh sách câu hỏi"></button><span class="sr-only" id="question-map-hint">Mở danh sách câu hỏi</span>
        <button type="button" id="next" class="primary" data-key-next><span class="nav-long">Câu tiếp →</span><span class="nav-short">Tiếp →</span></button>
      </nav>
      <p class="kbd-hint">Phím tắt: <kbd>1</kbd>–<kbd>6</kbd> hoặc <kbd>A</kbd>–<kbd>F</kbd> chọn · <kbd>Enter</kbd> nút chính · <kbd>←</kbd> <kbd>→</kbd> chuyển câu · <kbd>M</kbd> đánh dấu</p>
      </div>
      <aside class="card attempt-side">
        <details id="answer-sheet" ${sheetOpen ? 'open' : ''}>
          <summary>${completed ? 'Xem lại từng câu' : 'Danh sách câu hỏi'} · ${items.length}</summary>
          <div class="tiles">${items.map((_, index) => `<button type="button" data-index="${index}">${index + 1}</button>`).join('')}</div>
          <div class="tile-legend">${completed || attempt.config.mode !== 'exam' ? '<span class="legend-good">✓ Đúng</span><span class="legend-bad">✕ Sai</span>' : ''}<span class="legend-chosen">● Đã chọn</span><span class="legend-flag">⚑ Đánh dấu</span></div>
        </details>
      </aside>
    </div>` : empty('Không có câu nào trong danh sách này.')}
  </div>`;
  const view = main.querySelector('#attempt-view');
  view.addEventListener('change', async event => {
    const control=event.target.closest('input[data-part-choice]');
    if (!control || control.disabled) return;
    const current=attemptItems(activeAttempt)[attemptIndex];
    if (current?.id!==control.dataset.question) return;
    const option=choosePart(current,activeAttempt.answers[current.id],control.value);
    try {await saveAttempt({question:current.id,option},'PATCH');}
    catch(error) {toast(error.message);}
  });
  // One delegated listener per drawn attempt; switching questions only
  // replaces the question card and updates the tiles in place.
  view.addEventListener('click', async event => {
    const target = event.target.closest('button');
    if (!target || target.disabled || !view.contains(target)) return;
    const session = sessionFor(activeAttempt);
    const current = attemptItems(activeAttempt)[attemptIndex];
    try {
      if(target.id==='question-position'){
        const sheet=main.querySelector('#answer-sheet');
        sheet.open=true;
        const tile=sheet.querySelector('[aria-current="step"]')||sheet.querySelector('summary');
        tile.focus({preventScroll:true});tile.scrollIntoView({block:'center'});
      }
      else if(target.dataset.reviewQuestion) {
        const index=attemptItems(activeAttempt).findIndex(q=>q.id===target.dataset.reviewQuestion);
        if(index!==-1) {
          moveAttempt(index);
          if(target.hasAttribute('data-missed-part')) focusQuizPart(main.querySelector('#question-card'),target.dataset.missedPart);
        }
      }
      else if (target.dataset.index !== undefined) moveAttempt(Number(target.dataset.index));
      else if (target.id === 'prev') moveAttempt(attemptIndex - 1);
      else if (target.id === 'next') {
        // The bar's main button follows the situation: next, check, submit, back to results.
        const action = target.dataset.action;
        if (action === 'check') revealChecked(current);
        else if (action === 'finish') openSubmitSheet();
        else if (action === 'top') { window.scrollTo(0, 0); main.querySelector('#result-title')?.focus({preventScroll:true}); }
        else moveAttempt(attemptIndex + 1);
      }
      else if (target.dataset.jump !== undefined) {
        main.querySelector('#submit-sheet')?.close();
        moveAttempt(Number(target.dataset.jump));
        if(target.hasAttribute('data-incomplete-part')) focusQuizPart(main.querySelector('#question-card'),target.dataset.incompletePart);
      }
      else if (target.id === 'confirm-submit') { main.querySelector('#submit-sheet')?.close(); await saveAttempt({}, 'POST'); }
      else if (target.dataset.option !== undefined) {
        const id = target.dataset.option, selected = answerIds(activeAttempt.answers[current.id]);
        const option = current.selectionCount > 1 ? selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id] : id;
        await saveAttempt({question:current.id, option}, 'PATCH');
      }
      else if (target.id === 'check-answer') revealChecked(current);
      else if (target.dataset.syncChoice) await resolveAttemptConflict(session,target.dataset.syncChoice);
      else if (target.id === 'retry-save') await flushAttempt(session);
      else if (target.id === 'flag') await saveAttempt({question:current.id, flag:!activeAttempt.flags.includes(current.id)}, 'PATCH');
      else if (target.id === 'finish') openSubmitSheet();
      else if (target.id === 'wrong-only') { wrongOnly = !wrongOnly; attemptIndex = 0; drawAttempt(activeAttempt); }
      else if (target.id === 'retry' || target.id === 'retry-wrong') await retryAttempt(target.id === 'retry-wrong', target);
    } catch (error) { toast(error.message); }
  });
  renderQuestion();
  if (!completed && attempt.deadline) {
    const session = sessionFor(attempt);
    const show = seconds => {
      const timer = main.querySelector('#timer');
      if (!timer) return;
      timer.textContent = '⏱ ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      timer.classList.toggle('warn', seconds <= 300);
      timer.classList.toggle('urgent', seconds <= 60);
    };
    // Spoken/visible warnings once at 5 and 1 minutes left (toast is a live region).
    // A mark is skipped when the whole exam is not much longer than it.
    const duration = (attempt.deadline - attempt.created) / 1000;
    const warn = seconds => {
      for (const [limit, message] of [[60, 'Còn 1 phút. Bài sẽ tự nộp khi hết giờ.'], [300, 'Còn 5 phút. Xem lại các câu chưa trả lời hoặc đã đánh dấu.']]) {
        if (duration > limit + 30 && seconds > 0 && seconds <= limit && !session.warned.has(limit)) { session.warned.add(limit); if (limit === 60) session.warned.add(300); toast(message); break; }
      }
    };
    const update = () => {
      const seconds = Math.max(0, Math.ceil((attempt.deadline - Date.now()) / 1000));
      show(seconds); warn(seconds);
      if (!seconds && !session.finishing && !session.error) {
        clearInterval(tick);
        main.querySelector('#submit-sheet')?.close();
        saveAttempt({}, 'POST').then(() => toast('Hết giờ. Bài thi đã được nộp tự động.')).catch(() => {});
      }
    };
    tick = setInterval(update, 1000);
    // Show the time at once; expiry is submitted by the interval after the controls exist.
    const seconds = Math.max(0, Math.ceil((attempt.deadline - Date.now()) / 1000));
    show(seconds); warn(seconds);
  }
}
// Preserve the actual clicked control and its keyboard focus while answering.
function updateChoiceControls(card, selected, question, saveText) {
  for(const input of card.querySelectorAll('input[data-part-choice]')){
    const chosen=selected.includes(input.value);
    input.checked=chosen;
    input.closest('label').classList.toggle('is-chosen',chosen);
  }
  for(const button of card.querySelectorAll('button[data-option]')){
    const chosen=selected.includes(button.dataset.option);
    if(button.getAttribute('aria-pressed')===String(chosen)) continue;
    button.setAttribute('aria-pressed',String(chosen));
    button.classList.toggle('is-chosen',chosen);
    if(chosen) button.querySelector('.option-text').insertAdjacentHTML('beforeend','<span class="option-status">● Đã chọn</span>');
    else button.querySelector('.option-status')?.remove();
  }
  const check=card.querySelector('#check-answer');
  if(check){
    check.disabled=selected.length!==question.selectionCount;
    check.nextElementSibling.textContent='Đã chọn '+selected.length+'/'+question.selectionCount;
  }
  const status=card.querySelector('.save-status');
  if(status){status.textContent=saveText;status.classList.remove('notice');}
  card.querySelector('#retry-save')?.remove();
}
function renderQuestion(choiceOnly=false) {
  const attempt = activeAttempt;
  if (!attemptMounted(attempt)) return;
  const session = sessionFor(attempt);
  // A finished attempt is reviewed, never "submitting": its controls stay live
  // even while the submit request that finished it is still settling.
  const completed = !!attempt.finished, submitting = !completed && (session.finishing || !!session.conflicts.length || [...session.pending.values()].some(edit=>edit.submit)), practice = attempt.config.mode !== 'exam';
  const items = attemptItems(attempt);
  const question = items[attemptIndex];
  const answered = attempt.items.filter(q=>isAnswered(q,attempt.answers[q.id])).length;
  main.querySelector('#attempt-count').textContent = answered + '/' + attempt.items.length + ' câu đã trả lời';
  main.querySelector('#attempt-fill').style.width = Math.round(answered / attempt.items.length * 100) + '%';
  const finish = main.querySelector('#finish');
  if (finish) finish.disabled = submitting;
  if (!question) return;
  const selected = answerIds(attempt.answers[question.id]);
  const feedback = !completed && practice && (question.selectionCount > 1 ? session.checked.has(question.id) : selected.length > 0);
  const revealed = completed || feedback;
  const binary = isTrueFalse(question);
  const grouped = hasParts(question);
  const checking = session.checking.has(question.id);
  const flagged = attempt.flags.includes(question.id);
  const saveText=attemptSyncLabel(session);
  const card=main.querySelector('#question-card');
  if(choiceOnly && !revealed && !submitting && !checking && card.dataset.question===question.id) {
    updateChoiceControls(card,selected,question,saveText);
  } else {
  card.dataset.question=question.id;
  card.innerHTML = `
    <div class="qa-main"><div class="question-top"><span class="badge">Câu ${attemptIndex + 1}/${items.length}</span>
      ${grouped ? `<span class="badge">${groupLabel(question)} · ${question.parts.length} ý</span>` : binary ? '<span class="badge">Đúng / Sai</span>' : ''}
      ${!grouped && question.selectionCount > 1 ? `<span class="badge multi-badge">Chọn ${question.selectionCount} đáp án</span>` : ''}
      ${question.tier === 'extra' ? '<span class="badge tier-badge">Nâng cao</span>' : ''}
      ${completed ? `<small>${tierLabel(question.tier)}</small>` : `<button type="button" class="icon flag-button" id="flag" aria-pressed="${flagged}" ${submitting ? 'disabled' : ''}>${flagged ? '⚑ Đã đánh dấu' : '⚐ Đánh dấu'}</button>`}
    </div>
    <h2 class="question-title" id="question-title" tabindex="-1">${esc(questionTitle(question.prompt))}</h2>
    ${!grouped ? editorialMarkButton(question) : ''}
    ${!grouped && question.selectionCount > 1 && !revealed ? `<p class="multi-hint">Câu này có ${question.selectionCount} đáp án đúng. Chỉ tính đúng khi chọn đủ và không chọn thừa.</p>` : ''}
    ${grouped ? groupedOptions(question,selected,revealed,completed||submitting||feedback||checking,'attempt',revealed) : `<div class="options${binary ? ' truth-options' : ''}" role="group" aria-labelledby="question-title">${optionList(question, attempt.answers[question.id], revealed, completed || submitting || feedback)}</div>`}
    ${!completed && practice && question.selectionCount > 1 && !feedback ? `<div class="actions practice-check"><button type="button" id="check-answer" ${checking || selected.length !== question.selectionCount ? 'disabled' : ''}>${checking?'Đang kiểm tra…':'Kiểm tra đáp án'}</button><small class="muted">Đã chọn ${selected.length}/${question.selectionCount}</small></div>` : ''}
    ${!completed ? `<span class="save-status ${session.error ? 'notice' : ''}" role="status">${esc(saveText)}</span>${session.conflicts.length ? attemptConflictPanel(session) : session.error ? '<button type="button" id="retry-save" class="link">Thử đồng bộ lại</button>' : ''}` : ''}
    ${!revealed && question.sources?.length ? `<div class="actions source-links">${sourceLinks(question.sources)}</div>` : ''}</div>
    ${revealed ? `<div class="qa-aside">${verdict(question, attempt.answers[question.id], completed) + (feedback ? `<p class="lock-note">Lựa chọn đã được ghi và không đổi được.${answerMatches(attempt.answers[question.id], question.correct) ? '' : ' Câu này sẽ vào “Ôn câu sai” sau khi nộp bài.'}</p>` : '') + whyBlock(question)}</div>` : ''}`;
  card.classList.toggle('is-revealed', revealed);
  }
  main.querySelector('.question-column .kbd-hint').hidden = grouped;
  main.querySelectorAll('.tiles [data-index]').forEach(button => {
    const index = Number(button.dataset.index), entry = items[index];
    const chosen = isAnswered(entry,attempt.answers[entry.id]);
    const partial = !chosen && answerIds(attempt.answers[entry.id]).length > 0;
    const checked = completed || (practice && chosen && (entry.selectionCount <= 1 || session.checked.has(entry.id)));
    const status = checked ? answerMatches(attempt.answers[entry.id], entry.correct) ? 'correct' : 'wrong' : chosen ? 'selected' : partial ? 'partial' : '';
    const flaggedEntry = attempt.flags.includes(entry.id);
    const classes=[status,index===attemptIndex?'current':'',flaggedEntry?'flagged':''].filter(Boolean).join(' ');
    if(button.className!==classes || !button.hasAttribute('aria-label')){
      button.className=classes;
      button.setAttribute('aria-label','Câu '+(index+1)+({correct:', đúng',wrong:', sai',selected:', đã trả lời',partial:', còn ý chưa trả lời'}[status]||', chưa trả lời')+(flaggedEntry?', đã đánh dấu':''));
      if(index===attemptIndex) button.setAttribute('aria-current','step'); else button.removeAttribute('aria-current');
    }
    if(button.disabled!==submitting) button.disabled=submitting;
  });
  const position=main.querySelector('#question-position');
  const positionMarkup=(attemptIndex+1)+'/'+items.length+(!completed && grouped?' <small>'+selected.length+'/'+question.parts.length+' ý</small>':'');
  if(position.innerHTML!==positionMarkup) position.innerHTML=positionMarkup;
  main.querySelector('#prev').disabled = attemptIndex === 0 || submitting;
  // Main button: check a completed two-answer pick, submit on the last
  // question, return to the results when reviewing, otherwise go next.
  const last = attemptIndex === items.length - 1;
  const action = !completed && practice && question.selectionCount > 1 && !feedback && selected.length === question.selectionCount ? 'check'
    : last ? (completed ? 'top' : 'finish') : 'next';
  const next = main.querySelector('#next');
  if (next.dataset.action !== action) {
    next.dataset.action = action;
    next.innerHTML = {check:'Kiểm tra đáp án', finish:'Nộp bài', top:'↑ Về kết quả', next:'<span class="nav-long">Câu tiếp →</span><span class="nav-short">Tiếp →</span>'}[action];
    next.classList.toggle('is-check', action === 'check');
    // "↑ Về kết quả" is a way back, not the next step: not a primary button.
    next.classList.toggle('primary', action !== 'top');
    if (action === 'next') next.setAttribute('data-key-next', ''); else next.removeAttribute('data-key-next');
  }
  next.disabled = submitting || (checking && action==='check');
}
// Two-answer questions reveal on an explicit check; the pick is then locked.
function revealChecked(question) {
  const session = sessionFor(activeAttempt);
  if (answerIds(activeAttempt.answers[question.id]).length !== question.selectionCount) return;
  if (hasParts(question)) {
    if (session.checking.has(question.id) || session.checked.has(question.id)) return;
    session.checking.add(question.id);
    saveAttempt({question:question.id,option:activeAttempt.answers[question.id],checked:true},'PATCH').catch(error=>toast(error.message));
  } else {
    session.checked.add(question.id);
    renderQuestion();
    showVerdict();
  }
}
// After an answer is shown, bring the verdict and the start of "Vì sao" into
// view (on phones it otherwise sits under the bottom bar). Wide screens show
// them beside the options, so they only scroll when still out of view.
function showVerdict() {
  const box = main.querySelector('#question-card .verdict');
  if (!box) return;
  box.scrollIntoView({block:matchMedia('(min-width: 1200px)').matches ? 'nearest' : 'start'});
}
// In-page submit sheet: what is unanswered or flagged, with jumps back to it.
function openSubmitSheet() {
  const attempt = activeAttempt, practice = attempt.config.mode !== 'exam';
  const view = main.querySelector('#attempt-view');
  if (!view || attempt.finished) return;
  const indexed = attempt.items.map((question, index) => [question, index]);
  const unanswered = indexed.filter(([question]) => !isAnswered(question,attempt.answers[question.id]));
  const flagged = indexed.filter(([question]) => attempt.flags.includes(question.id));
  const chips = (list,withinGroup=false) => list.map(([q,index]) => {
    const firstMissing=withinGroup && hasParts(q) ? groupRows(q,attempt.answers[q.id]).findIndex(row=>!row.picked) : -1;
    return `<button type="button" class="chip" data-jump="${index}" ${firstMissing>=0?'data-incomplete-part="'+firstMissing+'"':''}>Câu ${index + 1}${firstMissing>=0?' · Ý '+String.fromCharCode(97+firstMissing):''}</button>`;
  }).join('');
  const seconds = attempt.deadline ? Math.max(0, Math.ceil((attempt.deadline - Date.now()) / 1000)) : null;
  let sheet = view.querySelector('#submit-sheet');
  if (!sheet) { view.insertAdjacentHTML('beforeend', '<dialog id="submit-sheet" class="sheet" aria-labelledby="submit-title"></dialog>'); sheet = view.querySelector('#submit-sheet'); }
  sheet.innerHTML = `<form method="dialog" class="sheet-body">
    <h2 id="submit-title">${practice ? 'Nộp lượt luyện tập?' : 'Nộp bài thi?'}</h2>
    <p>Đã trả lời <strong>${attempt.items.length - unanswered.length}/${attempt.items.length}</strong> câu${seconds !== null ? ' · còn ' + Math.floor(seconds / 60) + ' phút ' + (seconds % 60) + ' giây' : ''}.</p>
    ${unanswered.length ? `<div class="sheet-group"><h3>Còn thiếu câu trả lời (${unanswered.length})</h3><div class="chips">${chips(unanswered,true)}</div></div>` : '<p class="verdict good"><strong>✓ Đã trả lời tất cả các câu</strong></p>'}
    ${flagged.length ? `<div class="sheet-group"><h3>⚑ Đã đánh dấu để xem lại (${flagged.length})</h3><div class="chips">${chips(flagged)}</div></div>` : ''}
    <p class="muted">${practice ? 'Kết quả tính theo lựa chọn đã ghi của từng câu.' : 'Sau khi nộp, bạn sẽ thấy điểm, đáp án đúng và giải thích của từng câu. Bài đã nộp không sửa được.'}</p>
    <div class="sheet-actions"><button type="submit" value="cancel" autofocus>Làm tiếp</button><button type="button" class="primary" id="confirm-submit">Nộp bài</button></div>
  </form>`;
  sheet.showModal();
}
function moveAttempt(index) {
  const items = attemptItems(activeAttempt);
  if (index < 0 || index >= items.length) return;
  attemptIndex = index;
  if(!activeAttempt.finished){
    const session=sessionFor(activeAttempt), position=items[index].id;
    if(session.localPosition!==position && !session.finishing && ![...session.pending.values()].some(edit=>edit.submit)){
      writeAttemptEdit(session,{position,basePosition:session.localPosition});
      session.localPosition=position;
      clearTimeout(session.timer);
      session.timer=setTimeout(()=>flushAttempt(session).catch(()=>{}),120);
    }
    try {sessionStorage.setItem('quiz-position:'+activeAttempt.id,String(index));} catch {}
  }
  renderQuestion();
  const card = main.querySelector('#question-card');
  document.querySelector('#question-title')?.focus({preventScroll:true});
  if (card && (matchMedia('(max-width: 680px)').matches || card.getBoundingClientRect().top < 0)) card.scrollIntoView({block:'start'});
}
async function retryAttempt(wrong, element) {
  element.disabled = true;
  const startHash = location.hash, attempt = activeAttempt;
  try {
    const known = id => { const question = questionLookup.get(id); return question?.chapter === attempt.chapter && question.kind === 'quiz'; };
    const result = await api('attempt', retryRequest(attempt, wrong, known));
    rememberAttempt(result);
    // The learner may have left the results page while the attempt was created.
    if (location.hash === startHash) location.hash = 'attempt/' + result.id;
  } finally { element.disabled = false; }
}
async function saveAttempt(data, method) {
  const session=sessionFor(activeAttempt);
  if(session.finishing || session.conflicts.length || session.attempt.finished || [...session.pending.values()].some(edit=>edit.submit)) return;
  if(method==='PATCH') {
    let revealNow=false;
    const base=session.attempt.answers[data.question] ?? [];
    if(data.option!==undefined) {
      // Practice locks a question once its answer is shown: the first pick counts.
      const question=session.attempt.items.find(q=>q.id===data.question), practice=session.attempt.config.mode!=='exam';
      if(!data.checked&&practice&&question&&(question.selectionCount>1?session.checked.has(question.id):answerIds(session.attempt.answers[question.id]).length>0)) return;
      revealNow=practice&&!!question&&question.selectionCount<=1&&answerIds(data.option).length>0;
      session.attempt.answers[data.question]=data.option;
    }
    if(typeof data.flag==='boolean') session.attempt.flags=data.flag?[...new Set([...session.attempt.flags,data.question])]:session.attempt.flags.filter(id=>id!==data.question);
    writeAttemptEdit(session,{...data,...(data.option!==undefined?{base}:{})});
    session.error='';
    renderQuestion(data.option!==undefined && !data.checked && !revealNow);
    if(revealNow) {
      // The answer and "why" appear below the options: bring the verdict into view.
      showVerdict();
      main.querySelector('#next')?.focus({preventScroll:true});
    } else if(data.option!==undefined) {
      const focused=Array.isArray(data.option)?data.option.at(-1):data.option;
      if(focused&&!data.checked) main.querySelector('[data-option="'+CSS.escape(focused)+'"], [data-part-choice][value="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});
    } else main.querySelector('#flag')?.focus({preventScroll:true});
    clearTimeout(session.timer);
    if(data.checked) await flushAttempt(session);
    else session.timer=setTimeout(()=>flushAttempt(session).catch(()=>{}),120);
    return;
  }
  writeAttemptEdit(session,{submit:true});
  renderQuestion();
  await flushAttempt(session);
}


// Documents: the search box always shows, subject/chapter/sort open on demand;
// compact rows grouped by chapter (or one A–Z list).
let docSort='chapter';
function docs() {
  const c=controls('docs');
  const chapter=chapterLookup.get(filter.chapter), sub=state.subjects.find(s=>s.id===filter.subject);
  const scope=chapter?chapterShort(chapter)+' · '+subjectName(chapter.subject):sub?sub.title:'Tất cả môn học';
  main.innerHTML=`<nav class="study-crumbs" aria-label="Điều hướng">${chapter?link('chapter/'+chapter.id,'← '+chapterShort(chapter),'link'):link('home','← Tổng quan','link')}</nav>${title('Thư viện tài liệu','','compact-heading')}<section class="card filter-card"><label class="search-field"><span class="sr-only">Tìm tài liệu</span>${input('search',filter.search,'search','placeholder="Tìm theo tên tài liệu hoặc tên tệp"')}</label><details class="filter-more"><summary>Lọc và sắp xếp<small>${esc(scope)}</small></summary><div class="filter-more-body">${c.html}<div class="filters">${field('Sắp xếp',select('doc-sort',opt('chapter','Theo chương',docSort)+opt('title','Tên tài liệu A–Z',docSort)))}</div></div></details></section><div id="doclist" class="section"></div>`;
  const order=new Map(state.chapters.map((chapter,i)=>[chapter.id,i]));
  const row=(d,detail)=>`<div class="list-row"><a class="row-link" href="#doc/${esc(d.id)}"><strong>${esc(docLabel(d))}</strong><small>${detail}</small></a><a class="row-side" href="/api/documents/${esc(d.id)}?download" aria-label="Tải xuống: ${esc(docLabel(d))}">Tải xuống</a></div>`;
  const update=()=>{
    const term=searchKey(filter.search);
    const docs=state.documents.filter(q=>matches(q)&&[q.title,q.filename,docLabel(q)].some(s=>searchKey(s).includes(term))).sort((a,b)=>a.title.localeCompare(b.title,'vi',{numeric:true}));
    let html;
    if(docSort==='chapter'){
      const groups=new Map();for(const d of docs){if(!groups.has(d.chapter))groups.set(d.chapter,[]);groups.get(d.chapter).push(d);}
      html=[...groups].sort((a,b)=>(order.get(a[0])??1e9)-(order.get(b[0])??1e9)).map(([id,list])=>`<section class="doc-group"><h2>${esc(chapterName(id))}<small>${list.length} tài liệu</small></h2><div class="panel">${list.map(d=>row(d,esc(d.filename))).join('')}</div></section>`).join('');
    } else html=docs.length?`<div class="panel">${docs.map(d=>row(d,esc(chapterName(d.chapter))+' · '+esc(d.filename))).join('')}</div>`:'';
    const list=main.querySelector('#doclist');
    list.innerHTML=html||`<div class="card empty"><p>Chưa có tài liệu phù hợp trong ${esc(scope)}.</p>${term?'<button type="button" class="link" id="clear-document-query">Xóa tìm kiếm</button>':''}</div>`;
    list.querySelector('#clear-document-query')?.addEventListener('click',()=>{const search=main.querySelector('[name=search]');filter.search='';search.value='';update();search.focus();});
  };
  update();bindFilters();on('[name=doc-sort]','change',(_,el)=>{docSort=el.value;update();});
  on('[name=search]','input',(_,el)=>{filter.search=el.value;update();});
}
async function readDocx(path) {
  const response=await fetch(path);
  if(!response.ok) throw new Error('Không thể mở tài liệu Word.');
  const bytes=new Uint8Array(await response.arrayBuffer());
  const view=new DataView(bytes.buffer);
  const u16=i=>view.getUint16(i,true), u32=i=>view.getUint32(i,true);
  let end=bytes.length-22;
  while(end>=Math.max(0,bytes.length-65557)&&u32(end)!==0x06054b50) end--;
  if(end<Math.max(0,bytes.length-65557)) throw new Error('Tệp Word không hợp lệ.');
  let offset=u32(end+16);
  for(let i=0;i<u16(end+10)&&offset+46<=end;i++) {
    if(u32(offset)!==0x02014b50) break;
    const length=u16(offset+28);
    const name=new TextDecoder().decode(bytes.subarray(offset+46,offset+46+length));
    if(name==='word/document.xml') {
      const compressed=u32(offset+20), size=u32(offset+24), local=u32(offset+42), method=u16(offset+10);
      if(size>8*1024*1024||local+30>bytes.length||u32(local)!==0x04034b50) break;
      const start=local+30+u16(local+26)+u16(local+28);
      if(start+compressed>offset||![0,8].includes(method)) break;
      let xmlBytes=bytes.subarray(start,start+compressed);
      if(method===8) {
        const reader=new Blob([xmlBytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        xmlBytes=new Uint8Array(size);
        let written=0;
        try {
          while(true) {
            const {done,value}=await reader.read();
            if(done) break;
            if(written+value.length>size) throw new Error('Kích thước nội dung Word không hợp lệ.');
            xmlBytes.set(value,written);written+=value.length;
          }
        } finally {await reader.cancel();}
        if(written!==size) break;
      }
      const xml=new DOMParser().parseFromString(new TextDecoder().decode(xmlBytes),'application/xml');
      const paragraphs=[...xml.getElementsByTagNameNS('*','p')].map(p=>[...p.getElementsByTagNameNS('*','t')].map(t=>t.textContent).join(''));
      return paragraphs.join('\n');
    }
    offset+=46+length+u16(offset+30)+u16(offset+32);
  }
  throw new Error('Không thể đọc văn bản từ tệp Word này.');
}
async function doc(id,generation) {
  const d=state.documents.find(q=>q.id===id);
  if(!d)return main.innerHTML=empty('Không tìm thấy tài liệu.');
  const path='/api/documents/'+encodeURIComponent(d.id);
  let preview='';
  if(d.mime==='application/pdf') preview=`<iframe class="preview" title="${esc(d.title)}" src="${path}"></iframe>`;
  if(d.mime.startsWith('image/')) preview=`<img class="preview-image" src="${path}" alt="${esc(d.title)}">`;
  if(d.mime.startsWith('text/')) {
    const res=await fetch(path);
    if(!res.ok) throw new Error('Không thể mở nội dung tài liệu.');
    preview=`<div class="card content">${esc(await res.text())}</div>`;
  }
  if(d.mime.includes('wordprocessingml')) {
    try {preview=`<div class="card content">${esc(await readDocx(path)||'Tài liệu không có văn bản để xem trước.')}</div>`;}
    catch(error) {preview=empty(error.message+' Bạn có thể tải xuống để mở tệp.')+'<button type="button" id="retry-view">Thử mở lại tài liệu</button>';}
  }
  if(generation!==viewGeneration) return;
  main.innerHTML=`${title(docLabel(d),chapterName(d.chapter))}<div class="actions"><a class="btn primary" href="${path}?download">Tải xuống</a>${link('docs/'+d.chapter,'Về tài liệu của chương')}${d.mime==='application/pdf'?'<button type="button" id="retry-view">Mở lại bản xem trước</button>':''}</div><div class="section">${preview||empty('Tải tệp xuống để mở bằng ứng dụng tương thích.')}</div>`;
  main.querySelector('img.preview-image')?.addEventListener('error',event=>{
    const section=event.currentTarget.parentElement;
    section.innerHTML=empty('Chưa tải được hình ảnh.')+'<button type="button" id="retry-view">Thử mở lại ảnh</button>';
  },{once:true});
}
function stats() {
  const m=metrics();
  // Nothing done yet: one short card with the way in, not a page of zeros.
  if(!state.history.length && !state.essays.some(row=>row.learned || (row.status && row.status!=='unseen') || row.viewed_at || row.answered_at)) {
    main.innerHTML=`<nav class="study-crumbs" aria-label="Điều hướng">${link('home','← Tổng quan','link')}</nav>${title('Thống kê học tập','','compact-heading')}<div class="card empty"><p>Chưa có số liệu học tập. Làm một bài trắc nghiệm hoặc học một câu tự luận, tiến độ sẽ hiện ở đây.</p><div class="actions">${link('quiz','Luyện trắc nghiệm','primary')}${link('essay','Học tự luận')}</div></div>`;
    return;
  }
  const misses = new Map(Object.entries(state.progress.mistakes));
  const frequent=[...misses].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1]);
  // One summary line instead of number tiles; each frequent mistake opens its
  // answer and the chapter's "Ôn câu sai" practice.
  const summary=m.h.length?`${m.h.length} bài đã nộp · ${m.answered} câu đã trả lời · đúng ${m.accuracy}% (${m.correct}/${m.answered} câu) · điểm trung bình ${scoreText(m.average)}/10`:'Chưa nộp bài nào.';
  const mistakeRow=([id,n])=>{const q=questionLookup.get(id);
    return q?`<div class="list-row"><a class="row-link is-clamped" href="#quizanswers/${esc(q.chapter)}?q=${esc(q.id)}"><strong>${esc(questionTitle(q.prompt))}</strong><small>Sai ${n} lần · ${esc(chapterName(q.chapter))}</small></a><a class="row-side" href="#quiz/${esc(q.chapter)}?mode=review">Ôn câu sai</a></div>`
      :`<div class="list-row"><span class="row-link"><strong>Câu hỏi đã xóa</strong><small>Sai ${n} lần</small></span></div>`;};
  const progress=state.subjects.map(s=>{const chapters=state.chapters.filter(c=>c.subject===s.id), n=coverage(chapters);
    return `<details class="progress-group"><summary><span>${esc(s.title)}</span><span class="progress-value">${bar(n)}<small>${n}%</small></span></summary><ul class="progress-list">${chapters.map(c=>{const v=coverage([c]);return `<li><a href="#chapter/${esc(c.id)}">${esc(c.title)}</a><span class="progress-value">${bar(v)}<small>${v}%</small></span></li>`;}).join('')}</ul></details>`;}).join('');
  main.innerHTML=`<nav class="study-crumbs" aria-label="Điều hướng">${link('home','← Tổng quan','link')}</nav>${title('Thống kê học tập','','compact-heading')}<p class="stats-summary">${summary}${frequent.length?` · ${frequent.length} câu sai từ 2 lần`:''}</p>
  <div class="split stats-split"><section><h2>Tiến độ theo môn và chương</h2><div class="panel progress-panel">${progress}</div></section><section><h2>Câu thường trả lời sai</h2>${frequent.length?`<div class="panel">${frequent.map(mistakeRow).join('')}</div>`:'<p class="muted">Chưa có câu nào sai từ hai lần.</p>'}</section></div>
  ${studyStats()}
  <section class="section"><h2>Lịch sử học tập</h2>${historyList(state.history.slice(0,historyLimit))}${state.history.length>historyLimit?'<div class="pager"><button id="more-history">Xem thêm bài làm</button></div>':''}</section>`;
  on('#more-history','click',()=>{historyLimit+=20;stats();});
}
function account() {
  main.innerHTML=`${title('Tài khoản')}<section class="card"><form id="profileform">${field('Tên hiển thị',input('name',state.user.name,'text','required maxlength="80"'))}${field('Email ChatGPT',input('email',state.user.email,'email','readonly'))}<div class="actions"><button class="primary">Lưu hồ sơ</button><a class="btn" href="/signout-with-chatgpt?return_to=/" target="_top">Đăng xuất</a></div><p class="muted">Đăng nhập, đăng ký và quản lý mật khẩu qua tài khoản ChatGPT.</p></form></section>`;
  submit('#profileform',async data=>{await api('profile',{name:data.get('name')});await refresh();toast('Đã lưu hồ sơ.');});
}
const parents = {subject:'subjects', chapter:'subjects', settings:'settings', attempt:'quiz', quizanswers:'quiz', essayitem:'essay', essayanswers:'essay', doc:'docs'};
const page = () => location.hash.slice(1).split('/')[0] || 'home';
let previousHash;
let previousGroup;
const mobileQuery = matchMedia('(max-width: 900px)');
const sidebar = document.querySelector('#sidebar');
const mobileNav = document.querySelector('#mobile-nav');
const menuButton = document.querySelector('#menu');
let menuTrigger = null;

function setMenu(open, restoreFocus = true) {
  const expanded = open && mobileQuery.matches;
  document.body.classList.toggle('open', expanded);
  document.querySelector('#menu-backdrop').hidden = !expanded;
  menuButton.setAttribute('aria-expanded', String(expanded));
  document.querySelector('#more-menu')?.setAttribute('aria-expanded', String(expanded));
  sidebar.inert = mobileQuery.matches ? !expanded : document.body.classList.contains('wide-menu-collapsed');
  document.querySelector('.layout').inert = expanded;
  mobileNav.inert = expanded;
  if (expanded) {
    menuTrigger = document.activeElement;
    document.querySelector('#close-menu').focus();
  } else if (restoreFocus && menuTrigger) {
    menuTrigger.focus();
    menuTrigger = null;
  }
}
let navigationKey='';
function renderNavigation(group) {
  const key=JSON.stringify([group,state.user.name,state.user.isAdmin]);
  if(navigationKey===key) return;
  navigationKey=key;
  document.querySelector('#crumb').textContent = links.find(([key]) => key === group)?.[2] || 'Tài khoản';
  document.querySelector('#profile').textContent = state.user.name === 'bạn' ? 'Hồ sơ cá nhân' : state.user.name;
  document.querySelector('#avatar').textContent = (state.user.name || 'V').charAt(0).toUpperCase();
  const visibleLinks = links.filter(([key]) => key !== 'admin' || state.user.isAdmin);
  nav.innerHTML = visibleLinks.map(([key, icon, label]) => `<a href="#${key}" ${group === key ? 'aria-current="page"' : ''}><b aria-hidden="true">${quizUiIcon(key)}</b>${label}</a>`).join('');
  mobileNav.innerHTML = links.filter(([key]) => ['home','subjects','quiz','essay'].includes(key)).map(([key, icon, label]) =>
    `<a href="#${key}" ${group === key ? 'aria-current="page"' : ''}><b aria-hidden="true">${quizUiIcon(key)}</b>${label}</a>`).join('')
    + '<button id="more-menu" aria-label="Mở tất cả chức năng" aria-controls="sidebar" aria-expanded="false"><b aria-hidden="true">'+quizUiIcon('menu')+'</b>Thêm</button>';
  document.querySelector('#more-menu').onclick = () => setMenu(true);
}
function loading() {
  main.innerHTML = '<div class="loading" role="status"><span class="spinner" aria-hidden="true"></span>Đang tải…</div>';
}
async function render() {
  const generation = ++viewGeneration;
  clearInterval(tick);
  const [current, id] = location.hash.slice(1).split('/');
  const route = current || 'home';
  const group = parents[route] || route;
  document.body.classList.toggle('taking-quiz', route === 'attempt' && activeAttempt?.id === id && !activeAttempt.finished);
  document.body.classList.remove('review-quiz', 'focus-study', 'has-start-bar', 'reading-page');
  renderNavigation(group);
  if (previousHash !== location.hash) {
    if (['quiz','essay','docs'].includes(previousGroup)) filterMemory[previousGroup] = {...filter};
    if (['quiz','essay','docs'].includes(route)) {
      const [chapterId,params='']=(id||'').split('?');
      const selected = chapterLookup.get(chapterId);
      const selectedTier=new URLSearchParams(params).get('tier');
      filter = selected
        ? {subject:selected.subject, chapter:selected.id, tier:['main','extra'].includes(selectedTier)?selectedTier:'all', search:''}
        : {...(filterMemory[route] || {subject:'', chapter:'', tier:'all', search:''})};
      // Links from the home review queue preselect a mode or status filter for
      // this visit; without one, the quiz opens in the mode last picked.
      const wanted=new URLSearchParams(params);
      if(route==='quiz'){quizSettings.mode=['practice','review','exam'].includes(wanted.get('mode'))?wanted.get('mode'):chosenQuizMode;quizArrived=true;}
      if(route==='essay'&&Object.hasOwn(studyStatuses,wanted.get('status')||'')){studyStatusFilter=wanted.get('status');essayFilterKey=filter.chapter;}
    }
  }
  previousHash = location.hash;
  previousGroup = group;
  const waits=['attempt','quizanswers','essayitem','essayanswers','doc','admin','learn'].includes(route);
  main.inert=waits;
  main.setAttribute('aria-busy',String(waits));
  const spinner=waits && setTimeout(()=>{if(generation===viewGeneration) loading();},120);
  try {
    if (route === 'home') home();
    else if (route === 'subjects') { main.innerHTML = title('Môn học', 'Chọn môn hoặc mở thẳng chương muốn ôn.') + catalog(); bindCatalog(); }
    else if (route === 'subject') subject(id);
    else if (route === 'learn') await learnPage(id,generation);
    else if (route === 'quiz') quiz();
    else if (route === 'quizanswers') await quizAnswers(id,generation);
    else if (route === 'attempt') await attempt(id, generation);
    else if (route === 'essay') essayList();
    else if (route === 'essayitem') await essayItem(id, generation);
    else if (route === 'essayanswers') await chapterAnswers(id, generation);
    else if (route === 'docs') docs();
    else if (route === 'doc') await doc(id, generation);
    else if (route === 'stats') stats();
    else if (route === 'chapter') chapterPage(id);
    else if (route === 'settings') await settingsPage(generation);
    else if (route === 'admin') {
      if (!state.user.isAdmin) main.innerHTML=empty('Chỉ chủ website có quyền quản lý nội dung.');
      else {
        const first=id ? api('bank/item/'+encodeURIComponent(id)+'?edit=1') : adminPanel===1 ? api('bank/page?tier=main&page=0') : Promise.resolve(null);
        const [data]=await Promise.all([first,loadAdminCode()]);
        if (generation===viewGeneration) await admin(id,generation,data);
      }
    }
    else if (route === 'account') account();
    else main.innerHTML = title('Không tìm thấy trang') + link('home', 'Về tổng quan');
  } catch (error) {
    if (generation === viewGeneration) main.innerHTML = errorCard(error, route, id);
  } finally {
    clearTimeout(spinner);
    const focusTarget=focusAfterRender;
    focusAfterRender='';
    if(generation===viewGeneration){main.inert=false;main.removeAttribute('aria-busy');if(focusTarget)focusInMain(focusTarget);}
  }
}
// Error state of a page: the message is announced and its actions sit in the
// card. A missing item (404) offers the page it belongs to, not "Thử lại".
function errorCard(error, route = 'home', id = '') {
  const back = id ? parents[route] || route : 'home';
  const label = back === 'home' ? 'Về tổng quan' : 'Về trang ' + (links.find(([key]) => key === back)?.[2] || 'trước');
  const action = error.reload ? '<button type="button" id="reload" class="primary">Tải lại trang</button>'
    : error.status === 404 ? '' : '<button type="button" id="retry-view">Thử lại</button>';
  return `<div class="card empty" role="alert"><p>${esc(error.message)}</p><div class="actions">${action}${link(back, label, action ? 'link' : '')}</div></div>`;
}
async function refresh() {
  clearStudyCaches();
  await loadState(true);
  await render();
}
window.addEventListener('hashchange', async () => {
  if (location.hash === '#main') {
    main.focus();
    return;
  }
  setMenu(false, false);
  document.querySelector('#appearance').open = false;
  if (!state) return;
  // Route changes use the loaded catalog immediately; refresh in the background.
  const destination=location.hash;
  await render();
  if(location.hash!==destination)return;
  if(Date.now()-stateLoadedAt>=120000) loadState().catch(error=>toast(error.message));
  // A view that placed focus itself (e.g. the essay editor) keeps it.
  const placed=main.contains(document.activeElement)&&document.activeElement!==main?document.activeElement:null;
  if(!placed) main.focus({preventScroll:true});
  window.scrollTo(0, 0);
  placed?.scrollIntoView({block:'nearest'});
});
document.querySelector('.skip').addEventListener('click',event=>{event.preventDefault();main.focus();});
const root = document.documentElement;
// ChatGPT Sites can inject its own floating widget (e.g. "Edit site") into a
// shadow root at the bottom-right. On phone layouts, when it sits over the
// bottom bars, grow the bars by its height (CSS --site-lift) so "Câu tiếp" and
// the navigation stay tappable. The widget itself is left untouched.
function siteWidgetLift() {
  let lift = 0;
  if (innerWidth <= 900) {
    for (const host of document.body.children) {
      if (!host.shadowRoot) continue;
      for (const element of host.shadowRoot.querySelectorAll('*')) {
        const box = element.getBoundingClientRect();
        if (!box.width || !box.height || box.width * box.height > innerWidth * innerHeight * 0.4) continue;
        if (box.top < innerHeight && box.bottom > innerHeight - 140) lift = Math.max(lift, innerHeight - box.top + 6);
      }
    }
  }
  root.style.setProperty('--site-lift', Math.min(Math.round(lift), 96) + 'px');
}
let liftTimer;
const scheduleLift = () => { clearTimeout(liftTimer); liftTimer = setTimeout(siteWidgetLift, 120); };
const watchedHosts = new WeakSet();
function watchSiteWidgets() {
  for (const host of document.body.children) {
    if (host.shadowRoot && !watchedHosts.has(host)) {
      watchedHosts.add(host);
      new MutationObserver(scheduleLift).observe(host.shadowRoot, {subtree:true, childList:true, attributes:true});
    }
  }
  scheduleLift();
}
new MutationObserver(watchSiteWidgets).observe(document.body, {childList:true});
window.addEventListener('resize', scheduleLift);
watchSiteWidgets();
setTimeout(siteWidgetLift, 1500);
setTimeout(siteWidgetLift, 4000);
function preference(name, fallback) {
  try { return localStorage.getItem(name) || fallback; }
  catch { return fallback; }
}
function savePreference(name, value) {
  try { localStorage.setItem(name, value); } catch {}
}
root.dataset.theme = preference('quiz-theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
let size = Math.min(22, Math.max(14, Number(preference('quiz-font', 16)) || 16));
function updateAppearance() {
  root.style.fontSize = size + 'px';
  document.querySelector('#font-size').value = size;
  document.querySelector('#smaller').disabled = size <= 14;
  document.querySelector('#larger').disabled = size >= 22;
  const dark = root.dataset.theme === 'dark';
  // A toggle keeps one name; aria-pressed says whether dark mode is on.
  document.querySelector('#theme').setAttribute('aria-pressed', String(dark));
  document.querySelector('meta[name="theme-color"]').content = dark ? '#181d25' : '#f1f4f7';
}
updateAppearance();
const desktopMenu=document.querySelector('#desktop-menu');
function setDesktopNavigation(collapsed) {
  document.body.classList.toggle('wide-menu-collapsed',collapsed);
  desktopMenu.setAttribute('aria-expanded',String(!collapsed));
  desktopMenu.title=collapsed?'Mở thanh điều hướng':'Thu gọn thanh điều hướng';
  desktopMenu.setAttribute('aria-label',desktopMenu.title);
  setMenu(false,false);
}
setDesktopNavigation(preference('quiz-wide-menu','open')==='closed');
desktopMenu.addEventListener('click',()=>{
  const collapsed=!document.body.classList.contains('wide-menu-collapsed');
  savePreference('quiz-wide-menu',collapsed?'closed':'open');
  setDesktopNavigation(collapsed);
});
setMenu(false, false);
menuButton.onclick = () => setMenu(true);
document.querySelector('#close-menu').onclick = () => setMenu(false);
document.querySelector('#menu-backdrop').onclick = () => setMenu(false);
sidebar.addEventListener('click', event => {
  if (event.target.closest('a')) setMenu(false, false);
});
mobileQuery.addEventListener('change', () => setMenu(false, false));
document.addEventListener('click', event => {
  if (!event.target.closest('#appearance')) document.querySelector('#appearance').open = false;
});
window.addEventListener('keydown', event => {
  const appearance = document.querySelector('#appearance');
  const shortcutsAllowed = quizShortcutsAllowed(event, {
    menuOpen: document.body.classList.contains('open'),
    appearanceOpen: appearance.open,
    dialogOpen: !!document.querySelector('dialog[open]')
  });
  // ← / → move between questions when focus is not in a form field.
  if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && shortcutsAllowed && !event.shiftKey) {
    const control = main.querySelector(event.key === 'ArrowLeft' ? '[data-key-prev]' : '[data-key-next]');
    if (control && !control.disabled && !control.hasAttribute('aria-disabled')) { event.preventDefault(); control.click(); }
  }
  // Desktop shortcuts on question screens: 1–6 or A–F pick an option, Enter
  // presses the main button (check / next / submit / reveal), M flags.
  if (shortcutsAllowed) {
    const attemptCard = main.querySelector('#question-card');
    const scope = attemptCard || (main.querySelector('#quiz-answer-list[data-mode="single"]') && main.querySelector('.quiz-answer-card'));
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const pick = '123456'.includes(key) ? '123456'.indexOf(key) : 'abcdef'.includes(key) ? 'abcdef'.indexOf(key) : -1;
    if (scope && pick >= 0 && !event.shiftKey) {
      const option = scope.querySelectorAll('[data-option], [data-guess-option]')[pick];
      if (option && !option.disabled) { event.preventDefault(); option.click(); }
    } else if (scope && key === 'Enter' && !event.target.closest?.('button, a, summary')) {
      // Enter on a focused option stays that option's own click (it picks it).
      const action = attemptCard ? main.querySelector('#next') : (main.querySelector('.study-nav [data-reveal]') || main.querySelector('.study-nav [data-key-next]'));
      if (action && !action.disabled) { event.preventDefault(); action.click(); }
    } else if (attemptCard && key === 'm') {
      const flag = main.querySelector('#flag');
      if (flag && !flag.disabled) { event.preventDefault(); flag.click(); }
    }
  }
  if (event.key === 'Escape') {
    setMenu(false);
    if (appearance.open) {
      const restoreFocus = appearance.contains(document.activeElement);
      appearance.open = false;
      if (restoreFocus) appearance.querySelector('summary').focus();
    }
  }
  if (event.key !== 'Tab' || !document.body.classList.contains('open')) return;
  const controls = [...sidebar.querySelectorAll('a, button:not(:disabled)')];
  const first = controls[0], last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
document.querySelector('#theme').onclick = () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  savePreference('quiz-theme', root.dataset.theme);
  updateAppearance();
};
for (const [id, delta] of [['smaller', -1], ['larger', 1]]) {
  document.querySelector('#' + id).onclick = () => {
    size = Math.min(22, Math.max(14, size + delta));
    savePreference('quiz-font', size);
    updateAppearance();
  };
}
window.addEventListener('offline', () => {
  toast(location.hash.startsWith('#learn') ? 'Mất kết nối mạng. Hãy giữ thẻ đang mở và lưu lại khi có mạng.' : 'Mất kết nối mạng. Các thay đổi sẽ chờ đồng bộ trên thiết bị này.');
  for(const session of attemptSessions.values()) updateSaveStatus(session);
});
window.addEventListener('online', () => {
  toast('Đã kết nối lại. Đang lưu các đáp án còn chờ.');
  for(const session of attemptSessions.values()) if(session.pending.size) flushAttempt(session).catch(()=>{});
  if(state?.user) recoverOtherAttempts(state.user.storageId).catch(()=>{});
  refreshAttemptFromServer().catch(()=>{});
});
window.addEventListener('focus',()=>refreshAttemptFromServer().catch(()=>{}));
document.addEventListener('visibilitychange',()=>{if(!document.hidden) refreshAttemptFromServer().catch(()=>{});});
window.addEventListener('beforeunload', event => {
  if ([...attemptSessions.values()].some(s=>s.volatile.size)) {
    event.preventDefault();
    event.returnValue = '';
  }
});
// First render: nothing cached yet, and study.js declarations finish loading
// before the awaited state resolves.
loadState(true).then(render).catch(error => {
  if (error.status === 401) {
    document.body.classList.add('signed-out');
    document.querySelector('#crumb').textContent = 'Ôn Tập Việt Quiz';
    main.innerHTML = '<section class="card sign-in"><span class="brand" aria-hidden="true">V</span>'
      + '<h1>Không gian ôn tập<br>của bạn</h1>'
      + '<p class="muted">Học từng chương, củng cố kiến thức và luyện đề. Đăng nhập để lưu bài làm và học tiếp trên các thiết bị của bạn.</p>'
      + '<a class="btn primary" target="_top" href="/signin-with-chatgpt?return_to=' + esc(encodeURIComponent('/' + location.hash)) + '">Tiếp tục với ChatGPT →</a></section>';
    return;
  }
  main.innerHTML = title('Ôn Tập Việt Quiz') + `<div class="card empty" role="alert"><p>${esc(error.message)}</p><div class="actions"><button type="button" id="reload" class="primary">Thử lại</button></div></div>`;
});
main.addEventListener('click', event => {
  if (event.target.id === 'reload') location.reload();
  if (event.target.id === 'retry-view') render();
});
