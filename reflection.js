import {button,dialog,closeDialog,el,put,toast} from './common.js'
import {dayKey} from './journal.js'
import {saveMarkdown,tagsOf} from './colors.js'

const intervals=[1,3,7,14,30,60]
const plus=(n,day=dayKey())=>{
  const d=new Date(day+'T12:00:00')
  d.setDate(d.getDate()+n)
  return dayKey(d)
}
const row=()=>el('div',null,'journeyActions')

export function knowledge(ctx,matches){
  const {data,byId,offline}=ctx
  const chosen=new Set()
  const byMark=new Map(data.clips.map(m=>[m.id,m]))
  const scope=el('select'),list=el('div',null,'journeyList'),actions=row()
  const review=m=>data.reviews[m.id]||{star:false,level:0,due:''}
  scope.setAttribute('aria-label','知識庫篩選')
  const tags=new Set(matches.flatMap(m=>tagsOf(m.tags)))
  scope.append(new Option('目前摘錄','all'),new Option('收藏金句','star'),new Option('今日複習','due'),
    ...[...tags].sort().map(t=>new Option('#'+t,'tag/'+t)))
  const cross=button('整理成筆記',()=>compose(),'primary')
  const notes=button('整合筆記 '+data.essays.length,()=>{
    const rows=el('div',null,'journeyList')
    for(const e of [...data.essays].sort((a,b)=>b.at-a.at))
      rows.append(button(e.title,()=>compose(e),'trailStep'))
    if(!rows.childNodes.length)rows.append(el('p','勾選感興趣的摘錄後，按「整理成筆記」。'))
    dialog('整合筆記',rows,button('返回知識庫',show))
  })
  function compose(essay){
    const refs=essay?.refs||[...chosen],selected=refs.map(id=>byMark.get(id)).filter(Boolean)
    const title=el('input'),body=el('textarea'),preview=el('div',null,'journeyList')
    title.placeholder='筆記標題';title.maxLength=100
    title.value=essay?.title||'閱讀札記 '+dayKey()
    body.placeholder='整理不同書裡的觀點，寫下自己的想法…'
    body.rows=5;body.maxLength=30000;body.value=essay?.body||''
    const rows=selected.map(m=>{
      const b=byId.get(m.book)
      const source=[b.title,b.author,m.label].filter(Boolean).join(' · ')
      preview.append(el('h3',source),el('blockquote',m.quote||m.note))
      return {...m,title:source,label:m.location||''}
    })
    if(selected.length<refs.length)preview.append(el('p','部分原摘錄已移除或不在此裝置，匯出時略過。'))
    const controls=row(),owner=essay?.book||selected[0]?.book,id=essay?.id||crypto.randomUUID()
    const save=button('儲存整合筆記',async()=>{
      if(!title.value.trim())return toast('請填寫筆記標題')
      const value={title:title.value.trim(),body:body.value,refs}
      save.disabled=true
      try{
        await put('/api/activity',{kind:'essay',id,book:owner,day:dayKey(),value})
        data.essays=[{...value,id,book:owner,at:Date.now()},...data.essays.filter(x=>x.id!==id)]
        notes.textContent='整合筆記 '+data.essays.length
        chosen.clear();show();toast('整合筆記已儲存')
      }finally{save.disabled=offline}
    },'primary')
    save.disabled=offline
    controls.append(save,button('匯出 Obsidian',()=>saveMarkdown(title.value.trim()||'閱讀札記',[{title:'我的想法',note:body.value},...rows])),button('返回',show))
    const form=el('div',null,'journey')
    form.append(title,body,el('small','筆記歸在第一本來源書，引用內容會跟著原摘錄更新。移除這本書會一起移除筆記。'),controls,preview)
    dialog('整理成筆記',form)
  }
  const count=()=>{
    cross.textContent='整理成筆記 · '+chosen.size
    cross.disabled=!chosen.size
  }
  function draw(){
    list.replaceChildren()
    const items=matches.filter(m=>scope.value==='all'||(scope.value==='star'?review(m).star:scope.value==='due'?
      !review(m).due||review(m).due<=dayKey():tagsOf(m.tags).includes(scope.value.slice(4))))
    if(!items.length)list.append(el('p',scope.value==='due'?'這一組都複習完了。':'此篩選沒有摘錄。'))
    let shown=0
    function add(){
      for(const m of items.slice(shown,shown+20)){
        const tile=el('article',null,'reflection'),box=el('input'),label=el('label'),controls=row()
        const b=byId.get(m.book),v=review(m)
        box.type='checkbox';box.checked=chosen.has(m.id)
        box.onchange=()=>{
          if(box.checked&&chosen.size>=100){box.checked=false;return toast('每次最多 100 則')}
          if(box.checked)chosen.add(m.id);else chosen.delete(m.id)
          count()
        }
        label.append(box,el('strong',b.title))
        tile.append(label,el('small',[b.author,m.label,...tagsOf(m.tags).map(t=>'#'+t)].filter(Boolean).join(' · ')))
        if(m.quote)tile.append(el('blockquote',m.quote))
        if(m.note)tile.append(el('p',m.note))
        const change=async value=>{
          controls.inert=true
          try{
            await put('/api/activity',{kind:'review',id:m.id,book:m.book,day:dayKey(),value})
            data.reviews[m.id]=value;draw()
          }finally{controls.inert=false}
        }
        const star=button(v.star?'★ 已收藏':'☆ 收藏',()=>change({...v,star:!v.star}))
        const done=button('記得',()=>change({...v,due:plus(intervals[v.level]),level:Math.min(5,v.level+1)}))
        const retry=button('再練習',()=>change({...v,due:plus(1),level:0}))
        star.disabled=done.disabled=retry.disabled=offline
        controls.append(star,done,retry,button('回原文',()=>{closeDialog();return ctx.open(b,m.id)}))
        tile.append(controls,el('small',v.due?'下次複習 '+v.due:'還沒複習'))
        list.append(tile)
      }
      shown+=20
      if(items.length>shown){const more=button('載入更多',()=>{more.remove();add()});list.append(more)}
    }
    add()
    count()
  }
  scope.onchange=draw
  actions.append(scope,cross,notes)
  function show(){
    draw()
    dialog('個人知識庫',el('p',offline?'離線可查看與匯出，請連線後儲存。':'按「記得」逐次延長複習間隔，按「再練習」明天再看。'),actions,list)
  }
  show()
}

