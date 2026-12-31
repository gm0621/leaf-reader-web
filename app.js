import { $, api, path, button, el, dialog, closeDialog, toast, safe, put, percent, web } from './common.js'
import { categories } from './classify.js'
import { importBook } from './import.js'
import { read, active } from './reader.js'
import { setupUpdates } from './update.js'

let books=[], preview, category='', limit=48, busy=false, loading=false, cloud=false
const samples={
  night:{file:'night.epub',title:'夜行書店',subject:'短篇小說'},
  tide:{file:'tide.pdf',title:'潮汐手帖',subject:'自然'},
  echo:{file:'echo.mobi',title:'山的回聲',subject:'登山'}
}
const startRead=b=>read(b,refresh)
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
  dialog('換個地方讀書',list)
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
const obs=new IntersectionObserver(entries=>entries.forEach(async({isIntersecting,target})=>{
  if (!isIntersecting||!target.isConnected) return
  obs.unobserve(target)
  const key=target.dataset.url
  let entry=covers.get(key)
  if(!entry){
    entry={pending:api(key,{blob:true})}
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
    target.replaceChildren(img)
  } catch {
    if(entry===covers.get(key)){
      if(entry.url)URL.revokeObjectURL(entry.url)
      covers.delete(key)
    }
  }
}),{rootMargin:'200px'})
function bookCover(book){
  const kind=book.title==='夜行書店'?'night':book.title==='山的回聲'?'echo':['night','tide','echo','clay'][parseInt(book.id[0],16)%4]
  const cover=el('span',null,'cover '+kind)
  if(book.cover) {
    cover.dataset.url=path(book)+'/cover'
    obs.observe(cover)
  }
  cover.append(el('b',book.title))
  return cover
}
let groups=[{id:'shelf',name:'我的書架',books:[]}],view='all',saving=false
function switchView(id){
  view=id
  $('query').value=$('format').value=$('series').value=category=''
  limit=48
  render()
}
$('allBooks').onclick=()=>switchView('all')
$('myShelf').onclick=()=>switchView('shelf')
$('lists').onchange=()=>switchView($('lists').value||'all')
$('newList').onclick=()=>listForm()
$('editList').onclick=()=>listForm(null,groups.find(l=>l.id===view))

