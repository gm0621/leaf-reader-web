import { $,button,el,dialog,closeDialog,toast,safe } from './common.js'

const key='gimmy-reading-v1:'+location.pathname
const papers=[
  ['純白','#fff','#222932'],['羊皮紙','#fbf4e3','#372f22'],['護眼綠','#e3f1e6','#203b32'],
  ['深灰','#222733','#e5e3dc'],['純黑','#000','#e1e1de']
]
const fonts=['"Songti TC","Noto Serif TC",serif','"PingFang TC","Noto Sans TC",sans-serif','system-ui,sans-serif']
const directions=['','horizontal-tb','vertical-rl']
const defaults={paper:1,font:0,line:1.9,para:1,space:1,dir:0,flow:0,pdfFlow:0,fit:0,wake:false}
const margins=[9,18,32]
export function preferences(){
  const options={...defaults}
  try{
    const saved=JSON.parse(localStorage.getItem(key))
    if(saved){
      for(const [k,max] of Object.entries({paper:4,font:2,space:2,dir:2,flow:1,pdfFlow:1,fit:1}))
        if(Number.isInteger(saved[k])&&saved[k]>=0&&saved[k]<=max)options[k]=saved[k]
      if(saved.line>=1.2&&saved.line<=2.6)options.line=Number(saved.line)
      if(saved.para>=0&&saved.para<=2)options.para=Number(saved.para)
      options.wake=saved.wake===true
    }else if(localStorage.getItem('leaf-night')==='1')options.paper=3
  }catch{}
  return options
}
export function paint(r){
  const o=r.options,root=$('reader')
  const [,background,ink]=papers[o.paper]
  r.night=o.paper>=3
  root.classList.toggle('dark',r.night)
  root.style.setProperty('--sheet',background)
  root.style.setProperty('--type',ink)
  $('theme').setAttribute('aria-pressed',String(r.night))
  if(!r.view||r.view.isFixedLayout)return
  const renderer=r.view.renderer
  // Foliate derives vertical gutter width from the viewport height.
  const gap=o.dir===2?[1,2,4][o.space]:[4,8,12][o.space]
  const attrs={margin:margins[o.space]+'px',gap:gap+'%',flow:o.flow?'scrolled':'paginated'}
  for(const [name,value] of Object.entries(attrs))if(renderer.getAttribute(name)!==value)renderer.setAttribute(name,value)
  renderer.setStyles(`
    html,body {font-size:${r.font}px!important;color:${ink}!important;background:transparent!important}
    body {font-family:${fonts[o.font]}!important}
    p,li,blockquote {line-height:${o.line}!important;overflow-wrap:anywhere}
    p {margin-block:${o.para}em!important}
    img,svg {max-width:100%}
    ${r.night?'body * {color:inherit!important;background-color:transparent!important}':''}`)
}
export function setDirection(r,doc){
  const mode=directions[r.options.dir]
  if(!mode||r.view.isFixedLayout)return
  for(const node of [doc.documentElement,doc.body])node.style.setProperty('writing-mode',mode,'important')
}
export async function keepAwake(r,warn=false){
  if(r.events.signal.aborted||!r.options.wake||document.hidden){
    await r.lock?.release().catch(()=>{})
    r.lock=null
    return
  }
  if(r.lock&&!r.lock.released||r.requesting)return
  r.requesting=true
  try{
    const lock=await navigator.wakeLock.request('screen')
    if(r.events.signal.aborted||!r.options.wake||document.hidden)await lock.release()
    else r.lock=lock
  }catch{if(warn)toast('目前無法讓螢幕常亮，請檢查瀏覽器與省電設定')}
  finally{r.requesting=false}
}
export function persist(r){
  try{
    localStorage.setItem(key,JSON.stringify(r.options))
    localStorage.setItem('leaf-night',r.options.paper>=3?'1':'0')
    localStorage.setItem('leaf-font',String(r.font))
  }catch{toast('無法記住這台裝置的設定')}
}
export function settings(r){
  const box=el('div',null,'readingPrefs'),o={...r.options,size:r.font}
  const field=(title,name,labels)=>{
    const section=el('fieldset',null,'pref-'+name)
    section.append(el('legend',title))
    for(const [i,label] of labels.entries()){
      const b=button(label,()=>{
        o[name]=i
        for(const opt of section.querySelectorAll('button'))opt.setAttribute('aria-pressed',String(opt===b))
      })
      b.setAttribute('aria-pressed',String(i===o[name]))
      if(name==='paper'){
        b.style.background=papers[i][1]
        b.style.color=papers[i][2]
      }
      section.append(b)
    }
    box.append(section)
  }
  const range=(title,name,min,max,step,unit)=>{
    const row=el('label'),input=el('input'),value=el('output')
    Object.assign(input,{type:'range',min,max,step,value:o[name]})
    input.setAttribute('aria-label',title)
    input.oninput=()=>{o[name]=Number(input.value);value.textContent=input.value+unit}
    input.oninput()
    row.append(el('span',title),input,value)
    box.append(row)
  }
  field('閱讀底色','paper',papers.map(x=>x[0]))
  if(r.pdf){
    field('頁面大小','fit',['整頁顯示','符合頁寬'])
    field('翻閱方式','pdfFlow',['單頁翻閱','連續捲動'])
    box.append(el('small','雙指縮放，放大後拖曳查看細節。PDF 保留原頁面配色，深色模式會反轉明暗。'))
  }else if(!r.view.isFixedLayout){
    field('字型','font',['宋體','黑體','系統'])
    range('字級','size',14,36,2,' px')
    range('行距','line',1.2,2.6,.1,' 倍')
    range('段距','para',0,2,.1,' em')
    field('頁面邊距','space',['窄','標準','寬'])
    field('排版方向','dir',['原書','橫排','直排'])
    field('翻閱方式','flow',['左右翻頁','連續捲動'])
  }else box.append(el('small','固定版面電子書保留原書排版，可用 − 和 ＋ 縮放。'))
  const wake=el('input'),line=el('label',null,'wake')
  wake.type='checkbox'
  wake.checked=o.wake
  wake.disabled=!navigator.wakeLock?.request
  line.append(wake,el('span',wake.disabled?'瀏覽器不支援螢幕常亮':'閱讀時保持螢幕常亮'))
  box.append(line,el('small','設定保存在這台裝置。點中央隱藏工具列，點左右兩側翻頁。'))
  const apply=button('套用設定',async()=>{
    const reopen=r.view&&!r.view.isFixedLayout&&o.dir!==r.options.dir
    const {size,...changes}=o
    r.font=size
    r.options={...changes,wake:wake.checked}
    persist(r)
    closeDialog()
    keepAwake(r,true)
    if(reopen)await r.reflow()
    else{
      paint(r)
      if(r.pdf){r.zoom=1;await r.drawPDF(r.page)}
    }
  },'primary')
  const actions=el('div',null,'actions')
  actions.append(button('取消',closeDialog),apply)
  dialog('閱讀設定',box,actions)
}
export function focusMode(r,hide){
  $('reader').classList.toggle('immersed',hide)
  $('focusMeter').hidden=!hide
  $('focusMeter').textContent=$('page').textContent
  if(!hide)$('appearance').focus({preventScroll:true})
}
export function gestures(r,host){
  const stage=$('stage'),opts={signal:r.events.signal},frame=host!==stage
  let start,skip=0
  const ignored=()=>!r.ready||$('dialog').open||r.marks?.selected||r.events.signal.aborted
  host.addEventListener('pointerdown',e=>{
    start={x:e.screenX,y:e.screenY,time:Date.now(),selected:!!r.marks?.selected}
  },opts)
  host.addEventListener('click',e=>{
    if(ignored()||e.target.closest?.('a,button,input,select,textarea,audio,video')||Date.now()<skip)return
    if(start&&(start.selected||Date.now()-start.time>480||Math.hypot(e.screenX-start.x,e.screenY-start.y)>10))return
    const bounds=stage.getBoundingClientRect(),iframe=frame&&host.defaultView?.frameElement
    const x=(e.clientX+(iframe?iframe.getBoundingClientRect().left:0)-bounds.left)/bounds.width
    // Let links and existing highlight clicks claim the gesture before turning.
    setTimeout(safe(async()=>{
      if(ignored()||e.defaultPrevented||!$('selection').hidden)return
      if(x>.28&&x<.72)focusMode(r,$('focusMeter').hidden)
      else if(!r.pdf||stage.scrollWidth<=stage.clientWidth+2)await r.turn(x<.5?-1:1)
    }),0)
  },opts)
  // The reflowable EPUB/MOBI renderer already handles touch page snapping.
  if(!r.pdf&&!r.view?.isFixedLayout)return
  let point
  host.addEventListener('touchstart',e=>{
    point=e.touches.length===1?e.touches[0]:null
    if(!point)skip=Date.now()+600
  },{...opts,passive:true})
  host.addEventListener('touchend',safe(async e=>{
    if(!point||!e.changedTouches?.[0]||ignored()||r.zoom>1||r.pdf&&r.options.pdfFlow||stage.scrollWidth>stage.clientWidth+2)return
    const t=e.changedTouches[0],dx=t.clientX-point.clientX,dy=t.clientY-point.clientY
    point=null
    if(Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy)*1.5){
      skip=Date.now()+450
      await r.turn(dx<0?1:-1)
    }
  }),{...opts,passive:true})
}
