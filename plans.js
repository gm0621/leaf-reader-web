import {el,button,put,dialog,closeDialog,toast,percent} from './common.js'
import {dayKey} from './journal.js'

const plus=(key,n)=>{
  const d=new Date(key+'T12:00:00')
  d.setDate(d.getDate()+n)
  return dayKey(d)
}
const days=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/86400000)+1
export function track(plan,ctx,today=dayKey()){
  const {data,byId}=ctx
  const all=plan.books.map(id=>byId.get(id)).filter(Boolean)
  const complete=b=>!!data.finished[b.id]||b.position?.fraction>=.999
  const remaining=all.filter(b=>!complete(b))
  const minutes=new Map(),remainingDays=Math.max(1,days(today,plan.end))
  for(const s of data.sessions)if(plan.books.includes(s.book)&&s.day>=plan.start&&s.day<=today)
    minutes.set(s.day,(minutes.get(s.day)||0)+s.ms/60000)
  const week=Array.from({length:7},(_,i)=>plus(today,i-6)).map(day=>({day,min:Math.floor(minutes.get(day)||0)}))
  const todayMin=week.at(-1).min
  const total=week.reduce((n,d)=>n+d.min,0)
  const progress=all.reduce((n,b)=>n+(complete(b)?1:b.position?.fraction||0),0)/plan.books.length
  const next=remaining[0]
  const schedule=remaining.map((book,i)=>({book,due:plus(today,Math.ceil(remainingDays*(i+1)/remaining.length)-1)}))
  return {progress,next,todayMin,week,total,remaining,schedule,missing:plan.books.length-all.length,
    done:all.length-remaining.length,expired:plan.end<today,daily:Math.max(0,plan.minutes-todayMin)}
}

export function plans(ctx){
  async function save(value,id=crypto.randomUUID()){
    await put('/api/activity',{kind:'plan',id,value,day:dayKey()})
    ctx.data.plans=[{...value,at:Date.now(),id},...ctx.data.plans.filter(x=>x.id!==id)]
    ctx.repaint()
    show()
  }
  function edit(plan){
    const panel=el('div',null,'journey'),title=el('input'),mins=el('input'),end=el('input')
    const date=dayKey()
    title.placeholder='計畫名稱';title.maxLength=100;title.value=plan?.title||''
    mins.type='number';mins.min=1;mins.max=600;mins.value=plan?.minutes||20
    end.type='date';end.value=plan&&plan.end>=date?plan.end:plus(date,27);end.min=date
    const head=el('div',null,'scopeGrid')
    for(const [label,field] of [['每日分鐘',mins],['完成日期',end]]){
      const box=el('label',label);box.append(field);head.append(box)
    }
    const chosen=new Set(plan?.books||[])
    const field=el('input'),group=el('select'),list=el('div',null,'journeyList')
    field.type='search';field.placeholder='篩選書名或作者'
    group.setAttribute('aria-label','從清單加入')
    group.append(new Option('從清單加入…',''),...ctx.groups.map((g,k)=>new Option(g.name,k)))
    const submit=button('儲存計畫',async()=>{
      if(!title.value.trim()||!mins.value||!mins.validity.valid||!end.value||end.value<date||!chosen.size||chosen.size>100)return toast('請填寫計畫、每日 1 至 600 分鐘、日期，並選擇 1 至 100 本書')
      submit.disabled=true
      try{await save({title:title.value.trim(),minutes:+mins.value,start:plan?.start||date,end:end.value,books:[...chosen]},plan?.id)}
      finally{submit.disabled=false}
    },'primary')
    const info=el('small')
    function draw(){
      list.replaceChildren()
      info.textContent='已選 '+chosen.size+' 本 · 依勾選順序閱讀'
      const seen=new Set()
      let count=0
      for(const id of [...chosen,...ctx.books.map(b=>b.id)]){
        if(seen.has(id))continue
        seen.add(id)
        const b=ctx.byId.get(id)
        if(![b?.title,b?.author].join(' ').toLowerCase().includes(field.value.trim().toLowerCase()))continue
        if(count++>=120)break
        const row=el('label',null,'planPick'),input=el('input');input.type='checkbox';input.checked=chosen.has(id)
        input.onchange=()=>{input.checked?chosen.add(id):chosen.delete(id);info.textContent='已選 '+chosen.size+' 本 · 依勾選順序閱讀'}
        row.append(input,b?.title||'來源已移除');list.append(row)
      }
    }
    group.onchange=()=>{
      if(group.value==='')return
      const ids=ctx.groups[group.value].books
      if(new Set([...chosen,...ids]).size>100){toast('此清單超過計畫上限，請逐本勾選');group.value='';return}
      ids.forEach(id=>chosen.add(id));group.value='';draw()
    }
    field.oninput=draw;draw()
    panel.append(title,head,group,field,info,submit,list)
    dialog(plan?'重新安排計畫':'新增閱讀計畫',panel)
  }
  function show(){
    const panel=el('div',null,'journey')
    if(!ctx.offline)panel.append(button('新增閱讀計畫',()=>edit(),'primary'))
    if(!ctx.data.plans.length)panel.append(el('p','選想讀的書、每天可閱讀的時間與日期，書房會依剩餘書目安排閱讀順序。'))
    for(const plan of ctx.data.plans){
      const p=track(plan,ctx),card=el('section',null,'reflection')
      card.append(el('strong',plan.title+' · '+percent(p.progress)+(plan.archived?' · 已封存':'')),
        el('small',plan.start+' 至 '+plan.end+'　讀完 '+p.done+' / '+plan.books.length+' 本'+(p.missing?'　缺少 '+p.missing+' 本來源':'')))
      const meter=el('progress');meter.max=plan.minutes;meter.value=p.todayMin
      card.append(el('span','今天 '+p.todayMin+' / '+plan.minutes+' 分鐘'+(p.expired?' · 已到期':p.daily?'':' · 已達標')),meter)
      if(p.next&&!plan.archived)card.append(button('接著讀 · '+p.next.title,()=>{closeDialog();return ctx.open(p.next)},'primary'))
      const recap=el('details')
      recap.append(el('summary','近七日回顧 · '+p.total+' 分鐘 · 達標 '+p.week.filter(x=>x.min>=plan.minutes).length+' 天'))
      const bars=el('div',null,'weekPlan')
      for(const d of p.week){
        const day=el('small'),bar=el('i')
        bar.style.height=Math.max(2,Math.min(48,d.min*48/plan.minutes))+'px'
        day.append(d.min+'分',bar,d.day.slice(5));bars.append(day)
      }
      recap.append(bars)
      card.append(recap)
      const calendar=el('details')
      calendar.append(el('summary','剩餘書目 · '+p.remaining.length+' 本'))
      for(const {book,due} of p.schedule)calendar.append(el('p',(p.expired?'待重排':due)+'　'+book.title))
      card.append(calendar)
      if(!ctx.offline){
        const actions=el('div',null,'journeyActions')
        actions.append(button('重新安排',()=>edit(plan)),button(plan.archived?'恢復計畫':'封存計畫',()=>save({...plan,archived:!plan.archived},plan.id)))
        card.append(actions)
      }
      panel.append(card)
    }
    dialog('閱讀計畫',panel)
  }
  show()
}
