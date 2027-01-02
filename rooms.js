import {desk,dashboard} from './desk.js'
import {question} from './question.js'
import {observe} from './obsidian.js'
import { unreadBooks,recommendations,reviewQueue,issueOrder } from './discovery.js'
import { collapse } from './library-model.js'
import { clipTools,decorate,tagsOf,colorName } from './colors.js'
import { $,button,el,dialog,closeDialog,percent,put,toast } from './common.js'
import { knowledge,readingReport } from './reflection.js'
import { deviceName } from './journey.js'
import { dayKey,report } from './journal.js'

const trimmed=s=>(s||'').normalize('NFKC').trim().toLowerCase()
function duration(ms=0){
  if(!ms)return '0 分鐘'
  const minutes=Math.floor(ms/60000)
  if(!minutes)return '不到 1 分鐘'
  return minutes<60?minutes+' 分鐘':Math.floor(minutes/60)+' 小時 '+minutes%60+' 分'
}
const byDate=ms=>new Date(ms).toLocaleDateString('zh-TW',{month:'short',day:'numeric'})
function chooseGoal(data,repaint){
  const {day,year,goal}=report(data)
  const form=el('form',null,'listForm'),n=el('input')
  Object.assign(n,{type:'number',min:'1',max:'999',required:true,value:String(goal)})
  n.setAttribute('aria-label','目標本數')
  const save=el('button','儲存目標','primary'),error=el('p','','danger')
  form.append(n,save)
  form.onsubmit=async e=>{
    e.preventDefault()
    const value=n.valueAsNumber
    save.disabled=true
    try{
      await put('/api/activity',{kind:'goal',value,day})
      data.goals[year]=value
      closeDialog()
      repaint()
    }catch(e){error.textContent=e.message}
    finally{save.disabled=false}
  }
  dialog('設定年度目標',el('p',year+' 年想讀完幾本書？'),form,error)
  n.select()
}
export function finishButton(book,data,repaint){
  const done=data.finished[book.id]
  const b=button(done?'取消讀完標記':'標記讀完',async()=>{
    const day=dayKey()
    b.disabled=true
    try{
      await put('/api/activity',{kind:'finish',value:!done,book:book.id,day})
      if(done)delete data.finished[book.id]
      else data.finished[book.id]=day
      if($('dialog').open)closeDialog()
      repaint?.()
      toast(done?'已取消讀完標記':'已計入今年讀完的書')
    }finally{b.disabled=false}
  },'finishButton')
  b.disabled=document.body.classList.contains('offlineShelf')
  return b
}

function bars(week,full=false){
  const box=el('div',null,full?'weekChart':'weekMini')
  const max=Math.max(1,...week.map(d=>d.ms))
  for(const {day,ms} of week){
    const col=el('div'),shape=el('span'),bar=el('i')
    bar.style.height=ms?'max(3px,'+(100*ms/max)+'%)':'0'
    shape.append(bar)
    const label=day.slice(5).replace('-','/')
    col.title=label+'　'+duration(ms)
    if(full)col.append(el('b',ms?(ms<60000?'<1':Math.floor(ms/60000)):'0'))
    col.append(shape)
    if(full)col.append(el('small',label))
    box.append(col)
  }
  return box
}
function stats(ctx){
  const {data,byId,offline,repaint}=ctx
  const {year,week,goal,streak,done}=report(data)
  const room=$('meRoom'),head=el('div',null,'roomHeading')
  head.append(el('h1','我的閱讀'),el('span',offline?'僅統計已下載的書':year+' 年'))
  const overview=el('div',null,'overview')
  const chart=el('section',null,'weekPanel'),total=week.reduce((s,d)=>s+d.ms,0)
  chart.append(el('h2','近七天閱讀時間'),el('strong',duration(total)),el('p','連續閱讀 '+streak+' 天　·　每日分鐘數'),bars(week,true))
  const target=el('section',null,'targetPanel')
  const ring=el('div',null,'targetRing'),value=el('span')
  value.append(el('b',done.length),el('span','／ '+goal+' 本'))
  ring.style.setProperty('--read',Math.min(100,done.length*100/goal)+'%')
  ring.append(value)
  target.append(el('h2','年度目標'),ring)
  if(!offline)target.append(button('設定目標',()=>chooseGoal(data,repaint),'softAction'))
  overview.append(chart,target)
  const hint=el('p','閱讀器開啟並顯示時才計時，閒置 5 分鐘後暫停。時間從 v1.0.0 開始累計。','statsHint')
  const complete=el('section',null,'completed')
  complete.append(el('h2','今年讀完的書'))
  done.sort((a,b)=>data.finished[b].localeCompare(data.finished[a]))
  if(!done.length)complete.append(el('p','在閱讀器的「重點與筆記」或書封下方的分類中，按「標記讀完」來記錄第一本。'))
  for(const id of done){
    const book=byId.get(id)
    if(!book)continue
    const row=el('div',null,'doneRow')
    row.append(el('time',data.finished[id].slice(5).replace('-','/')),button(book.title,()=>ctx.open(book)),finishButton(book,data,repaint))
    complete.append(row)
  }
  const period=button('閱讀月報與年報',()=>readingReport(ctx),'softAction')
  room.replaceChildren(head,overview,desk(ctx),period,hint,complete)
}

