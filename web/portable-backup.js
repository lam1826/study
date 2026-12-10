// A regular, uncompressed tar can be inspected offline. Hash one document at a
// time so opening a package never requires reading the entire archive into RAM.
const tarBlock = 512;
const tarText = new TextEncoder();
function tarHeader(name,size) {
  const bytes=new Uint8Array(tarBlock);
  const text=(value,offset)=>bytes.set(tarText.encode(value),offset);
  const octal=(value,offset,width)=>text(value.toString(8).padStart(width-1,'0')+'\0',offset);
  text(name,0); octal(0o600,100,8); octal(0,108,8); octal(0,116,8);
  octal(size,124,12); octal(0,136,12); text('        ',148); text('0',156);
  text('ustar\0',257); text('00',263);
  const sum=bytes.reduce((a,b)=>a+b,0);
  text(sum.toString(8).padStart(6,'0')+'\0 ',148);
  return bytes;
}
function pushTarFile(out,name,file) {
  out.push(tarHeader(name,file.size),file,new Uint8Array((tarBlock-file.size%tarBlock)%tarBlock));
}
async function scanBackupTar(file) {
  const entries=new Map(), decoder=new TextDecoder();
  let offset=0;
  while(offset+tarBlock<=file.size){
    const bytes=new Uint8Array(await file.slice(offset,offset+tarBlock).arrayBuffer());
    if(bytes.every(n=>n===0)){
      const tail=new Uint8Array(await file.slice(offset+tarBlock,offset+2*tarBlock).arrayBuffer());
      if(tail.length!==tarBlock||tail.some(n=>n!==0)||offset+2*tarBlock!==file.size)break;
      return entries;
    }
    const field=(start,end)=>decoder.decode(bytes.subarray(start,end)).split('\0')[0].trim();
    const name=field(0,100), sizeField=field(124,136);
    const size=Number.parseInt(sizeField,8);
    const sum=bytes.reduce((a,b,i)=>a+(i>=148&&i<156?32:b),0);
    if(!/^(catalog\.json|checksums\.json|files\/[a-f0-9]{64})$/.test(name) || entries.has(name) ||
       !/^[0-7]+$/.test(sizeField)||field(257,263)!=='ustar'||field(156,157)!=='0'||
       Number.parseInt(field(148,156),8)!==sum || offset+tarBlock+size>file.size)break;
    offset+=tarBlock;
    entries.set(name,file.slice(offset,offset+size));
    offset+=Math.ceil(size/tarBlock)*tarBlock;
  }
  throw new Error('Gói sao lưu chưa đủ dữ liệu hoặc sai định dạng.');
}
async function fileSha256(file) {
  const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}
