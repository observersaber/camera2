import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const dist=resolve('dist')
const content=path=>readFileSync(resolve(dist,path),'utf8')
const uri=(file,mime)=>'data:'+mime+';base64,'+readFileSync(resolve(dist,file)).toString('base64')
const assets={}
for(const file of readdirSync(dist+'/terrain')){
  if(file.endsWith('.png'))assets['./terrain/'+file]=uri('terrain/'+file,'image/png')
}
// A non-executable JSON script avoids encoding megabytes as data URLs
// and sending them through fetch() again on every offline start.
const geo=readdirSync(dist+'/geo').filter(file=>file.endsWith('.geojson')).map(file=>{
  const name=file.slice(0,-8)
  if(!/^[a-z0-9-]+$/.test(name))throw Error('Unexpected geo file '+file)
  const json=content('geo/'+file).replace(/</g,'\\u003c')
  return '<script id="geo-'+name+'" type="application/json">'+json+'</script>\n'
}).join('')
assets['./terrain/attribution.html']=uri('terrain/attribution.html','text/html')
assets['./credits.txt']=uri('credits.txt','text/plain')
assets['./geo/SOURCES.md']=uri('geo/SOURCES.md','text/plain')
const js=readdirSync(dist+'/assets').filter(f=>f.endsWith('.js'))
const geoid=js.find(f=>f.startsWith('egm96-universal.'))
if(!geoid||js.length!==2)throw new Error('Portable export requires the main and EGM96 chunks')
const script=file=>content(file).replace(/<\/script/gi,'<\\/script')
const page=content('index.html')
  .replaceAll('./lens.svg',uri('lens.svg','image/svg+xml'))
  .replace(/<link rel="stylesheet" crossorigin href="\/?(assets\/[^"]+\.css)">/,(_,file)=>{
    const css=content(file).replace(/url\(["']?\/?(assets\/[^)"']+\.woff2)["']?\)/g,(_,font)=>'url('+uri(font,'font/woff2')+')')
    return '<style>'+css+'</style>'
  })
  .replace(/<script type="module" crossorigin src="\/?(assets\/[^"]+\.js)"><\/script>/,(_,file)=>{
    return geo+'<script id="included-assets" type="application/json">'+JSON.stringify(assets)+'</script>\n'+
      '<script id="included-geoid" type="text/plain">'+script('assets/'+geoid)+'</script>\n'+
      '<script type="module">'+script(file)+'</script>'
  })
if(!page.includes('id="included-assets"')||!page.includes('data:font/woff2'))throw new Error('Incomplete standalone page')
writeFileSync('LumaScope.html',page)
console.log('Created LumaScope.html, '+(Buffer.byteLength(page)/1048576).toFixed(1)+' MiB')