function clips(ctx){
  const {data,byId,open}=ctx
  const search=$('clipQuery'),feed=$('clipFeed')
  let limit=36,matched=[]
  const accept=clipTools(data.clips,()=>{limit=36;update()},()=>matched.map(m=>({...m,title:byId.get(m.book)?.title})))
  $('clipTools').lastElementChild.before(button('個人知識庫',()=>knowledge(ctx,matched),'softAction'))
  function update(){
    const q=trimmed(search.value).split(/\s+/)
    const list=matched=data.clips.filter(m=>{
      const book=byId.get(m.book)
      if(!book||!accept(m))return false
      const text=trimmed([book.title,book.author,m.label,m.quote,m.note,m.quote?colorName(m.color||"yellow"):"",...tagsOf(m.tags).map(t=>"#"+t)].join(' '))
      return q.every(t=>text.includes(t))
    })
    $('clipTotal').textContent=list.length+' 則'
    feed.replaceChildren()
    if(!list.length)feed.append(el('p',data.clips.length?'沒有找到相符的摘錄。':'閱讀時選取文字按「畫線摘錄」，或按筆記圖示寫下想法。','emptyRoom'))
    for(const m of list.slice(0,limit)){
      const b=byId.get(m.book),item=el('section',null,'clipCard')
      item.append(el('h3',b.title),el('small',[m.label,m.updated&&new Date(m.updated).toLocaleDateString('zh-TW')].filter(Boolean).join(' · ')))
      decorate(item,m.quote,m.color,m.tags)
      if(m.quote)item.append(el('blockquote',m.quote))
      if(m.note)item.append(el('p',m.note))
      item.append(button('回到原文',()=>open(b,m.id),'softAction'))
      feed.append(item)
    }
    if(list.length>limit)feed.append(button('顯示更多摘錄',()=>{limit+=36;update()},'more'))
  }
  search.oninput=()=>{limit=36;update()}
  update()
}

function heading(text,label,fn,icon){
  const head=el('div',null,'stripHeading')
  const more=button(label,fn)
  more.append(icon('right'))
  head.append(el('h2',text),more)
  return head
}
function strip(ctx,name,list,fn,recent=false){
  const {cover,open,icon,data}=ctx
  const group=el('section',null,'bookStrip'),row=el('div',null,recent?'stripTrack recentTrack':'stripTrack')
  group.append(heading(name,'查看全部',fn,icon),row)
  for(const b of collapse(list).slice(0,recent?3:6)){
    const link=button('',()=>open(b),'stripBook'),info=el('span')
    link.title=b.title
    link.setAttribute('aria-label',name+' · '+b.title)
    info.append(el('strong',b.title),el('small',b.author||b.category))
    if(recent){
      const progress=el('progress')
      progress.max=1;progress.value=b.position?.fraction||0
      info.append(progress,el('small',data.finished[b.id]?'已讀完':percent(b.position?.fraction)))
    }
    link.append(cover(b),info)
    row.append(link)
  }
  if(!list.length){
    const empty=button('按書旁的「＋」加入想讀的書',fn,'emptyRoom')
    empty.append(icon('right'))
    row.append(empty)
  }
  return group
}

