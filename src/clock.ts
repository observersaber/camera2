import type {DateTime} from 'luxon'

export const second = 1000
export const clockFormat = 'HH:mm:ss'

// Support both a keyboard with colons and a phone's numeric keypad.
export function readTime(value:string, local:DateTime): number | null {
  const text=value.trim()
  const fields=/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text)
    ?? /^(\d{2})(\d{2})(\d{2})?$/.exec(text)
  if(!fields)return null
  const hour=Number(fields[1]),minute=Number(fields[2]),sec=Number(fields[3]??0)
  if(hour>23||minute>59||sec>59)return null
  // Keep the selected UTC offset during a repeated hour. A skipped hour is invalid.
  const result=local.set({hour,minute,second:sec,millisecond:0})
  if(!result.isValid||result.hour!==hour||result.minute!==minute)return null
  return result.toMillis()
}

export function eventSecond(at:number,end:number) {
  return Math.min(end-second,Math.round(at/second)*second)
}
