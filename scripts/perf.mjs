// Exercise the actual UI offline, at a fixed time, using the same bundled Taipei data.
import {chromium} from '@playwright/test'
import {pathToFileURL} from 'node:url'
import {basename} from 'node:path'
import {writeFile} from 'node:fs/promises'
const files=process.argv.slice(2).filter(a=>!a.startsWith('--'))
const frames=Number(process.env.PERF_FRAMES||24)
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome',args:['--enable-unsafe-swiftshader']})
const results=[]
try{
for(const file of files.length?files:['LumaScope.html']){
  const page=await browser.newPage({viewport:{width:1366,height:768},deviceScaleFactor:1,offline:true,timezoneId:'Asia/Taipei'})
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.clock.setFixedTime(new Date('2026-05-21T10:10:00Z'))
  await page.addInitScript(()=>{
    const gl=WebGL2RenderingContext.prototype
    window.work={triangles:0,draws:0,cpu:0}
    const frame=window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame=fn=>frame(t=>{
      const start=performance.now()
      try{fn(t)}finally{work.cpu+=performance.now()-start}
    })
    const draw=gl.drawElements
    gl.drawElements=function(mode,n,...args){
      if(mode===this.TRIANGLES){work.triangles+=n/3;work.draws++}
      return draw.call(this,mode,n,...args)
    }
  })
  await page.goto(pathToFileURL(file).href,{waitUntil:'domcontentloaded'})
  await page.locator('#loading').waitFor({state:'hidden'})
  const name=basename(file)
  const info=await page.evaluate(()=>{
    const gl=document.querySelector('#scene').getContext('webgl2')
    const debug=gl.getExtension('WEBGL_debug_renderer_info')
    window.finishFrame=()=>gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4))
    finishFrame()
    return {device:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):'unknown',readyMs:Math.round(performance.now())}
  })
  console.log(name,info)
  await page.waitForTimeout(400)
  if(process.argv.includes('--snap'))await page.locator('#scene').screenshot({path:'.local/'+name+'.png'})
  const save=async()=>{
    await page.locator('#save').click()
    await page.locator('#namingForm .primary').click()
  }
  await save()
  await page.locator('#az').fill('297')
  await page.locator('#az').press('Tab')
  await page.locator('#plusSecond').click()
  await save()
  await page.locator('#reset').click()
  await page.locator('#minusSecond').click()
  await page.waitForTimeout(300)
  const scenarios={}
  for(const op of ['scrub','pan','grid','bookmark']){
    if(op==='pan'){await page.mouse.move(520,360);await page.mouse.down()}
    // Measure CPU update within one RAF, and frame readiness separately. Reading one
    // pixel forces queued GPU commands to complete, so this is not a monitor FPS test.
    const stats=await page.evaluate(async({op,frames})=>{
      const el=id=>document.getElementById(id)
      const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve))
      const samples=[]
      const n=op==='bookmark'?5:frames
      for(let i=0;i<n+3;i++){
        if(op==='bookmark')el('saved').click()
        const row=op==='bookmark'?document.querySelectorAll('.saved-item button:first-child')[i%2]:null
        await tick()
        work.triangles=work.draws=work.cpu=0
        const start=performance.now()
        if(op==='pan'){
          el('viewport').dispatchEvent(new PointerEvent('pointermove',{pointerId:1,clientX:520+i*2,clientY:360,buttons:1}))
        }else if(op==='scrub'){
          el('scrub').value=65400+i
          el('scrub').dispatchEvent(new Event('input',{bubbles:true}))
        }else if(op==='bookmark')row.click()
        else el('grid').click()
        const dispatch=performance.now()-start
        await tick()
        while(!el('loading').hidden)await tick()
        const ready=performance.now()
        finishFrame()
        if(op==='bookmark'&&el('az').value!==String(i%2?296:297))throw Error('Wrong camera on restore')
        if(i>=3)samples.push({cpuAndWait:ready-start,total:performance.now()-start,...work,cpu:work.cpu+dispatch})
      }
      const median=key=>samples.map(s=>s[key]).sort((a,b)=>a-b)[Math.floor(n/2)]
      // Bookmark loads can also run asynchronous work outside animation callbacks.
      return {readyMs:+median('total').toFixed(2),submitMs:+median('cpuAndWait').toFixed(2),meanCallbackMs:op==='bookmark'?undefined:+(samples.reduce((sum,x)=>sum+x.cpu,0)/n).toFixed(2),
        triangles:median('triangles'),draws:median('draws'),az:el('az').value,time:el('timeText').textContent}
    },{op,frames})
    if(op==='pan'){
      await page.mouse.up()
      if(stats.az==='296')throw Error('Pan input was not applied')
    }
    scenarios[op]=stats
    console.log(op,JSON.stringify(stats))
    await page.waitForTimeout(350)
  }
  scenarios.play=await page.evaluate(async()=>{
    const clock=document.getElementById('timeText'),button=document.getElementById('play')
    const samples=[]
    const watch=new MutationObserver(()=>samples.push({t:performance.now(),text:clock.textContent}))
    watch.observe(clock,{childList:true,subtree:true,characterData:true})
    const start=performance.now()
    button.click()
    await new Promise(r=>setTimeout(r,3500))
    button.click()
    const seconds=(performance.now()-start)/1000
    watch.disconnect()
    return {updatesPerSecond:+(samples.length/seconds).toFixed(2),seconds:+seconds.toFixed(2),time:clock.textContent}
  })
  console.log('play',scenarios.play)
  if(errors.length)throw Error(errors.join('\n'))
  results.push({name,frames,...info,scenarios})
  await page.close()
}
}finally{await browser.close()}
if(process.env.PERF_OUTPUT)await writeFile(process.env.PERF_OUTPUT,JSON.stringify(results,null,2))
