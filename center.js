import { $,el,dialog,button,closeDialog,toast,api } from './common.js'

const bytes=n=>{
  if(!n)return '0 B'
  const i=Math.min(3,Math.floor(Math.log(n)/Math.log(1024)))
  return Number((n/1024**i).toFixed(i?1:0))+' '+['B','KB','MB','GB'][i]
}
function monitor(node,draw){
  const controller=new AbortController()
  const redraw=()=>node.isConnected?draw():controller.abort()
  for(const [host,name] of [[document,'offline-books'],[document,'sync-state'],[window,'online'],[window,'offline']])
    host.addEventListener(name,redraw,{signal:controller.signal})
  $('dialog').addEventListener('close',()=>controller.abort(),{once:true})
  draw()
}
function entry(title,line){
  const item=el('li'),details=el('div')
  details.append(el('b',title),el('span',line))
  item.append(details)
  return item
}
const stamp=t=>t?new Date(t).toLocaleString('zh-TW',{hour12:false}):'尚無紀錄'
export function syncCenter(shelf,refresh){
  const info=el('div',null,'centerInfo'),actions=el('div',null,'actions')
  const retry=button(shelf.store.offline?'重新連結':'立即同步',async()=>{
    closeDialog()
    if(shelf.store.offline)return location.reload()
    if(await refresh())toast(shelf.disconnected||shelf.cache?.pending.size?'仍有資料待同步':'書架已同步')
  },'primary')
  actions.append(retry,button('管理離線書檔',()=>{
    if(shelf.store.offline)settings(shelf)
    else $('offlineAction').click()
  }))
  dialog('同步中心',info,actions)
  monitor(info,()=>{
    const pending=shelf.cache?.pending||new Map()
    const titles=new Map()
    for(const [k,row] of shelf.records)if(k.startsWith('book/')&&row[2])titles.set(row[2].gen,row[2].meta.title)
    const online=navigator.onLine&&!shelf.store.offline
    retry.disabled=!navigator.onLine
    const state=!online?'離線中':shelf.syncError||shelf.disconnected?'等待重新同步':pending.size?'等待上傳':'已連線'
    info.replaceChildren(el('strong','Google Drive · '+state),el('p','上次同步成功　'+stamp(shelf.lastSync)),
      el('h3','待同步 '+pending.size+' 筆'))
    if(pending.size){
      const rows=el('ul',null,'centerList')
      for(const [key,{row}] of pending){
        const [type,gen]=key.split('/')
        const name=type==='time'?'閱讀時間':type==='progress'?'閱讀進度':row[2]?.anchor?.kind==='bookmark'?'書籤':row[2]?'畫線或筆記':'刪除書籤、畫線或筆記'
        rows.append(entry(titles.get(gen)||'原書已移出書架',name+' · '+stamp(row[0])))
      }
      info.append(rows,el('p','紀錄保存在這台裝置。連網後請保持書房開啟，完成前請勿清除網站資料。'))
    }else info.append(el('p','本機沒有等待上傳的閱讀紀錄。'))
    const errors=[shelf.vaultError,shelf.syncError,shelf.cacheError,shelf.snapshotError,
      shelf.cache?.failed.size?'離線下載未完成 '+shelf.cache.failed.size+' 本，請到「管理離線書檔」重試。':'',
      !$('errors').hidden?$('errors').textContent:''].filter(Boolean)
    if(errors.length)info.append(el('h3','需要處理'),el('p',errors.join('\n'),'centerWarning'))
    info.append(el('h3','書庫掃描'),el('p',$('scanStrip').hidden?$('scanStatus').textContent:$('scanText').textContent),
      el('small','「立即同步」只更新書架和閱讀紀錄。要找新書，請按「更新書架」。'))
  })
}

