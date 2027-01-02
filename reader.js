import { $, el, button, dialog, closeDialog, toast, safe, api, path, put, flatten, openPDF, percent, web } from './common.js'

import { preferences,paint,persist,gestures,setDirection,updatePaging,keepAwake,settings,focusMode } from './reading.js'
import { findText } from './find.js'
import { PDFView } from './pdf-view.js'
import { companion,attach,deviceName,measure } from './journey.js'
import { ReadingClock } from './journal.js'

async function readingState(url){
  if(web)return api(url,{withMarks:true})
  const [book,marks]=await Promise.all([api(url),api(url+'/marks')])
  return {book,marks}
}

// Load the selected renderer alongside the book instead of blocking the shelf.
function prepareReader(format){
  if(format==='pdf')return import('./pdf/pdf.min.mjs')
  const decoder=format==='mobi'?
    [import('./foliate/mobi.js'),import('./foliate/vendor/fflate.js')]:
    [import('./foliate/epub.js'),import('./foliate/vendor/zip.js')]
  return Promise.all([import('./foliate/view.js'),import('./foliate/paginator.js'),...decoder])
}

let current
export const active=()=>!!current
export async function closeLoan(){
  if(current?.loan){
    await current.flush()
    await current?.close(true)
  }
}
const clamp=(n,min,max)=>Math.min(max,Math.max(min,n))
const stage=$('stage')
const status=text=>{
  const classes=document.body.classList
  if(classes.contains('deviceLibrary'))text=text.replace('同步','儲存')
  else if(text==='已同步'){
    if(classes.contains('pendingDrive'))text='已存本機，待同步'
    else if(classes.contains('disconnected'))text='離線閱讀'
  }
  $('saved').textContent=text
}

export async function read(book,refresh,{clip,edit,finish,loan,hit}={}) {
  if(current) return
  const r=new Reader(book,refresh)
  r.finish=finish
  r.loan=loan
  $('companion').hidden=!!loan
  current=r
  try {
    const [{book:fresh,marks},blob,{Marks}]=await Promise.all([
      loan?{book,marks:[]}:readingState(path(book)),loan?loan.file:api(path(book)+'/file',{blob:true}),
      loan?{}:import('./marks.js'),prepareReader(book.format)
    ])
    if (current!==r) return
    r.book=fresh
    const mark=clip&&marks.find(m=>m.id===clip)
    const anchor=mark?.anchor
    if(clip&&!anchor)toast('這則摘錄已變更，已開啟上次閱讀位置')
    r.marks=loan?{watch(){},indicate(){},connect(){},clear(){},redraw(){},destroy(){}}:new Marks(r,marks)
    const file=new File([blob],'book.'+fresh.format)
    if (r.pdf) {
      const {doc,pdf}=await openPDF(file)
      if (current!==r) { await doc.loadingTask.destroy();return }
      r.doc=doc;r.lib=pdf;r.marks.watch(document)
      r.pdfView=new PDFView(r)
      gestures(r,stage)
      const prefs=doc.getViewerPreferences().catch(()=>null)
      await r.drawPDF(anchor?.page||fresh.position?.page||1)
      const viewer=await prefs
      if(current!==r)return
      r.pdfRTL=(viewer?.get?.('Direction')??viewer?.Direction)==='R2L'
      updatePaging(r)
    } else await r.openText(file,anchor?.cfi)
    if (current!==r) return
    if(hit&&!loan){
      try{await (await import('./passages.js')).locate(r,hit)}
      catch{toast('無法定位這一段，請再試書內搜尋')}
    }
    if(current!==r)return
    r.ready=true
    r.marks.indicate()
    keepAwake(r)
    if(!loan){r.track();attach(r)}
    r.controls(true)
    status('已同步')
    if (!hit && !anchor && !fresh.position && r.position) r.queue()
    if(mark&&edit)r.marks.edit(mark)
  } catch (e) {
    if(current!==r) return
    console.warn('Reader',e.message)
    await r.close(true)
    toast(e.status?e.message:'無法開啟這本書，請確認檔案完整且未加密')
  }
}

