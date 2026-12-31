// The shelf and every custom list have independent, per-book membership rows.
// A generation prevents old memberships from following a deleted, reimported file.
const invalid=message=>{throw Object.assign(Error(message),{status:400})}
const nameKey=name=>name.normalize('NFKC').toLowerCase()
const uuid=/^[a-f0-9-]{36}$/
export function collections(entries,generation){
  const lists=new Map([['shelf',{id:'shelf',name:'我的書架',books:[]}]])
  const members=[]
  for(const [key,value] of entries){
    if(!value)continue
    const [type,id,book]=key.split('/')
    if(type==='list'&&uuid.test(id)&&typeof value==='string')lists.set(id,{id,name:value,books:[]})
    if(type==='member'&&value===generation(book))members.push([id,book])
  }
  for(const [id,book] of members)lists.get(id)?.books.push(book)
  return [...lists.values()]
}

export function editCollections(lists,item,generation){
  const {op,id,book}=item||{}
  const list=lists.find(l=>l.id===id)
  const changes=[]
  function include(key,value,book){
    const gen=typeof book==='string'&&/^[a-f0-9]{64}$/.test(book)&&generation(book)
    if(!gen)invalid('書籍已移除，請更新書架')
    if(typeof value!=='boolean')invalid('請確認書籍清單')
    changes.push(['member/'+key+'/'+book,value?gen:null])
  }
  function saveName(){
    const name=typeof item.name==='string'?item.name.trim():''
    if(!name||name.length>40)invalid('清單名稱請輸入 1 到 40 個字')
    if(op==='rename'&&(!list||id==='shelf'))invalid('找不到可修改的清單')
    if(nameKey(name)==='全部書庫'||lists.some(l=>(op!=='rename'||l.id!==id)&&nameKey(l.name)===nameKey(name)))
      invalid('這個名稱已經用過了，請換個名稱')
    const key=op==='rename'?id:crypto.randomUUID()
    changes.push(['list/'+key,name])
    return key
  }
  if(op==='batch'){
    const {books}=item
    if(!Array.isArray(books)||!books.length||books.length>10000)invalid('請選擇 1 至 10000 本書')
    if(!list&&id!==undefined)invalid('找不到清單，請更新書架')
    const key=list?list.id:saveName()
    const existing=new Set(list?.books)
    for(const b of new Set(books))if(!existing.has(b))include(key,true,b)
  }else if(op==='set'){
    if(!list)invalid('找不到清單，請更新書架')
    include(id,item.included,book)
  }else if(op==='create'||op==='rename'){
    const key=saveName()
    if(op==='create'&&book!==undefined)include(key,true,book)
  }else if(op==='delete'&&list&&id!=='shelf'){
    changes.push(['list/'+id,null])
    for(const b of list.books)changes.push(['member/'+id+'/'+b,null])
  }else invalid('無法變更書籍清單')
  return changes
}
