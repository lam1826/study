// Private notes retain the original row text even when an editor later revises it.
function editorialMarkButton(q,part=-1){
  return '<button type="button" class="link editorial-flag" data-note-question="'+esc(q.id)+'" data-note-part="'+part+'" aria-label="Đánh dấu cần kiểm tra '+(part<0?'câu hỏi':'ý '+(part+1))+'">Đánh dấu cần kiểm tra</button>';
}
document.addEventListener('click',event=>{
  const trigger=event.target.closest?.('[data-note-question]');
  if(!trigger)return;
  const {noteQuestion:question,notePart}=trigger.dataset, part=Number(notePart);
  const dialog=document.createElement('dialog');
  dialog.className='editorial-dialog';
  dialog.setAttribute('aria-labelledby','note-title');
  dialog.innerHTML='<form><h2 id="note-title">'+(part<0?'Kiểm tra lại câu hỏi':'Kiểm tra lại ý '+(part+1))+'</h2><label>Điều cần đối chiếu<textarea name="note" rows="4" required maxlength="2000" placeholder="Ví dụ: đáp án khác với ví dụ trong bài giảng"></textarea></label><p role="status"></p><div class="actions"><button type="button" data-cancel>Hủy</button><button type="submit" class="primary">Lưu ghi chú</button></div></form>';
  document.body.append(dialog);dialog.showModal();dialog.querySelector('textarea').focus();
  const id=crypto.randomUUID(),cancel=dialog.querySelector('[data-cancel]'),form=dialog.querySelector('form');
  dialog.addEventListener('close',()=>{dialog.remove();if(trigger.isConnected)trigger.focus({preventScroll:true});},{once:true});
  cancel.addEventListener('click',()=>dialog.close());
  form.addEventListener('submit',async ev=>{
    ev.preventDefault();const button=form.querySelector('[type=submit]');
    if(button.disabled)return;
    button.disabled=true;
    try{await api('editorial',{id,question,part,note:form.elements.note.value});dialog.close();toast('Đã lưu ghi chú cần kiểm tra.');}
    catch(error){form.querySelector('[role=status]').textContent=error.message;button.disabled=false;}
  });
});