const sections={daily:'今日選書',recent:'最近閱讀',review:'今日拾光',surprise:'書庫尋寶',shelf:'我的書架',magazines:'最新雜誌',added:'最近加入',nas:'NAS 新書',today:'閱讀進度',tools:'書房工具'}
function settings(ctx){
  let saved
  try{saved=JSON.parse(ctx.preference('homeSections'))}catch{}
  const known=Object.keys(sections)
  if(!saved?.order)known.unshift(...known.splice(-2))
  const keys=a=>Array.isArray(a)?a.filter(k=>known.includes(k)):[]
  return {order:[...new Set([...keys(saved?.order),...known])],hidden:new Set(keys(saved?.hidden))}
}
function customize(ctx){
  const {order,hidden}=settings(ctx)
  const form=el('div',null,'homeSettings')
  function draw(focus){
    form.replaceChildren()
    order.forEach((k,i)=>{
      const row=el('div'),label=el('label'),check=el('input')
      check.type='checkbox'
      check.checked=!hidden.has(k)
      check.onchange=()=>check.checked?hidden.delete(k):hidden.add(k)
      label.append(check,sections[k])
      row.append(label)
      for(const dir of [-1,1]){
        const j=i+dir
        const move=button('',()=>{
          order.splice(j,0,...order.splice(i,1))
          draw(k)
        })
        move.append(ctx.icon(dir===1?'right':'left'))
        move.setAttribute('aria-label',(dir===1?'下移':'上移')+sections[k])
        move.disabled=j<0||j>=order.length
        row.append(move)
      }
      form.append(row)
      if(focus===k)check.focus()
    })
  }
  draw()
  const actions=el('div',null,'actions')
  actions.append(button('恢復預設',()=>{order.splice(0,order.length,...Object.keys(sections));hidden.clear();draw()}),
    button('儲存首頁',()=>{
      const json=JSON.stringify({order,hidden:[...hidden]})
      ctx.preference('homeSections',json)
      if(ctx.preference('homeSections')!==json)return toast('瀏覽器無法儲存首頁設定')
      closeDialog()
      ctx.repaint()
    },'primary'))
  dialog('自訂首頁',el('p','勾選要顯示的區塊，用箭頭調整順序。設定保存在這台裝置。'),form,actions)
}
function homeTools(ctx){
  const bar=el('div',null,'exploreTools')
  const field=el('input'),go=button('',()=>ctx.showBooks('all','active','',field.value.trim()))
  field.type='search'
  field.maxLength=160
  field.setAttribute('aria-label','搜尋全部書庫')
  field.placeholder='搜尋藏書，試試「理財 未讀」'
  field.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')go.click()}
  go.append(ctx.icon('glass'))
  go.setAttribute('aria-label','搜尋藏書')
  const box=el('div',null,'search')
  box.append(go,field)
  const edit=button('自訂首頁',()=>customize(ctx),'customHome')
  edit.prepend(ctx.icon('pen'))
  bar.append(box,button('查書與筆記',()=>question(ctx,field.value,'meta'),'universal'),edit)
  return bar
}
function daily(ctx,picks){
  if(!picks.length)return
  const section=el('section',null,'bookStrip todayPicks')
  const head=el('div',null,'stripHeading'),title=el('h2','今日選書')
  title.prepend(ctx.icon('spark'))
  const track=el('div',null,'stripTrack')
  head.append(title,button('推薦原因',()=>dialog('今天為你挑的書',
    el('p','從未讀的藏書中，參考書架、評分、閱讀紀錄、作者和主題，每天在這台裝置挑選最多五本。'),
    ...picks.map(({b,why})=>{
      const detail=button('',()=>{closeDialog();return ctx.open(b)},'whyPick')
      const info=el('span')
      info.append(el('strong',b.title),el('small',why))
      detail.append(info,ctx.icon('right'))
      return detail
    }))))
  for(const {b,why} of picks){
    const tile=button('',()=>ctx.open(b),'stripBook'),desc=el('span')
    tile.setAttribute('aria-label','今日選書 · '+b.title)
    desc.append(el('small',why,'whyLabel'),el('strong',b.title),el('small',b.author||b.category))
    tile.append(ctx.cover(b),desc)
    track.append(tile)
  }
  section.append(head,track)
  return section
}
function lightPanel(ctx,day){
  const {data,byId,open,icon,toRoom}=ctx
  const pool=reviewQueue(data.clips.filter(m=>byId.has(m.book)),day).slice(0,3)
  const light=el('section',null,'dailyLight')
  function shine(i){
    const top=el('div',null,'panelTop'),title=el('h2','今日拾光')
    title.prepend(icon('spark'))
    top.append(title)
    light.replaceChildren(top)
    if(pool.length){
      const m=pool[i],b=byId.get(m.book)
      if(pool.length>1)top.append(el('small',(i+1)+' / '+pool.length),button('換一則',()=>shine((i+1)%pool.length)))
      const quote=el('blockquote',m.quote||m.note)
      const full=button('完整摘錄',()=>{
        const text=el('div',null,'reviewText')
        if(m.quote)text.append(el('blockquote',m.quote))
        if(m.note)text.append(el('p',m.note))
        dialog(b.title,text,button('回到原文',()=>{closeDialog();return open(b,m.id)},'primary'))
      },'textAction')
      const actions=el('div',null,'lightActions')
      actions.append(button('回到原文',()=>open(b,m.id),'textAction'),full,button('補充想法',()=>open(b,m.id,true),'textAction'))
      light.append(quote,el('p','《'+b.title+'》'+(m.updated?' · '+byDate(m.updated):'')),actions)
    }else{
      light.append(el('blockquote','讀到想留下的句子，就畫下來吧。'),el('p','每天在這裡回顧最多三則畫線與筆記。'),
        button('我的摘錄',()=>toRoom('clips'),'textAction'))
    }
  }
  shine(0)
  return light
}
function treasure(ctx,unread){
  if(!unread.length)return
  const {books,shelf,icon,open,cover,releaseCovers}=ctx
  const counts=new Map()
  for(const b of books)counts.set(b.category,(counts.get(b.category)||0)+1)
  const sizes=[...counts.values()].sort((a,b)=>a-b)
  const rare=unread.filter(b=>!shelf.has(b.id)&&counts.get(b.category)<=sizes[Math.floor((sizes.length-1)/3)])
  const pick=el('section',null,'discover')
  let prev
  function choose(cold){
    const pool=cold?rare:unread
    const i=Math.floor(Math.random()*pool.length)
    const b=pool[i]===prev?pool[(i+1)%pool.length]:pool[i]
    prev=b
    const top=el('div',null,'panelTop'),title=el('h2','書庫尋寶')
    title.prepend(icon('dice'))
    top.append(title)
    if(unread.length>1)top.append(button('換一本',()=>choose(false)))
    const info=el('span'),start=button('',()=>open(b),'pickLink')
    info.append(el('small',(cold?'冷門分類 · ':'')+b.category),el('strong',b.title),el('span',b.author||b.format.toUpperCase()))
    start.append(cover(b),info)
    start.setAttribute('aria-label','開始閱讀 '+b.title)
    pick.replaceChildren(top,start)
    if(rare.length)pick.append(button('發現冷門藏書',()=>choose(true),'textAction'))
    if(pick.isConnected)releaseCovers()
  }
  choose(false)
  return pick
}
function home(ctx){
  const {books,data,shelf,showBooks}=ctx
  const feed=$('homeFeed'),day=dayKey()
  feed.dataset.day=day
  feed.replaceChildren()
  const {order,hidden}=settings(ctx)
  if(!books.length){feed.append(desk(ctx));return}
  const controls=homeTools(ctx)

  const unread=unreadBooks(books,data)
  const build={
    today:()=>dashboard(ctx),
    tools:()=>desk(ctx,controls.querySelector('input')),
    nas:()=>{
      const items=books.filter(b=>b.nas&&!b.missing).sort((a,b)=>b.created-a.created)
      if(items.length)return strip(ctx,sections.nas,items,()=>{showBooks('all','new');$('originFilter').value='nas';$('originFilter').dispatchEvent(new Event('input'))})
    },
    daily:()=>daily(ctx,recommendations(books,unread,shelf,data,day)),
    recent:()=>{
      const list=books.filter(b=>b.position)
      if(list.length)return strip(ctx,sections.recent,list,()=>showBooks('all','reading'),true)
    },
    review:()=>lightPanel(ctx,day),
    surprise:()=>treasure(ctx,unread),
    shelf:()=>strip(ctx,sections.shelf,books.filter(b=>shelf.has(b.id)),()=>showBooks(shelf.size?'shelf':'all')),
    magazines:()=>{
      const list=books.filter(b=>b.category==='雜誌').sort(issueOrder)
      if(list.length)return strip(ctx,sections.magazines,list,()=>showBooks('all','issue','雜誌'))
    },
    added:()=>strip(ctx,sections.added,[...books].sort((a,b)=>b.created-a.created),()=>showBooks('all','new'))
  }
  const last=books.filter(b=>b.position&&b.trail?.[0]).sort((a,b)=>b.touched-a.touched)[0]
  if(last){
    const spot=last.trail[0],row=button('',()=>ctx.open(last),'handoff')
    row.append(el('small',spot.device===deviceName()?'本機續讀':'跨裝置接力'),el('strong',last.title),
      el('span',[spot.device||'其他裝置',percent(last.position.fraction),new Date(last.touched).toLocaleString('zh-TW',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})].join(' · ')))
    feed.append(row)
  }
  feed.append(controls)
  let duo
  for(const key of order){
    if(hidden.has(key))continue
    const node=build[key]()
    if(!node)continue
    if(key==='tools'||key==='today')node.dataset.widget=key
    else node.dataset.section=key
    if(key==='review'||key==='surprise'){
      if(!duo){duo=el('div',null,'homeDuo');feed.append(duo)}
      duo.append(node)
    }else{duo=null;feed.append(node)}
  }
}

