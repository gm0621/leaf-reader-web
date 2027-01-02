import { $,el,button,dialog,toast } from './common.js'
import {sectionAt,sectionCount,sectionIndex,pageStart,locate} from './passages.js'

const key='voice:'+new URL('.',location.href).pathname
export function phrases(part,offset=0){
  const result=[]
  const re=/[^。！？!?；;\n]{1,108}[。！？!?；;\n]*|[。！？!?；;]+/gu
  for(const m of part.text.slice(offset).matchAll(re)){
    if(!m[0].trim())continue
    result.push({i:part.i,offset:offset+m.index,text:m[0].trim(),title:part.title})
  }
  return result
}
function player(r){
  const synth=window.speechSynthesis,session=navigator.mediaSession,signal=r.events.signal
  let language,rate=1
  try{
    const saved=JSON.parse(localStorage.getItem(key))
    language=saved?.language
    rate=Number(saved?.rate)||1
  }catch{}
  const s={rate,language,state:'idle',sleep:0,status:'從目前的位置開始朗讀'}
  let ticket=0,job=0,utterance,timer,lines=[],n=0,endAt=0
  const active=()=>!signal.aborted
  const invalidate=()=>{
    ticket++
    if(utterance){utterance=null;synth?.cancel()}
  }
  const update=(state,status)=>{
    s.state=state;s.status=status
    $('companion').toggleAttribute('data-live',state==='playing')
    try{if(session)session.playbackState=state==='idle'?'none':state}catch{}
    s.repaint?.()
  }
  const handlers={play:()=>resume(),pause:()=>pause(),stop:()=>stop(),nexttrack:()=>move(1),previoustrack:()=>move(-1)}
  function media(on){
    if(!session)return
    for(const [name,fn] of Object.entries(handlers)){
      try{session.setActionHandler(name,on?fn:null)}catch{}
    }
    // Keep book titles and excerpts off a locked device.
    try{session.metadata=on?new MediaMetadata({title:'吉米書房',artist:'本機朗讀'}):null}catch{}
  }
  function stop(status='已停止'){
    job++;invalidate();clearTimeout(timer);endAt=0
    lines=[];n=0;media(false);update('idle',status)
  }
  function pause(msg='已暫停'){
    if(s.state==='idle')return
    job++;invalidate()
    update('paused',msg)
  }
  function resume(){
    if(s.state==='paused'&&lines[n])speak()
    else if(s.state!=='playing')start()
  }
  function elapsed(){return endAt&&Date.now()>=endAt}
  function asleep(){
    stop('睡眠計時結束');toast('朗讀已停止')
  }
  function sleep(minutes){
    clearTimeout(timer)
    s.sleep=minutes
    endAt=minutes&&s.state!=='idle'?Date.now()+minutes*60000:0
    if(endAt)timer=setTimeout(asleep,minutes*60000)
    s.repaint?.()
  }
  const voices=()=>synth?.getVoices().filter(v=>v.localService===true).sort((a,b)=>languageRank(b.lang)-languageRank(a.lang))||[]
  const languageRank=lang=>/^zh[-_]TW/i.test(lang)?2:/^zh/i.test(lang)?1:0
  function speak(){
    if(!active())return
    if(elapsed())return asleep()
    const line=lines[n]
    if(!line)return
    const voice=voices().find(v=>v.voiceURI===s.language)
    if(!voice)return stop('找不到指定的本機語音，請重新選擇')
    invalidate()
    const token=ticket
    const u=utterance=new SpeechSynthesisUtterance(line.text)
    u.voice=voice;u.lang=voice.lang;u.rate=s.rate
    u.onend=()=>{
      if(ticket!==token||!active())return
      utterance=null
      move(1)
    }
    u.onerror=()=>{if(ticket===token&&active())pause('語音中斷，請點繼續朗讀')}
    update('playing',line.title+' · '+(n+1)+' / '+lines.length)
    try{
      synth.speak(u)
      if(!document.hidden&&!r.turning&&!r.marks?.carry?.length&&!r.conflict){
        r.clock?.tick(Date.now(),true)
        if(line.i!==sectionIndex(r)||!r.pdf)locate(r,line).catch(()=>{})
      }
    }catch{pause('未能啟動語音，請點繼續朗讀')}
  }
  async function load(i,offset=0,dir=1){
    const run=++job
    invalidate()
    update('playing','正在準備朗讀…')
    while(active()&&run===job&&i>=0&&i<sectionCount(r)){
      let list=[]
      try{list=phrases(await sectionAt(r,i),offset)}catch{}
      if(!active()||run!==job)return
      if(list.length){
        lines=list;n=dir===1?0:list.length-1
        speak()
        return
      }
      i+=dir;offset=0
    }
    if(run===job)stop(lines.length?'已讀到結尾':'找不到可朗讀的文字，純圖片頁面不支援朗讀')
  }
  function move(d){
    if(s.state==='idle'||!lines[n])return
    if(lines[n+d]){n+=d;speak();return}
    if(d<0&&lines[n].i===0){speak();return}
    load(lines[n].i+d,0,d)
  }
  function start(){
    if(!voices().length)return stop('請先在裝置安裝本機語音')
    update('playing','準備中')
    media(true);sleep(s.sleep)
    return load(sectionIndex(r),pageStart(r))
  }
  function configure(language,rate){
    s.language=language;s.rate=rate
    try{localStorage.setItem(key,JSON.stringify({language,rate}))}catch{}
    if(s.state==='playing'&&lines[n])speak()
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden||s.state!=='playing')return
    if(elapsed())return asleep()
    if(lines[n]&&!synth.speaking&&!synth.pending)pause('背景朗讀已暫停，請按繼續朗讀')
    else if(lines[n])locate(r,lines[n]).catch(()=>{})
  },{signal})
  signal.addEventListener('abort',()=>{if(s.state!=='idle')stop()},{once:true})
  return Object.assign(s,{start,pause,resume,stop,sleepFor:sleep,move,configure,voices,
    line:()=>lines[n]?.text||'',until:()=>endAt})
}
export function narrate(r){
  if(r.loan||!r.ready)return
  const s=r.audio??=player(r)
  const body=el('div',null,'journey'),display=el('section',null,'journeyHead')
  const live=el('small'),text=el('p'),controls=el('div',null,'journeyActions')
  const voices=el('select'),speed=el('select'),timer=el('select')
  display.append(live,text)
  const select=(name,field)=>{
    const label=el('label',name)
    field.setAttribute('aria-label',name);label.append(field);return label
  }
  for(const v of [.6,.8,1,1.2,1.5,1.75,2])speed.append(new Option(v+' 倍',v,false,v===s.rate))
  for(const m of [0,5,10,15,30,45,60])timer.append(new Option(m?m+' 分鐘後停止':'不計時',m,false,m===s.sleep))
  const play=button('',()=>s.state==='playing'?s.pause():s.resume(),'primary')
  const prev=button('上一段',()=>s.move(-1)),next=button('下一段',()=>s.move(1)),end=button('停止',()=>s.stop())
  controls.append(prev,play,next,end)
  body.append(display,controls,select('本機語音',voices),select('朗讀速度',speed),select('睡眠計時',timer),
    el('small','只使用本機語音。可關閉面板繼續聽。鎖屏或切換 App 後，系統可能暫停朗讀，請回到書房繼續。'))
  function paint(){
    live.textContent=s.status+(s.until()?' · '+new Date(s.until()).toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit'})+' 停止':'')
    text.textContent=s.line()||'從目前章節或 PDF 頁開始，讀完自動接下一節。'
    play.textContent=s.state==='playing'?'暫停':s.state==='paused'?'繼續朗讀':'開始朗讀'
    prev.disabled=next.disabled=end.disabled=s.state==='idle'
    play.disabled=!voices.value
  }
  const sync=()=>{
    const list=s.voices()
    voices.replaceChildren(...list.map(v=>new Option(v.name+' · '+v.lang,v.voiceURI,false,v.voiceURI===s.language)))
    if(!list.length)voices.append(new Option('找不到本機語音，請檢查裝置語音設定',''))
    if(s.state==='idle')s.language=voices.value
    paint()
  }
  speed.onchange=voices.onchange=()=>s.configure(voices.value,Number(speed.value))
  timer.onchange=()=>s.sleepFor(Number(timer.value))
  dialog('有聲書房',body)
  s.repaint=()=>{if(body.isConnected)paint()}
  sync()
  window.speechSynthesis?.addEventListener('voiceschanged',sync)
  $('dialog').addEventListener('close',()=>{window.speechSynthesis?.removeEventListener('voiceschanged',sync);s.repaint=null},{once:true})
}
