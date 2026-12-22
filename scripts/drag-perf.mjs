// Compare actual drag paths without forcing a GPU readback on every frame.
import {chromium} from '@playwright/test'
import {pathToFileURL} from 'node:url'
import {basename} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
const files=process.argv.slice(2).filter(p=>!p.startsWith('--'))
if(process.argv.includes('--snap'))await mkdir('.local',{recursive:true})
const frames=Number(process.env.PERF_FRAMES||120)
const width=Number(process.env.PERF_WIDTH||1366),height=Number(process.env.PERF_HEIGHT||Math.round(width*768/1366))
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome',args:['--enable-unsafe-swiftshader']})
const results=[]
try{
  for(const file of files.length?files:['LumaScope.html']){
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:Number(process.env.PERF_DPR||1),offline:true,timezoneId:'Asia/Taipei'})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,400))})
    await page.addInitScript(()=>{
      // Fix the simulation start without replacing the browser's frame scheduler.
      Date.now=()=>Date.parse('2026-05-21T10:10:00Z')
      const gl=WebGL2RenderingContext.prototype
      window.perf={tri:0,cpu:0}
      // Keep only the final pose active for the compositor screenshot.
      const timeout=window.setTimeout.bind(window)
      window.setTimeout=(fn,ms,...args)=>{
        if(window.capturePose&&ms===165){window.finishPose=fn;return 0}
        return timeout(fn,ms,...args)
      }
      const draw=gl.drawElements
      gl.drawElements=function(mode,count,...args){
        if(mode===this.TRIANGLES)perf.tri+=count/3
        return draw.call(this,mode,count,...args)
      }
      const raf=window.requestAnimationFrame.bind(window)
      window.requestAnimationFrame=fn=>raf(t=>{
        const start=performance.now()
        try{fn(t)}finally{perf.cpu+=performance.now()-start}
      })
    })
    await page.goto(pathToFileURL(file).href,{waitUntil:'domcontentloaded'})
    await page.locator('#loading').waitFor({state:'hidden'})
    await page.waitForTimeout(500)
    const name=basename(file)
    const meta=await page.evaluate(()=>{
      const c=document.querySelector('#scene'),gl=c.getContext('webgl2')
      const debug=gl.getExtension('WEBGL_debug_renderer_info')
      return {size:[c.width,c.height],device:debug&&gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)}
    })
    console.log(name,meta)
    for(const mm of (process.env.PERF_LENSES||'50,200').split(',').map(Number)){
      await page.locator('#reset').click()
      await page.locator('#mm').fill(String(mm))
      await page.locator('#mm').press('Tab')
      await page.locator('#viewport').scrollIntoViewIfNeeded()
      await page.waitForTimeout(350)
      const vp=await page.locator('#viewport').boundingBox()
      await page.mouse.move(vp.x+vp.width/2,vp.y+vp.height/2);await page.mouse.down()
      const stats=await page.evaluate(async({frames,vp})=>{
        const el=id=>document.getElementById(id)
        const viewport=el('viewport'),c=el('scene')
        const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve))
        const intervals=[]
        let t0=0,last=0,refreshes=0,tri=0,cpu=0,newDraws=0,warmMax=0
        for(let i=-20;i<=frames;i++){
          const t=await tick()
          if(i<=0&&i>-20)warmMax=Math.max(warmMax,t-last)
          if(i===0)t0=t
          if(i>0){
            intervals.push(t-last)
            tri+=perf.tri
            if(perf.tri>1000)refreshes++
            if(perf.tri>0)newDraws++
            cpu+=perf.cpu
          }
          last=t;perf.tri=perf.cpu=0
          if(i===frames)break
          // Two continuous sweeps at fixed pixel displacements and a smaller vertical tilt.
          const x=200*Math.sin(Math.PI*2*i/160),y=54*Math.sin(Math.PI*2*i/91)
          window.capturePose=i===frames-1
          viewport.dispatchEvent(new PointerEvent('pointermove',{pointerId:1,clientX:vp.x+vp.width/2+x,clientY:vp.y+vp.height/2+y,buttons:1}))
        }
        if(el('az').value==='296'&&el('pitch').value==='4.2')throw Error('Drag did not change the camera')
        const sorted=intervals.sort((a,b)=>a-b)
        const angle=[el('az').value,el('pitch').value]
        const result={hz:+(1000*frames/(last-t0)).toFixed(1),p95:+sorted[Math.ceil(frames*.95)-1].toFixed(1),slow:sorted.filter(x=>x>40).length,warmMax:Math.round(warmMax),
          cpuMs:+(cpu/frames).toFixed(2),tris:Math.round(tri/frames),refreshes,newDraws,angle,bufferSize:[c.width,c.height]}
        window.capturePose=false
        return result
      },{frames,vp})
      const hide=await page.addStyleTag({content:'#viewport > :not(#scene){visibility:hidden!important}'})
      const capture=()=>page.screenshot({clip:vp,scale:'css'})
      const moving=await capture()
      await page.mouse.up()
      await page.evaluate(()=>{window.finishPose?.();window.finishPose=null})
      await page.waitForTimeout(400)
      const still=await capture()
      await hide.evaluate(s=>s.remove())
      const quality=await page.evaluate(async urls=>{
        const c=document.querySelector('#scene')
        const images=await Promise.all(urls.map(async src=>{
          const img=new Image()
          img.src=src;await img.decode()
          return img
        }))
        const tmp=document.createElement('canvas')
        tmp.width=images[0].width;tmp.height=images[0].height
        const ctx=tmp.getContext('2d',{willReadFrequently:true})
        const pixels=source=>{
          ctx.drawImage(source,0,0)
          return ctx.getImageData(0,0,tmp.width,tmp.height).data
        }
        const [a,b]=images.map(pixels)
        let sum=0,black=0
        for(let i=0;i<a.length;i+=4){
          for(let j=i;j<i+3;j++)sum+=Math.abs(a[j]-b[j])
          if(a[i]+a[i+1]+a[i+2]===0&&b[i]+b[i+1]+b[i+2]>60)black++
        }
        return {settled:[c.width,c.height],meanDelta:+(4*sum/(3*a.length)).toFixed(3),black}
      },[moving,still].map(data=>'data:image/png;base64,'+data.toString('base64')))
      if(quality.settled.join()!==meta.size.join())throw Error('Resolution not restored')
      if(process.argv.includes('--snap')){
        for(const [which,data] of Object.entries({moving,still}))
          await writeFile('.local/'+name+'-'+mm+'-'+which+'.png',data)
      }
      console.log(mm,JSON.stringify({...stats,...quality}))
      results.push({name,mm,frames,...meta,...stats,...quality})
    }
    if(errors.length)throw Error(errors.join('\n'))
    await page.close()
  }
}finally{await browser.close()}
if(process.env.PERF_OUTPUT)await writeFile(process.env.PERF_OUTPUT,JSON.stringify(results,null,2))
