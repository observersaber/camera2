import {describe,expect,it} from 'vitest'
import {DateTime} from 'luxon'
import {clockFormat,eventSecond,readTime,second} from './clock'

describe('second-resolution local time',()=>{
  const t=DateTime.fromISO('2026-05-21T18:10:00.845',{zone:'Asia/Taipei'})
  it.each([
    ['18:10:25','18:10:25'],['181025','18:10:25'],['1:05:09','01:05:09'],
    ['00:00:00','00:00:00'],['235959','23:59:59'],['09:12','09:12:00']
  ])('parses %s in the selected zone', (text,expected)=>{
    const at=readTime(text,t)!
    expect(at).toBe(Date.parse('2026-05-21T'+expected+'+08:00'))
    expect(DateTime.fromMillis(at,{zone:t.zone}).toFormat(clockFormat)).toBe(expected)
  })
  it.each(['','24:00:00','12:60:00','12:20:60','12345','12:3:2'])('rejects %s',text=>{
    expect(readTime(text,t)).toBeNull()
  })
  it('rejects a missing hour and keeps the active offset in a repeated hour',()=>{
    const zone='America/New_York'
    const spring=DateTime.fromISO('2026-03-08T00:30:00',{zone})
    expect(readTime('02:30:15',spring)).toBeNull()
    for(const offset of ['-04:00','-05:00']){
      const autumn=DateTime.fromISO('2026-11-01T01:30:00'+offset,{zone})
      expect(readTime('01:30:01',autumn)).toBe(autumn.toMillis()+second)
    }
  })
  it('rounds solar events to the nearest second without leaving the selected day',()=>{
    const end=t.endOf('day').toMillis()+1
    expect(eventSecond(end-1501,end)).toBe(end-2000)
    expect(eventSecond(end-1500,end)).toBe(end-1000)
    expect(eventSecond(end-1,end)).toBe(end-1000)
  })
})
