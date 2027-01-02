import {el,button,dialog,toast,percent} from './common.js'
import {snapshots} from './notebook.js'
import {tagsOf} from './colors.js'

const safe=s=>String(s??'').replace(/[\\\[\]<>!|()*_~^#\x60$]/g,'\\$&').replace(/\n/g,'\n> ')
const wiki=(name,title)=>'[['+name+'|'+String(title).replace(/[\[\]|\r\n]/g,' ')+']]'
const bookName=id=>'書籍-'+id.slice(0,20)
const noteName=id=>'筆記-'+id
export function documents(ctx){
  const map=new Map(),marks=new Map(ctx.data.clips.map(m=>[m.id,m])),byId=new Map(ctx.books.map(b=>[b.id,b]))
  const entries=new Map(),index=['# 吉米書房']
  function add(id,text){
    if(!entries.has(id))entries.set(id,[])
    entries.get(id).push(text)
  }
  for(const c of marks.values())add(c.book,[
    '### '+safe(c.label||c.location||'摘錄'),tagsOf(c.tags).map(t=>'#'+t.replace(/[^\p{L}\p{N}_-]/gu,'_')).join(' '),
    c.quote?'> '+safe(c.quote):'',safe(c.note)
  ].filter(Boolean).join('\n\n'))
  for(const e of ctx.data.essays){
    const name=noteName(e.id),lines=['# '+safe(e.title),safe(e.body)],linked=new Set()
    for(const s of snapshots(e,marks,byId)){
      if(!linked.has(s.book))add(s.book,wiki(name,e.title))
      linked.add(s.book)
      lines.push((byId.has(s.book)?wiki(bookName(s.book),s.title):safe(s.title))+' '+safe(s.label),'> '+safe(s.quote))
    }
    map.set(name+'.md',lines.join('\n\n'))
    index.push('- '+wiki(name,e.title))
  }
  for(const b of byId.values()){
    if(!entries.has(b.id)&&!b.position&&!ctx.data.finished[b.id]&&!ctx.shelf.has(b.id))continue
    const name=bookName(b.id)
    index.push('- '+wiki(name,b.title))
    map.set(name+'.md',['# '+safe(b.title),[safe(b.author),safe(b.category),ctx.data.finished[b.id]?'已讀完':percent(b.position?.fraction)].filter(Boolean).join(' · '),...(entries.get(b.id)||[])].join('\n\n'))
  }
  map.set('吉米書房.md',index.join('\n'))
  return map
}
async function hash(text){
  const value=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
  return Array.from(new Uint8Array(value),n=>n.toString(16).padStart(2,'0')).join('')
}
const managed=/^<!-- gimmy-books ([a-f0-9]{64}) -->\n([\s\S]*?)\n<!-- end gimmy-books -->/
export async function writeFiles(dir,files,live=()=>true){
  let skipped=0,written=0,conflicts=0
  for(const [name,body] of files){
    if(!live())break
    const digest=await hash(body)
    let file,old='',fresh=false
    try{file=await dir.getFileHandle(name)}
    catch(e){
      if(e.name!=='NotFoundError')throw e
      fresh=true;file=await dir.getFileHandle(name,{create:true})
    }
    const version=await file.getFile()
    old=await version.text()
    const match=old.match(managed)
    if(!match&&(!fresh||old)||match&&await hash(match[2])!==match[1]){conflicts++;continue}
    if(match?.[1]===digest){skipped++;continue}
    if(!live())break
    const stream=await file.createWritable()
    try{
      if(!live()||await (await file.getFile()).text()!==old){await stream.abort();conflicts++;continue}
      await stream.write('<!-- gimmy-books '+digest+' -->\n'+body+'\n<!-- end gimmy-books -->'+(match?old.slice(match[0].length):'\n\n'))
      await stream.close()
      written++
    }catch(e){await stream.abort().catch(()=>{});throw e}
  }
  return {skipped,written,conflicts}
}

// A directory grant belongs only to the current signed-in session and tab.
let target,timer,latest,queue=Promise.resolve(),message='尚未連接資料夾'
function sync(){
  const dir=target
  if(!dir||latest.offline)return
  const run=async()=>{
    if(dir!==target)return
    if(await dir.queryPermission({mode:'readwrite'})!=='granted')throw Error('需要重新選擇資料夾')
    const x=await writeFiles(dir,documents(latest),()=>target===dir)
    if(dir!==target)return
    message='寫入 '+x.written+' · 無變更 '+x.skipped+' · 保留手動修改 '+x.conflicts
    if(x.conflicts)toast(message)
  }
  queue=queue.then(run).catch(()=>{message='同步暫停，請檢查寫入權限與空間';toast(message)})
  return queue
}
export function observe(ctx){
  if(!target||document.body.classList.contains('warming'))return
  latest=ctx
  clearTimeout(timer)
  if(!ctx.offline)timer=setTimeout(sync,2500)
}
export function disconnect(){
  clearTimeout(timer);target=latest=null;message='尚未連接資料夾'
}
export function obsidian(ctx){
  const panel=el('div',null,'journey'),status=el('small',message)
  panel.append(el('p','單向輸出書架與讀過的書、進度、畫線及筆記，包含雙向連結。只寫入選定位置下的「吉米書房」，不會刪檔。請把自己的內容加在結尾標記下方。'),status)
  if(window.showDirectoryPicker&&!ctx.offline){
    panel.append(button('選擇 Obsidian 資料夾',async()=>{
      const root=await window.showDirectoryPicker({mode:'readwrite',id:'gimmy-books'})
      target=await root.getDirectoryHandle('吉米書房',{create:true});latest=ctx
      status.textContent='正在寫入…'
      await sync();obsidian(ctx)
    },'primary'),el('small','這次開啟書房期間，資料更新後會自動寫入。關閉分頁或登出即停止，下次需重新選擇。'))
    if(target)panel.append(button('立即同步',async()=>{await sync();status.textContent=message}),button('停止同步',()=>{disconnect();obsidian(ctx)}))
  }else panel.append(el('small','此裝置或離線模式請使用 ZIP，解壓縮後放入 Obsidian。'))
  panel.append(button('下載 Markdown ZIP',async()=>{
    const {zipSync,strToU8}=await import('./fflate.js')
    const files=Object.fromEntries([...documents(ctx)].map(([name,text])=>['吉米書房/'+name,strToU8(text)]))
    const link=el('a')
    link.href=URL.createObjectURL(new Blob([zipSync(files,{level:1})],{type:'application/zip'}))
    link.download='吉米書房.zip';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }))
  dialog('Obsidian 同步',panel)
}
