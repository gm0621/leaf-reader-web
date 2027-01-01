import { collapse } from './library-model.js'
import { clipTools,decorate,tagsOf,colorName } from './colors.js'
import { $,button,el,dialog,closeDialog,percent,put,toast } from './common.js'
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
  room.replaceChildren(head,overview,hint,complete)
}

function clips(ctx){
  const {data,byId,open}=ctx
  const search=$('clipQuery'),feed=$('clipFeed')
  let limit=36,matched=[]
  const accept=clipTools(data.clips,()=>{limit=36;update()},()=>matched.map(m=>({...m,title:byId.get(m.book)?.title})))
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

let lightId,lightDate,pickId
function home(ctx){
  const {books,data,byId,open,icon,shelf,toRoom,showBooks,cover}=ctx
  const feed=$('homeFeed')
  feed.replaceChildren()
  if(!books.length)return
  const recent=books.filter(b=>b.position)
  if(recent.length)feed.append(strip(ctx,'最近閱讀',recent,()=>showBooks('all','reading'),true))
  const duo=el('div',null,'homeDuo'),light=el('section',null,'dailyLight')
  const pool=data.clips.filter(m=>byId.has(m.book)&&(m.quote||m.note))
  const today=Number(dayKey().replaceAll('-',''))
  if(lightDate!==today){lightDate=today;lightId=null}
  function shine(step=0){
    const top=el('div',null,'panelTop'),title=el('h2','今日拾光')
    title.prepend(icon('spark'))
    top.append(title)
    light.replaceChildren(top)
    if(pool.length){
      const i=pool.findIndex(m=>m.id===lightId)
      const m=pool[((i<0?today:i)+step)%pool.length]
      lightId=m.id
      if(pool.length>1)top.append(button('換一則',()=>shine(1)))
      const b=byId.get(m.book)
      const quote=el('blockquote',m.quote||m.note)
      quote.title=quote.textContent
      const actions=el('div',null,'lightActions')
      actions.append(button('回到原文',()=>open(b,m.id),'textAction'),button('補充想法',()=>open(b,m.id,true),'textAction'))
      light.append(quote,el('p','《'+b.title+'》'+(m.updated?' · '+byDate(m.updated):'')),actions)
    }else{
      light.append(el('blockquote','讀到想留下的句子，就畫下來吧。'),el('p','這裡會每天回顧一則你的畫線或筆記。'),
        button('我的摘錄',()=>toRoom('clips'),'textAction'))
    }
  }
  shine()
  duo.append(light)
  const started=new Set(books.filter(b=>b.position||data.finished[b.id]).map(b=>b.edition?.id||b.id))
  const unread=collapse(books.filter(b=>!started.has(b.edition?.id||b.id)))
  if(unread.length){
    const pick=el('section',null,'discover')
    function choose(next=false){
      const candidates=unread.filter(b=>b.id!==pickId)
      const b=(!next&&unread.find(b=>b.id===pickId))||candidates[Math.floor(Math.random()*candidates.length)]||unread[0]
      pickId=b.id
      const top=el('div',null,'panelTop'),title=el('h2','今天讀什麼？')
      title.prepend(icon('dice'))
      top.append(title)
      if(unread.length>1)top.append(button('換一本',()=>choose(true)))
      const info=el('span'),start=button('',()=>open(b),'pickLink')
      info.append(el('small',b.category),el('strong',b.title),el('span',b.author||b.format.toUpperCase()))
      start.append(cover(b),info)
      start.setAttribute('aria-label','開始閱讀 '+b.title)
      pick.replaceChildren(top,start)
    }
    choose()
    duo.append(pick)
  }
  feed.append(duo,strip(ctx,'我的書架',books.filter(b=>shelf.has(b.id)),()=>showBooks(shelf.size?'shelf':'all')),
    strip(ctx,'最近加入',[...books].sort((a,b)=>b.created-a.created),()=>showBooks('all','new')))
}

export function drawRooms(ctx){
  const {room,books,data,groups,showBooks,toRoom,view}=ctx
  ctx.byId=new Map(books.map(b=>[b.id,b]))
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
