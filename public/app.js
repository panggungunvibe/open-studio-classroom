import { teacherWorks } from './samples.js'
import { mountManager } from './manager.js'
import { mountIndex } from './work-index.js'
import { uploadFile } from './upload.js'
import { workCover } from './covers.js'
import { mountField, mountTrail } from './scene.js'

const $ = id => document.getElementById(id)
const pad = n=>String(n).padStart(2,'0')
const projector = new URLSearchParams(location.search).get('view')==='gallery'
let real=[],collection=[],submitted='',viewing=false
let noticeTimer,revision=0,editing=null
let source=null
const teachers=teacherWorks.map(w=>({...w,cover:workCover(w)}))
function setFragmentCover(fig,work){
  fig.querySelector('img').src=work.cover
  const ratio=work.coverRatio
  fig.style.setProperty('--image-ratio',ratio || 1.97)
  fig.style.setProperty('--image-width',Math.min(1,(ratio || 1.97)/1.6))
}
const constell=$('constellation')
const fragments=teachers.map((w,i)=>{
  const fig=document.createElement('figure');fig.className='fragment'
  const img=new Image();img.alt=''
  const cap=document.createElement('figcaption'),num=document.createElement('span')
  num.textContent='['+pad(i+1)+']';cap.append(num,'老师范例 · '+w.title)
  fig.append(img,cap);setFragmentCover(fig,w);constell.append(fig);return fig
})
let anim=0,tx=0,ty=0,fx=0,fy=0
const calm=matchMedia('(prefers-reduced-motion: reduce)')
function float(){
  anim=0
  if(viewing)return
  fx+=(tx-fx)*.13;fy+=(ty-fy)*.13
  fragments.forEach((f,i)=>{
    const d=calm.matches?0:[16,12,20,17,6,7,9,9][i]
    f.style.setProperty('--mx',fx*d+'px');f.style.setProperty('--my',fy*d+'px')
  })
  if(Math.abs(tx-fx)+Math.abs(ty-fy)>.004)anim=requestAnimationFrame(float)
}
window.addEventListener('pointermove',e=>{
  if(!viewing && !calm.matches && e.pointerType==='mouse'){
    tx=(e.clientX/innerWidth-.5)*2;ty=(e.clientY/innerHeight-.5)*2
    if(!anim)anim=requestAnimationFrame(float)
  }
})
mountTrail($('trail'))
function notice(t){
  clearTimeout(noticeTimer)
  const node=document.querySelector('.toast');node.hidden=false;node.textContent=t
  noticeTimer=setTimeout(()=>node.hidden=true,3200)
}
let titleTimer
function hover(title){
  clearTimeout(titleTimer)
  $('hover-title').textContent=title
  $('hover-title').classList.toggle('show',Boolean(title))
}
function currentWork(work,i,n){
  $('page-number').textContent=pad(i+1)+' / '+pad(n)
  if(!viewing || document.querySelector('dialog[open]'))return
  hover(work.title)
  titleTimer=setTimeout(()=>hover(''),1750)
}
const scene=mountField($('field'),{hover,change:currentWork,openMedia})
const index=mountIndex({dialog:$('index'),list:$('work-list'),onOpen:openMedia})
scene.visible(false)
function setWorks(items,focus){
  real=items
  $('count').textContent=pad(real.length)+' 件课堂作品'
  const students=real.map(w=>({...w,cover:workCover(w)}))
  collection=[...students,...teachers]
  index.update(students,teachers)
  const covers=collection.filter(w=>w.teacher || (w.author?.trim() && w.author.trim()!=='未署名'))
  fragments.forEach((fig,i)=>{
    const w=covers[i % covers.length]
    setFragmentCover(fig,w)
    fig.querySelector('figcaption').lastChild.textContent=(w.teacher?'老师范例 · ':'')+w.title
  })
  scene.setWorks(collection,focus)
}
function showEntry(){
  viewing=false;scene.visible(false);document.body.classList.remove('viewing')
  $('entrance').hidden=false;$('exhibition').hidden=true;document.querySelector('.pager').hidden=true
  $('status-text').textContent='投稿开放';$('hint-text').textContent=matchMedia('(pointer:coarse)').matches?'滑动浏览封面':'移动鼠标，探索画面'
  hover('')
}
function showGallery(focus){
  viewing=true;document.body.classList.add('viewing')
  $('entrance').hidden=true;$('exhibition').hidden=false;document.querySelector('.pager').hidden=false
  $('status-text').textContent='展场开放';$('hint-text').textContent='滚动穿行 · 点击封面查看作品';hover('')
  if(!collection.length)setWorks([])
  $('again-btn').textContent=submitted?'＋ 再投一件':'＋ 提交作品'
  scene.visible(true);scene.setWorks(collection,focus);$('index-btn').focus({preventScroll:true})
}
function openMedia(work){
  const dialog=$('media-dialog')
  const player=document.createElement(work.kind==='audio'?'audio':'video')
  player.controls=true
  player.playsInline=true
  player.preload='metadata'
  if(work.teacher && work.kind==='video')player.poster=work.cover
  player.src=work.url
  $('media-title').textContent=work.title
  $('media-author').textContent=work.teacher?'老师范例':'学生作品 / '+(work.author || '未署名')
  $('media-download').href=work.url
  $('media-download').download=work.filename || (work.teacher && work.kind==='video' ? work.title+'.mp4' : work.title)
  $('media-error').hidden=true
  player.addEventListener('error',()=>{$('media-error').hidden=false})
  $('media-stage').replaceChildren(player)
  dialog.showModal()
  player.play().catch(()=>{})
}
$('media-dialog').addEventListener('close',()=>{
  const player=$('media-stage').firstElementChild
  if(player){
    player.pause()
    player.removeAttribute('src')
    player.load()
    player.remove()
  }
})
$('browse-btn').onclick=()=>showGallery(submitted)
$('info-button').onclick=()=>$('info').showModal()
$('index-btn').onclick=()=>$('index').showModal()
$('prev').onclick=()=>scene.step(-1);$('next').onclick=()=>scene.step(1)
$('again-btn').onclick=()=>{
  showEntry()
  if(source)$(source==='file'?'work-file':'url').focus()
  else $('source-choices').querySelector('button').focus()
}
document.addEventListener('keydown',e=>{
  if(viewing&&!document.querySelector('dialog[open]')&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
    e.preventDefault();scene.step(['ArrowLeft','ArrowUp'].includes(e.key)?-1:1)
  }
})
for(const dlg of document.querySelectorAll('dialog')){
  dlg.querySelectorAll('.close,.dismiss').forEach(b=>b.onclick=()=>dlg.close())
  dlg.addEventListener('click',e=>{if(e.target===dlg){const r=dlg.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dlg.close()}})
}
async function sync(initial=false){
  const token=++revision
  try{
    const res=await fetch('/api/works',{cache:'no-store'})
    if(!res.ok)throw Error()
    const {works}=await res.json()
    if(token!==revision)return
    const firstLoad=initial || !collection.length
    const changed=real.length!==works.length || works.some((w,i)=>w.id!==real[i]?.id || w.updatedAt!==real[i]?.updatedAt)
    if(firstLoad || changed)setWorks(works,projector && viewing && works[0]?.id!==real[0]?.id ? works[0]?.id : undefined)
    else $('count').textContent=pad(real.length)+' 件课堂作品'
    if(firstLoad && projector && !editing && !viewing){
      showGallery(submitted)
      if(projector && new URLSearchParams(location.search).get('index')==='teachers'){
        index.select('teachers')
        $('index').showModal()
      }
    }
  }catch{if(token===revision)$('count').textContent='连接中断，正在重试'}
}
const form=$('submit-form')
const fileInput=$('work-file')
const manager=mountManager({dialog:$('manager'),list:$('my-list'),onEdit:beginEdit})
$('manage-btn').onclick=()=>manager.open()
$('cancel-edit').onclick=()=>{configureEditor(null);showEntry();manager.open()}

