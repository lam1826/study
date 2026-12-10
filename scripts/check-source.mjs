// `npm run check`: static checks of the sources (no build needed).
// 1. Every file parses on its own.
// 2. Each bundle, joined as scripts/build.mjs joins it, compiles as one script.
// 3. No top-level name is declared in two files of one scope. The learner and
//    admin scripts share the page's global scope: a second `function x`
//    silently replaces the first, a second `let/const x` stops the whole
//    script. In the worker module a repeated name stops the worker.
// 4. No learner/admin top-level name reuses a window property or a JavaScript
//    global: `function history()` replaces window.history, `let top` stops
//    the script.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { learnerFiles, adminFiles, workerFiles, workerConstants, readSource, workerSource } from './bundle-files.mjs';

let checked = 0;
for(const directory of ['worker','web','scripts']){
  for(const name of readdirSync(directory).sort()){
    if(/\.(mjs|js)$/.test(name)){execFileSync(process.execPath,['--check',directory+'/'+name],{stdio:'inherit'});checked++;}
  }
}

// Properties of `window` in current browsers that a top-level name could
// reuse by accident. Every on<event> handler and the JavaScript globals
// (read from a fresh context below) count as well.
const windowNames = new Set(`window self document name location history navigation customElements locationbar
  menubar personalbar scrollbars statusbar toolbar status close closed stop focus blur frames length top opener
  parent frameElement open navigator clientInformation external event alert confirm prompt print postMessage
  captureEvents releaseEvents origin isSecureContext crossOriginIsolated originAgentCluster reportError atob btoa
  setTimeout clearTimeout setInterval clearInterval queueMicrotask createImageBitmap structuredClone fetch caches
  crypto indexedDB performance scheduler trustedTypes requestAnimationFrame cancelAnimationFrame requestIdleCallback
  cancelIdleCallback sessionStorage localStorage cookieStore speechSynthesis matchMedia screen visualViewport moveTo
  moveBy resizeTo resizeBy innerWidth innerHeight scrollX pageXOffset scrollY pageYOffset scroll scrollTo scrollBy
  screenX screenLeft screenY screenTop outerWidth outerHeight devicePixelRatio getComputedStyle getSelection find
  orientation styleMedia defaultStatus chrome
  Event EventTarget CustomEvent Node Element HTMLElement Document DocumentFragment Text Comment Attr Window Image
  Audio Option Range Selection File FileList FileReader Blob FormData URL URLSearchParams Request Response Headers
  AbortController AbortSignal Location History Navigator Screen Storage Notification Worker WebSocket
  MutationObserver IntersectionObserver ResizeObserver TextEncoder TextDecoder DOMParser XMLHttpRequest
  BroadcastChannel MessageChannel CSS Animation Crypto Performance`.split(/\s+/));
const handlerName = /^on[a-z]+$/;
// Known clashes whose fix is in another change. TODO(round 5, owner C):
// web/app.js renames `function history()`, which replaces window.history;
// delete this entry once that rename is merged.
const allowedClashes = new Set(['history']);

const problems = [];
const jsGlobals = new Set(vm.runInContext('Object.getOwnPropertyNames(globalThis)', vm.createContext()));
// The worker files as a classic script for vm.Script (module code is strict,
// see compile below); `export default <value>` becomes an expression.
const workerScript = text => workerSource(text).replace(/^export default /gm, 'void ').replace(/^export (?=(?:async\s+)?function|const|let|var|class)/gm, '');

