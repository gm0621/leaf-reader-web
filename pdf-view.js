import { $,el,dialog,closeDialog,toast,safe } from './common.js'

const stage=$('stage')
const cap=(n,min,max)=>Math.min(max,Math.max(min,n))
const distance=(a,b)=>Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)

export class PDFView {
  constructor(reader){
    this.r=reader
    this.serial=0
    this.jobs=new Map()
    const signal=reader.events.signal
    stage.addEventListener('scroll',()=>{
      if(this.frame||this.building||!this.continuous)return
      this.frame=requestAnimationFrame(()=>{
        this.frame=null
        if(this.building||signal.aborted||!this.continuous)return
        const n=this.visible()
        this.record(n)
        this.nearby(n)
      })
    },{signal,passive:true})
    let pinch
    stage.addEventListener('touchstart',e=>{
      if(e.touches.length!==2)return
      const [a,b]=e.touches
      const box=stage.getBoundingClientRect()
      pinch={distance:distance(a,b),zoom:reader.zoom,x:(a.clientX+b.clientX)/2-box.left,y:(a.clientY+b.clientY)/2-box.top}
    },{signal,passive:true})
    stage.addEventListener('touchmove',e=>{
      if(e.touches.length!==2||!pinch||!pinch.distance)return
      e.preventDefault()
      const zoom=cap(pinch.zoom*distance(...e.touches)/pinch.distance,.65,4)
      pinch.next=zoom
      const paper=this.papers[reader.page]
      paper.style.transformOrigin=(stage.scrollLeft+pinch.x-paper.offsetLeft)+'px '+(stage.scrollTop+pinch.y-paper.offsetTop)+'px'
      paper.style.transform='scale('+zoom/pinch.zoom+')'
    },{signal,passive:false})
    const finish=safe(async()=>{
      if(!pinch)return
      const focus=pinch
      pinch=null
      if(!focus.next)return
      reader.zoom=focus.next
      await this.show(reader.page,focus)
    })
    stage.addEventListener('touchend',finish,{signal})
    stage.addEventListener('touchcancel',finish,{signal})
    signal.addEventListener('abort',()=>{
      this.serial++
      this.cancel()
      cancelAnimationFrame(this.frame)
    },{once:true})
  }
  cancel(){
    for(const job of this.jobs.values())job.task?.cancel()
    this.jobs.clear()
  }
  visible(){
    const top=stage.scrollTop+Math.min(stage.clientHeight*.32,100)
    let low=1,high=this.r.doc.numPages
    while(low<high){
      const mid=Math.ceil((low+high)/2)
      if(this.papers[mid].offsetTop<=top)low=mid
      else high=mid-1
    }
    return low
  }
  record(n){
    const r=this.r
    const changed=r.position?.page!==n
    r.page=n
    r.label='第 '+n+' 頁'
    r.position={page:n,fraction:n/r.doc.numPages}
    $('page').textContent=$('focusMeter').textContent=n+' / '+r.doc.numPages
    $('seek').value=Math.round((n-1)/Math.max(1,r.doc.numPages-1)*1000)
    r.marks.indicate()
    if(r.ready){r.controls(true);if(changed)r.queue()}
  }
  viewport(page){
    const base=page.getViewport({scale:1}),width=(stage.clientWidth-16)/base.width
    const fit=this.r.options.fit?width:Math.min(width,(stage.clientHeight-16)/base.height)
    return page.getViewport({scale:Math.max(.01,fit*this.r.zoom)})
  }
  size(paper,vp){
    paper.style.width=vp.width+'px'
    paper.style.height=vp.height+'px'
    if(this.continuous&&Number(paper.dataset.page)===this.r.doc.numPages)
      paper.style.marginBottom=Math.max(0,stage.clientHeight-vp.height-16)+'px'
    paper.style.setProperty('--total-scale-factor',vp.scale*vp.userUnit)
  }
  async show(value,focus){
    const r=this.r,n=cap(value,1,r.doc.numPages)
    const serial=++this.serial
    const previous=this.papers?.[n]
    const x=focus&&previous?(stage.scrollLeft+focus.x-previous.offsetLeft)/previous.offsetWidth:0
    const y=focus&&previous?(stage.scrollTop+focus.y-previous.offsetTop)/previous.offsetHeight:0
    this.cancel()
    this.building=true
    try{
      const page=await r.doc.getPage(n)
      if(serial!==this.serial)return
      r.marks.clear()
      this.continuous=!!r.options.pdfFlow
      stage.classList.toggle('continuous',this.continuous)
      const vp=this.viewport(page),boxes=document.createDocumentFragment()
      this.papers=[]
      const start=this.continuous?1:n,end=this.continuous?r.doc.numPages:n
      for(let i=start;i<=end;i++){
        const paper=el('div',null,'paper')
        this.papers[i]=paper
        paper.dataset.page=i
        paper.setAttribute('aria-label','第 '+i+' 頁')
        this.size(paper,vp)
        boxes.append(paper)
      }
      stage.replaceChildren(boxes)
      const target=this.papers[n]
      stage.scrollTop=target.offsetTop-8
      stage.scrollLeft=0
      if(focus){
        stage.scrollLeft=target.offsetLeft+target.offsetWidth*x-focus.x
        stage.scrollTop=target.offsetTop+target.offsetHeight*y-focus.y
      }
      this.record(n)
      await this.render(n)
      if(serial===this.serial&&this.continuous)this.nearby(n)
    }finally{if(serial===this.serial)this.building=false}
  }
  nearby(n){
    // Blank slots keep the scroll extent. Only a small window owns canvases.
    const last=this.r.doc.numPages
    let end=n
    while(end<last&&end<n+6&&this.papers[end].offsetTop<stage.scrollTop+stage.clientHeight)end++
    for(const [i,job] of this.jobs)if(i<n-1||i>end){
      job.task?.cancel()
      this.jobs.delete(i)
      this.papers[i].replaceChildren()
    }
    for(let i=Math.max(1,n-1);i<=end;i++)if(!this.jobs.has(i))this.render(i).catch(()=>toast('第 '+i+' 頁載入失敗，請跳頁重試'))
  }
  async render(n){
    const r=this.r,wrap=this.papers[n],job={}
    this.jobs.set(n,job)
    const valid=()=>this.jobs.get(n)===job
    try{
      const p=await r.doc.getPage(n)
      if(!valid())return
      const vp=this.viewport(p),before=wrap.offsetHeight
      this.size(wrap,vp)
      if(n<r.page)stage.scrollTop+=wrap.offsetHeight-before
      const ratio=Math.min(devicePixelRatio||1,2,Math.sqrt((this.continuous?3500000:8000000)/vp.width/vp.height))
      const c=el('canvas'),ink=el('div',null,'ink'),layer=el('div',null,'textLayer')
      c.width=Math.floor(vp.width*ratio)
      c.height=Math.floor(vp.height*ratio)
      job.task=p.render({canvasContext:c.getContext('2d'),viewport:vp,transform:[ratio,0,0,ratio,0,0]})
      await job.task.promise
      if(!valid())return
      job.task=null
      wrap.replaceChildren(c,ink,layer)
      r.marks.redraw()
      try{
        const content=await p.getTextContent()
        if(!valid())return
        await new r.lib.TextLayer({textContentSource:content,container:layer,viewport:vp}).render()
        if(!content.items.length&&r.page===n&&valid())toast('本頁沒有文字層，可以用筆記記錄想法')
      }catch{if(valid())toast('本頁無法選字，仍可寫整頁筆記')}
    }catch(e){
      if(valid()){
        this.jobs.delete(n)
        throw e
      }
    }
  }
  jump(){
    const input=el('input'),form=el('form',null,'findBox'),submit=el('button','前往','primary')
    Object.assign(input,{type:'number',inputMode:'numeric',required:true,min:1,max:this.r.doc.numPages,value:this.r.page})
    input.setAttribute('aria-label','頁碼')
    form.append(input,submit)
    form.onsubmit=safe(async e=>{
      e.preventDefault()
      if(!input.checkValidity())return
      closeDialog()
      await this.show(input.valueAsNumber)
    })
    dialog('跳至指定頁碼',el('p','第 1 至 '+this.r.doc.numPages+' 頁'),form)
    input.focus()
    input.select()
  }
}
