import { from as sourceMatches,label as sourceLabel,scanNas,storagePanel } from './sources.js'
import { collapse } from './library-model.js'
import { createStudy } from './study.js'
import { $, api, path, button, el, dialog, closeDialog, toast, safe, put, percent, web } from './common.js'
import { search,prepare,invalidate,issueOrder } from './discovery.js'
import { categories,auditCategory,bookTopics } from './classify.js'
import { importBook } from './import.js'
import { read, active } from './reader.js'
import { setupUpdates } from './update.js'
import {disconnect} from './obsidian.js'
import { drawRooms,finishButton } from './rooms.js'
import { journal,dayKey } from './journal.js'

let books=[], preview, category='', limit=48, busy=false, loading=false, cloud=false
const samples={
  night:{file:'night.epub',title:'夜行書店',subject:'短篇小說'},
  tide:{file:'tide.pdf',title:'潮汐手帖',subject:'自然'},
  echo:{file:'echo.mobi',title:'山的回聲',subject:'登山'}
}
let room='home',data=journal([],new Map())
const startRead=(b,clip,edit=false,hit)=>read(b,refresh,{clip,edit,hit,finish:()=>finishButton(b,data)})
const scenes=[
  {id:'whale',name:'雲海鯨書房',line:'坐上飛鯨，去雲上讀一章。'},
  {id:'train',name:'深夜書店列車',line:'下一站，是故事還沒讀完的地方。'},
  {id:'ocean',name:'海底藏書館',line:'在水母的微光裡，慢慢翻頁。'}
]
function preference(setting,value){
  const key='gimmy-books:'+location.pathname+':'+setting
  try{
    if(value===undefined)return localStorage.getItem(key)
    localStorage.setItem(key,value)
  }catch{} // Viewing still works when the browser blocks preference storage.
}
let sceneIndex=Math.max(0,scenes.findIndex(s=>s.id===preference('scene')))
function setScene(index){
  sceneIndex=(index+scenes.length)%scenes.length
  const scene=scenes[sceneIndex]
  document.body.dataset.scene=scene.id
  document.querySelector('meta[name=theme-color]').content=getComputedStyle(document.body).getPropertyValue('--paper').trim()
  $('sceneList').querySelector('span').textContent=scene.name
  $('sceneList').setAttribute('aria-label','切換場景，目前為'+scene.name)
  if($('welcomeText'))$('welcomeText').textContent=scene.line
  preference('scene',scene.id)
}
$('scenePrev').onclick=()=>setScene(sceneIndex-1)
$('sceneNext').onclick=()=>setScene(sceneIndex+1)
$('sceneList').onclick=()=>{
  const list=el('div',null,'sceneChoices')
  scenes.forEach(({id,name,line},i)=>{
    const option=button('',()=>{setScene(i);closeDialog()})
    const img=el('img'),label=el('span')
    img.src='./'+id+'.webp'
    img.alt=''
    label.append(el('strong',name),el('span',line))
    option.setAttribute('aria-pressed',String(i===sceneIndex))
    option.append(img,label)
    list.append(option)
  })
  dialog('切換書房主題',list)
}
setScene(sceneIndex)
const show=id=>{
  for(const name of ['login','notice','library'])$(name).hidden=name!==id
  const destination=id==='login'?document.querySelector('.scene'):$('hero')
  if(destination && destination!==$('scenery').parentElement)destination.append($('scenery'))
  $('importMenu').hidden=id!=='library'
}

// One download for both appearances of a book, even across re-renders.
const covers=new Map()
// Bound simultaneous reads on mobile. Drop work for off-screen tiles before
// asking Drive for a blob. A shared promise covers multiple uses of one book.
const pendingTiles=new Set()
let inflight=0
function drainTiles(){
  while(inflight<5&&pendingTiles.size){
    const tile=pendingTiles.values().next().value
    pendingTiles.delete(tile)
    if(!tile.isConnected)continue
    obs.unobserve(tile)
    inflight++
    paintCover(tile).finally(()=>{inflight--;drainTiles()})
  }
}
const obs=new IntersectionObserver(entries=>{
  for(const {isIntersecting,target} of entries){
    if(isIntersecting&&target.isConnected)pendingTiles.add(target)
    else pendingTiles.delete(target)
  }
  drainTiles()
},{rootMargin:'150px'})
async function paintCover(target){
  const key=target.dataset.cacheKey
  let entry=covers.get(key)
  if(!entry){
    entry={pending:api(target.dataset.url,{blob:true})}
    covers.set(key,entry)
  }
  try {
    const blob=await entry.pending
    if(!target.isConnected||entry!==covers.get(key))return
    entry.url??=URL.createObjectURL(blob)
    const img=el('img')
    img.alt=''
    img.src=entry.url
    await img.decode()
    if(target.isConnected&&entry===covers.get(key))target.replaceChildren(img)
  } catch {
    if(entry===covers.get(key)){
      if(entry.url)URL.revokeObjectURL(entry.url)
      covers.delete(key)
    }
  }
}
function bookCover(book){
  const kind=book.title==='夜行書店'?'night':book.title==='山的回聲'?'echo':['night','tide','echo','clay'][parseInt(book.id[0],16)%4]
  const cover=el('span',null,'cover '+kind)
  if(book.cover) {
    cover.dataset.url=path(book)+'/cover'
    cover.dataset.cacheKey=cover.dataset.url+'@'+(book.coverKey||'')
    obs.observe(cover)
  }
  cover.append(el('b',book.title))
  return cover
}
let groups=[{id:'shelf',name:'我的書架',books:[]}],view='all',saving=false
let picking=false,results=[]
const picked=new Set()
function resetBatch(){
  picking=false
  picked.clear()
}
function toggleBatch(){
  if(picking)resetBatch()
  else picking=true
  render()
}
$('selectBooks').onclick=$('cancelBatch').onclick=toggleBatch
$('clearSelection').onclick=()=>{picked.clear();paintSelection()}
$('selectAll').onchange=()=>{
  for(const id of results){
    if($('selectAll').checked)picked.add(id)
    else picked.delete(id)
  }
  paintSelection()
}
function paintSelection(){
  if(!picking)return
  const total=results.length,n=results.filter(id=>picked.has(id)).length
  $('batchGroup').hidden=!web||picked.size<2
  $('selectAll').disabled=!total
  $('selectAll').checked=total>0&&n===total
  $('selectAll').indeterminate=n>0&&n<total
  $('allLabel').textContent='全選結果 '+total
  $('selectedCount').textContent='已選 '+picked.size+' 本'
  $('clearSelection').disabled=$('batchShelf').disabled=$('batchLists').disabled=!picked.size
  for(const b of $('cards').querySelectorAll('[data-pick]')){
    b.setAttribute('aria-checked',String(picked.has(b.dataset.pick)))
  }
}
function setBatchUI(list){
  $('selectBooks').hidden=view!=='all'||!books.length
  if($('selectBooks').hidden)resetBatch()
  if(picking){
    const live=new Set(books.map(b=>b.id))
    for(const id of picked)if(!live.has(id))picked.delete(id)
  }
  results=picking?list.map(b=>b.id):[]
  $('selectBooks').setAttribute('aria-pressed',String(picking))
  $('batch').hidden=!picking
  document.body.classList.toggle('picking',picking)
}
function pick(id){
  if(picked.has(id))picked.delete(id)
  else picked.add(id)
  paintSelection()
}
function addBatch(group,name){
  if(!picked.size)return
  const dest=group?.name||name.trim()
  const existing=new Set(group?.books)
  const added=[...picked].filter(id=>!existing.has(id)).length
  return saveGroup({op:'batch',id:group?.id,name,books:[...picked]},()=>{
    if($('dialog').open)closeDialog()
    resetBatch()
    toast(added?'已加入「'+dest+'」'+added+' 本，重複的書已略過':'所選書籍都已在「'+dest+'」')
  })
}
$('batchShelf').onclick=safe(()=>addBatch(groups[0]))
$('batchLists').onclick=()=>{
  const options=el('div',null,'listChoices')
  for(const group of groups.slice(1)){
    const added=group.books.filter(id=>picked.has(id)).length
    const option=button('',()=>addBatch(group))
    option.disabled=added===picked.size
    option.append(icon(option.disabled?'check':'add'),el('span',group.name),
      el('small',option.disabled?'已全部加入':added?'已有 '+added+' 本':group.books.length+' 本'))
    options.append(option)
  }
  const create=button('新增清單',()=>listForm(null,null,true),'primary')
  dialog('將 '+picked.size+' 本書加入清單',el('p','選擇一份清單，已在清單中的書會自動略過。'),options,create)
}
function toRoom(name){
  resetBatch()
  room=name
  render()
  window.scrollTo(0,0)
}
$('goHome').onclick=()=>toRoom('home')
function updateDay(){
  if(room==='home'&&!$('library').hidden&&!document.hidden&&!active()&&!$('dialog').open&&
     $('homeFeed').dataset.day!==dayKey())render()
}
document.addEventListener('visibilitychange',updateDay)
setInterval(updateDay,60000)
$('goClips').onclick=()=>toRoom('clips')
$('goMe').onclick=()=>toRoom('me')
function switchView(id,sort='active',filter='',query=''){
  resetBatch()
  view=id
  $('sort').value=sort
  $('query').value=$('originFilter').value=$('format').value=$('series').value=category=''
  category=filter
  $('query').value=query
  limit=48
  toRoom('catalog')
}
$('allBooks').onclick=()=>switchView('all')
$('myShelf').onclick=()=>switchView('shelf')
$('lists').onchange=()=>switchView($('lists').value||'all')
$('newList').onclick=()=>listForm()
$('editList').onclick=()=>listForm(null,groups.find(l=>l.id===view))