class Reader {
  constructor(book,refresh) {
    this.book=book
    this.refresh=refresh
    this.pdf=book.format==='pdf'
    this.font=Number(localStorage.getItem('leaf-font'))||20
    this.zoom=1
    this.label='開頭'
    this.ready=false
    this.options=preferences(book.id)
    $('reader').classList.remove('immersed')
    $('focusMeter').hidden=true
    $('reader').hidden=false
    $('jumpPDF').hidden=!this.pdf
    $('jumpPDF').onclick=()=>this.pdfView.jump()
    $('findText').onclick=()=>findText(this)
    $('companion').onclick=()=>companion(this)
    $('appearance').onclick=()=>settings(this)
    $('focusMeter').onclick=()=>focusMode(this,false)
    paint(this)
    $('title').textContent=book.title
    $('page').textContent=''
    $('seek').value=0
    $('toc').hidden=this.pdf
    $('smaller').textContent=this.pdf?'−':'A−'
    $('bigger').textContent=this.pdf?'+':'A+'
    stage.className=this.pdf?'pdf':''
    stage.replaceChildren()
    document.body.classList.add('reading')
    $('back').onclick=safe(()=>this.close())
    $('next').onclick=safe(()=>this.turn(1))
    $('prev').onclick=safe(()=>this.turn(-1))
    $('bigger').onclick=safe(()=>this.resize(1))
    $('smaller').onclick=safe(()=>this.resize(-1))
    $('theme').onclick=()=>{
      if(!this.night)this.lastPaper=this.options.paper
      this.options.paper=this.night?(this.lastPaper??1):3
      persist(this)
      paint(this)
    }
    $('toc').onclick=()=>this.contents()
    $('seek').onchange=safe(async()=>{
      const f=Number($('seek').value)/1000
      if(this.pdf) await this.drawPDF(1+Math.round(f*(this.doc.numPages-1)))
      else if (this.view.isFixedLayout) await this.view.goTo(Math.round(f*(this.view.book.sections.length-1)))
      else await this.view.goToFraction(f)
    })
    this.controls(false)
    status('開書中…')
  }
  controls(ready) {
    for(const id of ['next','prev','theme','seek','notes','toc','smaller','bigger','appearance','companion','findText','bookmark','jumpPDF']) $(id).disabled=!ready
    if (ready && this.pdf) {
      $('next').disabled=this.page===this.doc.numPages
      $('prev').disabled=this.page===1
    }
  }
  track(){
    this.clock=new ReadingClock(item=>put('/api/activity',{...item,book:this.book.id},true))
    const resume=()=>{if(!document.hidden)this.clock.tick(Date.now(),true)}
    const write=()=>this.clock.checkpoint().catch(()=>toast('閱讀時間尚未儲存，稍後重試'))
    const pause=()=>{this.clock.pause(Date.now());write();if(web&&this.dirty)this.flush()}
    const options={signal:this.events.signal}
    document.addEventListener('visibilitychange',()=>document.hidden?pause():resume(),options)
    document.addEventListener('visibilitychange',()=>keepAwake(this),options)
    window.addEventListener('pagehide',pause,options)
    window.addEventListener('pageshow',resume,options)
    this.watchInput(document)
    resume()
    this.interval=setInterval(()=>{
      if(this.clock.last!=null){this.clock.tick(Date.now());write()}
    },120000)
  }
  events=new AbortController()
  watchInput(doc){
    const resume=()=>{if(this.clock&&!document.hidden)this.clock.tick(Date.now(),true)}
    for(const type of ['pointerdown','keydown','wheel','touchstart'])
      doc.addEventListener(type,resume,{passive:true,signal:this.events.signal})
  }
  async openText(file,location) {
    this.file=file
    status('解析書籍…')
    const view=this.view=el('foliate-view')
    stage.append(view)
    await view.open(file)
    if(current!==this) {view.close();return}
    if (view.isFixedLayout) {
      $('smaller').textContent='−'
      $('bigger').textContent='+'
    }
    this.marks.connect(view)
    view.addEventListener('external-link',e=>e.preventDefault())
    view.addEventListener('load',e=>{
      setDirection(this,e.detail.doc)
      gestures(this,e.detail.doc)
      e.detail.doc.addEventListener('keydown',key)
      this.watchInput(e.detail.doc)
      if(!this.ready && current===this)status('排版中…')
    })
    view.addEventListener('relocate',({detail:d})=>{
      if (current!==this||view!==this.view) return
      updatePaging(this,d.range?.startContainer.ownerDocument??view.renderer.getContents()[0]?.doc)
      const i=d.section?.current??0, n=d.section?.total||view.book.sections.length
      let cfi=d.cfi
      if(d.range) {
        const start=d.range.cloneRange()
        start.collapse(true)
        cfi=view.getCFI(i,start)
      }
      const fixed=view.isFixedLayout
      const fraction=fixed || !Number.isFinite(d.fraction)?(i+1)/n:clamp(d.fraction,0,1)
      this.label=fixed?'第 '+(i+1)+' 頁':(d.tocItem?.label||'第 '+(i+1)+' 節').slice(0,120)+' · '+percent(fraction)
      $('page').textContent=fixed?(i+1)+' / '+n:percent(fraction)
      const renderer=view.renderer
      const left=!fixed&&!renderer.scrolled&&Number.isFinite(renderer.pages)?Math.max(0,renderer.pages-2-renderer.page):0
      $('focusMeter').textContent=$('page').textContent+(left?' · 本章剩 '+left+' 頁':'')
      $('seek').value=Math.round((fixed?i/Math.max(n-1,1):fraction)*1000)
      if (this.position?.cfi===cfi) return
      this.position={cfi,fraction}
      this.marks.indicate()
      if(this.ready) this.queue()
    })
    if(!this.boundStage){
      gestures(this,stage)
      this.boundStage=true
    }
    view.renderer.setAttribute('max-column-count','1')
    view.renderer.setAttribute('max-inline-size','760px')
    paint(this)
    let lastLocation=location||this.book.position?.cfi
    // Older imported notes can point only at a spine item. Passing that CFI
    // to a reflowable renderer would ask it to resolve a missing text range.
    if(!view.isFixedLayout&&typeof lastLocation==='string'&&lastLocation.startsWith('epubcfi(')&&!lastLocation.includes('!')){
      let index
      try{index=view.resolveCFI(lastLocation)?.index}catch{}
      lastLocation=Number.isInteger(index)&&index>=0&&index<view.book.sections.length?index:undefined
    }
    // A fixed-layout spine may reuse the same resource on several pages.
    if (view.isFixedLayout && lastLocation) {
      const index=view.book.sections.findIndex(section=>section.cfi===lastLocation)
      if (index>=0) lastLocation=index
    }
    status('載入章節…')
    let deadline
    try {
      await Promise.race([view.init({lastLocation}),new Promise((_,reject)=>{
        deadline=setTimeout(()=>reject(Error('章節載入逾時')),30000)
      })])
    } finally {clearTimeout(deadline)}
    if (!this.position) throw Error('沒有可讀取的內容')
  }
  async reflow(){
    this.audio?.stop()
    const location=this.position?.cfi
    this.ready=false
    this.controls(false)
    this.marks.clear()
    this.view.close()
    this.view.book?.destroy?.()
    stage.replaceChildren()
    try{
      await this.openText(this.file,location)
      if(current!==this)return
      this.ready=true
      this.controls(true)
      status('已同步')
    }catch{
      await this.close()
      toast('重新排版失敗，請重新開啟書籍')
    }
  }
  contents() {
    let toc=flatten(this.view.book.toc).filter(x=>x.href)
    if(!toc.length) toc=this.view.book.sections.map((_,i)=>({href:i,label:'第 '+(i+1)+' 節'}))
    dialog('章節目錄',...toc.map((item,i)=>button(item.label||'第 '+(i+1)+' 節',async()=>{
      closeDialog()
      await this.view.goTo(item.href)
    },'chapter')))
  }
  drawPDF(page){return this.pdfView.show(page)}
  async resize(delta) {
    if (this.pdf) {
      this.zoom=clamp(this.zoom+delta*.25,.65,4)
      await this.drawPDF(this.page)
    } else if (this.view.isFixedLayout) {
      this.zoom=clamp(this.zoom+delta*.25,1,4)
      this.syncPageInput?.()
      this.view.renderer.dataset.magnification=String(this.zoom)
      this.view.renderer.setAttribute('zoom','fit-page')
    } else {
      this.font=clamp(this.font+delta*2,14,36)
      localStorage.setItem('leaf-font',this.font)
      paint(this)
    }
  }
  turnSide(side){return this.turn(this.rtl?-side:side)}
  async turn(d) {
    if(!this.ready) return
    if(this.audio?.state==='playing')this.audio.stop()
    this.marks.clear()
    if(this.pdf) await this.drawPDF(this.page+d)
    else if(!this.turning){
      this.turning=d>0?this.view.next():this.view.prev()
      try{await this.turning}finally{this.turning=null}
    }
  }
  queue() {
    if(!this.loan)measure(this)
    this.dirty=true
    status('同步中…')
    clearTimeout(this.timer)
    this.timer=setTimeout(()=>this.flush(),400)
  }
  async flush() {
    clearTimeout(this.timer)
    if(this.saving) await this.saving
    if(!this.dirty || !this.position || this.conflict || this.saving) return
    this.dirty=false
    if(this.loan){
      try{this.loan.save(this.position);status('已存本機')}
      catch{status('此瀏覽器無法儲存進度')}
      return
    }
    const position=this.position
    this.saving=put(path(this.book)+'/progress',{position,revision:this.book.revision,device:deviceName(),label:this.label},true)
      .then(saved=>{
        Object.assign(this.book,saved,{position})
        status('已同步')
      }).catch(e=>{
        this.dirty=true
        if(e.status===409) {
          this.conflict=true
          status('另一台裝置已更新')
          dialog('進度已在別處變更',el('p','另一台裝置讀到 '+percent(e.data.book?.position?.fraction)+'，這裡是 '+percent(this.position.fraction)+'。兩個位置皆會保留在歷程。'),
            button('沿用另一台的進度',async()=>{
              await put(path(this.book)+'/progress',{position:this.position,revision:e.data.book.revision,device:deviceName(),label:this.label,keepRemote:true})
              closeDialog();const refresh=this.refresh
              await this.close(true);await read(this.book,refresh)
            },'primary'),button('以目前位置為準',async()=>{
              closeDialog();this.book.revision=e.data.book.revision
              this.conflict=false
              await this.flush()
            }))
          $('dialog').addEventListener('close',()=>{this.conflict=false},{once:true})
        } else status('進度未同步')
      }).finally(()=>{this.saving=null})
    await this.saving
  }
  async close(force=false) {
    if(!force&&this.marks?.highlights?.size&&!await this.marks.settleHighlights())return
    if(!force&&this.marks?.carry?.length){
      dialog('跨頁摘錄尚未儲存',el('p','離開會捨棄剛剛選取的段落。'),
        button('繼續選字',closeDialog,'primary'),
        button('捨棄並離開',async()=>{closeDialog();this.marks.resetCarry();await this.close()},'danger'))
      return
    }
    clearTimeout(this.timer)
    this.clock?.pause(Date.now())
    if(!force && this.ready) {
      await this.flush()
      if(this.conflict) return
      if(this.dirty) {
        dialog('進度尚未同步',el('p','請檢查網路。現在離開會失去最近一次翻頁的位置。'),
          button('重試',async()=>{closeDialog();await this.close()},'primary'),
          button('放棄未同步進度',async()=>{closeDialog();await this.close(true)}))
        return
      }
    }
    if(current!==this)return
    this.ready=false
    clearInterval(this.interval)
    this.events.abort()
    keepAwake(this)
    const saved=this.clock?.checkpoint().catch(()=>toast('這次閱讀時間未能儲存'))
    if(!navigator.onLine)await saved
    current=null
    this.marks?.destroy()
    this.view?.close()
    this.view?.book?.destroy?.()
    this.doc?.loadingTask.destroy()
    stage.replaceChildren()
    $('reader').hidden=true
    document.body.classList.remove('reading')
    await saved
    await this.refresh()
  }
}
function key(e) {
  if (!current?.ready || $('dialog').open || e.target?.tagName==='INPUT' || e.metaKey || e.altKey || e.ctrlKey) return
  if (e.key==='Escape'){
    if(!$('focusMeter').hidden)focusMode(current,false)
    else safe(()=>current.close())()
  }
  if (['ArrowLeft','ArrowRight'].includes(e.key)) {e.preventDefault();safe(()=>current.turnSide(e.key==='ArrowLeft'?-1:1))()}
}
window.addEventListener('keydown',key)
let resize
window.addEventListener('resize',()=>{
  clearTimeout(resize)
  resize=setTimeout(()=>{ if(current?.ready && current.pdf) safe(()=>current.drawPDF(current.page))() },200)
})
window.addEventListener('online',()=>current?.flush())
window.addEventListener('pagehide',()=>current?.flush())
document.addEventListener('visibilitychange',()=>{if(document.hidden) current?.flush()})