export function periodTotals(data,byId,key){
  const days=Object.entries(data.days).filter(([d])=>d.startsWith(key)).sort()
  const times=new Map()
  for(const {day,book,ms} of data.sessions)if(day.startsWith(key)){
    const name=byId.get(book)?.category||'待分類'
    times.set(name,(times.get(name)||0)+ms)
  }
  const edits=data.clips.filter(m=>m.updated&&dayKey(new Date(m.updated)).startsWith(key))
  let streak=0,run=0,last
  for(const [d] of days){run=last&&plus(1,last)===d?run+1:1;last=d;streak=Math.max(streak,run)}
  return {days,streak,total:days.reduce((s,[,n])=>s+n,0),
    finished:Object.values(data.finished).filter(d=>d.startsWith(key)).length,
    quotes:edits.filter(m=>m.quote).length,notes:edits.filter(m=>m.note).length,
    topics:[...times].sort((a,b)=>b[1]-a[1])}
}
export function readingReport({data,byId,offline}){
  const period=el('select'),canvas=el('canvas'),info=el('p'),wrap=el('div',null,'journey')
  period.setAttribute('aria-label','報告期間')
  const keys=new Set()
  for(const date of [dayKey(),...Object.keys(data.days),...Object.values(data.finished),...data.clips.filter(m=>m.updated).map(m=>dayKey(new Date(m.updated)))]){
    keys.add(date.slice(0,7));keys.add(date.slice(0,4))
  }
  for(const k of [...keys].sort().reverse())period.append(new Option(k+(k.length===4?' 年報':' 月報'),k))
  period.value=dayKey().slice(0,7)
  const paint=()=>{
    const key=period.value,year=key.length===4,stats=periodTotals(data,byId,key)
    const days=new Map(stats.days),minutes=Math.round(stats.total/60000)
    const labels=[[Math.floor(minutes/60)+' 時 '+minutes%60+' 分','閱讀時間'],[stats.finished+' 本','讀完書籍'],
      [stats.quotes+' 則','畫線'],[stats.notes+' 則','筆記'],[days.size+' 天','閱讀天數'],[stats.streak+' 天','最長連續']]
    canvas.width=1000;canvas.height=1250
    const c=canvas.getContext('2d')
    const bg=c.createLinearGradient(0,0,1000,1250)
    bg.addColorStop(0,'#122647');bg.addColorStop(1,'#304669')
    c.fillStyle=bg;c.fillRect(0,0,1000,1250)
    const gold='#ffdc98',light='#fff8e9',blue='#b4cdec'
    function write(s,x,y,size,color=light){
      c.fillStyle=color;c.font='600 '+size+'px system-ui';c.fillText(s,x,y)
    }
    write('G I M M Y   B O O K S     /     吉米書房',68,88,27,gold)
    write(key+(year?'   閱讀年報':'   閱讀月報'),65,192,66)
    c.fillStyle=gold;c.beginPath();c.arc(851,132,62,0,Math.PI*2);c.fill()
    write('✦',824,153,62,'#122647')
    labels.forEach(([value,label],i)=>{
      const x=70+i%3*298,y=295+Math.floor(i/3)*148
      write(label,x,y,30,blue);write(value,x,y+65,42)
    })
    write('閱讀日曆',70,610,36,gold)
    const first=key+(year?'-01-01':'-01')
    const n=year?54:7,unit=year?16:48
    for(let i=0;i<366;i++){
      const d=plus(i,first)
      if(!d.startsWith(key))break
      const ms=days.get(d)||0,k=i+new Date(first+'T12:00:00').getDay()
      const x=year?Math.floor(k/7):k%n,y=year?k%7:Math.floor(k/n)
      c.fillStyle=ms>=3600000?gold:ms>=1200000?'#70bfaf':ms?'#91a8cf':'#445879'
      c.fillRect(70+x*unit,655+y*unit,unit-3,unit-3)
    }
    const legend=year?[70,840]:[480,720]
    for(const [i,label] of ['藍色   未滿 20 分鐘','綠色   20 至 59 分鐘','金色   60 分鐘以上'].entries())
      write(label,legend[0],legend[1]+45*i,27,[blue,'#8bdeca',gold][i])
    write('最常閱讀',70,1010,34,gold)
    const top=stats.topics.slice(0,3).map(([name,ms])=>name+' '+Math.round(ms/60000)+' 分')
    write(top.join('   ·   ')||'這段期間還沒有閱讀時間',70,1070,31)
    write('畫線與筆記依最後編輯日統計'+(offline?'　·　僅統計已下載書籍':''),70,1184,26,blue)
    info.textContent=labels.map(([v,k])=>k+' '+v).join(' · ')+'。'+top.join('、')
  }
  period.onchange=paint;paint()
  wrap.append(period,canvas,info,button('儲存報告圖片',()=>{
    const a=el('a')
    a.href=canvas.toDataURL('image/png');a.download='吉米書房-'+period.value+'.png';a.click()
  },'primary'))
  dialog('閱讀月報與年報',wrap)
}
