import {Euler,Matrix3,Matrix4,Vector3,PerspectiveCamera} from 'three'
import {expect,it} from 'vitest'
import {PanBuffer,projectPan,screenTransform} from './pan'
import {DEG,framing,initialShot,project} from './model'

function rotation(az:number,pitch:number){
  return new Matrix3().setFromMatrix4(new Matrix4().makeRotationFromEuler(new Euler(pitch*DEG,-az*DEG,0,'YXZ')))
}

it('matches direct projection from the original viewpoint across north, steep pitches and different lenses',()=>{
  for(const [w,h] of [[1045,587],[390,422],[1824,867]]){
    for(const mm of [10,16,50,200,1200]){
      const px=framing(w,h).width*mm/36,wide=w+2*Math.ceil(w*.125),tall=h+2*Math.ceil(h*.15)
      const delta=Math.min(.3,1/px/DEG)
      for(const pitch of [-90,-58,0,58,89]){
        const az=360-delta*.5
        const old={...initialShot(),mm,az,pitch}
        const now={...old,az:delta*.5,pitch:pitch+delta}
        const matrix=new Matrix3()
        const usable=projectPan(matrix,rotation(old.az,old.pitch).transpose(),rotation(now.az,now.pitch),w,h,px,wide,tall)
        expect(usable).toBe(true)
        const css=new Matrix4().fromArray(screenTransform(matrix,w,h,wide,tall))
        for(const x of [-1,0,1])for(const y of [-1,0,1]){
          const ray=new Vector3(.5*w*x/px,.5*h*y/px,-1).applyMatrix3(rotation(now.az,now.pitch)).normalize()
          const actual=new Vector3(x,y,1).applyMatrix3(matrix)
          const target=project(old,wide,tall,px,Math.atan2(ray.x,-ray.z)/DEG,Math.asin(ray.y)/DEG)
          expect((actual.x/actual.z+1)*wide/2).toBeCloseTo(target.x,5)
          expect((1-actual.y/actual.z)*tall/2).toBeCloseTo(target.y,5)
          const pt=new Vector3(target.x-wide/2,target.y-tall/2,0).applyMatrix4(css)
          expect(pt.x).toBeCloseTo(x*w/2,5)
          expect(pt.y).toBeCloseTo(-y*h/2,5)
        }
      }
    }
  }
})

it('requires a fresh render before an edge exits the buffer or faces behind the camera',()=>{
  const map=new Matrix3(),start=rotation(20,0).transpose()
  const fits=(az:number,pitch:number)=>projectPan(map,start,rotation(az,pitch),1000,600,1000,1250,780)
  expect(fits(20,0)).toBe(true)
  expect(fits(22,1)).toBe(true)
  expect(fits(27,0)).toBe(false)
  expect(fits(20,-6)).toBe(false)
  expect(fits(200,0)).toBe(false)
})

it('skips overscan during fast turns and never reuses the smaller direct render',()=>{
  const canvas={style:{}} as HTMLCanvasElement
  const pan=new PanBuffer(canvas),camera=new PerspectiveCamera()
  function move(az:number,key='site'){
    camera.rotation.y=az*DEG
    camera.updateMatrixWorld()
    return pan.prepare(camera,key,1000,600,1000,1,8192)
  }
  expect(move(0)?.width).toBe(1250)
  expect(move(1)).toBeNull()
  expect(canvas.style.transform).toContain('matrix3d')
  for(let i=1;i<=3;i++)move(i*12)
  expect(move(48)?.width).toBe(1000)
  expect(canvas.style.transform).toBe('')
  for(let i=1;i<=3;i++)expect(move(48+i/10)?.width).toBe(1000)
  expect(move(48.4)?.width).toBe(1250)
  expect(move(48.5)).toBeNull()
  expect(move(48.5,'new site')?.width).toBe(1250)
  pan.reset()
  expect(canvas.style.width).toBe('')
  expect(move(48.5,'new site')?.width).toBe(1250)
})
