export const register=()=>navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'})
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
export async function apply(version){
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
}

export async function latestRelease(){
  // This URL bypasses the offline shell. No Drive requests or book data.
  const res=await fetch('./sw.js?check='+Date.now(),{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000)})
  const latest=res.ok&&(await res.text()).match(/^const release = '(\d+\.\d+\.\d+)'/m)?.[1]
  if(!latest)throw Error()
  return latest
}

// Standalone entry point for installed copies that predate the version button.
const upgrade=document.getElementById('upgrade')
if(upgrade)upgrade.onclick=async()=>{
  const note=document.getElementById('updateStatus')
  upgrade.disabled=true
  note.textContent='正在檢查更新…'
  try{
    const version=await latestRelease()
    note.textContent='正在準備吉米書房 v'+version+'…'
    await apply(version)
    location.replace('./')
  }catch{
    note.textContent='暫時無法更新，請確認網路連線後再試。'
    upgrade.disabled=false
  }
}
