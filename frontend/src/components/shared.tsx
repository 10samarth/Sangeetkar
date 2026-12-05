import type { ReactNode } from 'react'
import { AudioLines, CircleAlert, LoaderCircle } from 'lucide-react'
import type { SongStatus } from '../types'
import { useStudio, speeds } from '../store'

export const stages: Record<SongStatus, string> = {
  queued: 'Queued', decoding: 'Decoding audio', separating: 'Separating stems',
  analyzing: 'Extracting melody', ready: 'Ready to practice', failed: 'Processing failed',
}
export const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
export function statusPending(status: SongStatus) { return status !== 'ready' && status !== 'failed' }
export function PageHeader({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <header className="page-header">
    <div><h1>{title}</h1><p>{description}</p></div>
    {action}
  </header>
}
export function ErrorNotice({ message }: { message: string }) {
  return <div className="error-notice" role="alert"><CircleAlert size={17} /><span>{message}</span></div>
}
export function Loading({ children }: { children: ReactNode }) {
  return <div className="loading" role="status"><LoaderCircle className="spinner" size={17} />{children}</div>
}
export function TrackIcon({ className = '' }: { className?: string }) {
  return <div className={`track-icon ${className}`}><AudioLines size={22} strokeWidth={1.6} /></div>
}
export function Status({ status }: { status: SongStatus }) {
  return <span className={`status ${status}`}><i />{stages[status]}</span>
}
export function Range({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return <label className="control-row"><span>{label}</span><span className="range-row">
    <input aria-label={label} type="range" min="0" max="1" step=".01" value={value} onChange={event => onChange(event.target.valueAsNumber)} />
    <output>{Math.round(value * 100)}%</output>
  </span></label>
}
export function ArrangementControls({ onSpeed, onKey, disabled }: { onSpeed?: (value: number) => void; onKey?: (value: number) => void; disabled?: boolean }) {
  const { speed, transpose, set } = useStudio()
  return <>
    <label className="control-row"><span>Playback speed</span><select disabled={disabled} value={speed} onChange={event => (onSpeed ?? (speed => set({ speed })))(Number(event.target.value))}>
      {speeds.map(speed => <option value={speed} key={speed}>{speed}×</option>)}
    </select></label>
    <label className="control-row"><span>Key transpose</span><select disabled={disabled} value={transpose} onChange={event => (onKey ?? (transpose => set({ transpose })))(Number(event.target.value))}>
      {Array.from({ length: 13 }, (_, i) => i - 6).map(key => <option value={key} key={key}>{key ? `${key > 0 ? '+' : ''}${key} st` : 'Original'}</option>)}
    </select></label>
  </>
}
export function Legend({ live = false }: { live?: boolean }) {
  return <div className="legend"><span><i className="target" />Target melody</span><span><i className="hit" />On pitch</span><span><i className="close" />Close</span><span><i className="miss" />Off pitch</span>{live && <span><i className="unscored" />No target</span>}</div>
}
