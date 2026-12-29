export const isColor = value => /^#[0-9a-f]{6}$/i.test(value||'')
export const backgrounds = [null,'#efefee','#f5e6db','#fae4cc','#fff2a8','#dbeddb','#d3e5ff','#e8deee','#f5e0e9','#ffe2dd']

export function pickColor(title, initial, apply){
  const dialog=document.createElement('dialog')
  dialog.className='block-dialog custom-color'
  dialog.setAttribute('aria-label',title)
  const heading=document.createElement('strong')
  heading.textContent=title
  const form=document.createElement('form'),picker=document.createElement('input'),hex=document.createElement('input')
  picker.type='color'
  picker.setAttribute('aria-label','色を選択')
  picker.value=isColor(initial)?initial:'#7952dc'
  hex.type='text'
  hex.maxLength=7
  hex.pattern='#?[0-9a-fA-F]{6}'
  hex.required=true
  hex.value=picker.value
  hex.setAttribute('aria-label','カラーコード')
  hex.title='例 #3979D1'
  picker.oninput=()=>{hex.value=picker.value}
  hex.oninput=()=>{if(hex.validity.valid)picker.value='#'+hex.value.replace(/^#/,'')}
  const cancel=document.createElement('button'),confirm=document.createElement('button')
  cancel.type='button'
  cancel.textContent='キャンセル'
  cancel.onclick=()=>dialog.close()
  confirm.type='submit'
  confirm.className='primary'
  confirm.textContent='適用'
  form.onsubmit=e=>{
    e.preventDefault()
    const color='#'+hex.value.replace(/^#/,'').toLowerCase()
    if(isColor(color)){dialog.close();apply(color)}
  }
  dialog.onclose=()=>dialog.remove()
  form.append(picker,hex,cancel,confirm)
  dialog.append(heading,form)
  document.body.append(dialog)
  dialog.showModal()
  hex.focus();hex.select()
}
