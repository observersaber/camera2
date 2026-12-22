import * as T from 'three'
import {DEG, framing, type Geo, type Shot} from './model'
import {ground, isTaipei, random, skyline} from './geometry'
import {limbScales,type SkyObject} from './astro'
import {landVert,skyVert,skyFrag,earthFrag,cityFrag,towerVert,towerFrag} from './shaders'

import type {Region} from './regions'
import type {Drape} from './drape'
import {towerGeometry} from './towers'
import {buildingBlocker} from './occlusion'
import {partition} from './visibility'
import {PanBuffer} from './pan'

function direction({az,alt}:SkyObject){
  const a=az*DEG,e=alt*DEG
  return new T.Vector3(Math.sin(a)*Math.cos(e),Math.sin(e),-Math.cos(a)*Math.cos(e))
}

export class Landscape{
  renderer:T.WebGLRenderer
  world=new T.Scene()
  camera=new T.PerspectiveCamera(50,1,.5,180000)
  earth?:T.Mesh
  city?:T.Mesh
  tower?:T.Mesh
  sky:T.Mesh
  private depthCam=new T.OrthographicCamera(-2650,2650,2650,-2650,10,14500)
  private depthTarget=new T.WebGLRenderTarget(2048,2048,{depthTexture:new T.DepthTexture(2048,2048)})
  private depthMaterial=new T.MeshBasicMaterial({side:T.DoubleSide,colorWrite:false})
  private shadowSun=new T.Vector3()
  private previousBuildings=false
  private previousLand=false
  private pan:PanBuffer
  private blocked=buildingBlocker()
  private terrainView?:ReturnType<typeof partition>
  private cityView?:ReturnType<typeof partition>
  private clip=new T.Frustum()
  private clipMatrix=new T.Matrix4()
  private occlusion=new Map<string,{at:number;hit:boolean}>()
  stars:T.Points
  uniforms={
    grain:{value:new T.DataTexture()}, surface:{value:new T.Texture()},
    aerial:{value:null as T.Texture|null},useAerial:{value:0},footprint:{value:new T.Vector4(0,0,1,1)},
    shadeMap:{value:this.depthTarget.depthTexture},shadeMatrix:{value:new T.Matrix4()},shadeActive:{value:0},
    visibility:{value:85},
    moon:{value:new T.Vector3()},moonR:{value:0},sunR:{value:0},
    solarLimb:{value:new T.Vector2()},lunarLimb:{value:new T.Vector2()},
    lunarLight:{value:new T.Vector3()},sun:{value:new T.Vector3()},
    altitude:{value:0},eye:{value:0},showBodies:{value:1},
    cameraRotation:{value:this.camera.matrixWorld},projectionInverse:{value:this.camera.projectionMatrixInverse}
  }
  material=(vertexShader:string,fragmentShader:string,sky=false)=>new T.ShaderMaterial({
    vertexShader,fragmentShader,side:T.DoubleSide, uniforms:this.uniforms,
    depthWrite:!sky,depthTest:true
  })
  terrainMat=this.material(landVert,earthFrag)
  cityMat=this.material(landVert,cityFrag)
  towerMat=this.material(towerVert,towerFrag)
  constructor(canvas:HTMLCanvasElement){
    this.pan=new PanBuffer(canvas)
    this.renderer=new T.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true,powerPreference:'high-performance'})
    const rng=random(2714),noise=new T.DataTexture(Uint8Array.from({length:65536},()=>rng()*256),256,256,T.RedFormat)
    noise.wrapS=noise.wrapT=T.RepeatWrapping
    noise.magFilter=noise.minFilter=T.LinearFilter
    noise.needsUpdate=true
    this.uniforms.grain.value=noise
    const sky=this.sky=new T.Mesh(new T.PlaneGeometry(2,2),this.material(skyVert,skyFrag,true))
    sky.frustumCulled=false
    // At depth one the sky only shades pixels left uncovered by opaque geometry.
    sky.renderOrder=100
    this.world.add(sky)
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.BufferAttribute(new Float32Array(128*3),3))
    geo.setAttribute('size',new T.BufferAttribute(new Float32Array(128),1))
    this.stars=new T.Points(geo,new T.ShaderMaterial({
      vertexShader:`attribute float size;
      void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=size;}`,
      fragmentShader:`void main(){float c=length(gl_PointCoord-.5);gl_FragColor=vec4(.96,.98,1.,1.-smoothstep(.05,.49,c));}`,
      transparent:true,depthWrite:false
    }))
    this.stars.frustumCulled=false
    this.world.add(this.stars)
  }
  setDrape(drape?:Drape){
    this.pan.reset()
    const m=this.uniforms
    m.aerial.value?.dispose()
    m.aerial.value=null
    if(!drape)return
    const texture=new T.CanvasTexture(drape.canvas)
    texture.flipY=false
    texture.anisotropy=Math.min(8,this.renderer.capabilities.getMaxAnisotropy())
    m.aerial.value=texture
    m.footprint.value.set(...drape.rect)
  }
  rebuild(s:Shot,eye:number,geo:Geo,region?:Region){
    this.pan.reset()
    for(const mesh of [this.earth,this.city,this.tower]){
      if(mesh){this.world.remove(mesh);mesh.geometry.dispose()}
    }
    this.tower=this.city=undefined
    this.occlusion.clear();this.shadowSun.set(0,0,0)
    this.uniforms.surface.value.dispose()
    const {surface,earth}=ground(s,eye,geo,true,region)
    this.uniforms.surface.value=surface
    this.uniforms.eye.value=eye
    this.terrainView=partition(earth)
    this.earth=new T.Mesh(earth,[this.terrainMat])
    this.earth.renderOrder=1
    this.world.add(this.earth)
    this.cityView=undefined
    if(isTaipei(s.lat,s.lon)||region?.buildings.length){
      const city=skyline(s,eye,geo,region)
      this.cityView=partition(city)
      this.city=new T.Mesh(city,[this.cityMat])
      this.world.add(this.city)
    }
    const structure=towerGeometry(s,eye)
    if(structure){
      this.tower=new T.Mesh(structure,this.towerMat)
      this.world.add(this.tower)
    }
    this.blocked=buildingBlocker(this.city?.geometry,this.tower?.geometry)
  }
  invalidateShadows(){this.shadowSun.set(0,0,0);this.pan.reset()}
  private selectView(camera:T.Camera){
    this.clip.setFromProjectionMatrix(this.clipMatrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
    this.terrainView?.(this.clip)
    this.cityView?.(this.clip)
  }
  // The observer and every building are in the same east-up-south frame.
  clearOcclusion(){this.occlusion.clear()}
  buildingBlocks(body:SkyObject,at:number){
    if(!this.previousBuildings)return false
    const prev=this.occlusion.get(body.id)
    if(prev?.at===at)return prev.hit
    const hit=this.blocked(direction(body))
    this.occlusion.set(body.id,{at,hit})
    return hit
  }
  private shadows(sun:T.Vector3,land:boolean,buildings:boolean,quick:boolean){
    const m=this.uniforms
    m.shadeActive.value=0
    if(this.previousBuildings!==buildings||this.previousLand!==land){
      this.shadowSun.set(0,0,0);this.occlusion.clear()
    }
    this.previousBuildings=buildings;this.previousLand=land
    if(!land||sun.y<=0)return
    if(this.shadowSun.distanceToSquared(sun)>.000045){
      if(quick)return
      const cam=this.depthCam
      cam.position.copy(sun).multiplyScalar(7200)
      cam.lookAt(0,0,0)
      cam.updateMatrixWorld()
      m.shadeMatrix.value.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse)
      this.sky.visible=this.stars.visible=false
      this.world.overrideMaterial=this.depthMaterial
      this.selectView(cam)
      this.renderer.setRenderTarget(this.depthTarget)
      this.renderer.render(this.world,cam)
      this.renderer.setRenderTarget(null)
      this.world.overrideMaterial=null
      this.sky.visible=this.stars.visible=true
      this.shadowSun.copy(sun)
    }
    m.shadeActive.value=1
  }
  draw(s:Shot,sky:SkyObject[],w:number,h:number,quick:boolean,buildings:boolean,aerial:boolean,visibility:number,panKey?:string){
    const render=this.renderer, canvas=render.domElement
    const px=framing(w,h).width*s.mm/36
    const cam=this.camera
    cam.rotation.set(s.pitch*DEG,-s.az*DEG,0,'YXZ')
    cam.updateMatrixWorld()
    let ratio=quick?.76:Math.min(devicePixelRatio,1.75)
    if(panKey){
      const draw=this.pan.prepare(cam,panKey,w,h,px,devicePixelRatio,render.capabilities.maxTextureSize)
      if(!draw)return
      w=draw.width;h=draw.height;ratio=draw.ratio
    }else{
      this.pan.reset()
    }
    const width=Math.round(w*ratio),height=Math.round(h*ratio)
    if(canvas.width!==width||canvas.height!==height)render.setSize(width,height,false)
    cam.fov=2*Math.atan(h/(2*px))/DEG
    cam.aspect=w/h
    cam.updateProjectionMatrix()
    const [sun,moon]=sky
    const m=this.uniforms
    m.sun.value=direction(sun);m.moon.value=direction(moon)
    if(this.earth)this.earth.visible=s.land
    if(this.tower)this.tower.visible=s.land&&buildings
    if(this.city)this.city.visible=s.land&&buildings
    m.useAerial.value=Number(aerial&&!!m.aerial.value)
    m.visibility.value=visibility
    this.shadows(m.sun.value,s.land,s.land&&buildings,quick)
    m.sunR.value=sun.diameter*.5*DEG;m.moonR.value=moon.diameter*.5*DEG
    m.solarLimb.value.set(...limbScales(sun,m.eye.value,s.refract))
    m.lunarLimb.value.set(...limbScales(moon,m.eye.value,s.refract))
    m.altitude.value=sun.alt;m.showBodies.value=Number(s.objects)
    const z=2*moon.illumination-1, xy=Math.sqrt(Math.max(0,1-z*z))
    m.lunarLight.value.set(xy*Math.sin(moon.limbAngle*DEG),xy*Math.cos(moon.limbAngle*DEG),z)
    let j=0
    const g=this.stars.geometry
    for(const star of sky.slice(2)){
      if(star.alt<0||!s.objects||sun.alt> -5-star.magnitude)continue
      const pt=direction(star).multiplyScalar(115000)
      g.attributes.position.setXYZ(j,pt.x,pt.y,pt.z)
      g.attributes.size.setX(j++,ratio*(3.5-.56*star.magnitude))
    }
    g.setDrawRange(0,j)
    g.attributes.position.needsUpdate=g.attributes.size.needsUpdate=true
    if(s.land)this.selectView(cam)
    render.render(this.world,cam)
  }
}
