import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadAddedQuestions } from './added-questions.mjs';
import { learnerFiles, adminFiles, styleFiles, workerFiles, workerConstants, readSource, workerSource, bundleText } from './bundle-files.mjs';
await mkdir('dist/server', {recursive:true});
await mkdir('dist/.openai', {recursive:true});
// File lists and LF line endings: scripts/bundle-files.mjs.
const html = await readSource('web/index.html');
const css = await bundleText(styleFiles);
const js = await bundleText(learnerFiles);
const digest = content => createHash('sha256').update(content).digest('hex').slice(0, 12);
const cssPath = '/style.' + digest(css) + '.css';
const jsPath = '/app.' + digest(js) + '.js';
const adminJs = await bundleText(adminFiles);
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
// The worker module: one `const <name> = <JSON>;` line per constant, then the
// worker files (tests/added.mjs swaps the addedQuestions line).
const constants = {assets, courseContent:content, courseExplanations:explanations, essayGuides, chapterOverviews, addedQuestions, learningLessons};
if (Object.keys(constants).sort().join() !== [...workerConstants].sort().join()) throw Error('scripts/bundle-files.mjs: workerConstants must list the build constants.');
const header = workerConstants.map(name => 'const ' + name + ' = ' + JSON.stringify(constants[name]) + ';\n').join('');
await writeFile('dist/server/index.js', header + await bundleText(workerFiles, workerSource));
await copyFile('.openai/hosting.json','dist/.openai/hosting.json');
