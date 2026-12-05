export type SongStatus = 'queued' | 'decoding' | 'separating' | 'analyzing' | 'ready' | 'failed'
export interface Song {
  id: string
  title: string
  artist: string
  duration: number
  status: SongStatus
  error: string | null
  created_at: string
}
export interface Note { start: number; end: number; midi: number; duration?: number }
export interface Section { start: number; end: number; label: string }
export interface Lyric { start: number; end: number; text: string }
export interface Melody {
  duration: number
  hop: number
  pitch: (number | null)[]
  notes: Note[]
  sections: Section[]
  waveform: number[]
}
export interface PitchFrame {
  time: number
  hz: number
  clarity: number
  rms: number
}
export type Grade = 'hit' | 'close' | 'miss'
export interface TracePoint { time: number; pitch: number; grade: Grade | 'unscored' }
export interface Stats {
  accuracy: number
  coverage: number
  score: number
  streak: number
  longest: number
  targetSeconds: number
  voicedSeconds: number
  meanCents: number | null
  meanAbsoluteCents: number | null
  low: number | null
  high: number | null
}
export interface SegmentStats { label: string; start: number; end: number; accuracy: number; coverage: number; meanAbsoluteCents: number | null }
export interface SessionDraft extends Stats {
  id: string
  song_id: string
  speed: number
  transpose: number
  octave: boolean
  contour: boolean
  threshold: number
  nearThreshold: number
  sections: SegmentStats[]
  notes: SegmentStats[]
  trace: TracePoint[]
}
export interface Session extends Omit<SessionDraft, 'trace' | 'notes' | 'sections'> {
  created_at: string
  title: string
  artist: string
  song_available: boolean
  trace?: TracePoint[]
  notes?: SegmentStats[]
  sections?: SegmentStats[]
}