function destinations(){
  const versions=new Map(books.map(b=>[b.id,b.edition?.id||b.id]))
  const countGroup=g=>new Set(g.books.map(id=>versions.get(id)).filter(Boolean)).size
  const [shelf,...lists]=groups
  lists.sort((a,b)=>a.name.localeCompare(b.name,'zh-TW',{numeric:true}))
  const current=groups.find(l=>l.id===view)
  if(!current)view='all'
  for(const [id,name,n] of [['myShelf','shelf',countGroup(shelf)],['allBooks','all',new Set(versions.values()).size]]){
    $(id).setAttribute('aria-pressed',String(room==='catalog'&&view===name))
    $(id).querySelector('small').textContent=n
  }
  const placeholder=new Option(lists.length?'書籍清單  ·  '+lists.length:'書籍清單','',false,!current||view==='shelf')
  placeholder.disabled=true
  $('lists').replaceChildren(placeholder,
    ...lists.map(l=>new Option(l.name+'  ·  '+countGroup(l),l.id,false,view===l.id)))
  $('lists').disabled=!lists.length
  $('editList').hidden=!current||view==='shelf'
  return current
}
function groupError(message){
  if(!$('dialog').open)return toast(message)
  const error=el('p',message,'danger')
  error.setAttribute('role','alert')
  $('content').querySelector('[role=alert]')?.remove()
  $('content').append(error)
}
async function saveGroup(change,onSuccess){
  if(saving||busy||loading||active())return groupError('正在同步，請稍後再試')
  saving=true
  const modal=$('dialog').open
  const prevent=e=>e.preventDefault()
  const target=modal?$('dialog'):$('library')
  if(modal)$('dialog').addEventListener('cancel',prevent)
  if(!modal)$('importMenu').inert=true
  target.inert=true
  target.setAttribute('aria-busy','true')
  try{
    groups=await put('/api/collections',change)
    onSuccess()
    render()
  }catch(e){
    groupError(e.message)
  }finally{
    if(!modal)$('importMenu').inert=false
    target.inert=false
    target.removeAttribute('aria-busy')
    if(modal)$('dialog').removeEventListener('cancel',prevent)
    saving=false
  }
}
function listForm(book,list,batch=false){
  const field=el('input'),form=el('form',null,'listForm')
  field.placeholder='例如，週末想讀'
  field.setAttribute('aria-label','清單名稱')
  field.maxLength=40
  field.required=true
  field.value=list?.name||''
  const submit=el('button',list?'儲存名稱':book||batch?'建立並加入':'建立清單','primary')
  submit.type='submit'
  form.append(field,submit)
  form.onsubmit=safe(e=>{
    e.preventDefault()
    if(batch)return addBatch(null,field.value)
    return saveGroup({op:list?'rename':'create',id:list?.id,name:field.value,book:book?.id},()=>{
      closeDialog()
      toast(list?'已更新清單名稱':book?'已加入「'+field.value.trim()+'」':'已建立「'+field.value.trim()+'」')
    })
  })
  const controls=[]
  if(list)controls.push(button('刪除清單',()=>{
    dialog('刪除「'+list.name+'」？',el('p','只會刪除這份清單。書籍、閱讀進度、畫線和筆記都會保留。'),
      button('取消',closeDialog),button('確定刪除',()=>saveGroup({op:'delete',id:list.id},()=>{
        closeDialog()
        view='all'
        toast('已刪除清單')
      }),'danger'))
  },'danger'))
  dialog(list?'管理清單':'新增清單',el('p',batch?'建立後加入所選的 '+picked.size+' 本書。':book?'建立後將《'+book.title+'》加入這份清單。':'清單名稱'),form,...controls)
  field.focus()
}
function icon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const use=document.createElementNS(svg.namespaceURI,'use')
  use.setAttribute('href','#'+name)
  svg.setAttribute('aria-hidden','true')
  svg.append(use)
  return svg
}
function chooseLists(book){
  const options=el('div',null,'listChoices')
  for(const group of groups.slice(1)){
    const {id,name}=group
    const included=group.books.includes(book.id)
    const option=button('',()=>saveGroup({op:'set',id,book:book.id,included:!included},()=>{
      const top=$('dialog').scrollTop
      chooseLists(book)
      $('dialog').scrollTop=top
    }))
    option.setAttribute('aria-pressed',String(included))
    option.append(icon(included?'check':'add'),el('span',name),el('small',group.books.length+' 本'))
    options.append(option)
  }
  const actions=el('div',null,'actions')
  actions.append(button('新增清單',()=>listForm(book)),button('完成',closeDialog,'primary'))
  dialog('加入書籍清單',el('p','《'+book.title+'》'),options,
    el('p',options.childElementCount?'可加入多份清單。再點一次即可移出，變更會自動儲存。':'先建立一份清單，就能把這本書放進去。'),actions)
}
function bookActions(book,edit,onShelf){
  const row=el('div',null,'bookActions')
  const lists=button('',()=>chooseLists(book),'addToList')
  lists.title='加入書籍清單'
  lists.setAttribute('aria-label',lists.title+' · '+book.title)
  lists.append(icon('listAdd'))
  const shelf=button('',()=>saveGroup({op:'set',id:'shelf',book:book.id,included:!onShelf},()=>{
    toast(onShelf?'已移出我的書架，書籍仍在全部書庫':'已加入我的書架')
  }),'shelfToggle')
  shelf.setAttribute('aria-pressed',String(onShelf))
  shelf.title=onShelf?'移出我的書架':'加入我的書架'
  shelf.setAttribute('aria-label',shelf.title+' · '+book.title)
  shelf.append(icon(onShelf?'check':'add'))
  row.append(edit,lists,shelf)
  return row
}
function card(book,onShelf) {
  const box=el('article'),open=button('',()=>startRead(book),'book')
  open.setAttribute('aria-label','閱讀 '+book.title)
  open.title=book.title
  const info=el('span',null,'bookInfo')
  info.append(el('strong',book.title),el('span',book.author||'作者未詳','author'))
  if(cloud&&sourceLabel(book))info.append(el('span',sourceLabel(book),'sourceTag'))
  open.append(bookCover(book),info)
  if(book.topics?.length)info.append(el('span',book.topics.map(t=>'#'+t).join(' '),'bookTopics'))
  if (book.series) {
    const series=el('span',null,'series')
    if (book.volume) series.append(el('b',String(book.volume).padStart(2,'0')))
    series.append(el('span',book.series))
    info.append(series)
  }
  const line=el('span',null,'detail')
  line.append(el('small',book.format.toUpperCase()),el('span',data.finished[book.id]?'已讀完':book.position ? percent(book.position.fraction) : '未讀'))
  if(cloud&&onShelf){
    const badge=el('small','已下載','offlineBadge')
    badge.dataset.cachedBook=book.id
    badge.hidden=!cached.has(book.id)
    info.append(badge)
  }
  const edit=button(book.category+'  ›',()=>manage(book),'category')
  edit.title='變更分類或管理書籍'
  const progress=el('progress')
  progress.max=1;progress.value=book.position?.fraction||0
  progress.setAttribute('aria-label','閱讀進度')
  const detail=el('span',null,'bookProgress')
  detail.append(line,progress)
  open.append(detail)
  if(picking){
    open.dataset.pick=book.id
    open.setAttribute('role','checkbox')
    open.setAttribute('aria-label','選取 '+book.title)
    open.onclick=()=>pick(book.id)
    const check=el('span',null,'pickBox')
    check.append(icon('check'))
    open.append(check)
    box.append(open)
  }else{
    box.append(open,bookActions(book,edit,onShelf))
    if(web){
      const details=button('',()=>study.details(book),'bookDetails')
      details.title='書籍資訊'
      details.setAttribute('aria-label','書籍資訊 · '+book.title)
      details.append(icon('info'))
      box.append(details)
      if(book.edition)line.firstChild.append(' ＋')
      if(book.rating)info.append(el('span','★ '+book.rating,'bookStars'))
    }
  }
  return box
}

