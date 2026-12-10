import assert from 'node:assert/strict';

export async function checkAttemptSync(call, groupId, secondId) {
  const create=mode=>call('api/attempt','POST',{mode,minutes:20,count:2,chapter:'requirements-1',tier:'all',questionIds:[groupId,secondId]});
  const start=await create('exam'), path='api/attempt/'+start.id;
  const q=start.attempt.items.find(question=>question.id===groupId);
  const [[a1,a2],[b1],[c1]]=q.parts.map(part=>part.optionIds);
  const save=(changes,extra={},expected=200)=>call(path+'?compact=1','PATCH',{sync:1,changes,...extra},'u',expected);
  assert.ok(!q.correct && !q.parts[0].explanation);
  await save([{question:q.id,base:[],option:[a1]}],{position:q.id,basePosition:start.attempt.items[0].id});
  const resumed=await call(path);
  assert.equal(resumed.config.currentQuestion,q.id);
  assert.deepEqual(resumed.answers[q.id],[a1]);
  assert.equal((await call('api/state?compact=1')).history.find(item=>item.id===start.id).currentNumber,start.attempt.items.findIndex(item=>item.id===q.id)+1);
  // A second device had an empty copy: changing another part merges safely.
  const merged=await save([{question:q.id,base:[],option:[b1]}]);
  assert.deepEqual(merged.accepted[q.id],[a1,b1]);
  const collision=await save([{question:q.id,base:[],option:[a2,c1]}],{},409);
  assert.deepEqual(collision.conflicts[0],{question:q.id,remote:[a1,b1],local:[a2,b1,c1]});
  assert.deepEqual((await call(path)).answers[q.id],[a1,b1]);
  const change={question:q.id,base:[a1,b1],option:collision.conflicts[0].local};
  await save([change]);
  assert.deepEqual((await save([change])).accepted[q.id],[a2,b1,c1]); // response lost, replay
  await save([],{position:secondId,basePosition:q.id});
  const second=await call(path);
  assert.equal(second.config.currentQuestion,secondId);
  assert.ok(!second.items.some(item=>item.correct || item.explanation));
  await call(path,'GET',undefined,'other',404);
  const finished=await call(path,'POST',{});
  assert.deepEqual(await call(path,'POST',{}),finished);
  assert.deepEqual(await save([{question:q.id,base:[],option:[a1]}]),finished);
  const practice=await create('practice'), practicePath='api/attempt/'+practice.id;
  const group=practice.attempt.items.find(item=>item.id===groupId), selected=group.parts.map(p=>p.optionIds[0]);
  const locked=await call(practicePath,'PATCH',{sync:1,changes:[{question:groupId,base:[],option:selected,checked:true}]});
  assert.ok(locked.items.find(item=>item.id===groupId).correct);
  const late=await call(practicePath,'PATCH',{sync:1,changes:[{question:groupId,base:[],option:[a2]}]});
  assert.deepEqual(late.answers[groupId],selected);
  console.log('PASS: paired device resume, independent grouped edits, explicit collision, idempotent replay/submit, locked practice and exam feedback privacy.');
}
