const backupTables = ['profiles','subjects','chapters','documents','questions','attempts','essays','content_imports','editorial_flags','question_edits','learning_cards'];
const legacyBackupTables = backupTables.slice(0,8);
const digestHex = /^[a-f0-9]{64}$/;
// Learner progress only moves forward: a restore re-creates missing rows and
// completes an attempt that is still open here, but never replaces newer
// work (essays and learning cards compare updated_at). Profiles keep the
// current name and a closed editorial note is not reopened. Content tables
// take the backup's version.
const restoreGuards = {
  profiles:'',
  attempts:'attempts.finished IS NULL AND excluded.finished IS NOT NULL',
  essays:'excluded.updated_at>essays.updated_at',
  learning_cards:'excluded.updated_at>learning_cards.updated_at',
  editorial_flags:'editorial_flags.closed IS NULL AND excluded.closed IS NOT NULL'
};
const backupRows = (data,table) => data[table] ?? [];
const sha256Hex = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
const r2Exists = async (env,key) => !!(env.BUCKET.head ? await env.BUCKET.head(key) : await env.BUCKET.get(key));
// Keys written after a SHA-256 check name their digest; other files are read.
async function storedSha256(env,key){
  const named=/^(?:sources\/(?:[^/]+\/)?|portable\/sha256\/|restored\/sha256\/)([a-f0-9]{64})$/.exec(key);
  if(named)return named[1];
  const object=await env.BUCKET.get(key);
  return object ? sha256Hex(await new Response(object.body).arrayBuffer()) : null;
}
const validBackupTables = data => !!data && typeof data==='object' && Object.values(data).every(rows => Array.isArray(rows) && rows.every(row => row && typeof row==='object' && !Array.isArray(row)));

// A row whose natural key (subject title, chapter title in its subject,
// prompt in its chapter) now belongs to another row, or whose parent row is
// missing, is skipped and reported instead of failing the whole restore.
// Rows are checked in the order the batch applies them.
function restorePlan(data,current){
  const skipped=[], kept={...data}, present={};
  const skip=(table,id,reason)=>{skipped.push({table,id,reason});return false;};
  const unique=(table,naturalKey,parentOk)=>{
    const rows=current[table] || [];
    const holder=new Map(rows.map(row=>[naturalKey(row),row.id])), keyOf=new Map(rows.map(row=>[row.id,naturalKey(row)]));
    present[table]=new Set(rows.map(row=>row.id));
    kept[table]=backupRows(data,table).filter(row=>{
      if(parentOk && !parentOk(row))return skip(table,row.id,'parent');
      const key=naturalKey(row), other=holder.get(key);
      if(other!==undefined && other!==row.id)return skip(table,row.id,'duplicate');
      if(holder.get(keyOf.get(row.id))===row.id)holder.delete(keyOf.get(row.id));
      holder.set(key,row.id);keyOf.set(row.id,key);present[table].add(row.id);
      return true;
    });
  };
  unique('subjects',row=>row.title);
  unique('chapters',row=>JSON.stringify([row.subject,row.title]),row=>present.subjects.has(row.subject));
  // Document storage keys are assigned when the files are copied.
  unique('documents',row=>row.id,row=>present.chapters.has(row.chapter));
  unique('questions',row=>JSON.stringify([row.chapter,row.kind,row.normalized]),row=>present.chapters.has(row.chapter));
  kept.attempts=backupRows(data,'attempts').filter(row=>present.chapters.has(row.chapter) || skip('attempts',row.id,'parent'));
  kept.essays=backupRows(data,'essays').filter(row=>present.questions.has(row.question) || skip('essays',row.owner+'/'+row.question,'parent'));
  return {data:kept,skipped};
}