export function settings(shelf,enable,disable,refresh){
  const cache=shelf.cache
  const actions=el('div',null,'actions'),info=el('div',null,'centerInfo')
  const intro=el('p','自動下載「我的書架」裡的原書。顯示「已下載」後即可離線閱讀，移出書架會清除該書的下載。共用裝置請關閉此功能。')
  if(!cache){
    actions.append(button('開啟自動下載',async()=>{await enable();closeDialog();await refresh()},'primary'))
    return dialog('離線管理',intro,actions)
  }
  const summary=el('strong'),space=el('p'),quota=el('small'),list=el('ul',null,'centerList')
  const search=el('input')
  search.type='search'
  search.placeholder='搜尋離線書名'
  search.setAttribute('aria-label',search.placeholder)
  const retry=button('重新下載未完成的書',()=>{cache.retry()})
  const clear=button('關閉並清除離線書檔',async()=>{await disable();closeDialog();await refresh()})
  if(disable)actions.append(retry,clear)
  else actions.append(button('重新連結',()=>location.reload(),'primary'))
  const plan=el('div',null,'journeyActions'),budget=el('select')
  budget.setAttribute('aria-label','離線容量上限')
  for(const n of [0,2,5,10])budget.append(new Option(n?n+' GB':'不限容量',n,false,n===cache.budget))
  const pins=new Set(cache.pins)
  const apply=button('套用容量與釘選',async()=>{
    apply.disabled=true
    try{await api('/api/offline-plan',{budget:Number(budget.value),pins:new Set(pins)});draw();result.textContent='下載順序已更新'}
    finally{apply.disabled=false}
  })
  const result=el('p'),check=button('出門前檢查',async()=>{
    if(cache.running){result.textContent='書檔下載中，請稍後再檢查';return}
    if(!cache.target.size){result.textContent='尚未選擇離線書籍';return}
    check.disabled=true;result.textContent='逐本驗證書檔中…'
    try{
      const failed=await cache.verify()
      result.textContent=(failed.length?'未就緒 '+failed.length+' 本 · '+failed.slice(0,4).join('、'):'已核對 '+cache.target.size+' 本書檔')+
        ' · 待同步 '+cache.pending.size+' 筆'+(navigator.serviceWorker?.controller?'':' · 離線網站未就緒，請連網重開')
    }finally{check.disabled=false}
  })
  if(disable)plan.append(budget,apply)
  plan.append(check)
  const hint=el('small','套用上限後優先保留釘選、待同步和正在讀的書。容量不足會清除較久未讀的離線副本，釘選與待同步可超出上限。')
  result.setAttribute('role','status')
  info.append(summary,space,quota,plan,hint,result,search,list)
  dialog('離線管理',info,actions,intro)
  navigator.storage?.estimate?.().then(({usage,quota:limit})=>{
    if(Number.isFinite(limit-usage))quota.textContent='瀏覽器估算可用空間 '+bytes(Math.max(0,limit-usage))
  }).catch(()=>{})
  function draw(){
    let used=0,total=0,ready=0
    const online=navigator.onLine&&!shelf.store.offline
    const previous=list.scrollTop,focus=list.contains(document.activeElement)?document.activeElement.dataset.key:null
    const q=search.value.trim().toLowerCase(),rows=[]
    for(const [id,{meta}] of cache.available){
      const saved=cache.ready.has(id),failed=cache.failed.has(id),current=cache.current===id
      const planned=cache.target.has(id)
      if(planned)total+=meta.bytes
      if(saved){used+=meta.bytes;ready++}
      if(q&&!meta.title.toLowerCase().includes(q))continue
      const state=!planned?'容量限制，暫不下載':current?'下載中':failed?(saved?'重下載失敗，舊檔可讀':'下載失敗'):saved?'已下載':online?'等待下載':'等待連線'
      const item=entry(meta.title,state+' · '+bytes(meta.bytes)+(failed?' · '+cache.problems.get(id):''))
      if(failed)item.className='centerWarning'
      if(online&&disable){
        const pin=button(pins.has(id)?'已釘選':'釘選',()=>{
          if(pins.has(id))pins.delete(id);else pins.add(id)
          draw();result.textContent='請按「套用容量與釘選」儲存'
        })
        pin.setAttribute('aria-pressed',String(pins.has(id)))
        pin.setAttribute('aria-label','釘選《'+meta.title+'》')
        item.append(pin)
      }
      if(online&&planned){
        const b=button(current?'下載中':failed?'重試':saved?'重新下載':'優先下載',()=>cache.retry(id))
        b.dataset.key=id
        b.disabled=current||cache.priority.has(id)
        b.title=b.textContent+'《'+meta.title+'》'
        b.setAttribute('aria-label',b.title)
        item.append(b)
      }
      rows.push(item)
    }
    summary.textContent='已下載 '+ready+' / '+cache.target.size+' 本'+(cache.failed.size?' · '+cache.failed.size+' 本未完成':'')
    space.textContent='原書已用 '+bytes(used)+' · 計畫用量 '+bytes(total)+' · 未排入 '+(cache.available.size-cache.target.size)+' 本'
    retry.disabled=!online||(!cache.failed.size&&ready===cache.target.size)
    clear.disabled=!!cache.pending.size
    clear.title=clear.disabled?'請先完成閱讀紀錄同步':''
    search.hidden=cache.available.size<5&&!q
    list.replaceChildren(...(rows.length?rows:[el('li',q?'沒有符合的書':'將書加入「我的書架」就會開始下載。')]))
    if(focus)list.querySelector('[data-key="'+focus+'"]')?.focus({preventScroll:true})
    list.scrollTop=previous
  }
  search.oninput=draw
  monitor(info,draw)
}
