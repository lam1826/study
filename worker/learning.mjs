const reviewIntervals = [1, 3, 7, 14, 30];
const dayMs = 24 * 60 * 60 * 1000;
const learningSourceIds = [...new Set(Object.values(learningLessons).flatMap(lesson => lesson.cards.map(card => card.questionId)))];

function availableLesson(chapter, sources) {
  const authored = Object.hasOwn(learningLessons, chapter.id) ? learningLessons[chapter.id] : null;
  if (!authored) return {summary:chapter.overview || '', cards:[]};
  const cards = authored.cards.flatMap(card => {
    const source = sources.get(card.questionId);
    return source?.chapter === chapter.id ? [{...card, kind:source.kind}] : [];
  });
  return {summary:authored.summary, cards};
}

// A card counts as due when it falls due before `dueBefore`: the browser
// sends the end of the learner's local day, so "due tomorrow" means the
// calendar day, not the same clock time. Clamped to [now, now + 36 h].
function dueLimit(value, now) {
  const limit = Number(value);
  return Number.isFinite(limit) ? Math.min(now + 36 * 60 * 60 * 1000, Math.max(now, limit)) : now;
}

function learningStatus(cards, rows, dueBefore) {
  const available = new Set(cards.map(card => card.id));
  const progress = Object.create(null);
  const chapter = {total:cards.length, rated:0, due:0, again:0, lastAt:0, nextDueAt:null};
  for (const row of rows) {
    if (!available.has(row.card)) continue;
    progress[row.card] = {rating:row.rating, dueAt:row.due_at, updatedAt:row.updated_at};
    chapter.rated++;
    if (row.rating === 'again') chapter.again++;
    if (row.due_at <= dueBefore) chapter.due++;
    else if (chapter.nextDueAt === null || row.due_at < chapter.nextDueAt) chapter.nextDueAt = row.due_at;
    chapter.lastAt = Math.max(chapter.lastAt, row.updated_at);
  }
  return {progress, chapter};
}

function reviewSchedule(old, rating, now, dueBefore) {
  if (rating === 'again') return {stage:0, due:now};
  // Practicing early leaves the existing review date in place (a card due
  // later today is not early: it is listed as due today).
  if (old?.rating === 'remembered' && old.due_at > dueBefore) return {stage:old.stage, due:old.due_at};
  const stage = Math.min((old?.stage || 0) + 1, reviewIntervals.length);
  return {stage, due:now + reviewIntervals[stage - 1] * dayMs};
}

async function learningApi(request, env, path, owner) {
  const [, id, extra] = path.split('/');
  const method = request.method;
  needed(extra === undefined && (method === 'GET' || (method === 'PATCH' && id)), 'Không tìm thấy hoạt động học.', 404);
  await ensureCourseContentOrLog(env);
  const sql = (query, ...args) => env.DB.prepare(query).bind(...args);
  const chapterQuery = id ? sql('SELECT id,overview FROM chapters WHERE id=?', id) : sql('SELECT id FROM chapters');
  const progressQuery = id ? sql('SELECT * FROM learning_cards WHERE owner=? AND chapter=?', owner, id)
    : sql('SELECT * FROM learning_cards WHERE owner=?', owner);
  const sourceIds = id ? (Object.hasOwn(learningLessons,id) ? learningLessons[id].cards.map(card => card.questionId) : []) : learningSourceIds;
  const [chapterRows, sourceRows, progressRows] = (await env.DB.batch([
    chapterQuery, sql('SELECT id,chapter,kind FROM questions WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(sourceIds)), progressQuery
  ])).map(result => result.results);
  const sources = new Map(sourceRows.map(row => [row.id, row]));
  const now = Date.now(), dueQuery = new URL(request.url).searchParams.get('dueBefore');
  let dueBefore = dueLimit(dueQuery, now);
  if (!id) {
    const byChapter = new Map();
    for (const row of progressRows) {
      if (!byChapter.has(row.chapter)) byChapter.set(row.chapter, []);
      byChapter.get(row.chapter).push(row);
    }
    const chapters = Object.create(null);
    for (const chapter of chapterRows) {
      const lesson = availableLesson(chapter, sources);
      if (lesson.cards.length) chapters[chapter.id] = learningStatus(lesson.cards, byChapter.get(chapter.id) || [], dueBefore).chapter;
    }
    return json({chapters});
  }
  needed(chapterRows.length, 'Không tìm thấy chương.', 404);
  const lesson = availableLesson(chapterRows[0], sources);
  if (method === 'GET') return json({lesson, progress:learningStatus(lesson.cards, progressRows, dueBefore).progress});

  const data = await request.json().catch(() => null);
  needed(data && typeof data === 'object' && !Array.isArray(data), 'Lần tự đánh giá không hợp lệ.');
  needed(data.account === undefined || data.account === owner, 'Hãy mở lại bài học bằng đúng tài khoản.', 403);
  if (data.dueBefore !== undefined) dueBefore = dueLimit(data.dueBefore, now);
  needed(lesson.cards.some(card => card.id === data.cardId), 'Thẻ này không thuộc bài học.', 404);
  needed(['again','remembered'].includes(data.rating) && Number.isSafeInteger(data.previousUpdatedAt) && data.previousUpdatedAt >= 0,
    'Lần tự đánh giá không hợp lệ.');
  const old = progressRows.find(row => row.card === data.cardId);
  const conflict = 'Thẻ này vừa được cập nhật trên thiết bị khác. Hãy mở lại để xem tiến độ mới.';
  if ((old?.updated_at || 0) !== data.previousUpdatedAt) {
    // A repeated request whose reply was lost must not advance the interval twice.
    needed(old && old.previous_updated_at === data.previousUpdatedAt && old.rating === data.rating, conflict, 409);
    return json(learningStatus(lesson.cards, progressRows, dueBefore));
  }
  const stamp = Math.max(now, data.previousUpdatedAt + 1);
  const {stage, due} = reviewSchedule(old, data.rating, now, dueBefore);
  const write = old
    ? sql('UPDATE learning_cards SET rating=?,stage=?,due_at=?,updated_at=?,previous_updated_at=? WHERE owner=? AND chapter=? AND card=? AND updated_at=?',
      data.rating,stage,due,stamp,data.previousUpdatedAt,owner,id,data.cardId,data.previousUpdatedAt)
    : sql('INSERT INTO learning_cards (owner,chapter,card,rating,stage,due_at,updated_at,previous_updated_at) VALUES (?,?,?,?,?,?,?,0) ON CONFLICT(owner,chapter,card) DO NOTHING',
      owner,id,data.cardId,data.rating,stage,due,stamp);
  const [written, latest] = await env.DB.batch([write, progressQuery]);
  if (!written.meta?.changes) {
    const concurrent = latest.results.find(row => row.card === data.cardId);
    needed(concurrent?.rating === data.rating && concurrent.previous_updated_at === data.previousUpdatedAt, conflict, 409);
  }
  return json(learningStatus(lesson.cards, latest.results, Math.max(stamp, dueBefore)));
}
