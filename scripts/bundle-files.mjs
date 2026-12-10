// The files each bundle is made of, in order. scripts/build.mjs joins them and
// scripts/check-source.mjs compiles the same joined text, so a new file is
// added here and nowhere else.
import { readFile } from 'node:fs/promises';

// One classic script: shared pure helpers first, then the app and the study
// views. All files share the page's global scope.
export const learnerFiles = ['web/answer-key.js', 'web/attempt-sync.js', 'web/app.js', 'web/essay-sync.js', 'web/editorial.js', 'web/study.js', 'web/learn.js'];
// Owner-only script, loaded on demand into the same page: same global scope
// as the learner script.
export const adminFiles = ['web/portable-backup.js', 'web/admin-review.js', 'web/admin.js'];
export const styleFiles = ['web/style.css', 'web/learn.css'];
// One ES module (dist/server/index.js): the content importer, the API modules,
// then the entry point with `export default`.
export const workerFiles = ['worker/content.mjs', 'worker/grouped.mjs', 'worker/portable-backup.mjs', 'worker/attempt-sync.mjs', 'worker/bank-import.mjs', 'worker/study.mjs', 'worker/admin-list.mjs', 'worker/learning.mjs', 'worker/index.mjs'];
// Constants the build writes above the worker files (content and assets).
export const workerConstants = ['assets', 'courseContent', 'courseExplanations', 'essayGuides', 'chapterOverviews', 'addedQuestions', 'learningLessons'];

// LF line endings: a Windows (CRLF) and a Linux checkout of the same commit
// build the same bytes, so the hashed file names only change when the code
// does (learners keep their cached CSS/JS).
export const readSource = path => readFile(path, 'utf8').then(text => text.replace(/\r\n/g, '\n'));
// The worker files end up in one module: their named function exports become
// plain declarations (only the entry's `export default` stays).
export const workerSource = text => text.replaceAll('export async function', 'async function').replaceAll('export function', 'function');
// The bundle text exactly as it is served (worker: without the constants).
export async function bundleText(files, transform = text => text) {
  return (await Promise.all(files.map(readSource))).map(transform).join('\n');
}
