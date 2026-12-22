import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const dist=resolve('dist')
const content=path=>readFileSync(resolve(dist,path),'utf8')
const uri=(file,mime)=>'data:'+mime+';base64,'+readFileSync(resolve(dist,file)).toString('base64')
const assets={}
for(const file of readdirSync(dist+'/terrain')){
  if(file.endsWith('.png'))assets['./terrain/'+file]=uri('terrain/'+file,'image/png')
}
for(const file of readdirSync(dist+'/geo')){
  if(file.endsWith('.geojson'))assets['./geo/'+file]=uri('geo/'+file,'application/geo+json')
}
assets['./terrain/attribution.html']=uri('terrain/attribution.html','text/html')
assets['./credits.txt']=uri('credits.txt','text/plain')
assets['./geo/SOURCES.md']=uri('geo/SOURCES.md','text/plain')
const js=readdirSync(dist+'/assets').filter(f=>f.endsWith('.js'))
if(js.length!==1)throw new Error('Portable export requires one JavaScript entry')
const page=content('index.html')
  .replaceAll('./lens.svg',uri('lens.svg','image/svg+xml'))
  .replace(/<link rel="stylesheet" crossorigin href="\/?(assets\/[^"]+\.css)">/,(_,file)=>{
    const css=content(file).replace(/url\(["']?\/?(assets\/[^)"']+\.woff2)["']?\)/g,(_,font)=>'url('+uri(font,'font/woff2')+')')
    return '<style>'+css+'</style>'
  })
  .replace(/<script type="module" crossorigin src="\/?assets\/[^"]+\.js"><\/script>/,()=>{
    const source=content('assets/'+js[0]).replace(/<\/script/gi,'<\\/script')
    return '<script id="included-assets" type="application/json">'+JSON.stringify(assets)+'</script>\n<script type="module">'+source+'</script>'
  })
if(!page.includes('id="included-assets"')||!page.includes('data:font/woff2'))throw new Error('Incomplete standalone page')
writeFileSync('LumaScope.html',page)
console.log('Created LumaScope.html, '+(Buffer.byteLength(page)/1048576).toFixed(1)+' MiB')

