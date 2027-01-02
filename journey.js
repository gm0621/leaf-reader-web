import { $,el,button,dialog,closeDialog,toast,percent } from './common.js'
import { mergeTrail } from './journal.js'

const scope='reading:'+new URL('.',location.href).pathname
let local
export function deviceName(){
  if(local)return local
  const ua=navigator.userAgent
  const type=/iPhone/.test(ua)?'iPhone':/iPad/.test(ua)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1?'iPad':
    /Android/.test(ua)?'Android':/Mac/.test(ua)?'Mac':/Windows/.test(ua)?'Windows':'瀏覽器'
  try{
    const key=scope+':device'
    local=localStorage.getItem(key)||type+' · '+crypto.randomUUID().slice(0,4)
    localStorage.setItem(key,local)
  }catch{local=type}
  return local
}
const now=r=>[...r.clock.totals.values()].reduce((a,b)=>a+b,0)
export function attach(r){
  r.pace={at:now(r),f:r.position?.fraction||0,steps:[]}
  r.events.signal.addEventListener('abort',()=>{clearInterval(r.focusTick);$('companion').removeAttribute('data-live')})
}
export function measure(r){
  if(!r.pace||!r.clock)return
  r.clock.tick(Date.now())
  const p=r.pace,at=now(r),dt=at-p.at,f=r.position.fraction,df=f-p.f
  p.at=at;p.f=f
  if(dt<4000||dt>300000||df<=0||df>(r.pdf?1/r.doc.numPages+.0001:.10))return
  p.steps.push({dt,df})
  if(p.steps.length>20)p.steps.shift()
}
export function estimate(steps,f,left){
  if(steps.length<2)return
  const full=steps.reduce((s,p)=>s+p.dt,0)/steps.reduce((s,p)=>s+p.df,0)
  const total=Math.max(0,Math.ceil((1-f)*full/60000))
  const chapter=Number.isFinite(left)?Math.min(total,Math.max(0,Math.ceil(left*full/60000))):null
  return {total,chapter,days:Math.ceil(total/20)}
}
function remaining(r){
  const v=r.view?.renderer
  const pages=!r.pdf&&!r.view.isFixedLayout&&!v?.scrolled?v?.pages-2-v?.page:NaN
  const steps=r.pace.steps
  const left=pages*steps.reduce((s,p)=>s+p.df,0)/steps.length
  const t=estimate(steps,r.position.fraction,left)
  if(!t)return '本次累積兩次有效向前翻頁後估算，略過快速翻頁與長時間閒置。'
  return (t.chapter===null?'':'本章約 '+t.chapter+' 分鐘 · ' )+'本書約 '+t.total+' 分鐘。每天讀 20 分鐘，約 '+t.days+' 天讀完。'
}
function trail(r){
  const list=el('div',null,'journeyList')
  for(const spot of mergeTrail(r.book)){
    const p=spot.position
    const jump=button('',async()=>{
      closeDialog()
      if(r.pdf)await r.drawPDF(p.page)
      else await r.view.goTo(p.cfi)
    },'trailStep')
    jump.append(el('strong',p.page?'第 '+p.page+' 頁':spot.label||percent(p.fraction)),
      el('small',(spot.device||'較早的紀錄')+' · '+new Date(spot.touched).toLocaleString('zh-TW')))
    list.append(jump)
  }
  dialog('閱讀歷程',el('p','保留最近 20 個不同位置。點一下可回到當時的頁面。'),list)
}
function startTimer(r,min){
  clearInterval(r.focusTick)
  r.until=min?Date.now()+min*60000:0
  if(!min)return
  r.focusTick=setInterval(()=>{
    if(Date.now()<r.until)return
    startTimer(r,0)
    toast('本次專注閱讀已結束，讓眼睛休息一下吧')
    if($('focusTime')?.isConnected)companion(r)
  },1000)
}
export function companion(r){
  if(r.loan||!r.ready)return
  const panel=el('div',null,'journey')
  const head=el('section',null,'journeyHead')
  head.append(el('small','閱讀步調　·　'+percent(r.position.fraction)),el('p',remaining(r)))
  const trailBtn=button('閱讀歷程',async()=>{await r.flush();if(!r.conflict)trail(r)},'softAction')
  const actions=el('div',null,'journeyActions')
  actions.append(trailBtn,button(r.audio?.state==='playing'?'朗讀控制':'有聲書房',async()=>{
    const {narrate}=await import('./narrator.js')
    narrate(r)
  },'primary'))
  actions.append(button('AI 書僮',async()=>{
    const {bookAssistant}=await import('./book-assistant.js')
    bookAssistant(r)
  },'softAction'))
  panel.append(head,actions)
  const label=el('h3',r.until>Date.now()?'專注至 '+new Date(r.until).toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit'}):'專注計時')
  label.id='focusTime'
  const timers=el('div',null,'journeyActions')
  for(const min of [15,30,45])timers.append(button(min+' 分鐘',()=>{startTimer(r,min);closeDialog();toast('已開始 '+min+' 分鐘專注閱讀')}))
  if(r.until>Date.now())timers.append(button('取消計時',()=>{startTimer(r,0);companion(r)}))
  panel.append(label,timers,el('small','關書時結束計時。背景暫停時，提醒可能延後。'))
  dialog('伴讀工具',panel)
}