function destinations(){
  const [shelf,...lists]=groups
  lists.sort((a,b)=>a.name.localeCompare(b.name,'zh-TW',{numeric:true}))
  const current=groups.find(l=>l.id===view)
  if(!current)view='all'
  for(const [id,name,n] of [['myShelf','shelf',shelf.books.length],['allBooks','all',books.length]]){
    $(id).setAttribute('aria-pressed',String(view===name))
    $(id).querySelector('small').textContent=n
  }
  const placeholder=new Option(lists.length?'書籍清單  ·  '+lists.length:'書籍清單','',false,!current||view==='shelf')
  placeholder.disabled=true
  $('lists').replaceChildren(placeholder,
    ...lists.map(l=>new Option(l.name+'  ·  '+l.books.length,l.id,false,view===l.id)))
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
function listForm(book,list){
  const field=el('input'),form=el('form',null,'listForm')
  field.placeholder='例如，週末想讀'
  field.setAttribute('aria-label','清單名稱')
  field.maxLength=40
  field.required=true
  field.value=list?.name||''
  const submit=el('button',list?'儲存名稱':book?'建立並加入':'建立清單','primary')
  submit.type='submit'
  form.append(field,submit)
  form.onsubmit=safe(e=>{
    e.preventDefault()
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
  dialog(list?'管理清單':'新增清單',el('p',book?'建立後將《'+book.title+'》加入這份清單。':'清單名稱'),form,...controls)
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
  open.append(bookCover(book),info)
  if (book.series) {
    const series=el('span',null,'series')
    if (book.volume) series.append(el('b',String(book.volume).padStart(2,'0')))
    series.append(el('span',book.series))
    info.append(series)
  }
  const line=el('span',null,'detail')
  line.append(el('small',book.format.toUpperCase()),el('span',book.position ? percent(book.position.fraction) : '未讀'))
  const edit=button(book.category+'  ›',()=>manage(book),'category')
  edit.title='變更分類或管理書籍'
  const progress=el('progress')
  progress.max=1;progress.value=book.position?.fraction||0
  progress.setAttribute('aria-label','閱讀進度')
  const detail=el('span',null,'bookProgress')
  detail.append(line,progress)
  open.append(detail)
  box.append(open,bookActions(book,edit,onShelf))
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
    cloud?'把書放進 Drive 的「拾頁」資料夾，再按「更新書架」。':'匯入 EPUB、PDF 或 MOBI，開始你的藏書。'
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
  const save=button('儲存分類',async()=>{
    const updated=await put(path(book)+'/category',{category:select.value,series:series.value,volume:Number(volume.value)})
    Object.assign(book,updated)
    category=''
    closeDialog()
    render()
    toast('已移到「'+book.category+'」')
  },'primary')
  const remove=button('從書庫移除',()=>{
    const where=document.body.classList.contains('deviceLibrary')?'這台裝置將':'所有裝置都會'
    const info=book.linked?'來源檔案會保留。若未把它移出「拾頁」，下次掃描會重新加入。':'匯入前的原始檔會保留。'
    dialog('移除這本書？',el('p',where+'移除《'+book.title+'》和它的進度、畫線及筆記。'+info),
      button('取消',closeDialog),button('確定移除',async()=>{
        await api(path(book),{method:'DELETE'})
        closeDialog()
        await refresh()
      },'danger'))
  },'danger')
  dialog(book.title,el('p',book.format.toUpperCase()+'　'+(book.author||'')),el('h3','書籍分類'),el('p',label),select,fields,save,remove)
}
function render() {
  const current=destinations()
  const shelf=new Set(groups[0].books)
  const selectedBooks=current&&new Set(current.books)
  const sorted=books.filter(b=>!current||selectedBooks.has(b.id)).sort((a,b)=>b.touched-a.touched||b.created-a.created)
  const recent=sorted[0]
  $('tools').hidden=!recent
  $('samples').hidden=!!recent||!!current
  $('try').hidden=!books.length||!!current
  $('shelfTitle').textContent=current?.name||(recent?'全部書庫':'試讀書架')
  const q=$('query').value.normalize('NFKC').toLowerCase().trim()
  const series=$('series'), selected=series.value
  const names=[...new Set(sorted.map(b=>b.series).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-TW'))
  series.hidden=!names.length
  series.replaceChildren(new Option('全部套書',''),...names.map(t=>new Option(t,t,false,t===selected)))
  const found=sorted.filter(b=> (!series.value || b.series===series.value) &&
    (!$('format').value || b.format.toUpperCase()===$('format').value) &&
    [b.title,b.author,b.category,b.format,b.series,b.reason].join(' ').normalize('NFKC').toLowerCase().includes(q))
  const cats=$('cats')
  cats.replaceChildren()
  if (category && !sorted.some(b=>b.category===category)) category=''
  if (recent) for (const name of ['',...categories]) {
    const total=found.filter(b=>!name||b.category===name).length
    if (name && !total && category!==name) continue
    const filter=button((name||'全部')+' '+total,()=>{category=name;limit=48;render()},category===name?'chosen':'')
    filter.setAttribute('aria-pressed',String(name===category))
    cats.append(filter)
  }
  const list=found.filter(b=>!category||category===b.category)
  if ($('sort').value==='title') list.sort((a,b)=>a.title.localeCompare(b.title,'zh-TW'))
  if ($('sort').value==='new') list.sort((a,b)=>b.created-a.created)
  if (series.value) list.sort((a,b)=>(a.volume||Infinity)-(b.volume||Infinity))
  $('count').textContent=books.length?list.length+' 本':''
  $('empty').hidden=list.length>0||(!recent&&!current)
  if(!$('empty').hidden){
    if(recent)$('empty').textContent='沒有符合的書，請換個關鍵字或格式。'
    else $('empty').replaceChildren(el('span',view==='shelf'?'書架還是空的。按書旁的「＋」就能加入。':'清單還是空的。按書旁的清單圖示就能加入。'),
      button('到全部書庫選書',()=>switchView('all'),'primary'))
  }
  $('more').hidden=list.length<=limit
  obs.disconnect()
  displayLayout()
  feature(recent,current)
  $('cards').replaceChildren(...list.slice(0,limit).map(b=>card(b,shelf.has(b.id))))
  const visible=new Set([...document.querySelectorAll('.cover[data-url]')].map(e=>e.dataset.url))
  for(const [key,entry] of covers)if(!visible.has(key)){
    if(entry.url)URL.revokeObjectURL(entry.url)
    covers.delete(key)
  }
}
async function refresh() {
  if (loading || busy || saving || active() || $('dialog').open) return
  loading=true
  try {
    const state=await api('/api/session')
    preview=state.preview
    let after='', all=[], collections
    do {
      const batch=await api('/api/books?after='+after)
      collections??=batch.collections
      all.push(...batch.books)
      after=batch.next
    } while (after)
    if (busy || active()) return
    if(collections)groups=collections
    books=all
    cloud=web&&state.mode==='Google Drive'
    document.body.classList.toggle('cloudShelf',cloud)
    $('sourceLine').hidden=!cloud
    $('status').textContent=cloud?'更新書架':state.mode || (preview?'本機試用':'已同步')
    $('storage').textContent=state.location || (preview?'本機試用版 · 書籍只存放在這台電腦':'私人書庫 · 書籍與筆記儲存在自己的伺服器')
    $('logout').hidden=preview
    if(web) $('logout').textContent=state.local?'切換書庫':'登出'
    $('refresh').hidden=false
    show('library')
    render()
    return true
  } catch(e) {
    $('status').textContent='尚未連線'
    if (e.status===401) { show('login');if(web)$('refresh').hidden=true }
    else { show('notice'); $('notice').querySelector('p').textContent=e.message }
  } finally { loading=false }
}
async function add(files,sample) {
  if (busy || saving || !files.length) return
  busy=true
  const progress=$('importing'), errors=[], list=[]
  progress.hidden=false
  $('errors').hidden=true
  const bar=progress.querySelector('progress')
  let duplicate=0, added=0,last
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
  $('query').value=$('format').value=$('series').value=category=''
  $('sort').value='new'
  view='all'
  limit=48
  render()
  if (sample && last) await startRead(last)
  else toast(`新增 ${added} 本，略過 ${duplicate} 本重複書籍`+(errors.length?'，失敗 '+errors.length+' 本':''))
}
for(const b of document.querySelectorAll('[data-sample]')) b.onclick=safe(async()=>{
  const sample=samples[b.dataset.sample]
  const blob=await (await fetch('./samples/'+sample.file)).blob()
  await add([new File([blob],sample.file)],sample)
})
$('more').onclick=()=>{limit+=48;render()}
$('try').onclick=()=>{ $('samples').hidden=!$('samples').hidden; if(!$('samples').hidden) $('samples').scrollIntoView({block:'center'}) }
function importOptions(open){
  $('importOptions').hidden=!open
  $('upload').setAttribute('aria-expanded',String(open))
}
$('upload').onclick=()=>importOptions($('importOptions').hidden)
$('fileAction').onclick=()=>{importOptions(false);$('files').click()}
document.addEventListener('click',e=>{if(!$('importMenu').contains(e.target))importOptions(false)})
document.addEventListener('focusin',e=>{if(!$('importMenu').contains(e.target))importOptions(false)})
document.addEventListener('keydown',e=>{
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
for(const field of ['query','format','sort','series']) $(field).oninput=()=>{
  if(field==='series'||field==='format'||field==='query') category=''
  limit=48;render()
}
document.ondragover=e=>e.preventDefault()
document.ondrop=e=>{
  e.preventDefault()
  if (!$('library').hidden && !active() && !$('dialog').open) safe(add)(e.dataTransfer.files)
}
async function scanFolder(){
  const line=$('scanStatus'),progress=$('importing'),report=$('errors')
  const bar=progress.querySelector('progress'),label=progress.querySelector('span')
  const errors=[]
  let added=0,duplicate=0
  busy=true
  document.body.classList.add('scanning')
  for(const id of ['refresh','upload','logout'])$(id).disabled=true
  // Do not let a second import, sign-out, or reading session race this scan.
  $('library').inert=true
  report.hidden=true
  line.textContent='正在掃描「拾頁」…'
  try {
    const files=await api('/api/source')
    const known=new Set(books.map(b=>b.id))
    bar.max=Math.max(files.length,1);bar.value=0;progress.hidden=false
    for(const [i,f] of files.entries()){
      label.textContent='讀取書目與封面 '+(i+1)+' / '+files.length+'　'+f.name
      try{
        if(f.hash&&known.has(f.hash)){duplicate++;continue}
        if(!f.size||f.size>256*1024*1024)throw Error('書檔空白或超過 256 MB')
        const blob=await api('/api/source',{source:f})
        if(blob.size!==f.size)throw Error('檔案已變動，請再更新書架')
        const result=await importBook(new File([blob],f.name),books,null,f)
        known.add(result.book.id)
        if(result.duplicate)duplicate++
        else {books.push(result.book);added++}
      }catch(e){errors.push(f.name+'　'+e.message)}
      finally{bar.value=i+1}
    }
    if(added){
      view='all'
      $('query').value=$('format').value=$('series').value=category=''
      $('sort').value='new';limit=48
    }
    line.textContent=files.length?'已掃描 '+files.length+' 本　新增 '+added+' 本　略過 '+duplicate+' 本重複書籍'+
      (errors.length?'　失敗 '+errors.length+' 本':''):'「拾頁」裡沒有 EPUB、PDF 或 MOBI'
  }catch(e){
    line.textContent='掃描未完成，請重試'
    errors.push(e.message)
  }finally{
    report.textContent=errors.join('\n')
    report.hidden=!errors.length
    progress.hidden=true;busy=false
    $('library').inert=false
    for(const id of ['refresh','upload','logout'])$(id).disabled=false
    document.body.classList.remove('scanning')
    render()
  }
}
$('refresh').onclick=safe(async()=>{
  if(busy||loading||active())return
  if(!await refresh())return
  if(cloud)await scanFolder()
  else toast('書架已更新')
})
$('retry').onclick=refresh
$('help').onclick=()=>dialog('使用吉米書房',...[
  '掃描或匯入的書會進入「全部書庫」。按書旁的「＋」加入我的書架，再按勾號即可移出。閱讀或加入清單都不會自動上架。',
  '按「新增清單」自訂書單。點書旁的清單圖示可加入多份清單。選取清單後，按鉛筆可更名或刪除清單，不影響書庫和筆記。',
  '點名稱旁的版本號檢查程式更新。按「立即更新」會重新載入網頁。',
  '點場景名稱可選擇三間書房，左右箭頭可以直接換景。場景與書架排列只會記在這台裝置。',
  ...(web?['按「更新書架」只會掃描 Google Drive「拾頁」這一層的 EPUB、PDF 和 MOBI，略過捷徑與子資料夾。書檔維持原位，重複內容不會覆蓋筆記。請保留原檔以便閱讀。',
    '各裝置連結同一個 Google 帳號就能共用書架。若選「在這台裝置閱讀」，書籍和筆記只存放在這個瀏覽器，清除網站資料會一併移除。',
    '搬移私人書庫時請在電腦連結 Google Drive，按「匯入書籍」選取搬移包。核對帳號和本數後再確認，完成前請保持畫面開啟。']:[]),
  '一次選取多本書或整包 ZIP，也可以直接拖進書架。電腦可用「匯入資料夾」只選 EPUB。每本上限 256 MB，支援沒有 DRM 的 EPUB、MOBI 和未加密 PDF。',
  '匯入時自動分類。點書名下方的分類可修改，重新匯入同一檔案會保留原有設定。',
  '閱讀時長按或拖曳選字，再按「畫線摘錄」。右上角的筆記圖示可以新增想法、回到原文或匯出重點。圖片式 PDF 可寫整頁筆記。',
  '在 Safari 分享選單或 Chrome 選單選「加入主畫面」。需連線到書庫才能開書與同步。'
].map(t=>el('p',t)))
if(!web) $('loginForm').onsubmit=async e=>{
  e.preventDefault()
  $('signinError').textContent=''
  try { await api('/api/session',{method:'POST',body:$('access').value.trim()}); $('access').value=''; await refresh() }
  catch(e){ $('signinError').textContent=e.message }
}
$('logout').onclick=safe(async()=>{await api('/api/session',{method:'DELETE'});location.reload()})
document.addEventListener('visibilitychange',()=>{ if (!document.hidden && !$('dialog').open && !$('library').hidden) refresh() })
window.addEventListener('online',refresh)
setupUpdates(()=>busy||saving||loading||active()||$('drive')?.disabled&&$('device')?.disabled)
if (web) await (await import('./web-library.js')).setup(refresh)
refresh()