// Pack rows with the same columns into bounded INSERT statements, including
// legacy snapshots that omit newer columns. One D1 batch applies all tables.
function restoreStatements(sql,table,info,rows){
  const keys=info.filter(col=>col.pk).map(col=>col.name), layouts=new Map();
  for(const row of rows){
    const cols=info.map(col=>col.name).filter(name=>Object.hasOwn(row,name));
    needed(keys.every(key=>row[key]!==null && row[key]!==undefined),'Bản sao thiếu khóa dữ liệu của bảng '+table+'.');
    const layout=cols.join(',');
    if(!layouts.has(layout))layouts.set(layout,{cols,rows:[]});
    layouts.get(layout).rows.push(row);
  }
  const result=[];
  for(const {cols,rows:group} of layouts.values()){
    const maxRows=Math.max(1,Math.floor(100/cols.length));
    const pattern='('+cols.map(()=>'?').join(',')+')';
    const updates=cols.filter(col=>!keys.includes(col)), guard=restoreGuards[table];
    const action=updates.length && guard!=='' ? 'DO UPDATE SET '+updates.map(col=>col+'=excluded.'+col).join(',')+(guard ? ' WHERE '+guard : '') : 'DO NOTHING';
    for(let i=0;i<group.length;i+=maxRows){
      const block=group.slice(i,i+maxRows);
      result.push(sql('INSERT INTO '+table+' ('+cols.join(',')+') VALUES '+block.map(()=>pattern).join(',')+' ON CONFLICT('+keys.join(',')+') '+action,
        ...block.flatMap(row=>cols.map(col=>row[col]))));
    }
  }
  return result;
}

// Each uploaded file is checked by R2 before it becomes available to restore.
// Interrupted transfers can retry the same immutable file without changing a backup.
async function portableBackupApi(request,env,path,owner) {
  const pieces = path.split('/');
  const sql = (query,...values) => env.DB.prepare(query).bind(...values);
  if (pieces[1] === 'portable' && pieces[2] === 'file' && request.method === 'PUT') {
    const hash = pieces[3];
    const length = Number(request.headers.get('Content-Length'));
    needed(digestHex.test(hash) && Number.isSafeInteger(length) && length > 0 && length <= 64*1024*1024,'Tệp không hợp lệ hoặc vượt 64 MiB.');
    try { await env.BUCKET.put('portable/sha256/'+hash,request.body,{sha256:hash}); }
    catch { throw Object.assign(new Error('Chưa lưu được tệp với mã SHA-256 đã khai báo. Hãy chọn lại gói hoặc thử lại.'),{status:422}); }
    return json({ok:true});
  }
  if (path === 'backups/portable/import' && request.method === 'POST') {
    const {data,files,created} = await jsonBody(request);
    needed(data && typeof data==='object' && files && typeof files==='object' && Number.isSafeInteger(created),'Gói sao lưu thiếu thông tin.');
    needed(legacyBackupTables.every(t=>Array.isArray(data[t])) && Object.keys(data).every(t=>backupTables.includes(t) && Array.isArray(data[t])) && validBackupTables(data),'Các bảng trong bản sao không hợp lệ.');
    const docs = data.documents;
    needed(new Set(docs.map(d=>d.id)).size===docs.length && docs.length===Object.keys(files).length,'Danh sách tài liệu không khớp.');
    const refs=Object.create(null);
    for(const doc of docs) {
      needed(typeof doc.id==='string' && Object.hasOwn(files,doc.id) && digestHex.test(files[doc.id]),'Tài liệu thiếu mã kiểm tra.');
      const key='portable/sha256/'+files[doc.id];
      needed(await r2Exists(env,key),'Thiếu nội dung tệp '+doc.filename,409);
      refs[doc.id]=key;
    }
    const signature=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({created,data,files})));
    const id='import-'+Array.from(new Uint8Array(signature),b=>b.toString(16).padStart(2,'0')).join(''), key='backups/'+id+'/data.json';
    await env.BUCKET.put(key,JSON.stringify({version:1,created,data,files:refs}));
    await sql('INSERT OR IGNORE INTO backups VALUES (?,?,?,?,?,?)',id,Date.now(),owner,'Nhập từ gói trên thiết bị',key,docs.length).run();
    return json({ok:true,id});
  }
  if(pieces.length===4 && pieces[2]==='file' && request.method==='GET'){
    const backup=await sql('SELECT storage_key FROM backups WHERE id=?',pieces[1]).first();
    needed(backup,'Không tìm thấy bản sao.',404);
    const source=await env.BUCKET.get(backup.storage_key);
    needed(source,'Không tìm thấy danh mục bản sao.',404);
    const manifest=await new Response(source.body).json();
    const docId=pieces[3];
    needed(Object.hasOwn(manifest.files,docId),'Tệp không thuộc bản sao.',404);
    const file=await env.BUCKET.get(manifest.files[docId]);
    needed(file,'Thiếu tệp trong bản sao.',404);
    return new Response(file.body,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':'attachment','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }
  return null;
}
