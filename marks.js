import { color,colorName,swatches,decorate,parseTags,tagsOf } from './colors.js'
import { $, el, button, dialog, closeDialog, toast, api, put, path, safe } from './common.js'
import { SelectionEdge } from './selection-edge.js'
import { focusMode } from './reading.js'
import { Overlayer } from './foliate/overlayer.js'

const cap=n=>Math.min(1,Math.max(0,n))
const rnd=n=>Number(cap(n).toFixed(6))
// Keep the first anchor at its original location for older readers, deep links
// and bookmarks. Extra positions belong to the same note and revision.
const parts=a=>Array.isArray(a.more)?[a,...a.more]:[a]
const locationOf=({cfi,page,rects})=>cfi?{cfi}:{page,rects}
const sameLocation=(a,b)=>JSON.stringify(parts(a).map(locationOf))===JSON.stringify(parts(b).map(locationOf))
function combine(list){
  if(list.length===1)return list[0]
  const all=list.flatMap(x=>parts(x.anchor))
  const first=all[0],last=all.at(-1)
  const label=first.page?'第 '+first.page+' 至 '+last.page+' 頁':first.label+' · 跨頁'
  return {quote:list.map(x=>x.quote).join('\n'),anchor:{...first,label:label.slice(0,160),more:all.slice(1).map(locationOf)}}
}
function pdfSelection(range){
  // A native selection in scrolling mode may span different PDF text layers.
  const chunks=[]
  for(const layer of $('stage').querySelectorAll('.textLayer')){
    if(!range.intersectsNode(layer))continue
    const part=range.cloneRange()
    if(!layer.contains(range.startContainer))part.setStart(layer,0)
    if(!layer.contains(range.endContainer))part.setEnd(layer,layer.childNodes.length)
    const quote=part.toString().trim()
    if(!quote)continue
    const page=Number(layer.parentElement.dataset.page)
    const box=layer.getBoundingClientRect()
    const rects=[...part.getClientRects()].filter(r=>r.width>0&&r.height>0).map(r=>[
      rnd((r.x-box.x)/box.width),rnd((r.y-box.y)/box.height),rnd(r.width/box.width),rnd(r.height/box.height)])
    if(rects.length)chunks.push({anchor:{page,rects,label:'第 '+page+' 頁'},quote})
  }
  if(chunks.length)return combine(chunks)
}
export class Marks {
  // Provisional ink is visible during a write, but never exported as saved.
  highlights=new Map()
  constructor(reader,marks) {
    this.r=reader
    this.items=marks
    this.endpoint=path(reader.book)+'/marks'
    this.controller=new AbortController()
    this.selected=null
    this.carry=[]
    this.carryDir=1
    this.edge=new SelectionEdge(this)
    $('extendMark').onclick=safe(()=>this.extend(this.carryDir))
    $('finishCarry').onclick=safe(()=>this.take(false))
    $('cancelCarry').onclick=()=>{this.resetCarry();this.clear();toast('已取消跨頁摘錄')}
    $('selection').onpointerdown=e=>{ e.preventDefault(); this.pending=this.selected }
    $('mark').onclick=safe(()=>this.take(false))
    $('annotate').onclick=safe(()=>this.take(true))
    $('notes').onclick=safe(()=>this.list())
    $('bookmark').onclick=safe(()=>this.bookmark())
    swatches($('swatches'),'yellow',id=>this.take(false,id))
  }
  connect(view) {
    view.addEventListener('draw-annotation',({detail:{draw,annotation}})=>draw(Overlayer.highlight,{color:color(annotation.color)}))
    view.addEventListener('create-overlay',()=>queueMicrotask(()=>this.redraw()))
    view.addEventListener('show-annotation',e=>{
      for(const item of this.highlights.keys()){
        if(parts(item.anchor).some(p=>p.cfi===e.detail.value))return toast('畫線儲存中…')
      }
      const item=this.items.find(x=>x.quote && parts(x.anchor).some(p=>p.cfi===e.detail.value))
      if(item) this.edit(item)
    })
    view.addEventListener('load',({detail:{doc,index}})=>this.watch(doc,index))
  }
  watch(doc,index) {
    doc.addEventListener('selectionchange',()=>this.readSelection(doc,index),{signal:this.controller.signal})
  }
  readSelection(doc,index,force=false) {
    if ($('dialog').open||(!force&&(this.edge.drag||this.edge.busy))) return
    const sel=doc.getSelection()
    if (!sel?.rangeCount || sel.isCollapsed || !sel.toString().trim()) {
      if (this.selected?.doc===doc) this.clear(false)
      return
    }
    const range=sel.getRangeAt(0).cloneRange()
    const prev=this.edge.range
    if(!force&&prev&&this.selected?.doc===doc&&!this.edge.layer.hidden&&
      range.startContainer===prev.startContainer&&range.endContainer===prev.endContainer&&
      range.startOffset===prev.startOffset&&range.endOffset===prev.endOffset)return
    let data
    if(this.r.pdf) {
      data=pdfSelection(range)
      if(!data)return this.clear(false)
    } else {
      // A browser's "select paragraph" can end at element offsets. Use text offsets for EPUB CFI.
      if (range.startContainer.nodeType===1 || range.endContainer.nodeType===1) {
        const it=doc.createTreeWalker(range.commonAncestorContainer,4)
        let first,last,n
        while((n=it.nextNode())) if(n.length && range.intersectsNode(n)) { first??=n;last=n }
        if(first && range.startContainer.nodeType===1) range.setStart(first,0)
        if(last && range.endContainer.nodeType===1) range.setEnd(last,last.length)
      }
      data={anchor:{cfi:this.r.view.getCFI(index,range),label:this.r.label},quote:sel.toString().trim()}
    }
    this.selected={...data,doc}
    this.pending=null
    $('clipError').hidden=true
    const back=this.carryDir<0
    $('extendMark').title=back?'保留選字並翻到上一頁':'保留選字並翻到下一頁'
    $('extendMark').hidden=this.r.pdf?(back?data.anchor.page<=1:parts(data.anchor).at(-1).page>=this.r.doc.numPages):
      !this.r.view.isFixedLayout&&!this.r.options.flow&&!!this.r.view.renderer[back?'atStart':'atEnd']
    const menu=$('selection')
    menu.hidden=false
    const box=range.getBoundingClientRect()
    const offset=doc.defaultView?.frameElement?.getBoundingClientRect().top||0
    const top=$('stage').getBoundingClientRect().top+8
    const above=box.bottom+offset>innerHeight-85-menu.offsetHeight&&box.top+offset>top+menu.offsetHeight+10
    menu.style.top=above?top+'px':''
    menu.style.bottom=above?'auto':''
    this.updateCarry()
    this.edge.show(range,index)
  }
  clear(unselect=true) {
    this.edge.clear()
    if(unselect) this.selected?.doc.getSelection()?.removeAllRanges()
    this.selected=null
    this.pending=null
    $('selection').hidden=true
    this.updateCarry()
  }
  updateCarry(){
    if(!this.carry.length)return
    $('finishCarry').hidden=!!this.selected
    $('carryStatus').textContent=this.selected?'將合併 '+(this.carry.length+1)+' 段':
      '已保留 '+this.carry.length+' 段，請繼續選字'
  }
  resetCarry(){
    this.carryDir=1
    this.carry=[]
    $('carry').hidden=true
    $('carryStatus').textContent=''
    $('mark').textContent='畫線摘錄'
  }
  collect(){
    const current=this.pending||this.selected
    const list=current?[...this.carry,current]:this.carry
    if(!list.length)return
    const data=combine(this.carryDir<0?[...list].reverse():list)
    const positions=parts(data.anchor)
    const message=data.quote.length>5000?'單次摘錄請選取 5000 字以內':
      positions.length>64||positions.some(x=>x.rects?.length>350)?'選取範圍太多，請分次畫線':''
    if(!message)return data
    $('clipError').textContent=message
    $('clipError').hidden=false
  }
  async extend(dir=1){
    const current=this.pending||this.selected
    if(!current||this.r.turning||!this.collect())return
    // Snapshot only serializable data. A page turn can unload the entire frame.
    this.carryDir=dir
    this.carry.push({anchor:current.anchor,quote:current.quote})
    this.clear()
    if(!this.edge.busy&&$('reader').classList.contains('immersed'))focusMode(this.r,false)
    $('carry').hidden=false
    $('mark').textContent='合併畫線'
    if(this.r.pdf)await this.r.drawPDF(parts(current.anchor).at(dir<0?0:-1).page+dir)
    else await this.r.turn(dir)
    return true
  }
  async take(edit,id='yellow') {
    const data=this.collect()
    if(!data)return
    this.resetCarry()
    this.clear()
    this.r.textMode?.(false)
    const a=data.anchor
    const matches=m=>m.quote===data.quote&&sameLocation(a,m.anchor)
    if([...this.highlights.keys()].some(matches))return toast('畫線儲存中…')
    const old=this.items.find(matches)
    a.color=id
    const item=old || {id:crypto.randomUUID(),revision:0,anchor:data.anchor,quote:data.quote,note:''}
    if(edit || old) return this.edit(item)
    // Use the final annotation layer from the first frame. On success the
    // stored revision replaces the preview without removing/repainting it.
    this.redraw(item)
    const job=this.saveHighlight(item)
    this.highlights.set(item,job)
    await job
  }
  async saveHighlight(item){
    const signal=this.controller.signal
    const timer=setTimeout(()=>{
      if(!signal.aborted)toast('畫線儲存中…')
    },450)
    try{
      await this.save(item,true)
      if(!signal.aborted)toast('已畫線，原文收進「重點與筆記」')
      return true
    }catch(e){
      if(signal.aborted)return false
      if(this.r.view){
        await Promise.allSettled(parts(item.anchor).map(({cfi})=>this.r.view.deleteAnnotation({value:cfi})))
      }
      if(signal.aborted)return false
      this.highlights.delete(item)
      // Restore other strokes, including any sharing one of these anchors.
      this.redraw()
      const retry=()=>{
        if(signal.aborted)return
        if($('dialog').open)$('dialog').addEventListener('close',retry,{once:true,signal})
        else this.edit(item,'畫線未儲存。'+e.message+'。請按「儲存」重試。')
      }
      retry()
      return false
    }finally{
      clearTimeout(timer)
      this.highlights.delete(item)
    }
  }
  async settleHighlights(){
    while(this.highlights.size){
      if(!(await Promise.all(this.highlights.values())).every(Boolean))return false
    }
    return !this.controller.signal.aborted
  }
  anchor(){
    return {label:this.r.label,...(this.r.pdf?{page:this.r.page,rects:[]}:{cfi:this.r.position.cfi})}
  }
  here(){
    return this.items.find(m=>m.anchor.kind==='bookmark'&&
      (this.r.pdf?m.anchor.page===this.r.page:m.anchor.cfi===this.r.position?.cfi))
  }
  indicate(){
    const b=$('bookmark')
    const saved=!!this.here()
    b.setAttribute('aria-pressed',String(saved))
    b.title=saved?'編輯這裡的書籤':'加入書籤'
    b.setAttribute('aria-label',b.title)
  }
  async bookmark(){
    const old=this.here()
    if(old)return this.edit(old)
    const b=$('bookmark')
    b.disabled=true
    const anchor={...this.anchor(),kind:'bookmark'}
    try{
      await this.save({id:crypto.randomUUID(),revision:0,anchor,note:anchor.label,quote:''})
      toast('已加入書籤，可在「重點與筆記」中更名')
    }finally{b.disabled=false}
  }
  async save(item,painted=false) {
    const saved=await put(this.endpoint,item)
    this.items=[saved,...this.items.filter(x=>x.id!==item.id)]
    if(!painted)this.redraw(saved)
  }
  redraw(changed) {
    if(this.controller.signal.aborted) return
    this.indicate()
    if(changed&&!changed.quote)return
    const items=changed?[changed]:[...this.items,...this.highlights.keys()]
    if(this.r.pdf) {
      for(const layer of $('stage').querySelectorAll('.ink')){
        if(changed){
          for(const rect of layer.querySelectorAll('[data-mark]'))if(rect.dataset.mark===changed.id)rect.remove()
        }else layer.replaceChildren()
        const page=Number(layer.parentElement.dataset.page)
        for(const m of items)for(const part of parts(m.anchor)){
          if(part.page!==page)continue
          for(const [x,y,w,h] of part.rects) {
            const rect=el('i')
            rect.dataset.mark=m.id
            rect.style.setProperty('--swatch',color(m.anchor.color))
            Object.assign(rect.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'})
            layer.append(rect)
          }
        }
      }
    } else for (const m of items) {
      if(m.quote) for(const {cfi} of parts(m.anchor))
        this.r.view.addAnnotation({value:cfi,color:m.anchor.color}).catch(e=>console.warn(e.message))
    }
  }
  edit(item,message='') {
    const bookmark=item.anchor.kind==='bookmark'
    const area=el(bookmark?'input':'textarea'),err=el('p',message,'danger')
    const tag=el('input'),colors=el('div'),desc=el('small')
    let chosen=item.anchor.color||'yellow'
    const choose=id=>{
      chosen=id
      swatches(colors,chosen,choose)
      desc.textContent=colorName(chosen)
    }
    if(item.quote)choose(chosen)
    tag.placeholder='#標籤，以空格或逗號分開'
    tag.setAttribute('aria-label','摘錄標籤')
    tag.value=tagsOf(item.anchor.tags).map(t=>'#'+t).join(' ')
    tag.maxLength=800
    area.setAttribute('aria-label',bookmark?'書籤名稱':'筆記內容')
    area.placeholder=bookmark?'書籤名稱':'寫下你的想法…'
    area.maxLength=bookmark?160:5000
    area.value=item.note
    area.rows=5
    const controls=el('div',null,'actions')
    const save=button('儲存',async()=>{
      save.disabled=true
      try {
        const tags=parseTags(tag.value)
        if(tags.length>20||tags.some(t=>t.length>32))throw Error('最多 20 個標籤，每個限 32 字')
        if(!area.value.trim()&&!item.quote)throw Error(bookmark?'請輸入書籤名稱':'請輸入筆記')
        const anchor={...item.anchor,...(item.quote?{color:chosen}:{}),...(bookmark?{}:{tags})}
        await this.save({...item,anchor,note:area.value.trim()})
        closeDialog()
        toast('已儲存到這本書')
      } catch(e) { err.textContent=e.message }
      finally { save.disabled=false }
    },'primary')
    controls.append(save)
    if(item.revision) controls.append(button('刪除',()=>{
      dialog(bookmark?'刪除這個書籤？':'刪除這則重點和筆記？',el('p','所有裝置上的這則記錄都會移除。'),
        button('取消',()=>this.edit(item)),button('確定刪除',async()=>{
          await api(this.endpoint,{method:'DELETE',body:JSON.stringify({id:item.id,revision:item.revision})})
          this.items=this.items.filter(m=>m.id!==item.id)
          if(item.quote&&this.r.view)for(const {cfi} of parts(item.anchor))await this.r.view.deleteAnnotation({value:cfi})
          this.redraw()
          await this.list()
        },'danger'))
    },'danger'))
    dialog(bookmark?'編輯書籤':item.anchor.label||'閱讀筆記',
      ...(item.quote?[el('blockquote',item.quote),colors,desc]:[]),area,...(bookmark?[]:[tag]),err,controls)
    area.focus()
  }
  async list() {
    if(this.highlights.size&&!await this.settleHighlights())return
    const latest=await api(this.endpoint)
    if (this.controller.signal.aborted) return
    const ids=new Set(latest.map(m=>m.id))
    if (this.r.view) for (const old of this.items)
      if(old.quote&&!ids.has(old.id))for(const {cfi} of parts(old.anchor))await this.r.view.deleteAnnotation({value:cfi})
    this.items=latest
    this.redraw()
    const add=button('＋ 本頁筆記',()=>{
      const anchor=this.r.pdf?{page:this.r.page,rects:[]}:{cfi:this.r.position.cfi}
      anchor.label=this.r.label
      this.edit({id:crypto.randomUUID(),revision:0,anchor,note:'',quote:''})
    },'primary')
    const actions=el('div',null,'actions')
    actions.append(add)
    if(this.r.finish)actions.append(this.r.finish())
    if(this.items.length) actions.append(button('匯出 Markdown',()=>this.export()))
    const ordered=[...this.items].sort((a,b)=>Number(b.anchor.kind==='bookmark')-Number(a.anchor.kind==='bookmark'))
    const nodes=ordered.map(item=>{
      const group=el('section',null,'note')
      if(item.anchor.kind==='bookmark')group.classList.add('bookmarkRow')
      group.append(el('small',(item.anchor.kind==='bookmark'?'書籤 · ':'')+item.anchor.label))
      decorate(group,item.quote,item.anchor.color,item.anchor.tags)
      if(item.quote) group.append(el('blockquote',item.quote))
      if(item.note) group.append(el('p',item.note))
      group.append(button('回到原文',async()=>{
        closeDialog()
        if (this.r.pdf) {
          await this.r.drawPDF(item.anchor.page)
          $('stage').querySelector('.ink [data-mark="'+item.id+'"]')?.scrollIntoView({block:'center',inline:'center'})
        } else await this.r.view.goTo(item.anchor.cfi)
      }),button('編輯',()=>this.edit(item)))
      return group
    })
    if(!nodes.length) nodes.push(el('p','選取文字後按「畫線摘錄」，就會自動保留原文。也能直接為這一頁寫筆記。'))
    dialog('重點與筆記 · '+this.items.length,actions,...nodes)
  }
  export() {
    const book=this.r.book
    const text=['# '+book.title,book.author,...this.items.slice().reverse().map(m=>[
      '## '+(m.anchor.kind==='bookmark'?'書籤 · ':'')+m.anchor.label,
      [m.quote?colorName(m.anchor.color||'yellow'):'',...tagsOf(m.anchor.tags).map(t=>'#'+t)].filter(Boolean).join(' '),m.quote?'> '+m.quote.replaceAll('\n','\n> '):'',m.note,
      m.anchor.cfi?parts(m.anchor).map(a=>'位置　`'+a.cfi+'`').join('\n'):''
    ].filter(Boolean).join('\n\n'))].join('\n\n')
    const a=el('a')
    a.href=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}))
    a.download=book.title.replace(/[\\/:*?"<>|]/g,'_')+'－重點與筆記.md'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),5000)
  }
  destroy() { this.controller.abort();this.resetCarry();this.clear() }
}
