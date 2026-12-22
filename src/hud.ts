import {DateTime} from 'luxon'
import {landmarks,type Landmark} from './landmarks'
import {towers} from './towers'
import {cssCanvas} from './map'
import {framing, project, clamp, sight, wrap, DEG, R, local, type Shot} from './model'
import {elevation} from './elevation'
import {getSun} from './astro'
import type {Day} from './day'
import type {SkyObject} from './astro'
type C=CanvasRenderingContext2D
const amber='#ffb542'
function path(c:C, x:number,y:number,b:number,d:number){
  c.beginPath();c.moveTo(x,y);c.lineTo(b,d);c.stroke()
}
function circle(c:C,x:number,y:number,r:number){c.beginPath();c.arc(x,y,r,0,2*Math.PI);c.fill()}
function rect(c:C,x:number,y:number,w:number,h:number,r:number){c.beginPath();c.roundRect(x,y,w,h,r);c.fill()}
function compass(c:C,s:Shot,w:number){
  const small=w<630
  const width=Math.min(550,small?w-211:w-312)
  const mid=w/2,steps=width/Math.max(27,Math.min(62,width/7))
  const y=small?11:16
  c.save();c.shadowColor='#0006';c.shadowBlur=3;c.textAlign='center'
  c.font="550 11px 'Inter Variable',sans-serif"
  for(let i=Math.floor(s.az-45);i<s.az+45;i++){
    const x=mid+(i-s.az)*steps
    const span=width/2,dist=Math.abs(x-mid)
    if(dist>span||dist<29)continue
    c.globalAlpha=clamp((span-dist)/34,0,1)
    const a=wrap(i)
    c.strokeStyle=a%5?'#ffffff80':'#ffffffdb'
    path(c,Math.round(x)+.5,y,Math.round(x)+.5,y+(a%5?5:10))
    c.fillStyle='white'
    const cardinal=['N','NE','E','SE','S','SW','W','NW'][a/45]
    if(cardinal || a%10===0&&Math.abs(a-Math.round(a/45)*45)>5)c.fillText(cardinal||a+'°',x,y+25)
  }
  c.globalAlpha=1;c.shadowBlur=0
  c.fillStyle='#161b24bf'
  rect(c,mid-25,y-3,50,23,5)
  c.fillStyle=amber;c.font="650 13px 'Inter Variable',sans-serif"
  c.fillText(Math.round(s.az)%360+'°',mid,y+13)
  c.beginPath();c.moveTo(mid-4,y+23);c.lineTo(mid+4,y+23);c.lineTo(mid,y+29);c.fill()
  c.restore()
}
// Headings and occlusion depend on the site and terrain, not camera rotation.
// Refresh even at a fixed manual eye altitude when a better DEM arrives.
const known=[...towers,...landmarks]
const empty:Landmark[]=[]
type Target=Landmark&ReturnType<typeof sight>
let site:{lat:number;lon:number;eye:number;nearby:Landmark[];points:Target[]}|undefined
let ridges=new WeakMap<SkyObject,boolean>()
export function invalidateHudTerrain(){
  site=undefined
  ridges=new WeakMap()
}
export function targets(s:Shot,eye:number,nearby:Landmark[]=empty){
  if(!nearby.length)nearby=empty
  if(site&&site.lat===s.lat&&site.lon===s.lon&&site.eye===eye&&site.nearby===nearby)return site.points
  const extra=nearby.filter(l=>!known.some(o=>o.name===l.name||Math.hypot(o.lon-l.lon,o.lat-l.lat)<.0009))
    .map(l=>({...l,elevation:l.elevation||elevation(l.lon,l.lat)}))
  const points=[...known,...extra].map(l=>({...l,...sight(s.lat,s.lon,eye,l.lat,l.lon,l.elevation+l.height)}))
    .filter(l=>l.d<100000&&l.d>50)
  site={lat:s.lat,lon:s.lon,eye,nearby,points}
  return points
}
function behindRidge(s:Shot,eye:number,obj:SkyObject) {
  if(!s.land)return false
  const cached=ridges.get(obj)
  if(cached!==undefined)return cached
  const p=local(s.lat,s.lon), east=Math.sin(obj.az*DEG), south=-Math.cos(obj.az*DEG)
  const slope=Math.tan(obj.alt*DEG)
  let hit=false
  for(let d=15;d<96000;d+=Math.max(15,d*.015)){
    const terrain=Math.max(0,elevation(p.lon(d*east),p.lat(d*south)))
    if(terrain-d*d/(2*R)>eye+d*slope){hit=true;break}
  }
  ridges.set(obj,hit)
  return hit
}

