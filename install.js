import { $,button,el,dialog,closeDialog,toast } from './common.js'

const mode=matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui), (display-mode: window-controls-overlay)')
const apple=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)
const android=/Android/i.test(navigator.userAgent)
const buttons=[]
let promptEvent,installed=false,asking=false

function symbol(id){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const use=document.createElementNS(svg.namespaceURI,'use')
  use.setAttribute('href','#'+id)
  svg.append(use)
  svg.setAttribute('aria-hidden','true')
  return svg
}
function guidance(){
  const steps=apple?[
    ['shareIcon','在 Safari 開啟吉米書房，點「分享」。若只看到選單，先展開選單。'],
    ['addHome','向下滑，點「加入主畫面」。'],
    ['check','若有「打開為網頁 App」請開啟，再按「加入」。']
  ]:android?[
    ['dotsIcon','使用 Chrome 開啟書房，點網址列旁的「更多」。'],
    ['installIcon','選「安裝並建立捷徑」或「加到主畫面」，再選「安裝」。'],
    ['check','依畫面確認，完成後從主畫面開啟吉米書房。']
  ]:[
    ['installIcon','在 Chrome 或 Edge 開啟這一頁，尋找網址列或選單中的安裝選項。'],
    ['check','按「安裝」並確認。在 Mac 的 Safari 可從「檔案」選擇「加入 Dock」。']
  ]
  const list=el('ol',null,'installSteps')
  for(const [id,line] of steps){
    const li=el('li')
    li.append(symbol(id),el('span',line))
    list.append(li)
  }
  const copy=button('複製書房網址',async()=>{
    try{await navigator.clipboard.writeText(new URL('.',location.href).href);copy.textContent='已複製網址'}
    catch{copy.replaceWith(el('p',new URL('.',location.href).href))}
  },'softAction')
  dialog(apple||android?'加入手機主畫面':'安裝吉米書房',list,
    el('p','若在通訊軟體內，請先用系統瀏覽器開啟。安裝後用同一個 Google 帳號連結書庫，離線書檔需要在新 App 內下載。'),copy,button('知道了',closeDialog,'primary'))
}
function paint(){
  const hide=installed||mode.matches||navigator.standalone===true
  for(const b of buttons){
    b.hidden=hide
    b.disabled=asking
    b.title=promptEvent?'開啟系統安裝提示':'查看安裝步驟'
  }
}
async function install(){
  if(asking)return
  const event=promptEvent
  if(!event)return guidance()
  asking=true
  promptEvent=null
  paint()
  try{
    const result=await event.prompt()
    const choice=result||await event.userChoice
    if(choice?.outcome==='accepted'){
      installed=true
      toast('已確認安裝，請依系統提示完成')
    }
  }catch{if(!installed)guidance()}
  finally{asking=false;paint()}
}
window.addEventListener('beforeinstallprompt',e=>{
  if(typeof e.prompt!=='function')return
  e.preventDefault()
  promptEvent=e
  installed=false
  paint()
})
window.addEventListener('appinstalled',()=>{
  installed=true
  promptEvent=null
  if(document.querySelector('#dialog[open] .installSteps'))closeDialog()
  paint()
})
mode.addEventListener?.('change',paint)
window.addEventListener('pageshow',paint)
for(const target of [document.querySelector('#login .choices')||$('loginForm'),$('installSlot')]){
  if(!target)continue
  const b=button('安裝吉米書房',install,'installApp')
  b.type='button'
  b.prepend(symbol('installIcon'))
  target.append(b)
  buttons.push(b)
}
paint()
