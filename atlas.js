import {el,button,dialog,closeDialog} from './common.js'
import {editNote,snapshots} from './notebook.js'
import {tagsOf} from './colors.js'

export function network(ctx){
  const nodes=new Map(),clips=new Map(ctx.data.clips.map(c=>[c.id,c]))
  function node(kind,id,title,value){
    const key=kind+'/'+id
    if(!nodes.has(key))nodes.set(key,{kind,key,title,value,links:new Set()})
    return nodes.get(key)
  }
  function link(a,b){
    if(!a||!b||a===b)return
    a.links.add(b);b.links.add(a)
  }
  function topics(n,terms){
    for(const term of terms)if(typeof term==='string'&&term.trim())link(n,node('主題',term,term))
  }
  for(const b of ctx.books){
    const n=node('書籍',b.id,b.title,b)
    n.unread=!b.position&&!ctx.data.finished[b.id]
    topics(n,[b.category,...(b.topics||[])])
    for(const name of (b.author||'').split(/[、;；]/).map(t=>t.trim()))
      if(name&&name!=='未知作者')link(n,node('作者',name,name))
  }
  for(const c of clips.values()){
    const n=node('摘錄',c.id,c.quote||c.note||'摘錄',c)
    link(n,nodes.get('書籍/'+c.book))
    topics(n,tagsOf(c.tags))
  }
  for(const e of ctx.data.essays){
    const n=node('筆記',e.id,e.title,e)
    topics(n,[...e.body.matchAll(/#([\p{L}\p{N}_-]+)/gu)].map(m=>m[1]))
    for(const s of snapshots(e,clips,ctx.byId)){
      link(n,nodes.get('書籍/'+s.book));link(n,nodes.get('摘錄/'+s.id))
    }
  }
  return nodes
}

export function atlas(ctx){
  const nodes=[...network(ctx).values()]
  const panel=el('div',null,'journey'),field=el('input'),picker=el('select'),box=el('div',null,'atlas')
  const list=el('div',null,'atlasList'),head=el('div',null,'scopeGrid'),heading=el('b'),actions=el('div',null,'journeyActions')
  field.placeholder='尋找關聯';field.type='search'
  picker.setAttribute('aria-label','圖譜類型')
  for(const type of ['全部','主題','作者','書籍','未讀','摘錄','筆記'])picker.append(new Option(type,type))
  head.append(field,picker);panel.append(head,heading,box,actions,list)
  let focus=nodes.find(n=>n.kind==='筆記')||nodes.find(n=>n.kind==='主題')||nodes[0],browse=false
  function draw(){
    box.replaceChildren();list.replaceChildren();actions.replaceChildren()
    if(!focus){heading.textContent='匯入書籍或建立筆記後，即可探索關聯。';return}
    const pool=browse?nodes:[...focus.links]
    const matches=pool.filter(n=>(picker.value==='全部'||picker.value===n.kind||picker.value==='未讀'&&n.unread)&&n.title.toLowerCase().includes(field.value.toLowerCase()))
    function choose(n){
      focus=n;field.value='';picker.selectedIndex=0;browse=false;draw()
    }
    const caption=n=>n.kind+' · '+n.title+(n.unread?'（未讀）':'')
    heading.textContent=caption(focus)
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('viewBox','0 0 100 100');svg.setAttribute('preserveAspectRatio','none')
    svg.setAttribute('aria-hidden','true')
    box.append(svg)
    function point(n,x,y,center){
      const target=button('',()=>choose(n),center?'atlasPoint central':'atlasPoint')
      target.append(el('small',n.unread?'未讀':n.kind),el('b',n.title.slice(0,14)))
      target.setAttribute('aria-label',caption(n));target.style.left=x+'%';target.style.top=y+'%'
      box.append(target)
    }
    const ring=[...focus.links].filter(n=>browse||matches.includes(n)).slice(0,6)
    const coords=[[50,11],[84,30],[84,70],[50,89],[16,70],[16,30]]
    ring.forEach((n,i)=>{
      const [x,y]=coords[Math.floor(i*6/ring.length)]
      const line=document.createElementNS(svg.namespaceURI,'line')
      for(const [a,v] of Object.entries({x1:50,y1:50,x2:x,y2:y}))line.setAttribute(a,v)
      svg.append(line);point(n,x,y,false)
    })
    point(focus,50,50,true)
    const n=focus.value
    if(focus.kind==='筆記')actions.append(button('查看筆記',()=>editNote(ctx,n),'primary'))
    if(focus.kind==='書籍')actions.append(button('打開這本書',()=>{closeDialog();return ctx.open(n)},'primary'))
    if(focus.kind==='摘錄'&&ctx.byId.has(n.book))actions.append(button('回到摘錄',()=>{closeDialog();return ctx.open(ctx.byId.get(n.book),n)},'primary'))
    actions.append(button((browse?'只看關聯':'搜尋全圖')+' · '+matches.length,()=>{browse=!browse;draw()}))
    let offset=0
    function more(){
      for(const item of matches.slice(offset,offset+30))list.append(button(caption(item),()=>choose(item),'trailStep'))
      offset+=30
      if(offset<matches.length)list.append(button('更多關聯',e=>{e.currentTarget.remove();more()}))
    }
    more()
    if(!matches.length)list.append(el('small','沒有符合的關聯，可切換到全圖搜尋。'))
  }
  field.oninput=picker.onchange=()=>{browse=true;draw()}
  draw();dialog('知識圖譜',panel)
}
