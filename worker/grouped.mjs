// Keep v23 attempt snapshots readable while presenting only complete questions
// in the active bank. Stable parent IDs also let old mistakes be practised again.
const retiredParts = new Map((addedQuestions.retired || []).map(part => [part.id,part]));
const sourcePositions = new Map(addedQuestions.questions.filter(q=>q.chapter.startsWith('requirements-')).map((q,i)=>[q.id,i]));
const groupSizes = new Map(addedQuestions.questions.filter(q=>q.parts).map(q=>[q.id,q.parts.length]));
const canonicalId = id => retiredParts.get(id)?.groupId || id;
const visibleQuestions = rows => rows.filter(q=>!retiredParts.has(q.id));

function showChoices(row, randomize=false) {
  const stored=JSON.parse(row.options);
  if (Array.isArray(stored)) return {...row,options:randomize ? attemptOptions(stored) : stored};
  return {...row,format:stored.format,parts:stored.parts,options:stored.options};
}

// A finished attempt needs only its question IDs and outcomes to reconstruct
// progress. Older, untouched attempts use their original answer snapshots.
function studyOutcomes(items, answers) {
  const outcomes=[];
  for (const question of items) {
    const selected=selectedIds(answers[question.id]);
    if (!selected.length) continue;
    const outcome=[question.id,matchesAnswer(selected,question.correct)];
    if (groupSizes.has(question.id)) outcome.push(selectedIds(question.correct).map(key=>selected.includes(key)));
    outcomes.push(outcome);
  }
  return outcomes;
}
const savedOutcomesSQL="json_extract(config,'$.studyOutcomes')";
const snapshotKeysSQL="(SELECT json_group_array(json_object('id',json_extract(value,'$.id'),'correct',json_extract(value,'$.correct'))) FROM json_each(attempts.items))";
function progressColumns(compact) {
  const needsSnapshot=compact ? ' AND '+savedOutcomesSQL+' IS NULL' : '';
  return `CASE WHEN finished IS NOT NULL THEN ${savedOutcomesSQL} END AS outcomes,
    CASE WHEN finished IS NOT NULL${needsSnapshot} THEN ${snapshotKeysSQL} END AS items,
    CASE WHEN finished IS NOT NULL${needsSnapshot} THEN answers END AS answers`;
}
function studyProgress(attempts) {
  const learned=new Set(), unresolved=new Set(), mistakes={}, legacyStates=new Map();
  for (const entry of attempts) {
    const outcomes=entry.outcomes ? JSON.parse(entry.outcomes) : studyOutcomes(JSON.parse(entry.items || '[]'),JSON.parse(entry.answers || '{}'));
    for (const [questionId,right,perPart] of outcomes) {
      const legacy=retiredParts.get(questionId), id=canonicalId(questionId);
      if (!right) mistakes[id]=(mistakes[id]||0)+1;
      if (legacy) {
        const parts=legacyStates.get(id) || new Map();
        parts.set(legacy.partIndex,right);
        legacyStates.set(id,parts);
        if ([...parts.values()].includes(false)) unresolved.add(id);
        else {
          unresolved.delete(id);
          if (parts.size===groupSizes.get(id)) learned.add(id);
        }
      } else {
        if (perPart) {
          // A later attempt (even on a v23 tab) supersedes the matching part.
          legacyStates.set(id,new Map(perPart.map((isRight,i)=>[i,isRight])));
        }
        if (right) {learned.add(id); unresolved.delete(id);}
        else unresolved.add(id);
      }
    }
  }
  return {learned:[...learned],unresolved:[...unresolved],mistakes};
}

// Validate the public bank representation so a JSON export can be imported
// and edited without losing group boundaries or cross-linking two answers.
// Over-long texts are refused with their limit (never cut).
function bankGroup(q, label='') {
  needed(['trueFalseGroup','matching'].includes(q.format) && q.kind==='quiz' && Array.isArray(q.parts) && q.parts.length>=2 && q.parts.length<=30 && Array.isArray(q.options) && Array.isArray(q.correct),'Cấu trúc câu nhóm không hợp lệ.');
  const options=q.options.map((o,k)=>({id:textWithin(o?.id,100,label+'mã phương án '+(k+1)),text:textWithin(o?.text,3000,label+'phương án '+(k+1))}));
  const ids=new Set(options.map(o=>o.id)), keys=new Set(q.correct);
  needed(options.every(o=>o.id && o.text) && ids.size===options.length && keys.size===q.parts.length && keys.size===q.correct.length,'Phương án hoặc đáp án nhóm không hợp lệ.');
  const parts=q.parts.map((part,k)=>{
    const text=textWithin(part?.text,16000,label+'ý '+(k+1));
    needed(Array.isArray(part?.optionIds) && part.optionIds.length>=2 && part.optionIds.length<=6 && text && part.optionIds.every(id=>ids.has(id)) && part.optionIds.filter(id=>keys.has(id)).length===1,'Mỗi ý cần nội dung và một đáp án đúng.');
    const labels=part.optionIds.map(id=>options.find(o=>o.id===id).text);
    needed(new Set(labels).size===labels.length && (q.format!=='trueFalseGroup' || (labels.length===2 && labels[0]==='Đúng' && labels[1]==='Sai')),'Kiểm tra các lựa chọn của từng ý.');
    return {text,optionIds:part.optionIds,explanation:longText(part.explanation || '')};
  });
  const all=parts.flatMap(part=>part.optionIds);
  needed(all.length===ids.size && new Set(all).size===ids.size,'Mỗi phương án phải thuộc đúng một ý.');
  return {format:q.format,parts,options};
}