// Top-level names one file declares, without running its code: `throw 0;`
// stops before the first statement, but the script's global declarations
// exist by then: var/function as properties of the global object, let/const/
// class as bindings that throw when read (not initialized yet).
function topLevelNames(file, text) {
  const context = vm.createContext();
  const global = vm.runInContext('globalThis', context);
  const before = new Map(Object.getOwnPropertyNames(global).map(name => [name, global[name]]));
  const uninitialized = vm.runInContext('(function(){var read=eval,Missing=ReferenceError;return function(name){try{read("typeof "+name);return false}catch(error){return error instanceof Missing}}})()', context);
  try { new vm.Script('throw 0;' + text, {filename:file}).runInContext(context); }
  catch (error) { if (error !== 0) { problems.push(file + ': ' + error.message); return new Map(); } }
  const names = new Map();
  for (const name of Object.getOwnPropertyNames(global)) if (!before.has(name) || !Object.is(global[name], before.get(name))) names.set(name, 'function/var');
  // Every declared name appears in the text; reading the others is harmless.
  for (const name of new Set(text.match(/[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/gu))) if (!names.has(name) && uninitialized(name)) names.set(name, 'let/const/class');
  return names;
}
// The probe sees each kind of top-level declaration and nothing nested.
assert.deepEqual([...topLevelNames('self-test', 'var a; let b; const c = 1; class D {} function e() { var nested; let inner; } async function f() {}').keys()].sort(), ['D', 'a', 'b', 'c', 'e', 'f']);

// name -> ['file (kind)', ...] for files sharing one scope.
async function scope(label, files, transform, preset = []) {
  const owners = new Map(preset.map(([name, where]) => [name, [where]]));
  for (const file of files) for (const [name, kind] of topLevelNames(file, transform(await readSource(file))))
    owners.set(name, [...(owners.get(name) || []), file + ' (' + kind + ')']);
  for (const [name, where] of owners) if (where.length > 1) problems.push(label + ': "' + name + '" is declared at the top level of several files: ' + where.join(', ') + '. Rename one of them.');
  return owners;
}
const page = await scope('learner + admin page', [...learnerFiles, ...adminFiles], text => text);
const worker = await scope('worker module', workerFiles, workerScript, workerConstants.map(name => [name, 'scripts/build.mjs (content constant)']));

const allowedSeen = new Set();
for (const [name, where] of page) {
  const reused = windowNames.has(name) || handlerName.test(name) ? 'window.' + name : jsGlobals.has(name) ? 'the JavaScript global ' + name : '';
  if (!reused) continue;
  if (allowedClashes.has(name)) { allowedSeen.add(name); continue; }
  problems.push('learner + admin page: top-level "' + name + '" in ' + where.join(', ') + ' reuses ' + reused + '. Rename it (or keep it inside a function).');
}
for (const name of allowedClashes) if (!allowedSeen.has(name)) console.log('check-source: "' + name + '" no longer clashes with a window property; remove it from allowedClashes.');

// Each bundle as one script; an error is reported at its file and line.
async function compile(label, files, transform, prefix = '') {
  const texts = await Promise.all(files.map(file => readSource(file).then(transform)));
  try { new vm.Script(prefix + texts.join('\n'), {filename:label}); }
  catch (error) {
    let line = Number(String(error.stack).match(/^[^\n]*:(\d+)\n/)?.[1]) || 0, where = label;
    for (const [index, text] of texts.entries()) {
      if (line < 1) break;
      const lines = text.split('\n').length;
      if (line <= lines) { where = files[index] + ':' + line; break; }
      line -= lines;
    }
    problems.push(label + ' does not compile as one script (' + where + '): ' + error.message);
  }
}
await compile('learner script', learnerFiles, text => text);
await compile('admin script', adminFiles, text => text);
await compile('worker module', workerFiles, workerScript, "'use strict';");

if (problems.length) {
  for (const problem of problems) console.error('check-source: ' + problem);
  process.exit(1);
}
console.log('PASS: ' + checked + ' source files parse; the learner, admin and worker bundles compile; ' + page.size + ' page and ' + worker.size + ' worker top-level names, none declared in two files, none reusing a window property' + (allowedSeen.size ? ' (allowed until renamed: ' + [...allowedSeen].join(', ') + ')' : '') + '.');
