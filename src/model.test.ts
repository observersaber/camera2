import {describe,expect,it} from 'vitest'
import {fov,framing,project,sight,initialShot,DEG,delta,wrap,local,focalSlide,focalValue,zoneOf} from './model'

const initial=initialShot()

describe('full-frame rectilinear projection',()=>{
  it('matches 36 × 24 mm on a 50 mm lens',()=>{
    expect(fov(50)).toBeCloseTo(39.59775,4)
    expect(fov(50,24)).toBeCloseTo(26.99147,4)
  })
  it('keeps the same sensor framing across viewport sizes and focal lengths',()=>{
    for(const [w,h] of [[382,301],[750,600],[1650,700],[900,1050]]){
      for(const mm of [10,24,50,135,1200]){
        const s={...initial,mm,pitch:0}
        const frame=framing(w,h),px=frame.width*mm/36
        expect(frame.width/frame.height).toBeCloseTo(1.5)
        expect(project(s,w,h,px,s.az-fov(mm)/2,0).x).toBeCloseTo(frame.x)
        expect(project(s,w,h,px,s.az,fov(mm,24)/2).y).toBeCloseTo(frame.y)
        expect(focalValue(focalSlide(mm))).toBe(mm)
      }
    }
  })
  it('centres an elevated target across north and rejects the opposite direction',()=>{
    const s={...initial,az:359,pitch:30}
    const pt=project(s,1000,750,1000,-1,30)
    expect(pt.x).toBeCloseTo(500)
    expect(pt.y).toBeCloseTo(375)
    expect(project(s,1000,750,1000,179,-30).depth).toBeLessThan(0)
    expect(wrap(-1)).toBe(359)
    expect(delta(358)).toBe(-2)
  })
  it('projects the 101 spire into the starting frame',()=>{
    const tower=sight(initial.lat,initial.lon,172.34,25.033668,121.56481,518)
    expect(tower.d).toBeGreaterThan(1330)
    expect(tower.d).toBeLessThan(1360)
    expect(tower.az).toBeCloseTo(300.97,2)
    expect(tower.alt).toBeLessThan(initial.pitch+fov(initial.mm,24)/2)
    const p=local(initial.lat,initial.lon)
    expect(p.lon(p.x(121.56481))).toBeCloseTo(121.56481)
    expect(p.lat(p.z(25.033668))).toBeCloseTo(25.033668)
    expect(Math.tan(DEG*tower.alt)*tower.d).toBeCloseTo(345.52,1)
  })
  it('uses local civil time for each region',()=>{
    expect(zoneOf(25.02,121.57)).toBe('Asia/Taipei')
    expect(zoneOf(35.52,138.74)).toBe('Asia/Tokyo')
    expect(zoneOf(46.0185,7.747)).toBe('Europe/Zurich')
  })
})
