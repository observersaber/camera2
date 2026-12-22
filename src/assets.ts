// Optional data URLs supplied by the single-file export. The normal build uses HTTP.
let bundled:Record<string,string>|undefined
export function source(url:string){
  if(!bundled){
    const data=globalThis.document?.getElementById?.('included-assets')
    bundled=JSON.parse(data?.textContent||'{}') as Record<string,string>
    data?.remove()
  }
  return bundled[url]||url
}
export function embeddedBytes(uri:string){
  const payload=uri.slice(uri.indexOf(',')+1)
  const bytes=Uint8Array as typeof Uint8Array & {fromBase64?:(data:string)=>Uint8Array<ArrayBuffer>}
  if(bytes.fromBase64)return bytes.fromBase64(payload)
  const raw=atob(payload),array=new Uint8Array(raw.length)
  for(let i=0;i<array.length;i++)array[i]=raw.charCodeAt(i)
  return array
}
export function inlineLinks(){
  for(const el of document.querySelectorAll<HTMLAnchorElement>('a[href^="./"]')){
    const href=source(el.getAttribute('href')!)
    if(!href.startsWith('data:'))continue
    const type=href.slice(5,href.indexOf(';'))+';charset=utf-8'
    el.href=URL.createObjectURL(new Blob([embeddedBytes(href)],{type}))
  }
}
