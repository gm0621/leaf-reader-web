const release = '0.7.1'
self.addEventListener('message',e=>{
  if(e.data?.type==='version')e.ports[0]?.postMessage(release)
  if(e.data?.type==='activate'&&e.data.version===release)e.waitUntil(self.skipWaiting())
})
const scope = self.registration.scope
const prefix = 'leaf['+scope+']-'
const key = prefix+'1e71cb00886e'
const assets = ["/","/app.js","/classify.js","/collections.js","/common.js","/drive.js","/foliate/epub.js","/foliate/epubcfi.js","/foliate/fixed-layout.js","/foliate/mobi.js","/foliate/overlayer.js","/foliate/paginator.js","/foliate/progress.js","/foliate/search.js","/foliate/text-walker.js","/foliate/tts.js","/foliate/vendor/fflate.js","/foliate/vendor/zip.js","/foliate/view.js","/icon-180.png","/icon-192.png","/icon-512.png","/import.js","/index.html","/manifest.webmanifest","/marks.js","/ocean.webp","/pdf/pdf.min.mjs","/pdf/pdf.worker.min.mjs","/reader.js","/release.js","/samples/echo.mobi","/samples/night.epub","/samples/tide.pdf","/style.css","/train.webp","/transfer.js","/update.js","/web-library.js","/whale.webp"].map(path=>new URL('.'+path,scope).href)
self.addEventListener('install', e=>e.waitUntil(caches.open(key).then(c=>
  c.addAll(assets.map(url=>new Request(url,{cache:'reload',priority:'low'}))))))
self.addEventListener('activate', e=>e.waitUntil((async()=>{
  for (const k of await caches.keys()) if (k.startsWith(prefix) && k!==key) await caches.delete(k)
  await clients.claim()
})()))
self.addEventListener('fetch',e=>{
  const u = new URL(e.request.url)
  if (e.request.method!=='GET' || u.origin!==location.origin || !assets.includes(u.href)) return
  e.respondWith(caches.open(key).then(async c=>(await c.match(e.request))||fetch(e.request)))
})
