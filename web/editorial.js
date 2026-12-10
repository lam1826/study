// Private notes retain the original row text even when an editor later revises it.
// Named "Báo lỗi nội dung" so it is not confused with the quiz bookmark "⚐ Đánh dấu".
function editorialMarkButton(q,part=-1){
  return '<button type="button" class="link editorial-flag" data-note-question="'+esc(q.id)+'" data-note-part="'+part+'" aria-label="Báo lỗi nội dung '+(part<0?'câu hỏi':'ý '+(part+1))+'">Báo lỗi nội dung</button>';
}
document.addEventListener('click',event=>{
  const trigger=event.target.closest?.('[data-note-question]');
  if(!trigger)return;
  const {noteQuestion:question,notePart}=trigger.dataset, part=Number(notePart);
  const dialog=document.createElement('dialog');
  dialog.className='editorial-dialog';
  dialog.setAttribute('aria-labelledby','note-title');
  dialog.innerHTML='<form><h2 id="note-title">'+(part<0?'Báo lỗi nội dung câu hỏi':'Báo lỗi nội dung ý '+(part+1))+'</h2><label>Điều cần đối chiếu<textarea name="note" rows="4" required maxlength="2000" placeholder="Ví dụ: đáp án khác với ví dụ trong bài giảng"></textarea></label><p role="status"></p><div class="actions"><button type="button" data-cancel>Hủy</button><button type="submit" class="primary">Gửi báo lỗi</button></div></form>';
  document.body.append(dialog);dialog.showModal();dialog.querySelector('textarea').focus();
  const id=attemptEditId(),cancel=dialog.querySelector('[data-cancel]'),form=dialog.querySelector('form');
  dialog.addEventListener('close',()=>{dialog.remove();if(trigger.isConnected)trigger.focus({preventScroll:true});},{once:true});
  cancel.addEventListener('click',()=>dialog.close());
  form.addEventListener('submit',async ev=>{
    ev.preventDefault();const button=form.querySelector('[type=submit]');
    if(button.disabled)return;
    button.disabled=true;
    try{await api('editorial',{id,question,part,note:form.elements.note.value});dialog.close();toast('Đã gửi báo lỗi nội dung.');}
    catch(error){form.querySelector('[role=status]').textContent=error.message;button.disabled=false;}
  });
});
