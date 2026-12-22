import {expect,it} from 'vitest'
import {places} from './model'
import {imageryAt} from './imagery'

it('uses the local imagery covering each photography preset when zoomed in',()=>{
  expect(places.map(p=>imageryAt(p,17))).toEqual(['TW','TW','TW','TW','JP','CH','JP','FR','US'])
  expect(places.map(p=>imageryAt(p,7))).toEqual(places.map(()=>'satellite'))
})
it('uses satellite images at broader scales than the Japanese local source supports',()=>{
  expect(imageryAt(places[4],13)).toBe('satellite')
  expect(imageryAt(places[4],14)).toBe('JP')
})
it.each([
  [48.85837,2.2945,'FR'],[35.6584491,139.745536,'JP'],[46.0185,7.747,'CH'],
  [40.6892,-74.0445,'US'],[21.3,-157.85,'US'],[61.22,-149.9,'US'],
  [24.43,118.32,'TW'],[26.18,119.95,'TW'],
  [-33.867,151.22,'satellite'],[51.502,-.138,'satellite'],[45.5,-73.56,'satellite'],
  [24.4798,118.0894,'satellite'],[37.566,126.978,'satellite'],[-13.7,-172.2,'satellite']
] as const)('picks an imagery source at %f, %f',(lat,lon,expected)=>{
  expect(imageryAt({lat,lon},17)).toBe(expected)
})
