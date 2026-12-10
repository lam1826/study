import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadAddedQuestions } from './added-questions.mjs';
await mkdir('dist/server', {recursive:true});
await mkdir('dist/.openai', {recursive:true});
// Source text with LF line endings: a Windows (CRLF) and a Linux checkout of
// the same commit build the same bytes, so the hashed file names below only
// change when the code does (learners keep their cached CSS/JS).
const source = path => readFile(path,'utf8').then(text => text.replace(/\r\n/g,'\n'));
const sources = paths => Promise.all(paths.map(source));
const [html, baseCss, learnCss, worker] = await sources(['web/index.html','web/style.css','web/learn.css','worker/index.mjs']);
const css=baseCss+'\n'+learnCss;
// Shared pure helpers first, then the app and the study views (one classic script).
const js=(await sources(['web/answer-key.js','web/attempt-sync.js','web/app.js','web/essay-sync.js','web/editorial.js','web/study.js','web/learn.js'])).join('\n');
const studyWorker=(await sources(['worker/grouped.mjs','worker/portable-backup.mjs','worker/attempt-sync.mjs','worker/bank-import.mjs','worker/study.mjs','worker/admin-list.mjs','worker/learning.mjs'])).join('\n');
const digest = content => createHash('sha256').update(content).digest('hex').slice(0, 12);
const cssPath = '/style.' + digest(css) + '.css';
const jsPath = '/app.' + digest(js) + '.js';
const adminJs=(await sources(['web/portable-backup.js','web/admin-review.js','web/admin.js'])).join('\n');
const adminPath='/admin.'+digest(adminJs)+'.js';
// The page links content-hashed CSS/JS (cached as immutable) and the worker
// streams everything before BOOT_STATE at once, so the browser fetches or
// reuses them while the learner's data is still being read from D1.
const page = html.replace('<link rel="stylesheet" href="/style.css">', '<link rel="stylesheet" href="'+cssPath+'">')
  .replace('<script src="/app.js" defer></script>', '<script src="'+jsPath+'" data-admin-src="'+adminPath+'" defer></script>')
  .replace('</body>', '<!--BOOT_STATE--></body>');
if (!page.includes(cssPath) || !page.includes(jsPath) || page.split('<!--BOOT_STATE-->').length !== 2) throw new Error('web/index.html must link /style.css and /app.js once.');
// Only the hashed names: the page (never cached) always links those.
const assets = {'/':page, [cssPath]:css, [jsPath]:js, [adminPath]:adminJs};
const content = JSON.parse(await readFile('content/course.json','utf8'));
const learningLessons=JSON.parse(await readFile('content/learning-lessons.json','utf8'));
const chapterOverviews=JSON.parse(await readFile('content/chapter-overviews.json','utf8'));
const essayGuides=JSON.parse(await readFile('content/essay-guides.json','utf8'));
const explanations = JSON.parse(await readFile('content/explanations.json','utf8'));
// Questions added after the first import (missing main questions and advanced
// "extra" questions), imported once under their own revision.
const added = await loadAddedQuestions();
// Source files listed in content/added/index.json must be committed in
// content/source-documents with the listed SHA-256. The worker carries only
// their fingerprint (size, hash, type), not the bytes: the owner uploads each
// file once in Quản trị → Tài liệu, and the site stores it only if it matches.
const sourceTypes = {docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pdf:'application/pdf'};
for (const doc of added.documents) {
  const bytes = await readFile('content/source-documents/' + doc.filename);
  if (createHash('sha256').update(bytes).digest('hex') !== doc.sha256) throw Error('Unexpected source document: '+doc.filename);
  const mime = sourceTypes[doc.filename.split('.').pop().toLowerCase()];
  if (!mime) throw Error('Source documents must be .docx or .pdf: '+doc.filename);
  Object.assign(doc, {size:bytes.length, mime});
}
const retired = JSON.parse(await readFile('content/requirements-v1-retired.json','utf8'));
const addedQuestions = {...added, retired, questions:added.questions.map(({from, ...question}) => question)};
const importer = (await source('worker/content.mjs')).replaceAll('export async function','async function').replaceAll('export function','function');
await writeFile('dist/server/index.js', 'const assets = ' + JSON.stringify(assets) + ';\nconst courseContent = '+JSON.stringify(content)+';\nconst courseExplanations = '+JSON.stringify(explanations)+';\nconst essayGuides = '+JSON.stringify(essayGuides)+';\nconst chapterOverviews = '+JSON.stringify(chapterOverviews)+';\nconst addedQuestions = '+JSON.stringify(addedQuestions)+';\nconst learningLessons = '+JSON.stringify(learningLessons)+';\n'+importer+'\n'+studyWorker+'\n'+worker);
await copyFile('.openai/hosting.json','dist/.openai/hosting.json');
