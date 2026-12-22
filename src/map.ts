import {delta, places, fov, DEG, clamp, type Shot, type Geo, type Point} from './model'
import {hasElevation,elevation} from './elevation'
import {landmarks} from './landmarks'
import {isTaipei} from './geometry'
import {worldOverview} from './world'
export function cssCanvas(canvas:HTMLCanvasElement, w=canvas.clientWidth,h=canvas.clientHeight,scale=Math.min(2,devicePixelRatio)){
  if(canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale)){
    canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale)
  }
  const c=canvas.getContext('2d')!
  c.setTransform(scale,0,0,scale,0,0)
  c.clearRect(0,0,w,h)
  return c
}
export class AreaMap{
  private bg=document.createElement('canvas')
  private cache=''
  private revision=0
  showWorld=true
  span:number
  constructor(public canvas:HTMLCanvasElement,public large=false){this.span=large?1200:4600}
  refresh(){this.cache='';this.revision++}
  paint(s:Shot,geo:Geo,overlayOnly=false){
    const {lat,lon}=s
    const w=this.canvas.clientWidth,h=this.canvas.clientHeight
    if(!w||!h)return
    const c=cssCanvas(this.canvas,w,h,2)
    const key=[lat,lon,w,h,this.span,overlayOnly].join()
    const k=w/this.span,ox=w*(this.large?.5:.59),oy=h*(this.large?.5:.615)
    if(this.cache!==key){
      this.cache=key
      const revision=++this.revision
      const ctx=cssCanvas(this.bg,w,h,2)
      // Use the same spherical Mercator projection as the interactive map.
      const radius=6378137*Math.cos(lat*DEG)*k
      const merc=(a:number)=>Math.asinh(Math.tan(a*DEG))
      const y0=merc(lat)
      const p={
        x:(a:number)=>radius*delta(a-lon)*DEG/k,
        z:(a:number)=>radius*(y0-merc(a))/k,
        lon:(d:number)=>delta(lon+d*k/(radius*DEG)),
        lat:(d:number)=>Math.atan(Math.sinh(y0-d*k/radius))/DEG
      }
      const x=(lng:number)=>ox+p.x(lng)*k,y=(lat:number)=>oy+p.z(lat)*k
      const urban=isTaipei(lat,lon)
      const available=hasElevation(lon,lat)
      const path=(r:Point[])=>r.forEach(([lng,lat],i)=>i?ctx.lineTo(x(lng),y(lat)):ctx.moveTo(x(lng),y(lat)))
      if(overlayOnly){
        ctx.lineJoin=ctx.lineCap='round'
        ctx.beginPath()
        for(const {geometry,properties} of geo.detail){
          if(geometry.type==='LineString'&&properties.kind!=='street'&&properties.kind!=='service'){
            path(geometry.coordinates)
          }
        }
        ctx.lineWidth=3.5;ctx.strokeStyle='#ffffffe0';ctx.stroke()
        ctx.setLineDash([5,4])
        ctx.lineWidth=1.8;ctx.strokeStyle='#00654f';ctx.stroke()
        ctx.setLineDash([])
      }else{
        const stride=this.large?Math.max(2,Math.ceil(6*k)):1
        const bw=Math.max(8,Math.ceil(w/stride)),bh=Math.max(8,Math.ceil(h/stride))
        const base=ctx.createImageData(bw,bh)
        const data=base.data
        const values=new Float32Array(bw*bh)
        for(let j=0;j<bh;j++){
          const lt=p.lat(((j+.5)*h/bh-oy)/k)
          for(let i=0;i<bw;i++)values[j*bw+i]=available?elevation(p.lon(((i+.5)*w/bw-ox)/k),lt):0
        }
        for(let i=0;i<values.length;i++){
          const v=values[i],slope=(v-(values[i-1]||v)+v-(values[i-bw]||v))*k/stride
          const a=clamp((v-(urban?45:0))/78,0,1)
          const shade=clamp(slope*28,-16,16)*a
          data[4*i]=39-11*a+shade
          data[4*i+1]=46+7*a+shade
          data[4*i+2]=55-8*a+shade
          if(v<=0&&available){data[4*i]=35;data[4*i+1]=70;data[4*i+2]=98}
          data[4*i+3]=255
        }
        const bmp=document.createElement('canvas');bmp.width=bw;bmp.height=bh
        bmp.getContext('2d')!.putImageData(base,0,0)
        ctx.drawImage(bmp,0,0,w,h)
        ctx.fillStyle='#244a66'
        for(const f of geo.water){
          if(Math.abs(f.geometry.coordinates[0][0][1]-lat)>1)continue
          ctx.beginPath();f.geometry.coordinates.forEach(path);ctx.fill('evenodd')
        }
        if(urban){
          ctx.lineJoin=ctx.lineCap='round'
          if(this.span<16000){
            ctx.fillStyle='#3a4551';ctx.strokeStyle='#53606b';ctx.lineWidth=.75
            ctx.beginPath()
            for(const f of geo.buildings){
              const ring=f.geometry.coordinates[0]
              const dx=x(ring[0][0]),dy=y(ring[0][1]),pad=260*k
              if(dx>=-pad&&dx<=w+pad&&dy>=-pad&&dy<=h+pad)path(ring)
            }
            ctx.fill();if(k>.2)ctx.stroke()
          }
          const paths:Point[][]=[],roads:Point[][]=[],alleys:Point[][]=[]
          for(const {geometry,properties} of geo.detail){
            if(geometry.type!=='LineString'||this.span>22000)continue
            const r=geometry.coordinates
            if(properties.kind==='street')roads.push(r)
            else if(properties.kind==='service')alleys.push(r)
            else paths.push(r)
          }
          const lines=(list:Point[][],color:string,width:number)=>{
            ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath()
            for(const r of list)path(r)
            ctx.stroke()
          }
          if(this.span<8000)lines(alleys,'#515e6a',clamp(3*k,.48,8))
          lines(roads,'#65727e',clamp(5*k,.8,16))
          for(const major of [false,true]){
            ctx.strokeStyle=major?'#86909e':'#707c89'
            ctx.lineWidth=major?clamp(10*k,1.9,22):clamp(7*k,1.1,20)
            ctx.beginPath()
            for(const road of geo.roads){
              if(major===['trunk','motorway'].includes(road.properties.kind||''))path(road.geometry.coordinates)
            }
            ctx.stroke()
          }
          ctx.setLineDash(this.large?[4,4]:[2,2])
          lines(paths,this.large?'#b0c996':'#91ae95',clamp(1.15*k,this.large?1.7:.72,4))
          ctx.setLineDash([])
        }
      }
      ctx.font='550 '+(this.large?13:11)+'px "Microsoft JhengHei",sans-serif'
      ctx.textAlign='center';ctx.lineWidth=3;ctx.strokeStyle=overlayOnly?'#fffffff5':'#15212adb'
      const written:number[][]=[],names=new Set<string>()
      function tag(lon:number,lat:number,name:string,road=false){
        const a=x(lon),b=y(lat)
        if(!name||names.has(name)||a<0||b<6||a>w||b>h-6)return
        const pad=ctx.measureText(name).width/2+4,ty=b+(road?3:overlayOnly?23:16)
        if(a<pad||a>w-pad||ty>h-5||written.some(([i,j,d])=>Math.abs(a-i)<pad+d&&Math.abs(ty-j)<23))return
        if(!road){
          ctx.fillStyle=overlayOnly?'#074d3f':'#ffe0a7';ctx.beginPath();ctx.arc(a,b,2.7,0,Math.PI*2);if(overlayOnly)ctx.stroke();ctx.fill()
        }
        ctx.fillStyle=overlayOnly?'#063c32':road?'#c4cdd4':'#f0f4fa'
        ctx.strokeText(name,a,ty);ctx.fillText(name,a,ty)
        names.add(name);written.push([a,ty,pad])
      }
      for(const l of [...landmarks,...places])tag(l.lon,l.lat,l.name)
      for(const f of geo.detail)if(f.geometry.type==='Point')tag(...f.geometry.coordinates,f.properties.name)
      if(!overlayOnly&&this.large&&this.span<9000){
        for(const f of geo.detail)if(f.geometry.type==='LineString'&&f.properties.name){
          const r=f.geometry.coordinates
          tag(...r[Math.floor(r.length/2)],f.properties.name,true)
        }
      }
      if(!overlayOnly&&!available&&!urban&&!written.length){
        ctx.fillStyle='#c4cdd4';ctx.fillText('此處無內建街道，請切換線上地圖',w/2,h*.72)
      }
      if(!this.large&&!urban&&this.showWorld&&navigator.onLine){
        worldOverview(lat,lon,w,h,this.span).then(layer=>{
          if(revision!==this.revision||s.lat!==lat||s.lon!==lon)return
          ctx.drawImage(layer,0,0,w,h)
          this.paint(s,geo)
        }).catch(()=>{/* The bundled relief remains visible when street data is unavailable. */})
      }
    }
    c.drawImage(this.bg,0,0,w,h)
    if(this.large)return
    const a=(s.az-90)*DEG, arc=fov(s.mm)*.5*DEG,r=Math.min(.49*w,h*.93)
    const g=c.createRadialGradient(ox,oy,0,ox,oy,r)
    g.addColorStop(0,'#ffb133bf');g.addColorStop(1,'#ffa72620')
    c.beginPath();c.moveTo(ox,oy);c.arc(ox,oy,r,a-arc,a+arc);c.closePath()
    c.fillStyle=g;c.fill()
    c.strokeStyle='#ffb343de';c.lineWidth=1;c.stroke()
    c.beginPath();c.arc(ox,oy,10,0,Math.PI*2);c.fillStyle='#ffad3a40';c.fill()
    c.beginPath();c.arc(ox,oy,5.4,0,Math.PI*2);c.fillStyle='#ffad32';c.fill()
    c.strokeStyle='white';c.lineWidth=2;c.stroke()
  }
}
