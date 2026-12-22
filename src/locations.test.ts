import {describe,expect,it} from 'vitest'
import {findSpots,inTaiwan,mapPosition,nudge,parseCoordinates,type Spot} from './locations'
import {places} from './model'

describe('map coordinates',()=>{
  const origin={lat:0,lon:0}
  it('uses WGS84 east and north curvature for one metre',()=>{
    const move=nudge(origin,1,1)
    expect(move.lon).toBeCloseTo(.000008983153,11)
    expect(move.lat).toBeCloseTo(.000009043695,11)
    const taipei=places[0]
    const p=nudge(taipei,10,0)
    expect(p.lat).toEqual(taipei.lat)
    expect((p.lon-taipei.lon)*100928).toBeCloseTo(10,2)
    expect(nudge(p,-10,0).lon).toBeCloseTo(taipei.lon,10)
  })
  it('wraps the antimeridian, limits latitude and rounds map clicks to 7 decimals',()=>{
    const p=nudge({lat:85.05,lon:179.999999},1,1)
    expect(p.lat).toBe(85.05)
    expect(p.lon).toBeLessThan(-179.99)
    expect(mapPosition(-85.3,361.123456789)).toEqual({lat:-85.05,lon:1.1234568})
  })
  it('reads decimal pairs and the exact hemisphere format in the sidebar',()=>{
    const p={lat:25.0274352,lon:121.5762714}
    for(const s of ['25.0274352, 121.5762714','25.0274352，121.5762714','25.0274352° N　121.5762714° E'])expect(parseCoordinates(s)).toEqual(p)
    expect(parseCoordinates('33.87° S 151.21° W')).toEqual({lat:-33.87,lon:-151.21})
    expect(parseCoordinates('-2.4 4.3')).toEqual({lat:-2.4,lon:4.3})
    for(const s of ['-25N 121E','121.5, 25.0','90 50','45,181','25.0°','象山','1234'])expect(parseCoordinates(s)).toBeNull()
  })
  it('prefers exact local names, normalizes 台 and 臺 and ranks other results by distance',()=>{
    const list:Spot[]=['臺北市','台北','台北101'].map((name,i)=>({name,lat:i,lon:i,kind:'地標'}))
    expect(findSpots('台 北',list,origin)).toEqual([list[1],list[0],list[2]])
    expect(findSpots('臺北',list,list[2])).toEqual([list[1],list[2],list[0]])
    expect(findSpots('0,0',list,origin)[0]).toMatchObject({...origin,kind:'座標'})
  })
  it('uses national imagery only within the Taiwan source bounds',()=>{
    expect(places.map(inTaiwan)).toEqual([true,true,true,true,false,false,false,false,false])
  })
})
