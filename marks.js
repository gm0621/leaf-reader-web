import { $, el, button, dialog, closeDialog, toast, api, put, path, safe } from './common.js'
import { Overlayer } from './foliate/overlayer.js'

const cap=n=>Math.min(1,Math.max(0,n))
const rnd=n=>Number(cap(n).toFixed(6))
export class Marks {
  constructor(reader,marks) {
    this.r=reader
    this.items=marks
    this.endpoint=path(reader.book)+'/marks'
    this.controller=new AbortController()
    this.selected=null
    $('selection').onpointerdown=e=>{ e.preventDefault(); this.pending=this.selected }
    $('mark').onclick=safe(()=>this.take(false))
    $('annotate').onclick=safe(()=>this.take(true))
    $('notes').onclick=safe(()=>this.list())
  }
  connect(view) {
    view.addEventListener('draw-annotation',({detail:{draw}})=>draw(Overlayer.highlight,{color:'#f7b62b'}))
    view.addEventListener('create-overlay',()=>queueMicrotask(()=>this.redraw()))
    view.addEventListener('show-annotation',e=>{
      const item=this.items.find(x=>x.quote && x.anchor.cfi===e.detail.value)
      if(item) this.edit(item)
    })
    view.addEventListener('load',({detail:{doc,index}})=>this.watch(doc,index))
  }
  watch(doc,index) {
    doc.addEventListener('selectionchange',()=>{
      if ($('dialog').open) return
      const sel=doc.getSelection()
      if (!sel?.rangeCount || sel.isCollapsed || !sel.toString().trim()) {
        if (this.selected?.doc===doc) this.clear(false)
        return
      }
      const range=sel.getRangeAt(0).cloneRange()
      let anchor
      if(this.r.pdf) {
        const page=$('stage').querySelector('.textLayer')
        if (!page?.contains(range.commonAncestorContainer)) return
        const box=page.getBoundingClientRect()
        const rects=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0).map(r=>[
          rnd((r.x-box.x)/box.width),rnd((r.y-box.y)/box.height),rnd(r.width/box.width),rnd(r.height/box.height)])
        if (!rects.length) return
        anchor={page:this.r.page,rects,label:this.r.label}
      } else {
        // A browser's "select paragraph" can end at element offsets. Use text offsets for EPUB CFI.
        if (range.startContainer.nodeType===1 || range.endContainer.nodeType===1) {
          const it=doc.createTreeWalker(range.commonAncestorContainer,4)
          let first,last,n
          while((n=it.nextNode())) if(n.length && range.intersectsNode(n)) { first??=n;last=n }
          if(first && range.startContainer.nodeType===1) range.setStart(first,0)
          if(last && range.endContainer.nodeType===1) range.setEnd(last,last.length)
        }
        anchor={cfi:this.r.view.getCFI(index,range),label:this.r.label}
      }
      this.selected={anchor,quote:sel.toString().trim(),doc}
      $('selection').hidden=false
    },{signal:this.controller.signal})
  }
  clear(unselect=true) {
    if(unselect) this.selected?.doc.getSelection()?.removeAllRanges()
    this.selected=null
    this.pending=null
    $('selection').hidden=true
  }
  async take(edit) {
    const data=this.pending||this.selected
    if(!data) return
    if(data.quote.length>5000) return toast('單次摘錄請選取 5000 字以內')
    this.clear()
    const old=this.items.find(m=>m.quote===data.quote && JSON.stringify(m.anchor)===JSON.stringify(data.anchor))
    const item=old || {id:crypto.randomUUID(),revision:0,anchor:data.anchor,quote:data.quote,note:''}
    if(edit || old) return this.edit(item)
    try { await this.save(item);toast('已畫線，原文收進「重點與筆記」') }
    catch(e) {this.edit(item,e.message)}
  }
  async save(item) {
    const saved=await put(this.endpoint,item)
    this.items=[saved,...this.items.filter(x=>x.id!==item.id)]
    this.redraw()
  }
  redraw() {
    if(this.controller.signal.aborted) return
    if(this.r.pdf) {
      const layer=$('stage').querySelector('.ink')
      if(!layer) return
      layer.replaceChildren()
      for(const m of this.items.filter(m=>m.anchor.page===this.r.page)) {
        for(const [x,y,w,h] of m.anchor.rects) {
          const rect=el('i')
          rect.dataset.mark=m.id
          Object.assign(rect.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'})
          layer.append(rect)
        }
      }
    } else for (const m of this.items) {
      if(m.quote) this.r.view.addAnnotation({value:m.anchor.cfi}).catch(e=>console.warn(e.message))
    }
  }
  edit(item,message='') {
    const area=el('textarea'), err=el('p',message,'danger')
    area.placeholder='寫下你的想法…'
    area.maxLength=5000
    area.value=item.note
    area.rows=5
    const controls=el('div',null,'actions')
    const save=button('儲存',async()=>{
      save.disabled=true
      try {
        await this.save({...item,note:area.value.trim()})
        closeDialog()
        toast('已儲存到這本書')
      } catch(e) { err.textContent=e.message }
      finally { save.disabled=false }
    },'primary')
    controls.append(save)
    if(item.revision) controls.append(button('刪除',()=>{
      dialog('刪除這則重點和筆記？',el('p','所有裝置上的這則記錄都會移除。'),
        button('取消',()=>this.edit(item)),button('確定刪除',async()=>{
          await api(this.endpoint,{method:'DELETE',body:JSON.stringify({id:item.id,revision:item.revision})})
          this.items=this.items.filter(m=>m.id!==item.id)
          if(item.quote && this.r.view) await this.r.view.deleteAnnotation({value:item.anchor.cfi})
          this.redraw()
          await this.list()
        },'danger'))
    },'danger'))
    dialog(item.anchor.label||'閱讀筆記',...(item.quote?[el('blockquote',item.quote)]:[]),area,err,controls)
    area.focus()
  }
  async list() {
    const latest=await api(this.endpoint)
    if (this.controller.signal.aborted) return
    if (this.r.view) for (const old of this.items)
      if(old.quote && !latest.some(m=>m.id===old.id)) await this.r.view.deleteAnnotation({value:old.anchor.cfi})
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
    const nodes=this.items.map(item=>{
      const group=el('section',null,'note')
      group.append(el('small',item.anchor.label))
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
      '## '+m.anchor.label,m.quote?'> '+m.quote.replaceAll('\n','\n> '):'',m.note,
      m.anchor.cfi?'位置　`'+m.anchor.cfi+'`':''
    ].filter(Boolean).join('\n\n'))].join('\n\n')
    const a=el('a')
    a.href=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}))
    a.download=book.title.replace(/[\\/:*?"<>|]/g,'_')+'－重點與筆記.md'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),5000)
  }
  destroy() { this.controller.abort();this.clear() }
}
