import { $,button,closeDialog,dialog,el,toast } from './common.js'

const current=$('version').querySelector('b').textContent.slice(1)
const register=()=>navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'})
function waitFor(worker,states){
  return new Promise((resolve,reject)=>{
    const done=ok=>{
      clearTimeout(timer)
      worker.removeEventListener('statechange',check)
      if(ok)resolve()
      else reject(Error('新版尚未準備好，請稍後重試'))
    }
    const check=()=>{
      if(states.includes(worker.state))done(true)
      else if(worker.state==='redundant')done(false)
    }
    const timer=setTimeout(()=>done(false),45000)
    worker.addEventListener('statechange',check)
    check()
  })
}
function releaseOf(worker){
  return new Promise((resolve,reject)=>{
    const {port1,port2}=new MessageChannel()
    const timer=setTimeout(()=>{port1.close();reject(Error('請稍後再試'))},5000)
    port1.onmessage=e=>{clearTimeout(timer);port1.close();resolve(e.data)}
    worker.postMessage({type:'version'},[port2])
  })
}
async function apply(version){
  if('serviceWorker' in navigator){
    const reg=await register()
    await reg.update()
    const worker=reg.installing||reg.waiting||reg.active
    if(!worker)throw Error('尚未取得新版')
    await waitFor(worker,['installed','activating','activated'])
    if(await releaseOf(worker)!==version)throw Error('版本尚在發佈')
    if(worker.state==='installed')worker.postMessage({type:'activate',version})
    await waitFor(worker,['activated'])
  }
  location.reload()
}
export function setupUpdates(blocked){
  if('serviceWorker' in navigator)register().catch(()=>toast('這個瀏覽器無法安裝書房'))
  const trigger=$('version')
  trigger.onclick=async()=>{
    if(blocked()||$('dialog').open)return toast('請等目前的操作完成，再檢查更新')
    const status=el('p','正在檢查吉米書房 v'+current+'…')
    status.setAttribute('role','status')
    const actions=el('div',null,'actions')
    dialog('檢查更新',status,actions)
    trigger.disabled=true
    try{
      // This URL bypasses the offline shell. No Drive requests or book data.
      const res=await fetch('./sw.js?check='+Date.now(),{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000)})
      const latest=res.ok&&(await res.text()).match(/^const release = '(\d+\.\d+\.\d+)'/m)?.[1]
      if(!latest)throw Error()
      if(latest===current){
        status.textContent='吉米書房 v'+current+' 已是最新版本。'
        actions.append(button('完成',closeDialog,'primary'))
        return
      }
      if(latest.localeCompare(current,'en',{numeric:true})<0)throw Error()
      status.textContent='發現新版 v'+latest+'，目前為 v'+current+'。更新會重新載入這一頁，可能需要重新連結 Google Drive。'
      const update=button('立即更新',async()=>{
        if(blocked()){status.textContent='請等目前的操作完成，再試一次。';return}
        const d=$('dialog')
        const prevent=e=>e.preventDefault()
        d.addEventListener('cancel',prevent)
        d.querySelector('header button').disabled=true
        actions.replaceChildren()
        status.textContent='正在安裝 v'+latest+'…'
        try{await apply(latest)}
        catch{
          status.textContent='新版尚未準備好，請稍後再試。'
          actions.append(button('關閉',closeDialog))
        }finally{
          d.removeEventListener('cancel',prevent)
          d.querySelector('header button').disabled=false
        }
      },'primary')
      actions.append(update,button('稍後再說',closeDialog))
    }catch{
      status.textContent='目前無法檢查更新，請確認網路連線後再試。'
      actions.append(button('知道了',closeDialog))
    }finally{trigger.disabled=false}
  }
}