let layout=preference('layout')
function displayLayout(){
  const selected=layout==='rows'||layout==='grid'?layout:books.length<3?'rows':'grid'
  $('cards').className=selected
  for(const id of ['rows','grid'])$(id).setAttribute('aria-pressed',String(id===selected))
}
for(const id of ['rows','grid'])$(id).onclick=()=>{
  layout=id
  preference('layout',layout)
  displayLayout()
}
function feature(book,current){
  const browse=!book&&current
  const cover=$('featured'),meter=$('meter'),title=book?.title||(browse?'挑一本想讀的書':'從這一頁開始')
  const split=title.match(/^(.{1,16})[：:]\s*(.+)$/u)
  cover.hidden=!book
  cover.replaceChildren()
  if(book){
    cover.append(bookCover(book))
    cover.setAttribute('aria-label','開啟《'+book.title+'》')
    cover.onclick=safe(()=>startRead(book))
  }
  $('kicker').textContent=book?(book.position?'接續閱讀':current?.name||'最新匯入'):browse?current.name:'歡迎來到吉米書房'
  $('headline').textContent=split?.[1]||title
  $('headline').title=title
  $('tagline').hidden=!split
  $('tagline').textContent=split?.[2]||''
  $('subtitle').textContent=book?[book.author,book.category,book.format.toUpperCase()].filter(Boolean).join('  ·  '):
    browse?(view==='shelf'?'在全部書庫按「＋」，把想讀的書放到這裡。':'在書籍旁按清單圖示，加入這份清單。'):
    cloud?'把書放進 Drive 的「吉米書房」資料夾，再按「更新書架」。':'匯入 EPUB、PDF 或 MOBI，開始你的藏書。'
  meter.hidden=!book?.position
  if(book?.position){
    meter.querySelector('progress').value=book.position.fraction||0
    meter.querySelector('span').textContent=percent(book.position.fraction)
  }
  $('heroAction').querySelector('span').textContent=book?(book.position?'接著讀':'開始閱讀'):browse?'到全部書庫':cloud?'掃描新書':'匯入書籍'
  $('heroAction').onclick=safe(()=>book?startRead(book):browse?switchView('all'):cloud?$('refresh').click():$('files').click())
}
function manage(book) {
  const select=el('select')
  select.setAttribute('aria-label','變更分類')
  for (const name of categories) select.add(new Option(name,name,false,name===book.category))
  const label=book.reason==='手動指定'?'手動指定':book.reason?'分類關鍵字「'+book.reason+'」':'線索不足，可手動選擇分類。'
  const series=el('input'), volume=el('input'), fields=el('div',null,'seriesFields')
  series.placeholder='套書名稱（選填）'
  series.setAttribute('aria-label','套書名稱')
  series.maxLength=180
  series.value=book.series||''
  volume.type='number'; volume.min=1; volume.max=99999
  volume.setAttribute('aria-label','集數')
  volume.placeholder='集數'; volume.value=book.volume||''
  fields.append(series,volume)
  const chips=el('label','主題標籤','topicEditor'),tags=el('input')
  tags.placeholder='溝通、領導、決策'
  tags.value=(book.topics||[]).join('、')
  chips.append(tags,el('small','最多 8 個，使用逗號分隔。可用 #標籤 搜尋。'))
  const lock=el('input'),pin=el('label',null,'auditLock')
  lock.type='checkbox'
  lock.checked=lock.disabled=book.reason==='手動指定'
  pin.append(lock,'保護目前分類，略過自動調整')
  const save=button('儲存分類',async()=>{
    let topics
    try{topics=bookTopics(tags.value.split(/[，、,]/).map(t=>t.trim()).filter(Boolean))}
    catch(e){return groupError(e.message)}
    const updated=await put(path(book)+'/category',{category:select.value,series:series.value,volume:Number(volume.value),
      topics,lock:lock.checked,from:book.category,oldReason:book.reason,oldTopics:book.topics||[],oldSeries:book.series||'',oldVolume:book.volume||0})
    Object.assign(book,updated)
    invalidate(book)
    category=''
    closeDialog()
    render()
    toast('已儲存分類與標籤')
  },'primary')
  const remove=button('從書庫移除',()=>{
    if(scanning)return toast('請先等掃描完成，或按「停止掃描」')
    const where=document.body.classList.contains('deviceLibrary')?'這台裝置將':'所有裝置都會'
    const info=book.nas?'NAS 和雲端原書會保留，移除的書目可從回收區復原。':book.linked?'來源檔案會保留。若未把它移出「吉米書房」，下次掃描會重新加入。':'匯入前的原始檔會保留。'
    dialog('移除這本書？',el('p',where+'移除《'+book.title+'》和它的進度、畫線及筆記。'+(web?'可在「我的」的備份與還原中復原，期限 30 天。':'')+info),
      button('取消',closeDialog),button('確定移除',async()=>{
        await api(path(book),{method:'DELETE'})
        closeDialog()
        await refresh()
      },'danger'))
  },'danger')
  dialog(book.title,el('p',book.format.toUpperCase()+'　'+(book.author||'')),el('h3','書籍分類'),el('p',label),select,fields,chips,pin,save,finishButton(book,data,render),remove)
}
function organize(){
  const levels={check:'建議確認',possible:'其他可能',clear:'分類明確',locked:'手動保護'}
  const buckets=Object.fromEntries(Object.keys(levels).map(k=>[k,[]]))
  for(const b of books){
    const audit=auditCategory(b)
    buckets[audit.level].push({b,audit,to:b.category})
  }
  const rows=[...buckets.check,...buckets.possible,...buckets.clear]
  const summary=el('p','只套用你選取的變更。手動指定的 '+buckets.locked.length+' 本會保留。')
  const panel=el('div',null,'reviewRows')
  const filter=el('div',null,'auditFilters')
  const field=el('input')
  field.type='search';field.placeholder='在健檢結果中找書名或作者'
  field.setAttribute('aria-label',field.placeholder)
  const actions=el('div',null,'actions')
  const changes=()=>rows.filter(({b,to})=>b.category!==to).map(({b,to})=>({id:b.id,from:b.category,category:to}))
  const save=button('',async()=>{
    const items=changes()
    if(!items.length||saving||busy||loading)return
    saving=true
    const modal=$('dialog')
    const prevent=e=>e.preventDefault()
    modal.addEventListener('cancel',prevent)
    modal.inert=true
    save.textContent='儲存中…'
    try{
      const updates=await put('/api/reclassify',items)
      const byId=new Map(books.map(b=>[b.id,b]))
      for(const update of updates){
        const b=byId.get(update.id)
        Object.assign(b,update)
        invalidate(b)
      }
      closeDialog()
      switchView('all')
      toast('已重新分類 '+updates.length+' 本書')
    }catch(e){groupError(e.message)}
    finally{saving=false;modal.inert=false;modal.removeEventListener('cancel',prevent);count()}
  },'primary')
  function count(){
    const n=changes().length
    save.disabled=!n
    save.textContent='套用 '+n+' 本變更'
  }
  let selected='all',start=0
  const options={all:'可整理',...levels}
  function draw(){
    const items=selected==='all'?rows:buckets[selected]
    const q=field.value.toLowerCase().trim()
    const filtered=q?items.filter(({b})=>(b.title+' '+b.author).toLowerCase().includes(q)):items
    for(const b of filter.children)b.setAttribute('aria-pressed',String(b.dataset.level===selected))
    panel.replaceChildren()
    panel.scrollTop=0
    const page=filtered.slice(start,start+32)
    if(!page.length)panel.append(el('p','這個範圍內沒有相符的書籍。'))
    for(const row of page){
      const {b,to,audit}=row
      const label=el('label'),name=el('span',b.title)
      name.append(el('small',levels[audit.level]+' · '+b.category+'　'+audit.why))
      label.dataset.level=audit.level
      if(audit.level==='locked'){label.append(name);panel.append(label);continue}
      const select=el('select')
      select.setAttribute('aria-label','分類 '+b.title)
      for(const c of categories)select.add(new Option(c,c,false,c===to))
      label.classList.toggle('changed',to!==b.category)
      select.onchange=()=>{
        row.to=select.value
        label.classList.toggle('changed',row.to!==b.category)
        count()
      }
      label.append(name,select)
      panel.append(label)
      if(audit.to!==b.category&&audit.to!=='待分類'){
        const use=button('採用建議 · '+audit.to,()=>{select.value=audit.to;select.onchange()},'useSuggestion')
        panel.append(use)
      }
    }
    if(filtered.length>32){
      const nav=el('div',null,'auditNav')
      const prev=button('上一批',()=>{start-=32;draw()})
      const next=button('下一批',()=>{start+=32;draw()})
      prev.disabled=!start;next.disabled=start+32>=filtered.length
      nav.append(prev,el('small',(start+1)+'–'+(start+page.length)+' / '+filtered.length),next)
      panel.append(nav)
    }
  }
  for(const [key,title] of Object.entries(options)){
    const n=key==='all'?rows.length:buckets[key].length
    const item=button(title+' '+n,()=>{selected=key;start=0;draw()})
    item.dataset.level=key
    filter.append(item)
  }
  field.oninput=()=>{start=0;draw()}
  draw()
  count()
  actions.append(button('取消',closeDialog),save)
  dialog('分類健檢',summary,filter,field,panel,actions)
  $('dialog').scrollTop=0
}
// The six topics are navigation only. Keep existing book categories intact.
const topics=[
  ['商業理財','growth',['投資理財','商業管理','行銷銷售','經濟趨勢']],
  ['心理與職場','sprout',['心理成長','思考決策','人際溝通','職場技能']],
  ['家庭生活','homeIcon',['親子教育','生活健康','親密關係','運動健身','生活技能','寵物照護','旅遊地理']],
  ['人文社會','museum',['人文歷史','人物傳記','社會議題','哲學宗教','人文通識']],
  ['文學藝術','bookIcon',['文學小說','閱讀寫作','藝術設計','圖文漫畫','文學研究']],
  ['科學與學習','planet',['科技程式','語言學習','科學自然']]
]
function matchesCategory(book){
  if(!category)return true
  const topic=topics.find(([name])=>name===category)
  return topic?topic[2].includes(book.category):book.category===category
}
function browseCategories(found,sorted){
  const counts=new Map(),names=new Set(sorted.map(b=>b.category))
  for(const b of found)counts.set(b.category,(counts.get(b.category)||0)+1)
  const total=key=>counts.get(key)||0
  const choose=key=>{category=key;limit=48;closeDialog();render()}
  const option=(key,label,count,cls)=>{
    const b=button('',()=>choose(key),cls)
    b.append(el('span',label),el('small',String(count)))
    b.setAttribute('aria-pressed',String(category===key))
    if(category===key)b.append(icon('check'))
    return b
  }
  const browser=el('div',null,'categoryBrowser')
  const head=el('div',null,'catTop')
  const field=el('input')
  field.type='search';field.placeholder='搜尋分類';field.setAttribute('aria-label','搜尋分類')
  const search=el('label',null,'search')
  search.append(icon('glass'),field)
  head.append(option('','全部分類',found.length,'catAll'))
  const magazine=option('雜誌','雜誌',total('雜誌'),'catMagazine')
  magazine.prepend(icon('magazine'))
  if(names.has('雜誌'))head.append(magazine)
  head.append(search)
  const blocks=el('div',null,'catBlocks')
  const footer=el('div',null,'catFooter')
  const summary=el('span')
  footer.append(summary)
  if(view==='all'&&!picking&&!document.body.classList.contains('offlineShelf')){
    const edit=button('整理分類',organize)
    edit.id='organize';edit.prepend(icon('pen'));footer.append(edit)
  }
  const extra=[...names].filter(n=>n!=='雜誌'&&!topics.some(t=>t[2].includes(n)))
  let expanded=topics.find(([title,,keys])=>title===category||keys.includes(category))?.[0]
  const draw=()=>{
    const q=field.value.trim().normalize('NFKC').toLowerCase()
    magazine.hidden=!!q&&!'雜誌 週刊 月刊 季刊 期刊 magazine'.includes(q)
    let sections=0,n=names.has('雜誌')&&!magazine.hidden?1:0
    blocks.replaceChildren()
    for(const [title,symbol,keys] of [...topics,['其他','spines',extra]]){
      const available=keys.filter(k=>names.has(k))
      const visible=available.filter(k=>title.includes(q)||k.toLowerCase().includes(q))
      if(!visible.length)continue
      const group=el('section')
      if(title!=='其他'){
        const count=available.reduce((sum,k)=>sum+total(k),0)
        // Compact screens show a single expandable topic at a time. Searching
        // reveals matching categories immediately, even in a closed section.
        if(!q){
          const fold=button('',()=>{
            expanded=expanded===title?null:title
            for(const b of blocks.querySelectorAll('.catFold'))
              b.setAttribute('aria-expanded',String(b===fold&&expanded===title))
            group.scrollIntoView({block:'nearest'})
          },'catFold')
          fold.setAttribute('aria-expanded',String(expanded===title))
          fold.setAttribute('aria-controls','topic-'+symbol)
          const label=el('span')
          label.append(el('strong',title),el('span',available.slice(0,2).join('、')+(available.length>2?' 等':'')))
          fold.setAttribute('aria-label',title+'，'+count+' 本')
          fold.append(icon(symbol),label,el('small',count+' 本'),icon('right'))
          group.append(fold)
        }
        const heading=option(title,title,count,'catTopic')
        heading.prepend(icon(symbol));group.append(heading)
        sections++
      }
      const children=el('div',null,'catChildren')
      children.id='topic-'+symbol
      for(const name of visible)children.append(option(name,name,total(name),'catItem'))
      group.append(children);blocks.append(group)
      n+=visible.length
    }
    summary.textContent=sections+' 個主題 · '+n+' 個分類'
    if(!n)blocks.append(el('p','找不到這個分類，請換個關鍵字。'))
    blocks.scrollTop=0
  }
  field.oninput=draw
  draw()
  browser.append(head,blocks,footer)
  dialog('瀏覽分類',browser)
  blocks.querySelector('[aria-pressed=true]')?.closest('section')?.scrollIntoView({block:'nearest'})
}
$('resetFilters').onclick=()=>{
  if($('sort').value==='reading')$('sort').value='active'
  $('query').value=$('originFilter').value=$('format').value=$('series').value=category=''
  limit=48;render();$('browseCats').focus()
}
let catalogState,prepared
function render(filtersOnly=false) {
  if(filtersOnly===true&&room==='catalog'&&catalogState){
    pendingTiles.clear()
    obs.disconnect()
    return filterCatalog(catalogState)
  }
  catalogState=null
  if(prepared!==books){
    prepared=books
    prepare(books)
  }
  const current=destinations()
  const shelf=new Set(groups[0].books)
  const last=b=>Math.max(b.touched||0,data.last[b.id]||0)
  const ordered=[...books].sort((a,b)=>last(b)-last(a)||b.created-a.created)
  const offline=document.body.classList.contains('offlineShelf')
  if($('samples').parentElement!==$('catalog'))$('cards').before($('samples'))
  pendingTiles.clear()
  obs.disconnect()
  displayLayout()
  $('studyTools').hidden=!web||!books.length||picking
  $('myLoans').hidden=$('sourcePanel').hidden=!cloud||offline
  $('originFilter').hidden=!cloud||offline
  $('sourceNames').textContent=books.some(b=>b.nas)?'Drive ＋ NAS':'Google Drive'
  $('fullSearch').onclick=safe(async()=>{
    const {fullSearch}=await import('./passages.js')
    fullSearch(ordered.filter(b=>!cloud||cached.has(b.id)),startRead)
  })
  $('health').hidden=offline
  $('audit').hidden=offline||view!=='all'
  drawRooms({room,view,offline,cloud,cached,saveGroup,books:ordered,data,groups,shelf,icon,cover:bookCover,open:startRead,toRoom,showBooks:switchView,repaint:render,preference,releaseCovers})
  $('try').hidden=!books.length||room!=='catalog'||!!current
  if(room!=='catalog'){
    $('cards').replaceChildren()
    if(room!=='home')$('featured').replaceChildren()
    $('batch').hidden=true
    document.body.classList.remove('picking')
    if(room==='home'){
      feature(ordered.find(b=>b.position&&!data.finished[b.id])||ordered.find(b=>!data.finished[b.id])||ordered[0])
      if(!books.length){
        $('samples').hidden=false
        $('homeFeed').append($('samples'))
      }
    }
    releaseCovers()
    return
  }
  $('featured').replaceChildren()
  const selectedBooks=current&&new Set(current.books)
  const sorted=ordered.filter(b=>!current||selectedBooks.has(b.id))
  const recent=sorted[0]
  $('tools').hidden=!recent
  $('samples').hidden=!!recent||!!current
  $('try').hidden=!books.length||!!current
  $('shelfTitle').textContent=current?.name||(recent?'全部書庫':'試讀書架')
  $('shelfTitle').hidden=false
  const series=$('series'), selected=series.value
  const names=[...new Set(sorted.map(b=>b.series).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-TW'))
  series.hidden=!names.length
  series.replaceChildren(new Option('全部套書',''),...names.map(t=>new Option(t,t,false,t===selected)))
  catalogState={sorted,shelf,current,recent}
  filterCatalog(catalogState)
}
function filterCatalog({sorted,shelf,current,recent}){
  const q=$('query').value.trim(),series=$('series').value,format=$('format').value
  const reading=$('sort').value==='reading'
  const source=$('originFilter').hidden?'':$('originFilter').value
  const pool=sorted.filter(b=>sourceMatches(b,source,cached)&&(!reading||b.position)&&
    (!series||b.series===series)&&(!format||b.format.toUpperCase()===format))
  const result=search(pool,q,data)
  const found=result.matches
  if(category&&!sorted.some(matchesCategory))category=''
  $('browseCats').onclick=()=>browseCategories(found,sorted)
  $('browseCats').querySelector('span').textContent=category||'全部分類'
  $('browseCats').classList.toggle('filtered',!!category)
  const within=found.filter(matchesCategory)
  // An exact match in another category shouldn't suppress near matches here.
  const scoped=category&&q&&!within.length&&found.length&&!result.approximate
    ?search(pool.filter(matchesCategory),q,data):{matches:within,approximate:result.approximate}
  const list=collapse(scoped.matches)
  const approximate=list.length&&scoped.approximate
  if ($('sort').value==='title') list.sort((a,b)=>a.title.localeCompare(b.title,'zh-TW'))
  if ($('sort').value==='new') list.sort((a,b)=>b.created-a.created)
  if ($('sort').value==='issue') list.sort(issueOrder)
  if (series) list.sort((a,b)=>(a.volume||Infinity)-(b.volume||Infinity))
  setBatchUI(list)
  $('filtered').hidden=!recent||!(source||reading||category||q||series||format)
  $('count').textContent=(category?category+' · ':'')+(approximate?'近似結果 ':'找到 ')+list.length+' 本'
  $('empty').hidden=list.length>0||(!recent&&!current)
  if(!$('empty').hidden){
    if(recent)$('empty').textContent='沒有符合的書，請換個關鍵字或格式。'
    else $('empty').replaceChildren(el('span',view==='shelf'?'書架還是空的。按書旁的「＋」就能加入。':'清單還是空的。按書旁的清單圖示就能加入。'),
      button('到全部書庫選書',()=>switchView('all'),'primary'))
  }
  // A page always has at most 48 cards, even near the end of a large shelf.
  const pages=Math.max(1,Math.ceil(list.length/48))
  limit=Math.min(limit,pages*48)
  $('pages').hidden=pages===1
  $('prevPage').disabled=limit===48
  $('more').hidden=pages===1
  $('more').disabled=limit>=list.length
  if(pages>1){
    const jump=$('pageJump')
    if(jump.length!==pages)jump.replaceChildren(...Array.from({length:pages},(_,i)=>new Option('第 '+(i+1)+' / '+pages+' 頁',i+1)))
    jump.value=String(limit/48)
  }
  $('cards').replaceChildren(...list.slice(limit-48,limit).map(b=>card(b,shelf.has(b.id))))
  paintSelection()
  releaseCovers()
}
function releaseCovers(){
  const visible=new Set([...document.querySelectorAll('.cover[data-url]')].map(e=>e.dataset.cacheKey))
  for(const [key,entry] of covers)if(!visible.has(key)){
    if(entry.url)URL.revokeObjectURL(entry.url)
    covers.delete(key)
  }
}
let cached=new Set()
document.addEventListener('offline-books',e=>{cached=e.detail})
// Navigation and search can use the preview. Never edit an out-of-date row.
document.addEventListener('click',e=>{
  if($('quickNotice').hidden||!e.target.closest('button')||e.target.closest('dialog'))return
  if(e.target.closest('#goHome,#allBooks,#myShelf,#sideLists,#views,#resetFilters,#pages,#scenery'))return
  e.preventDefault()
  e.stopImmediatePropagation()
  toast('正在核對最新進度，請稍候再操作')
},true)
async function refresh(startup) {
  if (loading || busy || saving || active() || $('dialog').open) return
  loading=true
  try {
    const state=await api('/api/session')
    preview=state.preview
    if(startup?.account&&startup.books?.length&&state.mode==='Google Drive'){
      books=startup.books
      groups=startup.collections
      data=journal([],new Map())
      cloud=true
      $('quickNotice').hidden=false
      document.body.classList.add('warming')
      show('library')
      render()
    }
    let after='', all=[], collections,nextJournal
    do {
      const batch=await api('/api/books?after='+after)
      if(!after){
        document.body.classList.toggle('offlineShelf',!!batch.offline)
        if(batch.offline&&room!=='clips'&&room!=='me'){room='catalog';view='shelf';resetBatch()}
        nextJournal=batch.journal
      }
      collections??=batch.collections
      all.push(...batch.books)
      after=batch.next
    } while (after)
    if (busy || active()) return
    if(collections)groups=collections
    if(nextJournal)data=nextJournal
    books=all
    cloud=web&&state.mode==='Google Drive'
    document.body.classList.toggle('cloudShelf',cloud)
    $('sourceLine').hidden=!cloud
    $('offlineBar').hidden=!cloud
    $('offlineBar').classList.toggle('idle',$('offlineStatus').textContent==='尚未開啟離線閱讀')
    $('status').textContent=cloud?'更新書架':state.mode || (preview?'本機試用':'已同步')
    $('storage').textContent=state.location || (preview?'本機試用版 · 書籍只存放在這台電腦':'私人書庫 · 書籍與筆記儲存在自己的伺服器')
    $('logout').hidden=preview
    if(web) $('logout').textContent=state.local||state.offline?'切換書庫':'登出'
    $('refresh').hidden=false
    show('library')
    render()
    return true
  } catch(e) {
    $('status').textContent='尚未連線'
    if (e.status===401) { disconnect();show('login');if(web)$('refresh').hidden=true }
    else if(cloud&&!$('library').hidden&&$('quickNotice').hidden)toast(e.message+'，請至同步中心重試')
    else { show('notice'); $('notice').querySelector('p').textContent=e.message }
  } finally {
    loading=false
    $('quickNotice').hidden=true
    document.body.classList.remove('warming')
  }
}
async function add(files,sample) {
  if(scanning)return toast('請先等掃描完成，或按「停止掃描」')
  if (busy || loading || saving){
    $('files').value=$('folder').value=''
    return toast('書庫正在更新，請稍後重新選取檔案')
  }
  if(!files.length)return
  busy=true
  const progress=$('importing'), errors=[], list=[]
  progress.hidden=false
  $('errors').hidden=true
  const bar=progress.querySelector('progress')
  let duplicate=0, added=0,last,patchResult=''
  try {
    progress.querySelector('span').textContent='正在整理匯入清單…'
    for (const file of files) {
      if (!/\.zip$/i.test(file.name)) {
        list.push({name:file.name,load:()=>file})
        continue
      }
      try {
        const {ZipReader,BlobReader,BlobWriter,configure}=await import('./foliate/vendor/zip.js')
        configure({useWebWorkers:false})
        const reader=new ZipReader(new BlobReader(file))
        const index=await reader.getEntries()
        if(web&&index.some(e=>e.filename==='leaf-patch.json')){
          try{
            patchResult=await (await import('./transfer.js')).importPatch(index,BlobWriter,(n,total)=>{
              bar.max=Math.max(1,total);bar.value=n
              progress.querySelector('span').textContent=n?'補齊封面 '+n+' / '+total:'正在備份並驗證書庫…'
            })
            $('scanStatus').textContent=patchResult
            books=(await api('/api/books?after=')).books
          }finally{await reader.close()}
          continue
        }
        if(web&&index.some(e=>e.filename==='leaf-catalog.json')){
          const result=await (await import('./transfer.js')).catalog(index,BlobWriter,books,(n,total)=>{
            bar.max=total;bar.value=n
            progress.querySelector('span').textContent='正在同步雲端書目與封面 '+n+' / '+total
          })
          added+=result.added;duplicate+=result.skipped
          $('scanStatus').textContent='已匯入書目 '+added+' 本，略過 '+duplicate+' 本'
          books=(await api('/api/books?after=')).books
          continue
        }
        if (index.some(e=>e.filename==='leaf-library.json')) {
          if (!web) throw Error('這是網頁版搬移包，請在吉米書房網頁版匯入')
          list.push(...await (await import('./transfer.js')).unpack(index,BlobWriter,books))
          continue
        }
        const entries=index.filter(e=>!e.directory && /\.(epub|pdf|mobi)$/i.test(e.filename)
          && !/(^|\/)(__MACOSX|\.|@eaDir)/.test(e.filename))
        if (!entries.length) throw Error('壓縮檔內沒有可匯入的書籍')
        for (const entry of entries) {
          const name=entry.filename.split('/').pop()
          list.push({name,load:async()=>{
            if (entry.encrypted || entry.uncompressedSize>256*1024*1024) throw Error('檔案加密或超過單本上限')
            return new File([await entry.getData(new BlobWriter(),{checkSignature:true})],name)
          }})
        }
      } catch (e) { errors.push(file.name+'　'+e.message) }
    }
    bar.max=Math.max(1,list.length)
    for(const [i,file] of list.entries()) {
      bar.value=i
      progress.querySelector('span').textContent=`正在分類 ${i+1} / ${list.length}　${file.name}`
      try {
        const result=file.restore?await file.restore():await importBook(await file.load(),books,sample)
        if (result.duplicate) duplicate++
        else { books.push(result.book);added++ }
        last=result.book
      } catch(e) { errors.push(file.name+'　'+e.message) }
      bar.value=i+1
    }
  } finally {
    progress.hidden=true
    busy=false
    $('files').value=$('folder').value=''
  }
  $('errors').hidden=!errors.length
  $('errors').textContent=errors.join('\n')
  $('query').value=$('originFilter').value=$('format').value=$('series').value=category=''
  $('sort').value='new'
  view='all'
  room='catalog'
  limit=48
  render()
  if(list.some(f=>f.restore)){
    progress.hidden=false
    progress.querySelector('span').textContent='正在核對匯入紀錄…'
    try{await refresh()}finally{progress.hidden=true}
  }
  else if(added&&cloud)await api('/api/preview')
  if (sample && last) await startRead(last)
  else if(patchResult&&!list.length&&!added&&!errors.length)toast(patchResult)
  else toast(`新增 ${added} 本，略過 ${duplicate} 本重複書籍`+(errors.length?'，失敗 '+errors.length+' 本':''))
}
for(const b of document.querySelectorAll('[data-sample]')) b.onclick=safe(async()=>{
  const sample=samples[b.dataset.sample]
  const blob=await (await fetch('./samples/'+sample.file)).blob()
  await add([new File([blob],sample.file)],sample)
})
function changePage(end){
  limit=end
  render(true)
  $('tools').scrollIntoView({block:'start'})
}
$('more').onclick=()=>changePage(limit+48)
$('prevPage').onclick=()=>changePage(Math.max(48,limit-48))
$('pageJump').onchange=()=>changePage(Number($('pageJump').value)*48)
$('try').onclick=()=>{ $('samples').hidden=!$('samples').hidden; if(!$('samples').hidden) $('samples').scrollIntoView({block:'center'}) }
function importOptions(open){
  $('importOptions').hidden=!open
  $('upload').setAttribute('aria-expanded',String(open))
}
$('upload').onclick=()=>importOptions($('importOptions').hidden)
$('patchAction').hidden=!web
$('patchAction').onclick=$('fileAction').onclick=()=>{importOptions(false);$('files').click()}
document.addEventListener('click',e=>{if(!$('importMenu').contains(e.target))importOptions(false)})
document.addEventListener('focusin',e=>{if(!$('importMenu').contains(e.target))importOptions(false)})
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&picking&&!$('dialog').open&&!active()&&$('importOptions').hidden&&e.target.tagName!=='INPUT')toggleBatch()
  if(e.key==='Escape'&&!$('importOptions').hidden){importOptions(false);$('upload').focus()}
})
$('files').onchange=safe(()=>add($('files').files))
$('folderAction').hidden=!('webkitdirectory' in $('folder'))
$('folderAction').onclick=()=>{importOptions(false);$('folder').click()}
$('folder').onchange=safe(async()=>{
  const selected=[...$('folder').files].filter(f=>/\.(epub|pdf|mobi)$/i.test(f.name) &&
    !/(^|\/)(\.|@eaDir|#recycle|__MACOSX)/.test(f.webkitRelativePath))
  if (!selected.length) return toast('這個資料夾沒有可匯入的書籍')
  const epub=selected.filter(f=>/\.epub$/i.test(f.name))
  const choices=[button('匯入全部 '+selected.length+' 本',()=>{closeDialog();return add(selected)},'primary')]
  if (epub.length && epub.length!==selected.length)
    choices.unshift(button('只匯入 EPUB '+epub.length+' 本',()=>{closeDialog();return add(epub)},'primary'))
  dialog('匯入資料夾',el('p','含子資料夾共找到 '+selected.length+' 個書檔。會依書目資料重新分類並略過相同檔案，原本的資料夾不會變動。'),...choices)
})
for(const field of ['query','format','sort','series','originFilter']) $(field).oninput=e=>{
  if(e.isComposing)return
  limit=48;render(true)
}
document.ondragover=e=>e.preventDefault()
document.ondrop=e=>{
  e.preventDefault()
  if (!$('library').hidden && !active() && !$('dialog').open) safe(add)(e.dataTransfer.files)
}
let scanning=false
async function scanFolder(){
  const line=$('scanStatus'),progress=$('scanStrip'),report=$('errors')
  const bar=progress.querySelector('progress'),label=$('scanText'),stop=$('scanStop')
  const errors=[],work=books.slice(),known=new Set(work.map(b=>b.id)),seen=new Set(),added=new Map()
  const nasOnly=new Set(work.filter(b=>b.nas&&!b.drive).map(b=>b.id)),driveLinks=[]
  let existing=0,duplicate=0,cancelled=false,dirty=false
  scanning=true
  document.body.classList.add('scanning')
  for(const id of ['refresh','upload','logout'])$(id).disabled=true
  report.hidden=true
  stop.disabled=false
  stop.onclick=()=>{
    cancelled=true
    stop.disabled=true
    label.textContent='正在停止，已收錄的書會保留…'
  }
  line.textContent=label.textContent='正在掃描「吉米書房」…'
  bar.removeAttribute('value')
  progress.hidden=false
  try{
    const files=await api('/api/source')
    bar.max=Math.max(files.length,1)
    bar.value=0
    for(const [i,f] of files.entries()){
      if(cancelled)break
      label.textContent='讀取書目與封面 '+(i+1)+' / '+files.length+'　'+f.name
      try{
        if(f.hash&&seen.has(f.hash)){duplicate++;continue}
        if(f.hash&&known.has(f.hash)){if(nasOnly.has(f.hash))driveLinks.push({id:f.hash,drive:f});existing++;seen.add(f.hash);continue}
        if(!f.size||f.size>256*1024*1024)throw Error('書檔空白或超過 256 MB')
        const blob=await api('/api/source',{source:f})
        if(blob.size!==f.size)throw Error('檔案已變動，請再更新書架')
        const {book,duplicate:old}=await importBook(new File([blob],f.name),work,null,f)
        if(seen.has(book.id))duplicate++
        else if(old)existing++
        else {work.push(book);added.set(book.id,book)}
        seen.add(book.id)
      }catch(e){errors.push(f.name+'　'+e.message)}
      finally{bar.value=i+1}
    }
    line.textContent=files.length?(cancelled?'已停止，已掃描 ':'已掃描 ')+bar.value+' 本　新增 '+added.size+
      ' 本　已收錄 '+existing+' 本　同批重複 '+duplicate+' 本'+(errors.length?'　失敗 '+errors.length+' 本':'')
      :'「吉米書房」裡沒有 EPUB、PDF 或 MOBI'
    if(room!=='catalog'&&!active())toast(line.textContent)
  }catch(e){
    line.textContent='掃描未完成，請重試'
    errors.push(e.message)
  }finally{
    if(!cancelled){
      try{
        const result=await scanNas(work,driveLinks,(message,value,total)=>{
          label.textContent=message
          if(total){bar.max=total;bar.value=value}else bar.removeAttribute('value')
        },()=>cancelled)
        dirty=result.dirty
        if(result.message){
          line.textContent+='　｜　'+result.message
          if(room!=='catalog'&&!active())toast(result.message)
        }
        if(result.error)errors.push(result.message)
      }catch(e){errors.push(e.message)}
    }
    report.textContent=errors.join('\n')
    report.hidden=!errors.length
    if(added.size||dirty)await api('/api/preview').catch(()=>toast('快速啟動書目尚未更新'))
    progress.hidden=true
    scanning=false
    for(const id of ['refresh','upload','logout'])$(id).disabled=false
    document.body.classList.remove('scanning')
    document.dispatchEvent(new Event('sync-state'))
    // A reader close or a concurrent refresh may have brought in newer records.
    if(dirty&&!active()&&!$('dialog').open)await refresh()
    else if(added.size){
      for(const b of books)added.delete(b.id)
      books.push(...added.values())
      if(!active())render()
    }
  }
}
$('query').oncompositionend=()=>{limit=48;render(true)}
$('refresh').onclick=safe(async()=>{
  if(busy||scanning||loading||active())return
  if(!await refresh())return
  if(cloud)await scanFolder()
  else toast('書架已更新')
})
$('retry').onclick=refresh
$('help').onclick=()=>dialog('使用吉米書房',...[
  '「自訂首頁」可隱藏或調整區塊順序。今日選書每天從未讀書目挑選最多五本，今日拾光從畫線與筆記輪替最多三則。書庫尋寶優先從藏書較少的分類找冷門書。',
  '在書庫輸入「心理學 溝通」、「五星 理財」、「管理 未讀」或「#主題」組合搜尋。找不到時會嘗試比對近似書名或作者。點書卡的分類可編輯主題標籤。',
  '首頁可繼續閱讀、瀏覽最近加入的書。「摘錄」可跨書搜尋畫線與筆記，按「回到原文」直接跳轉。',
  '在「我的」設定年度目標，查看近七天閱讀時間。要記錄讀完的書，請開啟書籍分類或閱讀器的「重點與筆記」，按「標記讀完」。',
  '掃描或匯入的書會進入「全部書庫」。按書旁的「＋」加入我的書架，再按勾號即可移出。閱讀或加入清單都不會自動上架。',
  '在全部書庫按「多選」，點書籍或全選搜尋結果，再按「加入我的書架」或「加入清單」。切換搜尋或分類時保留勾選，切換書架則會取消。',
  '按「新增清單」自訂書單。點書旁的清單圖示可加入多份清單。選取清單後，按鉛筆可更名或刪除清單，不影響書庫和筆記。',
  '點名稱旁的版本號查看更新紀錄並檢查新版本。按「立即更新」會重新載入網頁。',
  '點場景名稱可選擇三間書房，左右箭頭可以直接換景。主題會套用至整個書房和閱讀工具列。場景與書架排列只會記在這台裝置。',
  ...(web?['掃描期間可繼續搜尋或閱讀，請保持書房開啟。從「我的 → 來源與空間」配對 NAS 並檢查容量。按「更新書架」會遞迴掃描已配對 NAS 的電子書目錄，並掃描 Google Drive「吉米書房」這一層的 EPUB、PDF 和 MOBI，略過捷徑與子資料夾。書檔維持原位，重複內容不會覆蓋筆記。請保留原檔以便閱讀。',
    '在登入頁勾選「記住這台私人裝置」再連結 Google Drive，下次可自動開啟書庫。請在連線時按「登出」取消。Google 要求時仍需重新驗證。',
    '在書籍資訊按「分享借閱」，設定期限後建立連結。朋友需連網，可免登入閱讀該版本。「我的 → 我的分享」可查看或提前收回。請只分享有權提供的書籍。',
    '各裝置連結同一個 Google 帳號就能共用書架。請保留 Drive 內的「吉米書房・私人書庫」與書庫索引。舊版建立的書庫可繼續使用。',
    '手機和平板會自動下載「我的書架」裡的書。電腦可從「離線設定」開啟。看到「已下載」後，即使沒有網路也能讀。移出書架或登出會清除下載。',
    '離線進度、畫線與筆記會先存在這台裝置。連網後開著書房，必要時重新連結原 Google 帳號。請等同步完成再換裝置或清除網站資料。',
    '若選「在這台裝置閱讀」，書籍和筆記只存放在這個瀏覽器，清除網站資料會一併移除。',
    '搬移私人書庫時請在電腦連結 Google Drive，按「匯入書籍」選取搬移包。核對帳號和本數後再確認，完成前請保持畫面開啟。']:[]),
  '一次選取多本書或整包 ZIP，也可以直接拖進書架。電腦可用「匯入資料夾」只選 EPUB。每本上限 256 MB，支援沒有 DRM 的 EPUB、MOBI 和未加密 PDF。',
  '按「全部分類」可選整個主題或單一分類，再搭配搜尋與格式篩選。按「清除篩選」回到全部結果。要調整書籍分類，在全部書庫開啟分類面板，按「整理分類」即可預覽建議。手動分類會保留。',
  '點中央切換工具列。由左往右讀時，點右側或向左滑到下一頁。由右往左讀時，點左側或向右滑到下一頁。可在「設定」切換本書翻頁方向、底色與排版。PDF 支援雙指縮放與指定頁碼。',
  '跨頁摘錄時，選取一段文字，按「跨頁」保留並翻頁。再選下一段，按「合併畫線」、色點或「加筆記」。只會收錄選到的文字。',
  '按放大鏡搜尋書中文字，點結果跳到原文。圖片式 PDF 沒有文字層的頁面可用本頁筆記。按書籤圖示保存位置，從「筆記」管理書籤。',
  '長按或拖曳選字後點色點畫線。編輯時可改色及加入標籤。「摘錄」可依顏色、標籤與搜尋條件篩選，一次匯出符合的 Markdown。',
  '登入頁或「我的」可按「安裝吉米書房」。首次使用請保持連線。連結 Google Drive 後，這台裝置會記住書目供下次快速顯示。共用裝置用完請登出。'
].map(t=>el('p',t)))
if(!web) $('loginForm').onsubmit=async e=>{
  e.preventDefault()
  $('signinError').textContent=''
  try { await api('/api/session',{method:'POST',body:$('access').value.trim()}); $('access').value=''; await refresh() }
  catch(e){ $('signinError').textContent=e.message }
}
$('logout').onclick=safe(async()=>{disconnect();await api('/api/session',{method:'DELETE'});location.reload()})
document.addEventListener('visibilitychange',()=>{ if (!document.hidden && !$('dialog').open && !$('library').hidden) refresh() })
window.addEventListener('online',refresh)
const study=createStudy({
  state:()=>({books,groups,data,cached,local:!cloud,offline:document.body.classList.contains('offlineShelf')}),
  available:()=>!busy&&!loading&&!saving&&!scanning,
  manage,organize,open:startRead,cover:bookCover,
  refresh:async()=>{resetBatch();await refresh()}
})
$('audit').onclick=safe(organize)
$('smartLists').onclick=safe(study.smart)
$('seriesShelf').onclick=safe(study.series)
$('health').onclick=$('myHealth').onclick=safe(study.health)
$('batchGroup').onclick=safe(()=>study.merge(books.filter(b=>picked.has(b.id))))
$('sourcePanel').onclick=safe(()=>storagePanel(books,cached))
$('myLoans').onclick=safe(async()=>{const {myLoans}=await import('./loans.js');await myLoans()})
$('openVault').onclick=safe(async()=>{
  if(scanning||busy||saving||loading)return toast('請在目前操作完成後再試')
  const {openVault}=await import('./archive.js')
  await openVault(refresh)
})
setupUpdates(()=>busy||scanning||saving||loading||active()||$('drive')?.disabled&&$('device')?.disabled)
if (web) await (await import('./web-library.js')).setup(refresh)
if ($('library').hidden) refresh()
