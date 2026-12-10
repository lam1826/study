// Source files of content/added are not in the worker bundle any more: the
// bundle keeps their size and SHA-256, and the owner uploads each file once
// (Quản trị → Tài liệu) or a service uses the import token. Called from
// tests/quiz.mjs with its D1/R2 shims.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';

export async function checkSourceFiles({call, worker, env, files, trips, added, course}) {
  const bundle = readFileSync('dist/server/index.js', 'utf8');
  assert.ok(!bundle.includes('"base64"'), 'the bundle carries no file bytes');
  assert.ok(statSync('dist/server/index.js').size < 3 * 1024 * 1024, 'worker bundle stays under 3 MiB');
  assert.ok(added.documents.length >= 1);

  const before = (await call('api/state?compact=1')).documents;
  assert.ok(added.documents.every(doc => !before.some(row => row.id === doc.id)), 'nothing is listed before its file arrives');

  await call('api/source-documents', 'GET', undefined, 'other', 403);
  const counted = trips();
  const {pending} = await call('api/source-documents');
  assert.equal(trips() - counted, 1, 'the pending list costs one D1 round trip');
  for (const doc of added.documents) {
    const row = pending.find(item => item.id === doc.id);
    const bytes = readFileSync('content/source-documents/' + doc.filename);
    assert.ok(row, 'pending: ' + doc.filename);
    assert.equal(row.size, bytes.length);
    assert.equal(row.sha256, doc.sha256);
    assert.ok(row.chapterTitle);
  }
  // Course files not registered yet are listed too (same check, same upload).
  assert.equal(pending.length, added.documents.length + course.documents.length);

  const upload = (doc, bytes, identity = 'u', expected = 200, name = doc.filename) => {
    const form = new FormData();
    form.append('file', new File([bytes], name));
    return call('api/source-documents/' + encodeURIComponent(doc.id), 'POST', form, identity, expected);
  };
  const [first, second] = added.documents;
  const firstBytes = readFileSync('content/source-documents/' + first.filename);
  await upload(first, firstBytes, 'other', 403);
  await upload({id:'not-listed'}, firstBytes, 'u', 404);
  // Same size, different content; and a different file altogether.
  const tampered = Buffer.from(firstBytes); tampered[tampered.length - 1] ^= 1;
  assert.match((await upload(first, tampered, 'u', 400)).error, /không khớp/);
  if (second) assert.match((await upload(first, readFileSync('content/source-documents/' + second.filename), 'u', 400)).error, /Kích thước|không khớp/);
  assert.ok(!files.has('sources/' + first.sha256), 'a refused file is never stored');

  // The right file under another name is accepted and stored under the
  // same R2 key the earlier bundled import used.
  const saved = await upload(first, firstBytes, 'u', 200, 'tải-về (1).docx');
  assert.equal(saved.id, first.id);
  assert.deepEqual(Buffer.from(files.get('sources/' + first.sha256)), firstBytes);
  assert.equal((await upload(first, firstBytes)).alreadyImported, true);

  // The import token accepts the content/added files too.
  if (second) {
    const secondBytes = readFileSync('content/source-documents/' + second.filename);
    const tokenEnv = {...env, CONTENT_IMPORT_TOKEN:'test-token', CONTENT_IMPORT_EXPIRES_AT:String(Date.now() + 60000)};
    const put = (token, bytes) => worker.fetch(new Request('https://example.test/api/content-import?id=' + encodeURIComponent(second.id), {method:'PUT', headers:{Authorization:'Bearer ' + token, 'Content-Length':String(bytes.length)}, body:bytes}), tokenEnv);
    assert.equal((await put('wrong-token', secondBytes)).status, 403);
    const response = await put('test-token', secondBytes);
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal((await response.json()).id, second.id);
    assert.deepEqual(Buffer.from(files.get('sources/' + second.sha256)), secondBytes);
  }

  for (const doc of added.documents.slice(2)) await upload(doc, readFileSync('content/source-documents/' + doc.filename));
  const after = await call('api/state?compact=1');
  for (const doc of added.documents) assert.ok(after.documents.some(row => row.id === doc.id && row.chapter === doc.chapter && row.mime), 'listed after upload: ' + doc.filename);
  const left = (await call('api/source-documents')).pending;
  assert.ok(added.documents.every(doc => !left.some(row => row.id === doc.id)));
  return after;
}