export function drawRooms(ctx){
  const {room,books,data,groups,showBooks,toRoom,view}=ctx
  observe(ctx)
  if(room!=='catalog')ctx.byId=new Map(books.map(b=>[b.id,b]))
  const selected=room!=='catalog'?room:view==='all'?'all':'shelf'
  for(const [key,name] of Object.entries({goHome:'home',myShelf:'shelf',allBooks:'all',goClips:'clips',goMe:'me'})){
    if(name===selected)$(key).setAttribute('aria-current','page')
    else $(key).removeAttribute('aria-current')
  }
  $('goClips').querySelector('small').textContent=data.clips.length
  $('homeFeed').hidden=room!=='home'
  $('clipRoom').hidden=room!=='clips'
  $('meRoom').hidden=room!=='me'
  $('archiveSlot').hidden=room!=='me'||!document.querySelector('meta[name="leaf-mode"][content="pages"]')||ctx.offline
  $('installSlot').hidden=room!=='me'
  $('catalog').hidden=room!=='catalog'
  $('hero').hidden=room!=='home'
  const {week,streak}=report(data)
  const rail=$('sideStats'),status=el('span','今日閱讀')
  status.prepend(ctx.icon('chart'))
  rail.replaceChildren(status,el('b',duration(week.at(-1).ms)),bars(week),el('small','連續閱讀 '+streak+' 天'))
  rail.onclick=()=>toRoom('me')
  $('sideLists').replaceChildren()
  if(groups.length>1){
    $('sideLists').append(el('h3','書籍清單'))
    for(const group of groups.slice(1)){
      const link=button('',()=>showBooks(group.id))
      link.append(el('span',group.name),el('small',group.books.length))
      if(room==='catalog'&&view===group.id)link.setAttribute('aria-current','page')
      $('sideLists').append(link)
    }
  }
  for(const id of ['homeFeed','clipFeed','meRoom'])$(id).replaceChildren()
  if(room==='home')home(ctx)
  if(room==='clips')clips(ctx)
  if(room==='me')stats(ctx)
}
