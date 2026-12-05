import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type Page = 'library' | 'practice' | 'results' | 'analytics' | 'settings'
export type Mode = 'karaoke' | 'guide' | 'solo'
export const speeds = [0.5, 0.65, 0.75, 0.9, 1, 1.1, 1.25]
export const presets = {
  Relaxed: [50, 100],
  Standard: [30, 65],
  Precision: [17, 40],
} as const
interface Preferences {
  collapsed: boolean
  guide: number
  instrumental: number
  speed: number
  transpose: number
  octave: boolean
  contour: boolean
  threshold: number
  nearThreshold: number
  latency: number | null
  device: string
  mode: Mode
}
interface State extends Preferences {
  page: Page
  selected: string | null
  result: string | null
  set: (data: Partial<Omit<State, 'set'>>) => void
}
export const useStudio = create<State>()(persist(
  (set) => ({
    page: 'library', selected: null, result: null,
    collapsed: false, guide: 0.35, instrumental: 0.85, speed: 1, transpose: 0,
    octave: true, contour: true, threshold: 30, nearThreshold: 65,
    latency: null, device: '', mode: 'karaoke',
    set,
  }),
  {
    name: 'sangeetkar-settings',
    partialize: ({ page: _page, result: _result, set: _set, ...persisted }) => persisted,
  },
))
