import type { Grade, Melody, Note } from '../types.ts'

export const toMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440)
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
export function noteName(midi: number | null) {
  if (midi === null) return '—'
  const note = Math.round(midi)
  return `${names[((note % 12) + 12) % 12]}${Math.floor(note / 12) - 1}`
}
export function timestamp(seconds: number, decimals = false) {
  const safe = Math.max(0, seconds)
  return `${Math.floor(safe / 60)}:${String(Math.floor(safe % 60)).padStart(2, '0')}${decimals ? `.${Math.floor((safe % 1) * 10)}` : ''}`
}
export function noteIndex(notes: Note[], time: number) {
  let start = 0
  let end = notes.length
  while (start < end) {
    const middle = (start + end) >>> 1
    if (notes[middle].end <= time) start = middle + 1
    else end = middle
  }
  return start
}
export function targetAt(melody: Melody, time: number) {
  if (time < 0 || time >= melody.duration) return null
  const index = time / melody.hop
  const first = melody.pitch[Math.floor(index)] ?? null
  const next = melody.pitch[Math.ceil(index)] ?? null
  if (first === null || next === null || Math.abs(first - next) > 1.7) {
    return melody.pitch[Math.round(index)] ?? null
  }
  return first + (next - first) * (index % 1)
}
export function comparePitch(midi: number, target: number, octave: boolean, threshold: number, near: number, allowance = 0) {
  const pitch = octave ? midi - Math.round((midi - target) / 12) * 12 : midi
  const cents = (pitch - target) * 100
  const distance = Math.max(0, Math.abs(cents) - allowance)
  const grade: Grade = distance <= threshold ? 'hit' : distance <= near ? 'close' : 'miss'
  return { pitch, cents, grade }
}
