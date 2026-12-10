const chapterOptions = current => state.subjects.map(s=>`<optgroup label="${esc(s.title)}">${state.chapters.filter(c=>c.subject===s.id).map(c=>opt(c.id,c.title,current)).join('')}</optgroup>`).join('');
const fileFormats='.pdf,.docx,.txt,.md,.jpg,.jpeg,.png,.webp';
const csvCell = value => {
  const raw=String(value ?? '');
  const safe=/^[\s]*[=+@-]/.test(raw)?"'"+raw:raw;
  return '"'+safe.replaceAll('"','""')+'"';
};
function downloadFile(name,content,type) {
  const url=URL.createObjectURL(new Blob([content],{type}));
  const a=document.createElement('a');
  a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function editGroupedQuestion(q) {
  const matching = q.format==='matching';
  const rows = groupRows(q,[]);
  const sections = rows.map(({part,options,key},i)=>{
    const choices = matching ? options.map((option,j)=>field('Phương án '+optionLetters[j],input('choice-'+esc(option.id),option.text,'text','required maxlength="3000"'))).join('') : '';
    const keyOptions = options.map((option,j)=>opt(option.id,matching?'Phương án '+optionLetters[j]:option.text,key)).join('');
    return `<fieldset class="group-editor-part"><legend>Ý ${i+1}</legend>
      ${field(matching?'Nội dung ô ghép':'Nhận định',area('part-'+i,part.text,'required maxlength="16000"'))}
      ${matching?`<div class="filters">${choices}</div>`:''}
      ${field('Đáp án đúng',select('key-'+i,keyOptions))}
      ${field('Giải thích cho ý này',area('reason-'+i,part.explanation,'maxlength="500000"'))}</fieldset>`;
  }).join('');
  main.innerHTML=`<nav class="study-crumbs">${link('admin','← Ngân hàng câu hỏi','link')}</nav>${title('Sửa câu hỏi',groupLabel(q)+' · '+chapterName(q.chapter))}
    <section class="card form-card"><form id="group-editor">
    ${field('Đề bài',area('prompt',q.prompt,'required maxlength="16000"'))}${sections}
    ${field('Giải thích chung',area('explanation',q.explanation,'maxlength="500000"'))}
    ${field('Lý do sửa',input('editReason','','text','maxlength="2000"'))}${editLogMarkup}
    <div class="actions"><button class="primary">Lưu câu hỏi</button>${link('admin','Hủy sửa')}</div></form></section>`;
  mountEditHistory(q.id);focusMarkedPart(q);
  submit('#group-editor',async data=>{
    const read = name=>String(data.get(name)??'').trim();
    const prompt=read('prompt');
    const options=q.options.map(option=>({...option,text:matching?read('choice-'+option.id):option.text}));
    const labels=new Map(options.map(option=>[option.id,option.text]));
    const parts=q.parts.map((part,i)=>({...part,text:read('part-'+i),explanation:read('reason-'+i)}));
    const correct=parts.map((part,i)=>{
      const key=read('key-'+i);
      const texts=part.optionIds.map(id=>labels.get(id));
      if (!part.text||!part.optionIds.includes(key)||texts.some(text=>!text)||new Set(texts).size!==texts.length)
        throw new Error('Kiểm tra nội dung, các phương án khác nhau và đáp án ở ý '+(i+1)+'.');
      return key;
    });
    if (!prompt) throw new Error('Nhập nội dung đề bài.');
    await api('bank',{...q,prompt,parts,options,correct,explanation:read('explanation'),editReason:read('editReason')});
    adminPanel=1;
    location.hash='admin';
    await refresh();
    toast('Đã lưu câu hỏi.');
  });
}
// Source files named by the content but not on the site yet: the worker only
// knows each file's size and SHA-256. The owner picks the original files
// (several at once); each is matched by its SHA-256 and uploaded to its entry.
// The outcome of the last upload survives the re-render that follows it.
let sourceUploadLines=[];
function mountSourceUploads(box) {
  let loaded=false;
  const sizeText=bytes=>bytes>=1048576?(bytes/1048576).toFixed(1).replace('.',',')+' MB':Math.max(1,Math.round(bytes/1024))+' KB';
  const fingerprint=async file=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))].map(n=>n.toString(16).padStart(2,'0')).join('');
  const results=()=>sourceUploadLines.map(([name,text,ok])=>`<li class="${ok?'is-saved':'is-refused'}"><strong>${esc(name)}</strong>: ${esc(text)}</li>`).join('');
  return async function load() {
    if(loaded) return;
    loaded=true;
    let pending;
    try {({pending}=await api('source-documents'));}
    catch(error) {loaded=false;box.hidden=false;box.innerHTML=`<p class="muted">${esc(error.message)}</p>`;return;}
    if(!box.isConnected) return;
    // Show the last upload's outcome once (it may come from before a refresh).
    const previous=results();
    sourceUploadLines=[];
    box.hidden=!pending.length && !previous;
    box.innerHTML=(pending.length?`<h3>Tệp nguồn chờ tải lên <span class="badge">${pending.length}</span></h3>
      <p class="muted">Nội dung đã khai báo các tệp này nhưng website chưa có tệp. Chọn các tệp gốc, có thể chọn nhiều tệp cùng lúc. Website chỉ lưu tệp có đúng dung lượng và mã SHA-256.</p>
      <ul class="source-pending-list">${pending.map(d=>`<li><strong>${esc(d.filename)}</strong><small>${esc(d.chapterTitle)} · ${sizeText(d.size)}</small></li>`).join('')}</ul>
      ${field('Tệp gốc',`<input type="file" multiple data-source-files accept=".docx,.pdf">`)}`
      :'<h3>Tệp nguồn</h3><p class="muted">Website đã có đủ tệp nguồn của nội dung.</p>')
      +`<ul class="source-results" aria-live="polite">${previous}</ul>`;
    const picker=box.querySelector('[data-source-files]');
    picker?.addEventListener('change',async()=>{
      const waiting=new Map(pending.map(d=>[d.sha256,d])), list=box.querySelector('.source-results');
      let saved=0;
      sourceUploadLines=[];
      picker.disabled=true;
      for(const file of picker.files) {
        const doc=waiting.get(await fingerprint(file));
        if(!doc) {sourceUploadLines.push([file.name,'không khớp tệp nào đang chờ (khác nội dung hoặc đã có trên website).',false]);list.innerHTML=results();continue;}
        sourceUploadLines.push([file.name,'đang tải lên…',true]);list.innerHTML=results();
        try {
          const form=new FormData();form.append('file',file);
          await api('source-documents/'+encodeURIComponent(doc.id),form);
          waiting.delete(doc.sha256);saved++;
          sourceUploadLines[sourceUploadLines.length-1]=[file.name,'đã lưu vào '+doc.title+'.',true];
        } catch(error) {sourceUploadLines[sourceUploadLines.length-1]=[file.name,error.message,false];}
        list.innerHTML=results();
      }
      picker.disabled=false;picker.value='';
      if(saved) {toast('Đã lưu '+saved+' tệp nguồn.');await refresh();}
    });
  };
}
async function admin(id,generation,initial) {
  if (!state.user.isAdmin) {
    main.innerHTML = empty('Chỉ chủ website có quyền quản lý nội dung.');
    return;
  }
  const q=id ? initial : null;
  if (hasParts(q)) return editGroupedQuestion(q);
  const editKind=isTrueFalse(q)?'truth':q?.kind;
  main.innerHTML=`${title('Quản trị dữ liệu','Thêm môn học, câu hỏi và tài liệu theo chương.')}
  <div class="admin-tabs" role="tablist" aria-label="Quản lý nội dung">${['Soạn câu hỏi','Ngân hàng','Môn học','Tài liệu','Cần kiểm tra'].map((label,index)=>`<button role="tab" id="admin-tab-${index}" data-admin-tab="${index}" aria-controls="admin-panel-${index}">${label}</button>`).join('')}</div>
  <section class="card form-card"><h2>${q?'Sửa câu hỏi':'Thêm câu hỏi'}</h2><form id="question">
  <div class="filters">${field('Chương',select('chapter',chapterOptions(q?.chapter)))}
  ${field('Loại',select('kind',opt('quiz','Trắc nghiệm lựa chọn',editKind)+opt('truth','Đúng / Sai',editKind)+opt('essay','Tự luận',editKind)))}
  ${field('Nhóm',select('tier',opt('main','Câu hỏi chính',q?.tier)+opt('extra','Câu hỏi nâng cao',q?.tier)))}</div>
  ${field('Nội dung câu hỏi',area('prompt',q?.prompt,'required maxlength="16000"'))}
  <div id="options-fields" class="filters">${Array.from({length:Math.max(4,q?.options.length||0)},(_,i)=>i).map(i=>field('Phương án '+'ABCDEF'[i],input('option'+i,q?.options[i]?.text,'text','maxlength="3000"'))).join('')}
  <fieldset class="correct-choices"><legend>Đáp án đúng (có thể chọn nhiều)</legend>${Array.from({length:Math.max(4,q?.options.length||0)},(_,i)=>`<label><input type="checkbox" name="correct" value="${i}" ${q && answerIds(q.correct).includes(q.options[i]?.id)?'checked':''}> ${'ABCDEF'[i]}</label>`).join('')}</fieldset></div>
  <fieldset id="truth-fields" class="correct-choices" hidden disabled><legend>Đáp án của nhận định</legend>${truthChoices.map((label,i)=>`<label><input type="radio" name="truthKey" value="${i}" required ${editKind==='truth'&&keyLetters(q).includes(label)?'checked':''}> ${label}</label>`).join('')}</fieldset>
  ${field('Giải thích hoặc đáp án mẫu, các ý chính và tham khảo',area('explanation',q?.explanation,'maxlength="500000"'))}
  ${field('Mã câu hỏi',input('code',q?.code||'','text','maxlength="100"'))}${field('Ý chính (mỗi dòng một ý)',area('key_points',(q?.key_points||[]).join('\n'),'maxlength="100000"'))}
  ${field('Tài liệu nguồn',`<select multiple name="sources" size="4"></select>`)}
  ${q?field('Lý do sửa',input('editReason','','text','maxlength="2000"'))+editLogMarkup:''}
  <div class="actions"><button class="primary">Lưu câu hỏi</button>${q?link('admin','Hủy sửa'):''}</div></form></section>
  <section class="card section"><h2>Ngân hàng câu hỏi</h2>
  <div class="actions"><button id="export-json">Xuất JSON</button><button id="export-csv">Xuất CSV</button></div>
  <details class="section"><summary>Nhập hàng loạt từ JSON</summary><form id="import" class="section">
  <p class="muted">Dùng cấu trúc tệp JSON xuất ra từ ngân hàng. Tệp lớn được chia thành từng lượt 100 câu. Câu có nội dung trùng trong cùng chương và loại được bỏ qua.</p>
  ${field('Chương nhập',select('chapter',opt('','Giữ chương theo JSON')+chapterOptions('')))}
  ${field('Tệp JSON',input('file','','file','accept=".json,application/json" required'))}<div><button type="submit">Xem trước</button></div><div class="import-preview" aria-live="polite"></div><button type="button" data-apply-import class="primary" hidden>Xác nhận nhập</button></form></details>
  <div class="section">${field('Tìm câu hỏi',input('findq','','search','placeholder="Nhập nội dung câu hỏi"'))}</div><div id="bank-list" class="list section"></div></section>
  <section class="card section"><h2>Môn học và chương</h2><div class="split"><form id="new-subject">${field('Tên môn học',input('title','','text','required maxlength="180"'))}<div><button>Thêm môn</button></div></form><form id="new-chapter">${field('Môn học',select('subject',state.subjects.map(s=>opt(s.id,s.title)).join('')))}${field('Tên chương',input('title','','text','required maxlength="180"'))}<div><button>Thêm chương</button></div></form></div></section>
  <section class="card section"><h2>Quản lý tài liệu</h2><div class="source-pending" data-source-pending hidden></div><form id="upload">
  <div class="filters">${field('Tệp cần thay thế',select('id',opt('','Thêm tài liệu mới')+state.documents.map(d=>opt(d.id,d.title)).join('')))}
  ${field('Chương',select('chapter',chapterOptions('')))}${field('Tiêu đề',input('title','','text','required maxlength="180"'))}</div>
  ${field('Tệp (tối đa 15 MB)',input('file','','file',`accept="${fileFormats}" required`))}<div><button class="primary">Lưu tài liệu</button></div></form>
  <div class="list section">${state.documents.map(d=>`<article class="listitem"><div>${esc(d.title)} <small>· ${esc(chapterName(d.chapter))}</small></div><button type="button" class="danger" data-deldoc="${d.id}">Xóa</button></article>`).join('')||'<p class="muted">Chưa có tài liệu.</p>'}</div></section>
  <section class="card section"><h2>Câu và ý cần kiểm tra</h2>${field('Trạng thái',select('flagStatus',opt('open','Chờ đối chiếu')+opt('closed','Đã xử lý')))}<div data-flag-list class="list section"></div></section>`;
  const panels = [...main.querySelectorAll(':scope > section')];
  panels.forEach((panel,index) => {
    panel.id = 'admin-panel-' + index;
    panel.classList.add('admin-panel');
    panel.setAttribute('role','tabpanel');
    panel.setAttribute('aria-labelledby','admin-tab-' + index);
  });
  const loadEditorial=mountEditorialQueue(panels[4]);
  const loadSourceUploads=mountSourceUploads(panels[3].querySelector('[data-source-pending]'));
  let bankLoaded=false;
  function selectAdminPanel(index, focus = false) {
    adminPanel = index;
    panels.forEach((panel,i) => {panel.hidden = i !== index;});
    main.querySelectorAll('[data-admin-tab]').forEach((button,i) => {
      button.setAttribute('aria-selected',String(i === index));
      button.tabIndex = i === index ? 0 : -1;
      if (focus && i === index) button.focus();
    });
    if(index===1 && !bankLoaded) renderBank();
    if(index===3)loadSourceUploads();
    if(index===4)loadEditorial();
  }
  on('[data-admin-tab]','click',(_,button)=>selectAdminPanel(Number(button.dataset.adminTab)));
  on('[data-admin-tab]','keydown',(event,button)=>{
    const index = Number(button.dataset.adminTab);
    const next = {ArrowRight:(index+1)%panels.length, ArrowLeft:(index+panels.length-1)%panels.length, Home:0, End:panels.length-1}[event.key];
    if (next !== undefined) {event.preventDefault();selectAdminPanel(next,true);}
  });
  mountStudyAdmin();
  let bankPage=0, requestNumber=0, searchTimer;
  const listNode=main.querySelector('#bank-list');
  main.querySelector('#bank-list').insertAdjacentHTML('beforebegin',`<div class="filters">${field('Nhóm',select('bank-tier',opt('main','Câu chính')+opt('extra','Câu nâng cao')))}${field('Chương',select('bank-chapter',opt('','Tất cả')+chapterOptions('')))}${field('Loại',select('bank-kind',opt('','Tất cả')+opt('quiz','Trắc nghiệm lựa chọn')+opt('truth','Đúng / Sai')+opt('matching','Ghép đáp án')+opt('essay','Tự luận')))}</div>`);
  on('[name=bank-tier],[name=bank-chapter],[name=bank-kind]','change',()=>{bankPage=0;renderBank();});
  async function renderBank() {
    const request=++requestNumber;
    if (!listNode.isConnected) return;
    bankLoaded=true;
    const params=new URLSearchParams({tier:main.querySelector('[name=bank-tier]').value,page:bankPage});
    for (const [name,key] of [['bank-chapter','chapter'],['bank-kind','kind'],['findq','q']]) {
      const value=main.querySelector('[name='+name+']').value.trim();
      if(value) params.set(key,value);
    }
    listNode.setAttribute('aria-busy','true');
    let data;
    try {
      if (!id && initial && params.toString()==='tier=main&page=0') data=initial;
      else data=await api('bank/page?'+params);
    } catch(error) {
      if (listNode.isConnected && request===requestNumber) {
        listNode.innerHTML=empty(error.message)+'<button id="retry-bank">Thử lại</button>';
        on('#retry-bank','click',renderBank);
      }
      return;
    } finally {
      if(request===requestNumber) listNode.removeAttribute('aria-busy');
    }
    if(!listNode.isConnected || request!==requestNumber) return;
    const pageCount=Math.max(1,Math.ceil(data.total/20));
    if(bankPage>=pageCount){bankPage=pageCount-1;return renderBank();}
    const labels={truth:'Đúng / Sai',matching:'Ghép đáp án',quiz:'Trắc nghiệm',essay:'Tự luận'};
    listNode.innerHTML=data.items.map(q=>`<article class="card listitem"><div><small>${esc(chapterName(q.chapter))} · ${labels[q.format]} · ${tierLabel(q.tier)}</small><h3>${esc(q.prompt)}</h3></div><div class="actions">${link('admin/'+q.id,'Sửa')}<button class="danger" data-delq="${esc(q.id)}">Xóa</button></div></article>`).join('')||empty('Không có câu hỏi phù hợp.');
    if (pageCount > 1) document.querySelector('#bank-list').insertAdjacentHTML('beforeend',
      `<div class="pager"><button id="bank-prev" ${bankPage ? '' : 'disabled'}>Trang trước</button><small>${bankPage + 1}/${pageCount} · ${data.total} câu</small><button id="bank-next" ${bankPage === pageCount - 1 ? 'disabled' : ''}>Trang sau</button></div>`);
    on('#bank-prev','click',()=>{bankPage--;renderBank();});
    on('#bank-next','click',()=>{bankPage++;renderBank();});
    on('[data-delq]','click',async(_,el)=>{if(confirm('Xóa câu hỏi này khỏi ngân hàng?')){await api('bank/'+el.dataset.delq,undefined,'DELETE');await refresh();toast('Đã xóa câu hỏi.');}});
  }
  const form=main.querySelector('#question');
  function questionFields() {
    form.querySelector('#options-fields').hidden=form.elements.kind.value!=='quiz';
    const truthFields=form.querySelector('#truth-fields');
    truthFields.hidden=truthFields.disabled=form.elements.kind.value!=='truth';
    const sources=form.elements.sources;
    const picked=new Set([...sources.selectedOptions].map(o=>o.value));
    if(!sources.options.length&&q) for(const id of q.sources) picked.add(id);
    sources.innerHTML=state.documents.filter(d=>d.chapter===form.elements.chapter.value).map(d=>opt(d.id,d.title,picked.has(d.id)?d.id:null)).join('');
  }
  questionFields();selectAdminPanel(q ? 0 : adminPanel);
  if(q){mountEditHistory(q.id);focusMarkedPart(q);}
  on('#question [name=chapter],#question [name=kind]','change',questionFields);
  on('[name=findq]','input',()=>{bankPage=0;requestNumber++;clearTimeout(searchTimer);searchTimer=setTimeout(renderBank,160);});
  on('#upload [name=id]','change',(_,el)=>{
    const d=state.documents.find(d=>d.id===el.value);
    if(d){el.form.elements.chapter.value=d.chapter;el.form.elements.title.value=d.title;}
  });
  submit('#question',async data=>{
    const binary=data.get('kind')==='truth';
    const rawOptions=binary ? truthChoices.map((text,index)=>({text,index})) : Array.from({length:Math.max(4,q?.options.length||0)},(_,i)=>({index:i,text:String(data.get('option'+i)||'').trim()})).filter(o=>o.text);
    const selected=data.getAll(binary?'truthKey':'correct').map(Number);
    if(data.get('kind')==='quiz' && selected.some(i=>!rawOptions.some(o=>o.index===i))) throw new Error('Đáp án đúng phải có nội dung.');
    await api('bank',{id:q?.id,editVersion:q?.editVersion,editReason:data.get('editReason')||'',chapter:data.get('chapter'),kind:binary?'quiz':data.get('kind'),tier:data.get('tier'),prompt:data.get('prompt'),explanation:data.get('explanation'),code:data.get('code'),key_points:String(data.get('key_points')||'').split('\n').map(x=>x.trim()).filter(Boolean),options:rawOptions.map(o=>o.text),correctIndices:rawOptions.map((o,i)=>selected.includes(o.index)?i:-1).filter(i=>i>=0),sources:data.getAll('sources')});
    if(q) location.hash='admin';
    await refresh();toast('Đã lưu câu hỏi.');
  });
  mountImportPreview();
  on('#export-json','click',async()=>downloadFile('ngan-hang-cau-hoi.json',JSON.stringify(await api('bank'),null,2),'application/json'));
  on('#export-csv','click',async()=>{
    const bank=await api('bank');
    const header=['Chương','Loại','Nhóm','Câu hỏi','A','B','C','D','E','F','Đáp án đúng','Giải thích'];
    const rows=bank.flatMap(q=>hasParts(q) ? groupRows(q,[]).map(({part,options,key})=>[chapterName(q.chapter),groupLabel(q),q.tier,q.prompt+'\n'+part.text,...Array.from({length:6},(_,i)=>options[i]?.text),options.find(option=>option.id===key)?.text,part.explanation||q.explanation]) : [[chapterName(q.chapter),q.kind,q.tier,q.prompt,...Array.from({length:6},(_,i)=>q.options[i]?.text),q.options.flatMap((o,i)=>answerIds(q.correct).includes(o.id)?['ABCDEF'[i]]:[]).join(', '),q.explanation]]);
    downloadFile('ngan-hang-cau-hoi.csv','\ufeff'+[header,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n'),'text/csv;charset=utf-8');
  });
  submit('#new-subject',async data=>{await api('subjects',Object.fromEntries(data));await refresh();toast('Đã thêm môn học.');});
  submit('#new-chapter',async data=>{await api('chapters',Object.fromEntries(data));await refresh();toast('Đã thêm chương.');});
  submit('#upload',async data=>{await api('documents',data);await refresh();toast('Đã lưu tài liệu.');});
  on('[data-deldoc]','click',async(_,el)=>{if(confirm('Xóa tệp tài liệu này?')){await api('documents/'+el.dataset.deldoc,undefined,'DELETE');await refresh();toast('Đã xóa tài liệu.');}});
}

