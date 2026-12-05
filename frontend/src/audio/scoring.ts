import type { Grade, Melody, Section, SegmentStats, SessionDraft, Stats, TracePoint } from '../types.ts'
import { clamp, comparePitch, noteIndex, noteName, targetAt } from './music.ts'

export interface ScoringOptions {
  transpose: number
  octave: boolean
  contour: boolean
  threshold: number
  nearThreshold: number
}
interface Bucket { total: number; voiced: number; hit: number; points: number; deviation: number; absolute: number }
const empty = (): Bucket => ({ total: 0, voiced: 0, hit: 0, points: 0, deviation: 0, absolute: 0 })
const percent = (count: number, total: number) => total ? Math.round(1000 * count / total) / 10 : 0

export interface Feedback {
  target: number | null
  heard: number | null
  cents: number | null
  grade: Grade | null
}
export const noFeedback: Feedback = { target: null, heard: null, cents: null, grade: null }

export class Scorer {
  private all = empty()
  private sectionData = new Map<number, Bucket>()
  private noteData = new Map<number, Bucket>()
  private noteVisit = empty()
  private previousNote = -1
  private previousTime: number | null = null
  private streak = 0
  private longest = 0
  private low: number | null = null
  private high: number | null = null
  private lastSaved = -Infinity
  private trace: TracePoint[] = []
  private traceStride = 0.075
  readonly live: TracePoint[] = []

  private readonly melody: Melody
  private sections: Section[]

  constructor(melody: Melody) {
    this.melody = melody
    this.sections = melody.sections
  }

  setSections(sections: Section[]) { this.sections = sections }

  disconnect() {
    this.finishNote()
    this.previousTime = null
    this.lastSaved = -Infinity
    this.live.length = 0
  }

  update(time: number, heard: number | null, options: ScoringOptions, elapsed: number): Feedback {
    if (this.previousTime !== null && (time < this.previousTime || time - this.previousTime > 0.16)) this.disconnect()
    this.previousTime = time
    const index = noteIndex(this.melody.notes, time)
    const note = this.melody.notes[index]
    const activeIndex = note && time >= note.start ? index : -1
    if (this.previousNote !== activeIndex) this.finishNote()
    this.previousNote = activeIndex
    const contour = targetAt(this.melody, time)
    const target = contour === null ? null : (options.contour ? contour : (activeIndex < 0 ? Math.round(contour) : note.midi)) + options.transpose
    while (this.live.length && this.live[0].time < time - 10) this.live.shift()
    if (target === null) {
      if (heard !== null) this.live.push({ time, pitch: heard, grade: 'unscored' })
      return { ...noFeedback, heard }
    }

    const next = targetAt(this.melody, time + 0.03)
    const previous = targetAt(this.melody, time - 0.03)
    const variation = next === null || previous === null ? 0 : Math.abs(next - previous) * 20
    const nearEdge = activeIndex >= 0 && Math.min(time - note.start, note.end - time) < 0.055
    const allowance = options.contour ? clamp(variation + (nearEdge ? 9 : 0), 0, 28) : 0
    const result = heard === null ? null : comparePitch(heard, target, options.octave, options.threshold, options.nearThreshold, allowance)
    const section = this.sections.find(item => item.start <= time && item.end > time)
    const buckets = [this.all]
    if (section) buckets.push(this.bucket(this.sectionData, section.start))
    if (activeIndex >= 0) buckets.push(this.bucket(this.noteData, index), this.noteVisit)
    for (const bucket of buckets) {
      bucket.total += elapsed
      if (!result) continue
      bucket.voiced += elapsed
      if (result.grade === 'hit') bucket.hit += elapsed
      bucket.points += elapsed * (result.grade === 'hit' ? 1 : result.grade === 'close' ? 0.5 : 0)
      bucket.deviation += result.cents * elapsed
      bucket.absolute += Math.abs(result.cents) * elapsed
    }
    if (result && heard !== null) {
      this.low = Math.min(heard, this.low ?? heard)
      this.high = Math.max(heard, this.high ?? heard)
      this.track(time, result.pitch, result.grade)
    }
    return { target, heard, cents: result?.cents ?? null, grade: result?.grade ?? null }
  }

  stats(): Stats {
    const { hit, total, voiced, points, deviation, absolute } = this.all
    return {
      accuracy: percent(hit, total), coverage: percent(voiced, total),
      score: total ? Math.round(10000 * points / total) : 0,
      streak: this.streak, longest: this.longest, targetSeconds: total, voicedSeconds: voiced,
      meanCents: voiced ? Math.round(deviation / voiced) : null,
      meanAbsoluteCents: voiced ? Math.round(absolute / voiced) : null,
      low: this.low, high: this.high,
    }
  }

  finish(id: string, song: string, speed: number, options: ScoringOptions): SessionDraft {
    this.finishNote()
    const sectionRows = this.sections.map(section => this.segment(section, this.sectionData.get(section.start)))
    const noteRows = [...this.noteData.entries()].sort((a, b) => a[0] - b[0]).map(([index, bucket]) => {
      const note = this.melody.notes[index]
      return this.segment({ ...note, label: noteName(note.midi + options.transpose) }, bucket)
    })
    return {
      ...this.stats(), ...options, id, song_id: song, speed,
      sections: sectionRows.filter((entry): entry is SegmentStats => entry !== null),
      notes: noteRows.filter((entry): entry is SegmentStats => entry !== null).slice(0, 4096),
      trace: this.trace,
    }
  }

  private bucket(buckets: Map<number, Bucket>, index: number) {
    const current = buckets.get(index) ?? empty()
    buckets.set(index, current)
    return current
  }

  private segment(item: { start: number; end: number; label: string }, bucket?: Bucket) {
    if (!bucket?.total) return null
    return {
      label: item.label, start: item.start, end: item.end,
      accuracy: percent(bucket.hit, bucket.total), coverage: percent(bucket.voiced, bucket.total),
      meanAbsoluteCents: bucket.voiced ? Math.round(bucket.absolute / bucket.voiced) : null,
    }
  }

  private finishNote() {
    if (this.noteVisit.total >= 0.045) {
      this.streak = this.noteVisit.hit / this.noteVisit.total >= 0.65 ? this.streak + 1 : 0
      this.longest = Math.max(this.streak, this.longest)
    }
    this.noteVisit = empty()
    this.previousNote = -1
  }

  private track(time: number, pitch: number, grade: Grade) {
    const point: TracePoint = { time, pitch, grade }
    this.live.push(point)
    if (time - this.lastSaved < this.traceStride) return
    if (this.trace.length >= 8800) {
      this.trace = this.trace.filter((_, index) => index % 2 === 0)
      this.traceStride *= 2
    }
    this.trace.push(point)
    this.lastSaved = time
  }
}