async function backupBlob(url) {
  const response=await fetch('/api/'+url,{signal:AbortSignal.timeout(180000)});
  if(!response.ok)throw new Error('Chưa tải đủ tệp của bản sao. Hãy thử lại.');
  return response.blob();
}
async function downloadPortableBackup(id,status){
  const manifest=await api('backups/'+id);
  const catalog=new Blob([JSON.stringify({format:'viet-quiz/1',created:manifest.created,data:manifest.data})]);
  const checks={catalog:await fileSha256(catalog),files:{}}, parts=[], seen=new Set();
  pushTarFile(parts,'catalog.json',catalog);
  let i=0;
  for(const doc of manifest.data.documents){
    status('Đang đóng gói tệp '+(++i)+'/'+manifest.data.documents.length+' · '+doc.filename);
    const file=await backupBlob('backups/'+id+'/file/'+encodeURIComponent(doc.id));
    const hash=await fileSha256(file);
    checks.files[doc.id]=hash;
    if(!seen.has(hash)){pushTarFile(parts,'files/'+hash,file);seen.add(hash);}
  }
  pushTarFile(parts,'checksums.json',new Blob([JSON.stringify(checks)]));
  parts.push(new Uint8Array(tarBlock*2));
  const url=URL.createObjectURL(new Blob(parts,{type:'application/x-tar'}));
  const link=document.createElement('a');link.href=url;link.download='viet-quiz-'+new Date(manifest.created).toISOString().slice(0,10)+'-'+id.slice(0,8)+'.tar';
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
  status('Đã tạo gói gồm dữ liệu học và '+i+' tệp. Bạn có thể cất gói này trên thiết bị của mình.');
}
async function importPortableBackup(file,status){
  const entries=await scanBackupTar(file);
  const catalog=entries.get('catalog.json'), index=entries.get('checksums.json');
  if(!catalog||!index)throw new Error('Gói thiếu danh mục hoặc bảng kiểm tra.');
  const checks=JSON.parse(await index.text());
  if(await fileSha256(catalog)!==checks.catalog)throw new Error('Danh mục trong gói đã thay đổi.');
  const {format,data,created}=JSON.parse(await catalog.text());
  if(format!=='viet-quiz/1'||!Array.isArray(data?.documents)||!checks.files||typeof checks.files!=='object')throw new Error('Phiên bản gói không hợp lệ.');
  const hashes=new Set(data.documents.map(doc=>checks.files[doc.id]));
  if(Object.keys(checks.files).length!==data.documents.length||entries.size!==hashes.size+2)throw new Error('Danh mục không khớp với số tệp.');
  let i=0;
  for(const hash of hashes){
    const blob=entries.get('files/'+hash);
    if(!blob || !/^[a-f0-9]{64}$/.test(hash) || await fileSha256(blob)!==hash)throw new Error('Một tệp bị thiếu hoặc có mã kiểm tra không khớp.');
    status('Đang kiểm tra và nhập tệp '+(++i)+'/'+hashes.size+'…');
    const response=await fetch('/api/backups/portable/file/'+hash,{method:'PUT',body:blob,signal:AbortSignal.timeout(180000)});
    if(!response.ok)throw new Error('Chưa nhập được tệp '+i+'. Hãy thử lại với cùng gói.');
  }
  return api('backups/portable/import',{data,created,files:checks.files});
}
// A restore creates a checkpoint backup before its batch, so the list is
// reloaded after success and after failure. Records the server skipped
// (duplicates of existing content, or rows whose parent is missing) are listed.
const restoreTables={subjects:'Môn học',chapters:'Chương',questions:'Câu hỏi',documents:'Tài liệu',attempts:'Bài làm',essays:'Bài tự luận',learning_cards:'Thẻ học',profiles:'Hồ sơ',question_edits:'Lịch sử sửa câu',editorial_flags:'Ghi chú kiểm tra'};
async function restoreBackup(id){
  let result,failure;
  try{result=await api('backups/'+encodeURIComponent(id)+'/restore',{});}catch(error){failure=error;}
  try{await refresh();}catch{}
  const skipped=Number(result?.skipped)||0, rows=Array.isArray(result?.skippedRows)?result.skippedRows:[];
  const message=failure?'Chưa khôi phục được: '+failure.message+' Danh sách bản sao đã được tải lại.':'Đã khôi phục dữ liệu'+(skipped?'; bỏ qua '+skipped+' bản ghi trùng hoặc thiếu mục cha.':'.');
  const anchor=main.querySelector('#make-backup');
  if(!anchor){toast(message);return;}
  const box=document.createElement('div');box.className='restore-result';box.setAttribute('role',failure?'alert':'status');
  const line=document.createElement('p');line.textContent=message;box.append(line);
  if(rows.length){
    const details=document.createElement('details'),summary=document.createElement('summary'),list=document.createElement('ul');
    summary.textContent='Xem các bản ghi bị bỏ qua';
    for(const row of rows){const item=document.createElement('li');item.textContent=(restoreTables[row?.table]||row?.table||'Bản ghi')+' · '+(row?.id??'')+' · '+(row?.reason==='parent'?'thiếu mục cha':'trùng với mục đang có');list.append(item);}
    if(skipped>rows.length){const item=document.createElement('li');item.textContent='… và '+(skipped-rows.length)+' bản ghi khác.';list.append(item);}
    details.append(summary,list);box.append(details);
  }
  anchor.after(box);
}
function bindPortableBackup(){
  const section=main.querySelector('#portable-backup-controls');
  const output=section.querySelector('[role=status]');
  const status=value=>{output.textContent=value;};
  let busy=false;
  const run=async task=>{
    if(busy)return;
    busy=true;
    const controls=[...main.querySelectorAll('[data-portable],#choose-portable,[data-restore],#make-backup')];
    controls.forEach(el=>el.disabled=true);
    try{await task();}catch(error){status(error.message||'Chưa hoàn tất. Hãy thử lại.');}
    finally{busy=false;controls.forEach(el=>el.disabled=false);}
  };
  for(const button of main.querySelectorAll('[data-portable]'))button.addEventListener('click',()=>run(()=>downloadPortableBackup(button.dataset.portable,status)));
  // "Khôi phục" is handled only here (settingsPage loads this file for the owner):
  // it shows skipped records and refreshes the backup list after success or failure.
  section.closest('section')?.addEventListener('click',event=>{
    const button=event.target.closest('[data-restore]');
    if(!button)return;
    event.stopPropagation();
    if(busy||!confirm('Khôi phục dữ liệu trong bản sao? Hệ thống tạo điểm khôi phục trước khi thực hiện. Bản ghi trùng ID được thay bằng bản sao, trừ tiến độ học mới hơn; bản ghi trùng nội dung được bỏ qua.'))return;
    main.querySelector('.restore-result')?.remove();
    run(()=>restoreBackup(button.dataset.restore));
  },true);
  const input=section.querySelector('input');
  section.querySelector('button').addEventListener('click',()=>input.click());
  input.addEventListener('change',()=>{const file=input.files[0];input.value='';if(file)run(async()=>{
    await importPortableBackup(file,status);
    if(!section.isConnected)return;
    await render();toast('Đã kiểm tra và thêm bản sao. Chọn Khôi phục khi cần dùng dữ liệu của bản sao.');
  });});
}
