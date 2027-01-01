import { $,el,button } from './common.js'
import { read,closeLoan } from './reader.js'

const token=location.hash.slice(1)
const endpoint='https://leaf-folder-reader.jqnets.workers.dev/borrow/'
const welcome=$('loanMessage')
const messages={
  closed:'借閱已到期或已收回，請聯絡分享者。',
  wait:'密碼輸入錯誤次數過多，請 15 分鐘後再試。',
  removed:'原書已移動或變更，請聯絡分享者。',
  changed:'原書已變更，請聯絡分享者。',
  offline:'借閱需要連線，請確認網路後重新開啟。',
  unavailable:'暫時無法確認借閱，請稍後再試。'
}
let pin='',cycle,checking=false
const message=(title,description,...actions)=>welcome.replaceChildren(el('h1',title),el('p',description),...actions)
const retry=()=>button('重新開啟',()=>location.reload(),'primary')
function display(reason){
  if(reason==='pin'||reason==='wrong'){
    const field=el('input'),form=el('form')
    Object.assign(field,{type:'password',maxLength:4,minLength:4,pattern:'[0-9]{4}',required:true,placeholder:'四位數密碼',inputMode:'numeric',autocomplete:'off'})
    field.setAttribute('aria-label','借閱密碼')
    form.append(field,el('button','開啟書籍','primary'))
    form.onsubmit=e=>{e.preventDefault();pin=field.value;field.value='';openLoan()}
    message('好友借閱',reason==='wrong'?'密碼不正確，請再試一次。':'請輸入分享者提供的四位數密碼。',form)
    field.focus()
    return
  }
  message(reason==='closed'?'借閱已結束':'暫停閱讀',messages[reason]||messages.unavailable,...(reason==='closed'?[]:[retry()]))
}
async function ask(op,signal){
  const res=await fetch(endpoint+op,{method:'POST',redirect:'error',cache:'no-store',credentials:'omit',
    referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,pin}),
    signal:AbortSignal.any([signal,AbortSignal.timeout(op==='check'?10000:600000)])})
  if(!res.ok)throw Error((await res.json()).error||'unavailable')
  return op==='check'?res.json():res.blob()
}
function clear(c){
  c.ctrl.abort()
  clearTimeout(c.expiry)
  clearInterval(c.tick)
  if(cycle===c)cycle=undefined
}
async function end(c,reason){
  if(!c||cycle!==c)return
  clear(c)
  document.body.classList.add('loanPaused')
  $('dialog').close()
  await closeLoan()
  $('stage').replaceChildren()
  $('reader').hidden=true
  document.body.classList.remove('reading','loanPaused')
  pin=''
  display(reason)
}
function arm(c,info){
  clearTimeout(c.expiry)
  const ms=info.expires-info.now
  if(ms<=0)throw Error('closed')
  // Server time is authoritative. Rechecks re-arm long custom periods.
  if(ms<=2147483647)c.expiry=setTimeout(()=>end(c,'closed'),ms)
}
async function check(c){
  if(!c||c!==cycle||checking)return
  checking=true
  try{
    const info=await ask('check',c.ctrl.signal)
    if(cycle!==c)return
    arm(c,info)
    if(!document.hidden)document.body.classList.remove('loanPaused')
  }catch(e){await end(c,e.message)}
  finally{checking=false}
}
async function openLoan(){
  if(cycle)return
  if(!/^[a-f0-9-]{36}\.[0-9a-f]{64}$/.test(token))return display('closed')
  if(!navigator.onLine)return display('offline')
  message('正在確認借閱…','免登入，請保持連線。')
  const c=cycle={ctrl:new AbortController()}
  try{
    const info=await ask('check',c.ctrl.signal)
    if(c!==cycle)return
    arm(c,info)
    const until=new Date(info.expires).toLocaleString('zh-TW',{hour12:false})
    message(info.title,'載入中 · 借閱至 '+until)
    c.tick=setInterval(()=>{if(!document.hidden)check(c)},20000)
    const file=await ask('read',c.ctrl.signal)
    if(c!==cycle)return
    arm(c,await ask('check',c.ctrl.signal))
    if(c!==cycle)return
    const id=token.split('.')[0]
    const key='gimmy-borrow/position/'+id
    let position
    try{position=JSON.parse(localStorage.getItem(key))}catch{}
    const save=pos=>localStorage.setItem(key,JSON.stringify(pos))
    await read({id,title:info.title,format:info.format,position},()=>{
      if(cycle!==c)return
      clear(c)
      pin=''
      message(info.title,'借閱至 '+until+'。閱讀位置只保存在這個瀏覽器。',button('繼續閱讀',()=>location.reload(),'primary'))
    },{loan:{file,save}})
  }catch(e){await end(c,e.message)}
}
window.addEventListener('hashchange',()=>location.reload())
window.addEventListener('offline',()=>end(cycle,'offline'))
function pause(){
  if(cycle)document.body.classList.add('loanPaused')
}
window.addEventListener('pagehide',pause)
window.addEventListener('pageshow',e=>{if(e.persisted)check(cycle)})
document.addEventListener('visibilitychange',()=>document.hidden?pause():check(cycle))
openLoan()
