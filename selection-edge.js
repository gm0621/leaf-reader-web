import {$,el,toast} from './common.js'

const clamp=(n,min,max)=>Math.max(min,Math.min(max,n))
const offset=doc=>doc.defaultView?.frameElement?.getBoundingClientRect()||{left:0,top:0}
const point=(g,end)=>[g.node,end?g.stop:g.start]
const holdMs=520

// Foliate lays out many columns in a single iframe. Only collect glyphs
// painted on this leaf. Keep DOM offsets, including multi-codepoint graphemes.
function pageText(r,doc){
  const stage=$('stage').getBoundingClientRect(),frame=offset(doc)
  const root=r.pdf?r.pdfView.papers[r.page]?.querySelector('.textLayer'):doc.body
  if(!root)return []
  // The centered paginator clips columns before the edges of the stage,
  // notably on desktop or with a tall vertical page in immersive mode.
  if(!r.pdf){
    const {size,sideProp}=r.view.renderer
    const axis=sideProp==='width'?'x':'y'
    stage[axis]+=(stage[sideProp]-size)/2
    stage[sideProp]=size
  }
  const visible=r.pdf?null:r.view.lastLocation?.range
  const inside=rect=>{
    const x=frame.left+rect.left+rect.width/2,y=frame.top+rect.top+rect.height/2
    return rect.width&&rect.height&&x>stage.left&&x<stage.right&&y>stage.top&&y<stage.bottom
  }
  const chars=[],range=doc.createRange(),walker=doc.createTreeWalker(root,4)
  const segmenter=globalThis.Intl?.Segmenter&&new Intl.Segmenter()
  let node
  while((node=walker.nextNode())){
    if(!node.data.trim()||node.parentElement.closest('script,style,rt,rp,[hidden]'))continue
    if(visible&&!visible.intersectsNode(node)&&!visible.endContainer.contains(node))continue
    range.selectNodeContents(node)
    if(!Array.from(range.getClientRects()).some(inside))continue
    // Single-paragraph chapters can be very long. Include a margin around
    // Foliate's page offsets, then use actual rectangles for the final cut.
    let start=visible?.startContainer===node?Math.max(0,visible.startOffset-32):0
    const end=visible?.endContainer===node?visible.endOffset+32:node.length
    const slice=node.data.slice(start,end)
    for(const part of segmenter?segmenter.segment(slice):slice){
      const text=part.segment??part,stop=start+text.length
      range.setStart(node,start)
      range.setEnd(node,stop)
      const rect=range.getBoundingClientRect()
      if(text.trim()&&inside(rect)){
        chars.push({node,start,stop,x:frame.left+rect.left+rect.width/2,y:frame.top+rect.top+rect.height/2})
      }
      start=stop
    }
  }
  return chars
}

