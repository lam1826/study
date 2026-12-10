function mountImportPreview(){
  const form=main.querySelector('#import'),output=form.querySelector('.import-preview'),applyButton=form.querySelector('[data-apply-import]');
  let run=0,ready=null,page=0;
  function reset(){run++;ready=null;page=0;applyButton.hidden=true;output.replaceChildren();}
  form.addEventListener('change',event=>{if(event.target.name==='chapter'||event.target.name==='file')reset();});
  function drawPreview(){
    const {records,rows}=ready;
    const count=status=>rows.filter(row=>row.status===status).length;
    output.innerHTML='<p role="status"><strong>'+records.length+' câu gốc · '+records.reduce((sum,q)=>sum+(Array.isArray(q?.parts)?q.parts.length:0),0)+' ý trong nhóm</strong><br>'+count('ready')+' câu sẽ thêm · '+count('duplicate')+' câu trùng · '+count('invalid')+' câu cần sửa.</p>';
    const list=document.createElement('div');list.className='list';
    const begin=page*20;
    rows.slice(begin,begin+20).forEach((row,offset)=>{
      const i=begin+offset,q=records[i],details=document.createElement('details'),summary=document.createElement('summary');
      summary.textContent='Câu '+(i+1)+' · '+({ready:'Sẽ thêm',duplicate:'Trùng',invalid:'Cần sửa'}[row.status])+' · '+String(q?.prompt||'Thiếu nội dung câu');
      details.append(summary);
      const info=document.createElement('p');info.textContent=row.error||chapterName(q?.chapter);details.append(info);
      if(Array.isArray(q?.parts)){
        const parts=document.createElement('ol');
        for(const p of q.parts){const item=document.createElement('li');item.textContent=p?.text||'Thiếu nội dung ý';parts.append(item);}
        details.append(parts);
      }
      if(row.status==='invalid'){
        const label=document.createElement('label');label.textContent='Sửa JSON của câu '+(i+1);
        const input=document.createElement('textarea');input.value=JSON.stringify(q,null,2);input.rows=6;label.append(input);details.append(label);
        const retry=document.createElement('button');retry.type='button';retry.textContent='Kiểm tra lại câu đã sửa';details.append(retry);
        retry.onclick=async()=>{try{const changed=JSON.parse(input.value);const next=[...records];next[i]=changed;await preview(next);}catch(error){info.textContent=error.message;}};
      }
      list.append(details);
    });
    output.append(list);
    if(rows.length>20){
      const pager=document.createElement('div');pager.className='pager';
      for(const [label,change] of [['Trang trước',-1],['Trang sau',1]]){
        const b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=page+change<0||(page+change)*20>=rows.length;
        b.onclick=()=>{page+=change;drawPreview();};pager.append(b);
      }
      output.append(pager);
    }
    // Valid rows can be imported while the rows that need fixing are skipped.
    applyButton.hidden=count('ready')===0;
    applyButton.textContent=count('invalid')?'Nhập '+count('ready')+' câu hợp lệ, bỏ qua '+count('invalid')+' câu cần sửa':'Xác nhận nhập '+count('ready')+' câu';
  }
  async function preview(records){
    const generation=++run;
    if(!Array.isArray(records)||!records.length)throw new Error('Tệp JSON cần chứa danh sách câu hỏi.');
    ready=null;applyButton.hidden=true;output.textContent='Đang kiểm tra câu hỏi…';
    const rows=[],seen=new Set();
    for(let i=0;i<records.length;i+=100){
      const response=await api('bank/preview',records.slice(i,i+100));if(generation!==run)return;
      for(const row of response.rows){
        if(row.key && seen.has(row.key)&&row.status==='ready')row.status='duplicate';
        if(row.key)seen.add(row.key);rows.push(row);
      }
    }
    ready={rows,records};page=Math.min(page,Math.floor((records.length-1)/20));drawPreview();
  }
  // Errors show in the preview box, where the owner is looking, not in a toast.
  const showError=message=>{const p=document.createElement('p');p.setAttribute('role','alert');p.className='form-error';p.textContent=message;output.replaceChildren(p);};
  submit('#import',async data=>{
    let records;
    try{records=JSON.parse(await data.get('file').text());}catch(error){reset();showError('Tệp JSON không hợp lệ: '+error.message);return;}
    if(data.get('chapter')&&Array.isArray(records))records=records.map(q=>q&&typeof q==='object'?{...q,chapter:data.get('chapter'),sources:q.chapter===data.get('chapter')?q.sources:[]}:q);
    try{await preview(records);}catch(error){showError(error.message);}
  });
  applyButton.addEventListener('click',async()=>{
    if(!ready||applyButton.disabled)return;
    const data=ready.records.filter((_,i)=>ready.rows[i].status==='ready');
    const controls=[...form.querySelectorAll('button,input,select,textarea')];
    const disabled=controls.map(el=>el.disabled);controls.forEach(el=>el.disabled=true);
    let saved=0,duplicates=0;
    try{
      for(let i=0;i<data.length;i+=100){const result=await api('bank',data.slice(i,i+100));saved+=Number(result.saved)||0;duplicates+=Number(result.duplicates)||0;}
      const skipped=ready.rows.filter(r=>r.status==='invalid').length;
      await refresh();toast('Đã nhập '+saved+' câu'+(duplicates?', bỏ qua '+duplicates+' câu trùng':'')+(skipped?', bỏ qua '+skipped+' câu cần sửa':'')+'.');
    }catch(error){output.insertAdjacentHTML('afterbegin','<p role="alert">'+esc(error.message)+' Các câu đã nhập sẽ được bỏ qua khi thử lại.</p>');}
    finally{controls.forEach((el,i)=>el.disabled=disabled[i]);}
  });
}
function revisionRows(q){
  if(!q)return [];
  const keys=new Set(answerIds(q.correct)),choices=new Map(q.options.map(o=>[o.id,o]));
  const options=items=>items.map(o=>(keys.has(o.id)?'✓ ':'')+o.text).join('\n');
  const rows=[['Đề bài',q.prompt],['Chương',chapterName(q.chapter)],['Nhóm',tierLabel(q.tier)]];
  if(q.parts)q.parts.forEach((p,i)=>{
    rows.push(['Ý '+(i+1),p.text],['Lựa chọn ý '+(i+1),options(p.optionIds.map(id=>choices.get(id)))],['Lý do ý '+(i+1),p.explanation||'']);
  });
  else if(q.options.length)rows.push(['Lựa chọn và đáp án',options(q.options)]);
  rows.push(['Giải thích',q.explanation||''],['Mã câu',q.code||''],['Ý chính',(q.key_points||[]).join('\n')],['Nguồn',(q.sources||[]).map(id=>state.documents.find(d=>d.id===id)?.title||id).join('\n')]);
  return rows;
}
function mountEditHistory(id){
  const log=main.querySelector('[data-edit-log]');if(!log)return;
  log.addEventListener('toggle',async()=>{
    if(!log.open||log.dataset.loaded)return;
    log.dataset.loaded='1';const box=log.querySelector('div');
    try{const rows=await api('question-edits/'+encodeURIComponent(id));
      box.innerHTML=rows.length?rows.map(r=>'<details data-revision="'+esc(r.id)+'"><summary>'+esc(new Date(r.created).toLocaleString('vi-VN'))+' · '+esc(r.reason)+'</summary><div aria-live="polite"></div></details>').join(''):'<p>Chưa có lần chỉnh sửa nào được ghi nhận.</p>';
      box.querySelectorAll('[data-revision]').forEach(detail=>detail.ontoggle=async()=>{
        if(!detail.open||detail.dataset.loaded)return;
        const target=detail.querySelector('div');detail.dataset.loaded='1';target.textContent='Đang đối chiếu…';
        try{
          const pair=await api('question-edits/'+encodeURIComponent(id)+'/'+detail.dataset.revision);
          const before=new Map(revisionRows(pair.before)),after=new Map(revisionRows(pair.after));
          const changes=[...new Set([...before.keys(),...after.keys()])].filter(key=>before.get(key)!==after.get(key));
          target.innerHTML=changes.length?changes.map(key=>'<h4>'+esc(key)+'</h4><div class="compare-columns"><section><strong>Trước khi sửa</strong><p style="white-space:pre-wrap">'+esc(before.get(key)||'Trống')+'</p></section><section><strong>Sau khi sửa</strong><p style="white-space:pre-wrap">'+esc(after.get(key)||'Trống')+'</p></section></div>').join(''):'<p>Nội dung trước và sau giống nhau.</p>';
        }catch(error){delete detail.dataset.loaded;target.textContent=error.message;}
      });
    }catch(error){delete log.dataset.loaded;box.textContent=error.message;}
  });
}
const editLogMarkup='<details data-edit-log><summary>Lịch sử chỉnh sửa</summary><div aria-live="polite"></div></details>';
let activeEditorialPart=null;
function focusMarkedPart(q){
  if(!activeEditorialPart||activeEditorialPart.id!==q.id)return;
  const part=activeEditorialPart.part;
  const target=part>=0?main.querySelector('[name="part-'+part+'"]'):main.querySelector('[name=prompt]');
  if(target)requestAnimationFrame(()=>{
    if(target.isConnected){target.focus({preventScroll:true});target.scrollIntoView({block:'center'});}
  });
  activeEditorialPart=null;
}
function mountEditorialQueue(panel){
  const listNode=panel.querySelector('[data-flag-list]'), filter=panel.querySelector('[name=flagStatus]');
  let generation=0,page=0;
  async function load(){
    const n=++generation;listNode.setAttribute('aria-busy','true');
    try{
      const rows=await api('editorial?status='+filter.value+'&page='+page);if(n!==generation||!listNode.isConnected)return;
      listNode.innerHTML=rows.items.map(r=>{
        const context=esc(chapterName(r.chapter))+(r.part>=0?' · Ý '+(r.part+1):'');
        const source=sourceLinks(r.sources);
        return '<article class="card"><small>'+context+' · '+esc(new Date(r.created).toLocaleDateString('vi-VN'))+'</small><h3>'+esc(r.prompt)+'</h3>'+(r.part_text?'<p>'+esc(r.part_text)+'</p>':'')+'<p><strong>Ghi chú</strong> · '+esc(r.note)+'</p>'+(source?'<div class="actions">'+source+'</div>':'')+(r.kind?'<div class="actions"><a class="btn" data-edit-flag="'+esc(r.question)+'" data-part="'+r.part+'" href="#admin/'+esc(r.question)+'">Sửa đúng vị trí</a>'+link(r.kind==='essay'?'essayitem/'+r.question+'?mode=answer':'quizanswers/'+r.chapter+'?q='+r.question,'Xem câu gốc')+'</div>':'<p>Câu gốc đã được gỡ khỏi ngân hàng.</p>')+(r.closed?'<p><strong>Đã xử lý</strong> · '+esc(r.resolution)+'</p>':'<details><summary>Hoàn tất rà soát</summary><form data-close-note="'+esc(r.id)+'"><label>Kết quả đối chiếu<textarea name="resolution" rows="2" maxlength="2000" required></textarea></label><button type="submit">Xác nhận đã xử lý</button></form></details>')+'</article>';
      }).join('')||empty('Chưa có ghi chú ở trạng thái này.');
      if(page||rows.more)listNode.insertAdjacentHTML('beforeend','<nav class="pager"><button type="button" data-flag-page="-1" '+(!page?'disabled':'')+'>Trang trước</button><button type="button" data-flag-page="1" '+(!rows.more?'disabled':'')+'>Trang sau</button></nav>');
    }catch(error){if(n===generation)listNode.innerHTML='<p role="alert">'+esc(error.message)+'</p><button data-flag-retry>Thử lại</button>';}
    finally{if(n===generation)listNode.removeAttribute('aria-busy');}
  }
  filter.onchange=()=>{page=0;load();};
  listNode.addEventListener('click',e=>{
    const edit=e.target.closest('[data-edit-flag]');if(edit){activeEditorialPart={id:edit.dataset.editFlag,part:Number(edit.dataset.part)};return;}
    const nav=e.target.closest('[data-flag-page]');if(nav){page+=Number(nav.dataset.flagPage);load();}
    if(e.target.closest('[data-flag-retry]'))load();
  });
  listNode.addEventListener('submit',async e=>{
    const form=e.target.closest('[data-close-note]');if(!form)return;e.preventDefault();
    const b=form.querySelector('button');if(b.disabled)return;b.disabled=true;
    try{await api('editorial/'+form.dataset.closeNote,{resolution:form.elements.resolution.value},'PATCH');await load();toast('Đã đóng ghi chú sau khi đối chiếu.');}
    catch(error){b.disabled=false;toast(error.message);}
  });
  return load;
}
