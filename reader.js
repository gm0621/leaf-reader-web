import { $, el, button, dialog, closeDialog, toast, safe, api, path, put, flatten, openPDF, percent, web } from './common.js'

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

export async function read(book,refresh,{clip,edit,finish}={}) {
  if(current) return
  const r=new Reader(book,refresh)
  r.finish=finish
  current=r
  try {
    const [{book:fresh,marks},blob,{Marks}]=await Promise.all([
      readingState(path(book)),api(path(book)+'/file',{blob:true}),
      import('./marks.js'),prepareReader(book.format)
    ])
    if (current!==r) return
    r.book=fresh
    const mark=clip&&marks.find(m=>m.id===clip)
    const anchor=mark?.anchor
    if(clip&&!anchor)toast('這則摘錄已變更，已開啟上次閱讀位置')
    r.marks=new Marks(r,marks)
    const file=new File([blob],'book.'+fresh.format)
    if (r.pdf) {
      const {doc,pdf}=await openPDF(file)
      if (current!==r) { await doc.loadingTask.destroy();return }
      r.doc=doc;r.lib=pdf;r.marks.watch(document)
      await r.drawPDF(anchor?.page||fresh.position?.page||1)
    } else await r.openText(file,anchor?.cfi)
    if (current!==r) return
    r.ready=true
    r.track()
    r.controls(true)
    status('已同步')
    if (!anchor && !fresh.position && r.position) r.queue()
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
    this.night=localStorage.getItem('leaf-night')==='1'
    $('reader').classList.toggle('dark',this.night)
    $('reader').hidden=false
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
      this.night=!this.night
      localStorage.setItem('leaf-night',this.night?'1':'0')
      $('reader').classList.toggle('dark',this.night)
      this.style()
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
    for(const id of ['next','prev','theme','seek','notes','toc','smaller','bigger']) $(id).disabled=!ready
    if (ready && this.pdf) {
      $('next').disabled=this.page===this.doc.numPages
      $('prev').disabled=this.page===1
    }
  }
  track(){
    this.clock=new ReadingClock(item=>put('/api/activity',{...item,book:this.book.id},true))
    const resume=()=>{if(!document.hidden)this.clock.tick(Date.now(),true)}
    const write=()=>this.clock.checkpoint().catch(()=>toast('閱讀時間尚未儲存，稍後重試'))
    const pause=()=>{this.clock.pause(Date.now());write()}
    const options={signal:this.events.signal}
    document.addEventListener('visibilitychange',()=>document.hidden?pause():resume(),options)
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
      e.detail.doc.addEventListener('keydown',key)
      this.watchInput(e.detail.doc)
      if(!this.ready && current===this)status('排版中…')
    })
    view.addEventListener('relocate',({detail:d})=>{
      if (current!==this) return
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
      $('seek').value=Math.round((fixed?i/Math.max(n-1,1):fraction)*1000)
      if (this.position?.cfi===cfi) return
      this.position={cfi,fraction}
      if(this.ready) this.queue()
    })
    view.renderer.setAttribute('margin','18px')
    view.renderer.setAttribute('max-column-count','1')
    view.renderer.setAttribute('max-inline-size','760px')
    this.style()
    let lastLocation=location||this.book.position?.cfi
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
  style() {
    if (!this.view || this.view.isFixedLayout) return
    this.view.renderer.setStyles?.(`
      html,body {font-size:${this.font}px!important;color:${this.night?'#e1dfd2':'#302f29'}!important;background:transparent!important}
      body {font-family:"Songti TC","Noto Serif TC",serif!important}
      p,li,blockquote {line-height:1.9!important;overflow-wrap:anywhere}
      p {margin-block:1em}
      img,svg {max-width:100%}
      ${this.night?'body * {color:inherit!important;background-color:transparent!important}':''}`)
  }
  contents() {
    let toc=flatten(this.view.book.toc).filter(x=>x.href)
    if(!toc.length) toc=this.view.book.sections.map((_,i)=>({href:i,label:'第 '+(i+1)+' 節'}))
    dialog('章節目錄',...toc.map((item,i)=>button(item.label||'第 '+(i+1)+' 節',async()=>{
      closeDialog()
      await this.view.goTo(item.href)
    },'chapter')))
  }
  async drawPDF(page) {
    const serial=this.drawId=(this.drawId||0)+1
    const n=clamp(page,1,this.doc.numPages)
    const p=await this.doc.getPage(n)
    if(current!==this || serial!==this.drawId) return
    const base=p.getViewport({scale:1})
    const scale=Math.min((stage.clientWidth-16)/base.width,(stage.clientHeight-16)/base.height)*this.zoom
    const vp=p.getViewport({scale})
    const ratio=Math.min(devicePixelRatio||1,2,Math.sqrt(8000000/vp.width/vp.height))
    const wrap=el('div',null,'paper'), c=el('canvas'), ink=el('div',null,'ink'), layer=el('div',null,'textLayer')
    wrap.style.width=vp.width+'px';wrap.style.height=vp.height+'px'
    wrap.style.setProperty('--total-scale-factor',vp.scale*vp.userUnit)
    c.width=Math.floor(vp.width*ratio); c.height=Math.floor(vp.height*ratio)
    wrap.append(c,ink,layer)
    await p.render({canvasContext:c.getContext('2d'),viewport:vp,transform:[ratio,0,0,ratio,0,0]}).promise
    if (current!==this||serial!==this.drawId) return
    this.marks.clear()
    stage.replaceChildren(wrap)
    stage.scrollTo(0,0)
    this.page=n
    this.label='第 '+n+' 頁'
    const changed=this.position?.page!==n
    this.position={page:n,fraction:n/this.doc.numPages}
    $('page').textContent=n+' / '+this.doc.numPages
    $('seek').value=Math.round((n-1)/Math.max(1,this.doc.numPages-1)*1000)
    this.marks.redraw()
    if(this.ready) { this.controls(true);if(changed) this.queue() }
    try {
      const content=await p.getTextContent()
      await new this.lib.TextLayer({textContentSource:content,container:layer,viewport:vp}).render()
      if(!content.items.length && changed) toast('本頁沒有文字層，可以用右上角的筆記記錄想法')
    } catch {toast('本頁無法選字，仍可寫整頁筆記')}
  }
  async resize(delta) {
    if (this.pdf) {
      this.zoom=clamp(this.zoom+delta*.25,.75,3)
      await this.drawPDF(this.page)
    } else if (this.view.isFixedLayout) {
      this.zoom=clamp(this.zoom+delta*.25,1,4)
      this.view.renderer.dataset.magnification=String(this.zoom)
      this.view.renderer.setAttribute('zoom','fit-page')
    } else {
      this.font=clamp(this.font+delta*2,14,36)
      localStorage.setItem('leaf-font',this.font)
      this.style()
    }
  }
  async turn(d) {
    if(!this.ready) return
    this.marks.clear()
    if(this.pdf) await this.drawPDF(this.page+d)
    else await (d>0 ? this.view.next() : this.view.prev())
  }
  queue() {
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
    const position=this.position
    this.saving=put(path(this.book)+'/progress',{position,revision:this.book.revision},true)
      .then(saved=>{
        Object.assign(this.book,saved,{position})
        status('已同步')
      }).catch(e=>{
        this.dirty=true
        if(e.status===409) {
          this.conflict=true
          status('另一台裝置已更新')
          dialog('進度已在別處變更',el('p','另一台裝置讀到 '+percent(e.data.book?.position?.fraction)+'，這裡是 '+percent(this.position.fraction)+'。'),
            button('沿用另一台的進度',async()=>{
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
  if (e.key==='Escape') safe(()=>current.close())()
  if (['ArrowLeft','ArrowRight'].includes(e.key)) {e.preventDefault();safe(()=>current.turn(e.key==='ArrowLeft'?-1:1))()}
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
