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
export function inlineLinks(){
  for(const el of document.querySelectorAll<HTMLAnchorElement>('a[href^="./"]')){
    const href=source(el.getAttribute('href')!)
    if(!href.startsWith('data:'))continue
    const bytes=atob(href.slice(href.indexOf(',')+1))
    const type=href.slice(5,href.indexOf(';'))+';charset=utf-8'
    el.href=URL.createObjectURL(new Blob([Uint8Array.from(bytes,c=>c.charCodeAt(0))],{type}))
  }
}