// Day and SkyObject are replaced when the location, time or atmospheric
// conditions change. Keep the exact event samples and only reproject on pan.
let track:{day:Day;events:Day['path'];sun:SkyObject;points:Day['path']}|undefined
function solarPath(s:Shot,eye:number,day:Day,sun:SkyObject){
  if(track?.day===day&&track.sun===sun)return track.points
  const events=track?.day===day?track.events:[]
  if(track?.day!==day){
    for(const at of [day.rise,day.set]){
      if(at!==null)events.push({at,...getSun(new Date(at),s.lat,s.lon,eye,s.refract)})
    }
  }
  const points=[...day.path,{at:s.at,az:sun.az,alt:sun.alt},...events].sort((a,b)=>a.at-b.at)
  track={day,events,sun,points}
  return points
}
export function overlay(canvas:HTMLCanvasElement,s:Shot,eye:number,sky:SkyObject[],day:Day,nearby:Landmark[],blockedByBuilding:(b:SkyObject)=>boolean){
  const w=canvas.clientWidth,h=canvas.clientHeight,c=cssCanvas(canvas)
  const frame=framing(w,h),{width:fw,height:fh,x:left,y:top}=frame
  const right=w-left,bottom=h-top,px=fw*s.mm/36
  const screen=(b:{az:number;alt:number})=>project(s,w,h,px,b.az,b.alt)
  const sunPos=screen(sky[0])
  const horizon=-Math.acos(R/(R+Math.max(0,eye)))/DEG
  const sunRadius=Math.max(12,px*sky[0].diameter*Math.PI/360/Math.max(.1,sunPos.depth)+5)
  const small=w<630
  c.save()
  c.fillStyle='#070d192c'
  c.beginPath();c.rect(0,0,w,h);c.rect(left,top,fw,fh);c.fill('evenodd')
  c.strokeStyle='#ffffff44';c.lineWidth=.8;c.strokeRect(left,top,fw,fh)
  if(s.grid){
    c.strokeStyle='#fff6';c.lineWidth=.65
    for(let i=1;i<3;i++){
      path(c,left+fw*i/3,top,left+fw*i/3,bottom);path(c,left,top+fh*i/3,right,top+fh*i/3)
    }
    c.shadowColor='#0008';c.shadowBlur=2;c.strokeStyle='#ffffffe6';c.lineWidth=1.2
    for(const j of [-1,1]){
      path(c,w/2+j*3,h/2,w/2+j*10,h/2)
      path(c,w/2,h/2+j*3,w/2,h/2+j*10)
    }
  }
  c.lineWidth=1.8;c.strokeStyle='#ffffffed';c.shadowColor='#0004';c.shadowBlur=3
  for(const x of [-1,1])for(const y of [-1,1]){
    const a=(w+fw*x)/2,b=(h+fh*y)/2,k=small?11:19
    c.beginPath();c.moveTo(a-x*k,b);c.lineTo(a,b);c.lineTo(a,b-y*k);c.stroke()
  }
  c.restore()
  if(s.paths){
    c.save();c.beginPath();c.rect(left,top,fw,fh);c.clip()
    if(s.objects&&sunPos.depth>0&&sky[0].alt>horizon-.4){
      c.beginPath();c.rect(0,0,w,h)
      c.moveTo(sunPos.x+sunRadius+2,sunPos.y)
      c.arc(sunPos.x,sunPos.y,sunRadius+2,0,Math.PI*2)
      c.clip('evenodd')
    }
    c.shadowColor='#ab521d99';c.shadowBlur=2
    c.lineWidth=1.55;c.setLineDash([6,5]);c.strokeStyle='#ffd47a'
    // At long focal lengths, a path near 90° from the camera can produce
    // hundreds of thousands of offscreen dashes. Keep the phase of each
    // visible run and leave a generous margin for shadows and line joins.
    let prev=false,started=false,lastX=0,lastY=0,length=0
    const side=(x:number,y:number)=>(x<left-16?1:x>right+16?2:0)|(y<top-16?4:y>bottom+16?8:0)
    let lastSide=0
    const dots=[]
    for(const sample of solarPath(s,eye,day,sky[0])){
      if(sample.alt<horizon-.4){prev=false;continue}
      const {x,y,depth}=screen(sample)
      if(depth<.05){prev=false;continue}
      const outside=side(x,y)
      if(prev){
        if(!(lastSide&outside)){
          if(!started){
            c.lineDashOffset=length%11
            c.beginPath();c.moveTo(lastX,lastY)
            started=true
          }
          c.lineTo(x,y)
        }else if(started){
          c.stroke();started=false
        }
        length+=Math.hypot(x-lastX,y-lastY)
      }else{
        if(started){c.stroke();started=false}
        length=0
      }
      lastX=x;lastY=y;lastSide=outside
      prev=true
      if(!outside&&(sample.at-day.start)%1800000===0)dots.push({x,y})
    }
    if(started)c.stroke()
    c.setLineDash([])
    for(const {x,y} of dots){c.fillStyle='#ffe3a0';circle(c,x,y,3)}
    c.restore()
  }
  c.save()
  const blockers:number[][]=[]
  function label(x:number,y:number,name:string,detail:string,special=false,offset=0,radius=0){
    const size=small?10:12,pad=small?6:10
    const font="px 'Inter Variable','Microsoft JhengHei',sans-serif"
    c.font='600 '+size+font
    const n=c.measureText(name).width
    c.font='480 '+(size-1)+font
    const detailWidth=detail?c.measureText(detail).width+7:0
    const width=n+detailWidth+pad*2,height=small?21:27
    let xx=clamp(x+offset-width/2,6,w-width-6)
    let yy=y-height-(radius?radius+19:23)
    if(yy<(small?43:58))yy=y+(radius?radius+10:21)
    if(yy+height>h-32||blockers.some(([a,b,u,v])=>xx<a+u+8&&xx+width>a-8&&yy<b+v+7&&yy+height>b-7))return
    blockers.push([xx,yy,width,height])
    const edge=yy<y?yy+height:yy, mid=xx+width/2
    c.strokeStyle=special?'#ffefa9':'#ffffffcc';c.lineWidth=1
    const anchor=y+radius*Math.sign(edge-y)
    c.beginPath();c.moveTo(x,anchor);c.lineTo(x,(edge+anchor)/2);c.lineTo(mid,edge);c.stroke()
    if(!radius){c.fillStyle='#fff';circle(c,x,y,2.3)}
    c.fillStyle=special?'#342416ca':'#101722c9'
    rect(c,xx,yy,width,height,6)
    c.fillStyle=special?'#ffd370':'#f4f6f9'
    c.font='600 '+size+font;c.textBaseline='middle'
    c.fillText(name,xx+pad,yy+height/2+.5)
    if(detail){
      c.fillStyle=special?'#ffe3ac':'#d0d6dd';c.font='480 '+(size-1)+font
      c.fillText(detail,xx+pad+n+7,yy+height/2+.5)
    }
  }
  if(s.objects)for(const obj of sky){
    const point=obj.kind==='planet'||obj.kind==='star'
    if(obj.alt<horizon-.4||point&&(obj.alt<0||sky[0].alt> -5-obj.magnitude))continue
    const {x,y,depth}=screen(obj)
    if(depth<0||x<3||y<0||x>w-3||y>h-10)continue
    const sun=obj.kind==='sun'
    if(sun){
      c.strokeStyle='#fff6cd';c.lineWidth=1.2;c.beginPath();c.arc(x,y,sunRadius,0,2*Math.PI);c.stroke()
    }
    const blocked=point?'':blockedByBuilding(obj)?' · 建築遮擋':behindRidge(s,eye,obj)?' · 地形遮擋':''
    const radius=sun?sunRadius:point?0:px*obj.diameter*DEG*.5/depth+3
    label(x,y,obj.name,!point?obj.alt.toFixed(1)+'°'+blocked:'',sun,sun?(small?36:54):0,radius)
  }
  if(s.marks){
    let count=0
    const spires:{x:number;y:number;d:number}[]=[]
    for(const l of targets(s,eye,nearby)){
      const {x,y,depth}=screen(l)
      if(depth<0||x<16||y<0||x>w-16||y>h-28||l.d<260)continue
      if(l.kind==='building'&&l.height<300&&s.mm<75)continue
      if(l.kind==='mountain'&&l.elevation<360&&s.mm<90)continue
      if(spires.some(t=>l.d>t.d&&y>t.y&&Math.abs(x-t.x)<(small?44:86)))continue
      const tall=l.kind==='building'&&l.height>=300
      if(tall)spires.push({x,y,d:l.d})
      label(x,y,l.name,small?'':(l.d/1000).toFixed(1)+' km',false,tall&&y<110?(small?47:75):0)
      if(++count>=(small?2:4))break
    }
  }
  c.restore()
  compass(c,s,w)
}
// Colour stops and local hour labels change with the civil day and layout,
// not for every step of the playhead.
const strips=new WeakMap<Day,{bg:HTMLCanvasElement;key:string}>()
function drawStrip(c:C,day:Day,zone:string,w:number,h:number){
  const x=(t:number)=>9+(w-18)*(t-day.start)/(day.end-day.start)
  const g=c.createLinearGradient(9,0,w-9,0)
  for(const {at,alt} of day.path){
    const levels=[-16,-8,-4,0,5,15,32,90]
    const colors=[[45,55,87],[77,90,139],[172,127,146],[238,142,78],[255,188,90],[255,220,151],[255,233,187],[253,231,189]]
    let j=clamp(levels.findIndex(n=>alt<=n),1,levels.length-1)
    const f=clamp((alt-levels[j-1])/(levels[j]-levels[j-1]),0,1)
    const col=colors[j-1].map((a,i)=>a*(1-f)+colors[j][i]*f)
    g.addColorStop((at-day.start)/(day.end-day.start),'rgb('+col.join(',')+')')
  }
  c.fillStyle=g;rect(c,9,8,w-18,10,4)
  c.font="480 11px 'Inter Variable',sans-serif"
  const stride=w<450?6:w<830?3:2
  for(let t=day.start;t<=day.end;t+=900000){
    const major=(t-day.start)%3600000===0
    c.strokeStyle=major?'#838b95':'#424851'
    path(c,x(t),22,x(t),major?30:26)
    if(!major)continue
    const time=DateTime.fromMillis(t,{zone})
    if(time.hour%stride!==0)continue
    c.fillStyle='#a2aab6'
    c.textAlign=t===day.start?'left':t===day.end?'right':'center'
    c.fillText(t===day.end?'24:00':time.toFormat('HH:mm'),x(t),h-7)
  }
}
export function timeline(canvas:HTMLCanvasElement,day:Day,at:number,zone:string){
  const w=canvas.clientWidth,h=canvas.clientHeight,c=cssCanvas(canvas)
  const key=[w,h,canvas.width,canvas.height,zone,document.fonts.status].join()
  let strip=strips.get(day)
  if(!strip||strip.key!==key){
    const bg=document.createElement('canvas')
    drawStrip(cssCanvas(bg,w,h),day,zone,w,h)
    strips.set(day,strip={bg,key})
  }
  c.drawImage(strip.bg,0,0,w,h)
  const xp=9+(w-18)*(at-day.start)/(day.end-day.start)
  c.fillStyle=amber
  c.shadowColor='#090d17';c.shadowBlur=3
  rect(c,xp-1,3,2,31,1)
  c.beginPath();c.moveTo(xp-5,1);c.lineTo(xp+5,1);c.lineTo(xp+5,6);c.lineTo(xp,11);c.lineTo(xp-5,6);c.fill()
  c.shadowBlur=0
}
