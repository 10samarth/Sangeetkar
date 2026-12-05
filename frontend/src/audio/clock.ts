import { clamp } from './music.ts'

export interface Loop { start: number; end: number }
export interface ClockAnchor {
  start: number
  offset: number
  speed: number
  duration: number
  loop: Loop | null
}
export function positionAt(clock: ClockAnchor, contextTime: number) {
  const raw = clock.offset + Math.max(0, contextTime - clock.start) * clock.speed
  if (clock.loop && raw >= clock.loop.end) {
    const { start, end } = clock.loop
    return start + (raw - end) % (end - start)
  }
  return clamp(raw, 0, clock.duration)
}