// The OS may swallow selection-handle gestures. Capture our own pointer on
// a stable parent so unloading an EPUB chapter or PDF layer can't lose it.
export class SelectionEdge {
  constructor(marks){
    this.m=marks
    this.r=marks.r
    const layer=this.layer=el('div',null,'selectEdges')
    this.grips=[-1,1].map(dir=>{
      const b=el('button',null,'selectGrip')
      b.dataset.end=dir>0?'end':'start'
      b.title=dir>0?'拖曳調整終點，點一下或拖到頁邊續選下一頁':'拖曳調整起點，點一下或拖到頁邊續選上一頁'
      b.setAttribute('aria-label',b.title)
      b.onpointerdown=e=>this.begin(e,dir)
      b.onclick=e=>{
        e.preventDefault()
        if(e.detail===0&&!this.drag&&!this.busy&&this.allowed(dir))this.cross(dir)
      }
      layer.append(b)
      return b
    })
    this.hint=el('div',null,'edgeHint')
    this.hint.setAttribute('role','status')
    layer.append(this.hint)
    layer.hidden=true
    $('reader').append(layer)
    // A tap can otherwise produce a second click on the chapter after
    // the grip disappears, toggling immersive mode or turning twice.
    layer.addEventListener('touchstart',e=>{
      if(e.cancelable&&e.touches.length===1)e.preventDefault()
    },{passive:false})
    layer.onpointermove=e=>this.move(e)
    layer.onpointerup=e=>this.end(e)
    layer.onpointercancel=layer.onlostpointercapture=e=>this.end(e,true)
    const signal=marks.controller.signal
    for(const event of ['blur','resize','pagehide'])window.addEventListener(event,()=>this.stop(),{signal})
    document.addEventListener('visibilitychange',()=>{if(document.hidden)this.stop()},{signal})
    $('stage').addEventListener('scroll',()=>this.stop(),{signal,passive:true})
    signal.addEventListener('abort',()=>{this.stop();layer.remove()},{once:true})
  }
  enabled(){
    const r=this.r
    return r.ready&&!r.events.signal.aborted&&!$('dialog').open&&!document.hidden&&
      r.zoom<=1&&!(window.visualViewport?.scale>1)&&
      (r.pdf?!r.options.pdfFlow&&!r.pdfView?.building&&$('stage').scrollHeight<=$('stage').clientHeight+2:
        !r.view.isFixedLayout&&!r.options.flow)
  }
  allowed(dir){
    const r=this.r
    return this.enabled()&&!r.turning&&(!this.m.carry.length||dir===this.m.carryDir)&&
      (r.pdf?(dir>0?r.page<r.doc.numPages:r.page>1):!(dir>0?r.view.renderer.atEnd:r.view.renderer.atStart))
  }
  show(range,index){
    if(!this.enabled())return this.stop()
    this.index=index
    this.range=range.cloneRange()
    const {left,top}=offset(range.startContainer.ownerDocument)
    const box=$('stage').getBoundingClientRect()
    const rects=Array.from(range.getClientRects()).filter(b=>b.width&&b.height)
    if(!rects.length)return this.stop()
    this.layer.hidden=false
    const vertical=!this.r.pdf&&!!this.r.vertical
    const menu=$('selection').getBoundingClientRect()
    for(const [i,b] of this.grips.entries()){
      const dir=i?1:-1,side=this.r.rtl?-dir:dir
      const rect=i?rects.at(-1):rects[0]
      const x=left+(vertical?rect.left+rect.width/2+side*23:side>0?rect.right:rect.left)
      const y=top+(vertical?(i?rect.bottom:rect.top):(i?rect.bottom+12:rect.top-12))
      // Keep the grip reachable even when a long selection runs under the menu.
      const cy=clamp(y,box.top+20,box.bottom-20)
      const covered=!this.drag&&cy>menu.top-20&&cy<menu.bottom+20&&x>menu.left-20&&x<menu.right+20
      const cx=covered?(side>0?menu.right+22:menu.left-22):x
      b.style.left=clamp(cx,box.left+20,box.right-20)+'px'
      b.style.top=cy+'px'
      b.textContent=side>0?'›':'‹'
      b.hidden=!!this.m.carry.length&&dir!==this.m.carryDir
    }
  }
  clear(){
    this.range=null
    if(!this.busy)this.stop()
  }
  stop(){
    clearTimeout(this.timer)
    this.drag=null
    this.layer.hidden=true
    this.layer.classList.remove('dragging')
    this.hint.textContent=''
    delete this.hint.dataset.side
  }
  begin(e,dir){
    if(e.button!==0||e.isPrimary===false||this.busy||this.drag||!this.range||!this.enabled())return
    e.preventDefault()
    e.stopPropagation()
    this.layer.setPointerCapture(e.pointerId)
    this.drag={dir,id:e.pointerId,x:e.clientX,y:e.clientY}
    this.layer.classList.add('dragging')
  }
  move(e){
    const d=this.drag
    if(!d||d.id!==e.pointerId||this.busy)return
    if(!this.enabled())return this.stop()
    if(!d.moved&&Math.hypot(e.clientX-d.x,e.clientY-d.y)<9)return
    d.moved=true
    const box=$('stage').getBoundingClientRect(),side=this.r.rtl?-d.dir:d.dir
    const dist=side>0?box.right-e.clientX:e.clientX-box.left
    const threshold=clamp(box.width*.075,22,36)
    if(dist<threshold&&e.clientY>=box.top&&e.clientY<=box.bottom&&this.allowed(d.dir)){
      if(!d.armed&&!d.locked){
        d.armed=true
        this.hint.dataset.side=side>0?'right':'left'
        this.hint.textContent=d.dir>0?'停住續選下一頁':'停住續選上一頁'
        this.timer=setTimeout(()=>{if(this.drag===d&&d.armed)this.cross(d.dir)},holdMs)
      }
      return
    }
    clearTimeout(this.timer)
    d.armed=false
    if(dist<threshold+10&&d.locked)return
    d.locked=false
    delete this.hint.dataset.side
    this.hint.textContent=''
    if(!this.range)return
    const chars=d.chars??=pageText(this.r,this.range.startContainer.ownerDocument)
    let best=Infinity,hit
    for(const c of chars){
      const score=(c.x-e.clientX)**2+(c.y-e.clientY)**2
      if(score<best){best=score;hit=c}
    }
    if(hit&&hit!==d.hit){d.hit=hit;this.adjust(d.dir,hit)}
  }
  adjust(dir,g,seed=false){
    const doc=g.node.ownerDocument
    const range=seed?doc.createRange():this.range.cloneRange()
    if(seed||dir<0)range.setStart(...point(g,false))
    if(seed||dir>0)range.setEnd(...point(g,true))
    if(range.collapsed)return
    const sel=doc.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
    this.m.readSelection(doc,this.index)
  }
  end(e,cancel=false){
    const d=this.drag
    if(!d||e.pointerId!==d.id)return
    this.stop()
    if(!this.busy&&this.range&&this.m.selected){
      this.show(this.range,this.index)
      if(!cancel&&!d.moved&&this.allowed(d.dir))this.cross(d.dir)
    }
  }
  async cross(dir){
    if(this.busy||!this.range||!this.m.selected||!this.allowed(dir))return
    const drag=this.drag,r=this.r
    clearTimeout(this.timer)
    this.busy=true
    try{
      const chars=drag?.chars??pageText(r,this.range.startContainer.ownerDocument)
      if(!chars.length)return
      this.adjust(dir,chars.at(dir>0?-1:0))
      const old=r.pdf?r.page:r.position.cfi
      const before=this.range.cloneRange()
      if(!await this.m.extend(dir)||this.m.controller.signal.aborted||!this.m.carry.length)return
      if(!this.enabled())return
      if(old===(r.pdf?r.page:r.position.cfi)){
        // Navigation may still be locked. Don't add the same page twice.
        this.m.carry.pop()
        if(!this.m.carry.length)this.m.resetCarry()
        const doc=before.startContainer.ownerDocument,sel=doc.getSelection()
        sel.removeAllRanges()
        sel.addRange(before)
        this.m.readSelection(doc,this.index)
        return
      }
      const current=r.pdf?{doc:document}:r.view.renderer.getContents().find(p=>p.doc===r.view.lastLocation?.range?.startContainer.ownerDocument)
      if(!current)return
      const next=pageText(r,current.doc)
      if(!next.length){toast('這一頁沒有可選文字，已保留先前段落');return}
      this.index=current.index
      this.adjust(dir,next.at(dir>0?0:-1),true)
      if(drag&&drag===this.drag){
        Object.assign(drag,{chars:next,hit:null,locked:true,armed:false})
        delete this.hint.dataset.side
        this.hint.textContent='移回內文繼續選字'
      }
    }catch{toast('無法自動續選，請用「跨頁」繼續')}
    finally{
      this.busy=false
      if(!this.range||!this.m.selected)this.stop()
      else if(!this.drag)this.show(this.range,this.index)
    }
  }
}