function configureEditor(work){
  editing=work
  form.reset()
  form.querySelectorAll('[aria-invalid]').forEach(input=>input.removeAttribute('aria-invalid'))
  if(work){
    $('author').value=work.author
    $('title').value=work.title
    $('url').value=work.filename?'':work.url
  }
  selectSource(work ? (work.filename?'file':'link') : null)
}
function beginEdit(work){
  configureEditor(work)
  showEntry()
  $('title').focus()
}
function fileMode(){return source==='file'}
function updateSource(){
  const file=fileMode()
  $('file-field').hidden=!file;$('link-field').hidden=file
  fileInput.required=file && !editing?.filename;fileInput.disabled=!file
  $('url').required=source==='link';$('url').disabled=source!=='link'
  $('file-name').textContent=fileInput.files[0]?.name || editing?.filename || 'Word、PPT、图片、视频等'
  $('file-limit').textContent=file && editing?.filename?'可以保留当前文件，也可以重新选择。':''
  $('form-error').textContent=''
}
function selectSource(next){
  source=next
  $('source-choices').hidden=Boolean(source)
  form.hidden=!source
  $('browse-btn').hidden=Boolean(editing)
  $('cancel-edit').hidden=!editing
  $('form-title').textContent=editing?'编辑作品':!source?'提交你的作品':fileMode()?'上传文件作品':'提交链接作品'
  $('form-description').textContent=!source?'选择一种方式，把你的作品带进展场。':'你的昵称会成为展场里的作品封面。'
  $('submit-btn').innerHTML=editing?'保存修改 <span aria-hidden="true">↗</span>':'提交并入场 <span aria-hidden="true">↗</span>'
  updateSource()
}
for(const choice of $('source-choices').querySelectorAll('[data-source]')){
  choice.onclick=()=>{
    selectSource(choice.dataset.source)
    $(fileMode()?'work-file':'url').focus({preventScroll:true})
  }
}
$('change-source').onclick=()=>{
  const previous=source
  selectSource(null)
  $('source-choices').querySelector('[data-source="'+previous+'"]').focus()
}
fileInput.addEventListener('change',updateSource)
form.onsubmit=async e=>{
  e.preventDefault()
  const button=$('submit-btn');if(button.disabled || !source)return
  const input=$('url'),error=$('form-error')
  error.textContent='';input.removeAttribute('aria-invalid')
  const file=fileMode()?fileInput.files[0]:null
  let href
  if(fileMode()){
    if((!file && !editing?.filename) || (file && !file.size)){
      error.textContent=!file?'请选择一个作品文件。':'请选择有内容的文件。'
      fileInput.setAttribute('aria-invalid','true');fileInput.focus();return
    }
  }else {
    try{
      const raw=input.value.trim()
      if(!raw || /\s/.test(raw))throw Error()
      const u=new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw)?raw:'https://'+raw)
      if(!['http:','https:'].includes(u.protocol)||!u.hostname.includes('.')||u.username||u.password)throw Error()
      href=u.href
    }catch{error.textContent='请粘贴一个有效的作品网页链接。';input.setAttribute('aria-invalid','true');input.focus();return}
  }
  const author=$('author').value.trim(),title=$('title').value.trim()
  for(const field of [$('author'),$('title')]){
    if(!field.value.trim()){
      error.textContent=field.id==='author'?'请填写你的昵称。':'请填写作品名字。'
      field.setAttribute('aria-invalid','true');field.focus();return
    }
  }
  const editedId=editing?.id
  button.disabled=true;button.textContent=file?'正在上传…':'正在保存…'
  $('manage-btn').disabled=true;$('cancel-edit').disabled=true
  $('browse-btn').disabled=true;$('change-source').disabled=true
  const fields=[...form.querySelectorAll('input:not(:disabled)')]
  fields.forEach(field=>field.disabled=true)
  const progress=$('upload-progress');progress.value=0;progress.hidden=!file
  try{
    let result
    if(file){
      result=await uploadFile(file,author,title,percent=>{
        progress.value=percent
        button.textContent=percent===100?'正在保存…':'正在上传 '+percent+'%'
      },editedId)
    }else{
      const endpoint=editedId?'/api/works/'+encodeURIComponent(editedId):'/api/works'
      const res=await fetch(endpoint,{method:editedId?'PATCH':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:href,author,title})})
      result=await res.json()
      if(!res.ok)throw Error(result.error || '提交失败，请重试。')
    }
    revision++;submitted=result.work.id
    const items=real.some(w=>w.id===submitted)
      ? real.map(w=>w.id===submitted?result.work:w)
      : [result.work,...real]
    setWorks(items,submitted)
    showGallery(submitted)
    notice(editedId?'修改已保存，作品封面已更新。':result.duplicate?'这个链接已收录，已定位到作品。':'作品已入场，点击封面即可查看。')
    configureEditor(null)
    sync()
  }catch(err){error.textContent=err instanceof TypeError?'未能连接作品库，请检查网络后重试。':err.message}
  finally{
    fields.forEach(field=>field.disabled=false)
    progress.hidden=true
    $('manage-btn').disabled=false;$('cancel-edit').disabled=false;$('browse-btn').disabled=false;$('change-source').disabled=false
    if(!error.textContent)updateSource()
    button.disabled=false
    button.innerHTML=editing?'保存修改 <span aria-hidden="true">↗</span>':'提交并入场 <span aria-hidden="true">↗</span>'
  }
}
$('submit-form').addEventListener('input',e=>{e.target.removeAttribute('aria-invalid');$('form-error').textContent=''})
configureEditor(null);showEntry();sync(true)
setInterval(()=>{if(!document.hidden)sync()},5000)
window.addEventListener('focus',()=>{if(collection.length)sync()})
