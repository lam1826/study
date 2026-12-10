// The full bank endpoint remains available for explicit exports. The table
// only needs identifiers, titles and question types for the visible page.
async function readBankView(request,db,path) {
  if (path.startsWith('bank/item/')) {
    const id=path.slice('bank/item/'.length);
    const version=new URL(request.url).searchParams.get('edit')==='1' ? ",COALESCE((SELECT id FROM question_edits WHERE question=q.id ORDER BY rowid DESC LIMIT 1),'') AS editVersion" : '';
    const q=await db.prepare('SELECT q.*'+version+' FROM questions q WHERE q.id=?').bind(id).first();
    needed(q && !retiredParts.has(id),'Không tìm thấy câu hỏi.',404);
    return json({...showChoices(q),correct:decodedCorrect(q.correct),sources:parse(q.sources),key_points:parse(q.key_points)});
  }
  needed(path==='bank/page','Không tìm thấy chức năng.',404);
  const query=new URL(request.url).searchParams;
  const tier=query.get('tier') || 'main', chapter=query.get('chapter'), kind=query.get('kind');
  const page=Number(query.get('page') || 0), pageSize=20;
  needed(Number.isSafeInteger(page) && page>=0 && page<=100000 && ['main','extra','all'].includes(tier) && (!kind || ['quiz','essay','truth','matching'].includes(kind)),'Bộ lọc không hợp lệ.');
  const term=norm((query.get('q')||'').trim());
  // tier=all lists both tiers ("Tất cả" in the bank filter).
  const args=[...(tier==='all' ? [] : [tier]),JSON.stringify([...retiredParts.keys()])];
  const where=[...(tier==='all' ? [] : ['tier=?']),'id NOT IN (SELECT value FROM json_each(?))'];
  if (chapter) {where.push('chapter=?');args.push(chapter);}
  // Group types are explicit. Older binary records use two ordinary options.
  const format=`CASE WHEN json_extract(options,'$.format')='trueFalseGroup' THEN 'truth'
    WHEN json_extract(options,'$.format')='matching' THEN 'matching'
    WHEN json_array_length(options)=2 AND
       ((json_extract(options,'$[0].text')='Đúng' AND json_extract(options,'$[1].text')='Sai') OR
        (json_extract(options,'$[0].text')='Sai' AND json_extract(options,'$[1].text')='Đúng')) THEN 'truth'
    ELSE kind END`;
  if (kind) {where.push('('+format+')=?');args.push(kind);}
  const cols='id,chapter,tier,prompt,'+format+' AS format';
  const filter=where.join(' AND ');
  if (term) {
    // SQLite's built-in lower() handles ASCII only. Use the stored normalized
    // stem and Vietnamese normalization on the few groups' part texts.
    const rows=await list(db.prepare(`SELECT ${cols}, CASE WHEN json_type(options)='object'
      THEN (SELECT json_group_array(json_extract(value,'$.text')) FROM json_each(options,'$.parts')) END AS partTexts
      FROM questions WHERE ${filter} AND (instr(normalized,?)>0 OR json_type(options)='object') ORDER BY rowid`).bind(...args,term));
    const hits=rows.filter(q=>norm(q.prompt).includes(term) || (q.partTexts && parse(q.partTexts).some(t=>norm(t).includes(term))));
    return json({items:hits.slice(page*pageSize,(page+1)*pageSize).map(({partTexts,...q})=>q),total:hits.length});
  }
  const [result,count]=await db.batch([
    db.prepare(`SELECT ${cols} FROM questions WHERE ${filter} ORDER BY rowid LIMIT ? OFFSET ?`).bind(...args,pageSize,page*pageSize),
    db.prepare('SELECT count(*) AS total FROM questions WHERE '+filter).bind(...args)
  ]);
  return json({items:result.results,total:count.results[0].total});
}
