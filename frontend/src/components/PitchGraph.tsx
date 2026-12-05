import { useEffect, useRef } from 'react'
import type { Melody, TracePoint } from '../types'
import { clamp, noteIndex, noteName, timestamp } from '../audio/music'

const colors = { hit: '#c5fa72', close: '#ffc96a', miss: '#ff7a90', unscored: '#9badbc' }
type GraphSource = () => { time: number; trace: TracePoint[]; transpose: number; playing: boolean }
const emptyTrace: TracePoint[] = []

export function PitchGraph({ melody, source, overview }: { melody: Melody; source?: GraphSource; overview?: { trace: TracePoint[]; transpose: number } }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const inputs = useRef({ melody, source, overview })
  inputs.current = { melody, source, overview }
  useEffect(() => {
    const element = canvas.current!
    const ctx = element.getContext('2d')!
    let width = 0
    let height = 0
    let frame = 0
    let center: number | null = null
    let lastPaint: { time: number; transpose: number; trace: TracePoint[]; playing: boolean } | null = null
    const observer = new ResizeObserver(([entry]) => {
      lastPaint = null
      width = entry.contentRect.width
      height = entry.contentRect.height
      const scale = Math.min(window.devicePixelRatio || 1, 2)
      element.width = Math.round(width * scale)
      element.height = Math.round(height * scale)
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      if (inputs.current.overview) {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(draw)
      }
    })
    observer.observe(element)

    function draw() {
      if (!inputs.current.overview) frame = requestAnimationFrame(draw)
      if (!width || !height) return
      const { melody, source, overview } = inputs.current
      const { time, trace, transpose, playing } = source?.() ?? {
        time: 0, trace: overview?.trace ?? emptyTrace, transpose: overview?.transpose ?? 0, playing: false,
      }
      if (!playing && lastPaint && !lastPaint.playing && lastPaint.time === time && lastPaint.transpose === transpose && lastPaint.trace === trace) return
      lastPaint = { time, transpose, playing, trace }
      const left = 45, right = width - 12, top = 17, bottom = height - 29
      const span = overview ? melody.duration : (width < 440 ? 8 : 10)
      const start = overview ? 0 : time - span * 0.33
      const end = start + span
      const notes = melody.notes
      const first = noteIndex(notes, start)
      let low = Infinity, high = -Infinity, after = first
      while (after < notes.length && notes[after].start < end) {
        const value = notes[after++].midi + transpose
        low = Math.min(low, value)
        high = Math.max(high, value)
      }
      if (!Number.isFinite(low)) {
        const fallback = (notes[first] ?? notes[first - 1])?.midi ?? 60
        low = high = fallback + transpose
      }
      const middle = (low + high) / 2
      center = center === null || !playing ? middle : center + (middle - center) * 0.09
      const range = Math.max(12, high - low + 5)
      const y = (note: number) => (top + bottom) / 2 - (note - center!) * (bottom - top) / range
      const x = (seconds: number) => left + (seconds - start) * (right - left) / span

      ctx.clearRect(0, 0, width, height)
      ctx.fillStyle = '#101310'
      ctx.fillRect(0, 0, width, height)
      ctx.textBaseline = 'middle'
      ctx.font = '10px ui-monospace, monospace'
      const pitchSpacing = range > 28 ? 4 : 2
      for (let n = Math.floor((center - range / 2) / pitchSpacing) * pitchSpacing; n <= center + range / 2; n += pitchSpacing) {
        if (y(n) < top || y(n) > bottom) continue
        ctx.fillStyle = '#777f72'
        ctx.fillText(noteName(n), 9, y(n))
        ctx.fillStyle = '#252b23'
        ctx.fillRect(left, y(n), right - left, 1)
      }
      const interval = overview ? Math.max(1, Math.ceil(span / 7 / 5) * 5) : width < 440 ? 2 : 1
      for (let t = Math.ceil(start / interval) * interval; t <= end; t += interval) {
        ctx.fillStyle = t === 0 ? '#40483b' : '#222821'
        ctx.fillRect(x(t), top, 1, bottom - top)
        if (t >= 0 && t <= melody.duration && x(t) < right - 17) {
          ctx.fillStyle = '#81877b'
          ctx.fillText(timestamp(t), x(t) + 3, height - 12)
        }
      }

      ctx.save()
      ctx.beginPath()
      ctx.rect(left, top, right - left, bottom - top)
      ctx.clip()
      const playhead = x(time)
      if (!overview) {
        const zone = ctx.createLinearGradient(left, 0, playhead, 0)
        zone.addColorStop(0, '#aaf95a00')
        zone.addColorStop(1, '#aaf95a09')
        ctx.fillStyle = zone
        ctx.fillRect(left, top, playhead - left, bottom - top)
      }

      for (let index = first; index < after; index++) {
        const note = notes[index]
        const startX = x(note.start) + 1
        const size = Math.max(1, x(note.end) - startX - 1)
        const pitchY = y(note.midi + transpose)
        ctx.fillStyle = !overview && note.start < time && note.end > time ? '#59783b' : '#4a5547'
        ctx.beginPath()
        ctx.roundRect(startX, pitchY - 5, size, 10, 4)
        ctx.fill()
        if (size > 27 && !overview) {
          ctx.fillStyle = '#d9dfd3'
          ctx.font = '9px ui-monospace, monospace'
          ctx.fillText(noteName(note.midi + transpose), Math.max(startX + 4, left + 2), pitchY)
        }
      }

      ctx.beginPath()
      ctx.lineWidth = 1
      ctx.strokeStyle = '#9ca99591'
      let continuous = false
      const contourStep = overview ? Math.max(1, Math.ceil(span / (melody.hop * (width - left)))) : 1
      for (let i = Math.max(0, Math.floor(start / melody.hop)); i < Math.min(melody.pitch.length, end / melody.hop); i += contourStep) {
        const pitch = melody.pitch[i]
        if (pitch === null) { continuous = false; continue }
        const px = x(i * melody.hop)
        const py = y(pitch + transpose)
        if (continuous) ctx.lineTo(px, py)
        else ctx.moveTo(px, py)
        continuous = true
      }
      ctx.stroke()

      ctx.lineWidth = overview ? 1.7 : 2.6
      ctx.lineCap = 'round'
      for (let i = 0; i < trace.length; i++) {
        const point = trace[i]
        if (point.time < start || point.time > end) continue
        const prev = trace[i - 1]
        ctx.strokeStyle = ctx.fillStyle = colors[point.grade]
        const px = x(point.time)
        const py = y(point.pitch)
        if (prev && point.time > prev.time && point.time - prev.time <= 0.13 && Math.abs(point.pitch - prev.pitch) < 5) {
          ctx.beginPath()
          ctx.moveTo(x(prev.time), y(prev.pitch))
          ctx.lineTo(px, py)
          ctx.stroke()
        } else {
          ctx.fillRect(px - 1, py - 1, 2, 2)
        }
      }
      if (!overview) {
        ctx.fillStyle = '#c5fa72'
        ctx.fillRect(playhead, top, 1, bottom - top)
        const last = trace.at(-1)
        if (last && Math.abs(time - last.time) < 0.16) {
          ctx.fillStyle = colors[last.grade]
          ctx.beginPath()
          ctx.arc(x(last.time), y(last.pitch), 4.5, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      ctx.restore()
    }
    frame = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(frame); observer.disconnect() }
  }, [melody, overview])
  return <canvas className="pitch-graph" ref={canvas} role="img" aria-label={overview ? 'Pitch performance across the track' : 'Scrolling target melody and live pitch'} />
}
