// Run from the repository root with Node 24. Optionally pass a previous
// built worker to measure it on the same dataset and SQLite setup.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gzipSync} from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';

const worker=(await import(pathToFileURL(resolve(process.argv[2] || 'dist/server/index.js')).href)).default;
// Keep the question sample, answer order and wrong-answer pattern the same.
let randomSeed=1301;
Math.random=()=>((randomSeed=(Math.imul(1664525,randomSeed)+1013904223)>>>0)/4294967296);
const db=new DatabaseSync(':memory:');
for(const {tag} of JSON.parse(readFileSync('drizzle/meta/_journal.json','utf8')).entries)
  db.exec(readFileSync('drizzle/'+tag+'.sql','utf8'));
let trips=0;
// R2 is not measured; the stub keeps an upload or a file read from failing.
const files=new Map();
const BUCKET={put:async(key,value)=>{files.set(key,value);},get:async key=>files.has(key)?{body:files.get(key)}:null,delete:async key=>{files.delete(key);}};
const env={QUIZ_OWNER_EMAIL:'owner@example.test',BUCKET,DB:{
  prepare(query){return {bind(...args){
    const statement=db.prepare(query);
    const execute=()=>/^\s*SELECT/i.test(query)?{results:statement.all(...args)}:{meta:statement.run(...args)};
    return {execute,all:async()=>{trips++;return execute();},first:async()=>{trips++;return statement.get(...args);},run:async()=>{trips++;return execute();}};
  }};},
  async batch(statements){trips++;db.exec('BEGIN');try{const result=statements.map(s=>s.execute());db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}}
}};
async function call(path,method='GET',body){
  const request=new Request('https://example.test/'+path,{method,headers:{Origin:'https://example.test','oai-authenticated-user-id':'benchmark','oai-authenticated-user-email':'owner@example.test'},body:body?JSON.stringify(body):undefined});
  const response=await worker.fetch(request,env);
  const txt=await response.text();
  assert.equal(response.status,200,txt.slice(0,200));
  return txt;
}
const statePath='api/state?compact=1';
async function measure(label,path){
  const durations=[];
  await call(path);
  let bytes,gzipBytes;
  const before=trips;
  for(let i=0;i<15;i++){
    const started=performance.now(), response=await call(path);
    durations.push(performance.now()-started);
    bytes=Buffer.byteLength(response);if(i===14)gzipBytes=gzipSync(response).length;
  }
  durations.sort((a,b)=>a-b);
  console.log(JSON.stringify({label,medianMs:+durations[7].toFixed(2),p90Ms:+durations[13].toFixed(2),bytes,gzipBytes,d1Trips:(trips-before)/15}));
}
const catalog=JSON.parse(await call(statePath));
console.log('Catalog questions:',catalog.questions.length);
await measure('empty-history state',statePath);
const started=JSON.parse(await call('api/attempt','POST',{chapter:'lan-3',mode:'practice',tier:'main',count:25})).attempt;
const change=started.items.map((q,i)=>({question:q.id,option:i%4===0?q.options.find(o=>o.id!==q.correct).id:q.correct}));
await call('api/attempt/'+started.id,'PATCH',{changes:change});
await call('api/attempt/'+started.id,'POST',{});
const duplicate=db.prepare(`INSERT INTO attempts (id,owner,chapter,created,deadline,config,items,answers,flags,finished,result)
  SELECT ?,owner,chapter,created+?,deadline,config,items,answers,flags,finished+?,result FROM attempts WHERE id=?`);
db.exec('BEGIN');
for(let i=1;i<250;i++) duplicate.run('benchmark-'+i,i,i,started.id);
db.exec('COMMIT');
await measure('250 finished attempts x 25 answers',statePath);
await measure('250 attempts, practice mistakes','api/mistakes?chapter=lan-3');
// Simulate historical rows that predate the optimization.
db.exec("UPDATE attempts SET config=json_remove(config,'$.studyOutcomes')");
await measure('250 legacy snapshots',statePath);
