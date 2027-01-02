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
const turnKey=id=>key+':turn:'+id
export function preferences(id){
  const options={...defaults,turn:0}
  try{
    const mode=Number(localStorage.getItem(turnKey(id)))
    if(mode===1||mode===2)options.turn=mode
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
  updatePaging(r)
  if(!r.view||r.view.isFixedLayout)return
  r.syncPageInput?.()
  const renderer=r.view.renderer
  // Foliate derives vertical gutter width from the viewport height.
  const gap=o.dir===2?[1,2,4][o.space]:[4,8,12][o.space]
  const attrs={margin:margins[o.space]+'px',gap:gap+'%',flow:o.flow?'scrolled':'paginated'}
  for(const [name,value] of Object.entries(attrs))if(renderer.getAttribute(name)!==value)renderer.setAttribute(name,value)
  // Give the embedded page its own opaque paper. A transparent, light-only
  // document in a dark iframe can otherwise be composited against white.
  renderer.setStyles(`
    html:root {color-scheme:${r.night?'dark':'light'}!important;--theme-bg-color:${background}!important;background:${background}!important}
    html,body {font-size:${r.font}px!important;color:${ink}!important}
    body {background:transparent!important;font-family:${fonts[o.font]}!important}
    p,li,blockquote {line-height:${o.line}!important;overflow-wrap:anywhere}
    p {margin-block:${o.para}em!important}
    img,svg {max-width:100%}
    ${r.night?`@layer reader-night {
      :root, body, body :not(svg,svg *) {color:${ink}!important;-webkit-text-fill-color:currentColor!important}
      body, body :not(svg,svg *) {background-color:transparent!important}
      ::selection {color:#171b23!important;background-color:#ffda84!important}
    }`:''}`)
}
// Physical controls follow the page progression. Keep logical next/previous
// and chapter order independent of the side that the reader taps.
function autoRTL(r,dir){
  if(r.pdf)return !!r.pdfRTL
  if(!r.view?.isFixedLayout){
    if(dir===2)return true
    if(dir===1)return !!r.textRTL
    if(r.vertical)return r.vertical.endsWith('-rl')
  }
  const order=r.view?.book?.dir
  return order==='rtl'||(order!=='ltr'&&!!r.textRTL)
}
function turnsRTL(r,o){
  return o.turn===0?autoRTL(r,o.dir):o.turn===2
}
export function updatePaging(r,doc){
  if(doc?.body&&doc.defaultView&&!r.view?.isFixedLayout){
    const style=doc.defaultView.getComputedStyle(doc.body)
    r.textRTL=style.direction==='rtl'
    r.vertical=style.writingMode.startsWith('vertical-')?style.writingMode:''
  }
  const rtl=turnsRTL(r,r.options)
  if(r.rtl===rtl)return
  r.rtl=rtl
  $('seek').parentElement.dir=rtl?'rtl':'ltr'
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
    const {turn,...shared}=r.options
    localStorage.setItem(key,JSON.stringify(shared))
    if(turn) localStorage.setItem(turnKey(r.book.id),String(turn))
    else localStorage.removeItem(turnKey(r.book.id))
    localStorage.setItem('leaf-night',r.options.paper>=3?'1':'0')
    localStorage.setItem('leaf-font',String(r.font))
  }catch{toast('無法記住這台裝置的設定')}
}
export function settings(r){
  const box=el('div',null,'readingPrefs'),o={...r.options,size:r.font}
  const tip=el('small')
  tip.setAttribute('aria-live','polite')
  const explain=()=>{
    tip.textContent=turnsRTL(r,o)?'點左側或向右滑到下一頁，點右側或向左滑回上一頁。':'點右側或向左滑到下一頁，點左側或向右滑回上一頁。'
  }
  const field=(title,name,labels)=>{
    const section=el('fieldset',null,'pref-'+name)
    section.append(el('legend',title))
    for(const [i,label] of labels.entries()){
      const b=button(label,()=>{
        o[name]=i
        explain()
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
  field('本書翻頁方向','turn',['自動','由左往右','由右往左'])
  explain()
  box.append(tip)
  const wake=el('input'),line=el('label',null,'wake')
  wake.type='checkbox'
  wake.checked=o.wake
  wake.disabled=!navigator.wakeLock?.request
  line.append(wake,el('span',wake.disabled?'瀏覽器不支援螢幕常亮':'閱讀時保持螢幕常亮'))
  box.append(line,el('small','翻頁方向只記在這台裝置。點中央隱藏工具列。左右滑動限翻頁模式，放大時可拖曳。'))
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
// Some WebKit versions silence even parent-installed listeners inside a
// script-disabled chapter. Keep the sandbox, handle paging on the outer stage
// and let the reader switch to native selection when annotating.
function pageInput(r,doc){
  if(!doc.defaultView?.frameElement)return
  let delivered=false
  const signal=()=>{delivered=true}
  doc.addEventListener('reader-input',signal,{once:true})
  doc.dispatchEvent(new Event('reader-input'))
  doc.removeEventListener('reader-input',signal)
  if(delivered)return
  if(!r.syncPageInput){
    const toggle=button('選字',()=>r.textMode(!r.selecting))
    toggle.id='textMode'
    toggle.title='切換選字與翻頁'
    if(!r.loan)$('notes').before(toggle)
    let timer
    r.syncPageInput=extra=>{
      const enabled=r.selecting||r.zoom>1||(!r.view.isFixedLayout&&r.options.flow)
      for(const page of [...r.view.renderer.getContents(),{doc:extra}]){
        const frame=page.doc?.defaultView?.frameElement
        if(frame)frame.style.pointerEvents=enabled?'':'none'
      }
      toggle.textContent=r.selecting?'完成':'選字'
      toggle.setAttribute('aria-pressed',String(!!r.selecting))
    }
    r.textMode=on=>{
      clearInterval(timer)
      r.selecting=on
      if(!on)r.marks.clear()
      else{
        focusMode(r,false)
        toast('長按選字，拖曳箭頭到頁邊停一下可跨頁')
        let previous
        timer=setInterval(()=>{
          if(document.hidden||!r.ready||$('dialog').open||r.marks.edge?.drag||r.marks.edge?.busy)return
          for(const {doc,index} of r.view.renderer.getContents()){
            const sel=doc?.getSelection()
            if(!sel||sel.isCollapsed)continue
            const signature=[sel.anchorNode,sel.anchorOffset,sel.focusNode,sel.focusOffset]
            if(!previous||signature.some((v,i)=>v!==previous[i])){
              r.marks.readSelection(doc,index)
              previous=signature
            }
            return
          }
          if(previous){previous=null;r.marks.clear(false)}
        },150)
      }
      r.syncPageInput()
    }
    r.events.signal.addEventListener('abort',()=>{clearInterval(timer);toggle.remove()},{once:true})
  }
  r.syncPageInput(doc)
}
export function gestures(r,host){
  const stage=$('stage'),opts={signal:r.events.signal},frame=host!==stage
  if(frame)pageInput(r,host)
  let start,skip=0,hold
  r.events.signal.addEventListener('abort',()=>clearTimeout(hold),{once:true})
  const control=e=>e.target.closest?.('a,button,input,select,textarea,audio,video')
  const selected=()=> (frame?host:document).getSelection()?.isCollapsed===false
  const panning=()=>r.zoom>1||window.visualViewport?.scale>1||stage.scrollWidth>stage.clientWidth+2
  const ignored=()=>!r.ready||r.selecting||$('dialog').open||r.marks?.selected||r.events.signal.aborted
  host.addEventListener('pointerdown',e=>{
    if(!frame&&r.textMode&&!r.selecting&&!r.loan&&e.isPrimary&&e.pointerType==='touch'&&!panning()&&!ignored()&&!r.options.flow){
      clearTimeout(hold)
      hold=setTimeout(()=>{if(!ignored()){skip=Date.now()+500;r.textMode(true)}},520)
    }
    start={x:e.screenX,y:e.screenY,time:Date.now(),selected:!!r.marks?.selected}
  },opts)
  for(const type of ['pointerup','pointercancel','pointerleave'])host.addEventListener(type,()=>clearTimeout(hold),opts)
  host.addEventListener('pointermove',e=>{
    if(start&&Math.hypot(e.screenX-start.x,e.screenY-start.y)>10)clearTimeout(hold)
  },opts)
  host.addEventListener('click',e=>{
    if(ignored()||control(e)||selected()||Date.now()<skip)return
    if(start&&(start.selected||Date.now()-start.time>480||Math.hypot(e.screenX-start.x,e.screenY-start.y)>10))return
    const bounds=stage.getBoundingClientRect(),iframe=frame&&host.defaultView?.frameElement
    const x=(e.clientX+(iframe?iframe.getBoundingClientRect().left:0)-bounds.left)/bounds.width
    // Let links and existing highlight clicks claim the gesture before turning.
    setTimeout(safe(async()=>{
      if(ignored()||e.defaultPrevented||!$('selection').hidden)return
      if(x>1/3&&x<2/3)focusMode(r,$('focusMeter').hidden)
      else if(!panning())await r.turnSide(x<.5?-1:1)
    }),0)
  },opts)
  // Intercept the renderer's snap so a single swipe can turn only once.
  const capture={...opts,capture:true,passive:true}
  const textPages=()=>!r.pdf&&!r.view?.isFixedLayout&&!r.options.flow
  const paged=()=>r.pdf?!r.options.pdfFlow:r.view?.isFixedLayout||textPages()
  let point
  host.addEventListener('touchstart',e=>{
    point=e.touches.length===1&&!control(e)&&!ignored()&&!selected()&&!panning()&&paged()?e.touches[0]:null
    if(e.touches.length>1){clearTimeout(hold);skip=Date.now()+600}
  },capture)
  host.addEventListener('touchmove',e=>{
    if(textPages())e.stopPropagation()
    if(!point||e.touches.length!==1)return
    const t=e.touches[0],dx=Math.abs(t.clientX-point.clientX),dy=Math.abs(t.clientY-point.clientY)
    if(dx>10&&dx>dy*1.5&&!selected()&&!ignored()&&e.cancelable)e.preventDefault()
  },{...capture,passive:false})
  host.addEventListener('touchcancel',()=>{point=null},capture)
  host.addEventListener('touchend',safe(async e=>{
    if(textPages())e.stopPropagation()
    const from=point,t=e.changedTouches?.[0]
    point=null
    if(!from||!t||e.touches.length||ignored()||selected()||panning()||!paged())return
    const dx=t.clientX-from.clientX,dy=t.clientY-from.clientY
    if(Math.abs(dx)>=Math.max(30,Math.min(58,stage.clientWidth*.09))&&Math.abs(dx)>Math.abs(dy)*1.5){
      skip=Date.now()+320
      await r.turnSide(dx<0?1:-1)
    }
  }),capture)
}
