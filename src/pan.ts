import * as T from 'three'

// Convert a ray from the new view into the original camera's coordinates.
// The optical centre is fixed, so the same mapping applies at every depth.
export function projectPan(out:T.Matrix3,anchor:T.Matrix3,rotation:T.Matrix3,
  width:number,height:number,px:number,wide:number,tall:number){
  out.multiplyMatrices(anchor,rotation)
  const m=out.elements
  for(let j=0;j<3;j++){
    const scale=j===0?width/(2*px):j===1?height/(2*px):-1
    m[3*j]*=scale*2*px/wide
    m[3*j+1]*=scale*2*px/tall
    m[3*j+2]*=-scale
  }
  // A projective map with positive depth reaches its extrema at the corners.
  // Leave a sampling border and avoid magnifying the sides of very wide lenses.
  for(let x=-1;x<=1;x+=2)for(let y=-1;y<=1;y+=2){
    const z=m[2]*x+m[5]*y+m[8]
    if(z<.9||z>1.1||
       Math.abs(m[0]*x+m[3]*y+m[6])>z*(1-4/wide)||
       Math.abs(m[1]*x+m[4]*y+m[7])>z*(1-4/tall))return false
  }
  return true
}

// Convert from centred, upward-facing NDC to centred, downward-facing CSS
// pixels. CSS needs the forward map, whereas the coverage check works backwards.
export function screenTransform(viewMap:T.Matrix3,w:number,h:number,wide:number,tall:number){
  const m=viewMap.clone().invert().elements
  return [
    m[0]*w/wide,-m[1]*h/wide,0,2*m[2]/wide,
    -m[3]*w/tall,m[4]*h/tall,0,-2*m[5]/tall,
    0,0,1,0,m[6]*w/2,-m[7]*h/2,0,m[8]
  ]
}

/** The WebGL canvas itself holds the expanded scene. A compositor transform
 * maps it into the viewport without ever sampling a previous transformed frame.
 * The HUD and the external tiles remain independent, live layers. */
export class PanBuffer{
  private anchor=new T.Matrix3()
  private current=new T.Matrix3()
  private mapping=new T.Matrix3()
  private key=''
  private misses=0
  private direct=false
  constructor(private canvas:HTMLCanvasElement){}
  private clearStyle(){
    const style=this.canvas.style
    style.transform=style.width=style.height=style.left=style.top=''
  }
  reset(){
    if(!this.key)return
    this.key=''
    this.misses=0;this.direct=false
    this.clearStyle()
  }
  // Return a draw size, or null when the compositor can display the last image.
  prepare(cam:T.Camera,key:string,w:number,h:number,px:number,dpr:number,maxSize:number){
    const wide=w+2*Math.ceil(w*.125),tall=h+2*Math.ceil(h*.15)
    const ratio=Math.min(Math.max(1,dpr),1.25,Math.sqrt(3500000/(wide*tall)))
    if(ratio<.76||Math.max(wide,tall)*ratio>maxSize){
      this.reset()
      return {width:w,height:h,ratio:.76}
    }
    this.current.setFromMatrix4(cam.matrixWorld)
    const style=this.canvas.style
    if(key===this.key){
      // When fast, wide turns repeatedly outrun the border, skip overscan.
      // Keep testing a virtual anchor so slower motion can resume reuse.
      const fits=projectPan(this.mapping,this.anchor,this.current,w,h,px,wide,tall)
      this.misses=T.MathUtils.clamp(this.misses+(fits?-1:1),0,4)
      if(this.misses===4&&!this.direct){
        this.clearStyle()
        this.direct=true
      }
      if(this.direct){
        if(!fits)this.anchor.setFromMatrix4(cam.matrixWorldInverse)
        if(this.misses)return {width:w,height:h,ratio:Math.min(1,ratio)}
      }else if(fits){
        style.transform='matrix3d('+screenTransform(this.mapping,w,h,wide,tall).join(',')+')'
        return null
      }
    }else{
      this.key=key
      this.misses=0
    }
    this.direct=false
    this.anchor.setFromMatrix4(cam.matrixWorldInverse)
    style.width=wide+'px';style.height=tall+'px'
    style.left=(w-wide)/2+'px';style.top=(h-tall)/2+'px'
    style.transform='translateZ(0)'
    return {width:wide,height:tall,ratio}
  }
}
