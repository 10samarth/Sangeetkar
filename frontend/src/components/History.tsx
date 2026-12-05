import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, BarChart3, CalendarDays, ChartNoAxesColumnIncreasing, ChevronDown, CircleCheck, Headphones, Music2, Repeat2, Trash2, Trophy } from 'lucide-react'
import { api } from '../api'
import type { Loop } from '../audio/clock'
import { noteName, timestamp } from '../audio/music'
import type { Melody, Section, Session } from '../types'
import { ErrorNotice, errorText, Legend, Loading, PageHeader } from './shared'
import { PitchGraph } from './PitchGraph'
import { DeleteDialog } from './DeleteDialog'
import { Button } from './ui/button'

const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const pct = (value: number) => `${Math.round(value)}%`

function EmptyHistory({ results, back }: { results?: boolean; back: () => void }) {
  return <div className="card empty history-empty"><span className="empty-icon">{results ? <Trophy size={25} /> : <BarChart3 size={25} />}</span>
    <h2>{results ? 'No takes yet' : 'No practice history'}</h2>
    <p>Finish a singing take to see your scores, note accuracy, and personal bests.</p>
    <Button variant="primary" onClick={back}>Go to song library <ArrowRight size={16} /></Button>
  </div>
}

export function History({ sessions, open, back }: { sessions: Session[]; open: (session: Session) => void; back: () => void }) {
  const [filter, setFilter] = useState('')
  const songs = new Map(sessions.map(session => [session.song_id, session.title]))
  const visible = sessions.filter(session => !filter || session.song_id === filter)
  if (!sessions.length) return <><PageHeader title="Analytics" description="See how your voice develops across practice sessions." /><EmptyHistory back={back} /></>
  const best = visible.reduce((max, session) => Math.max(max, session.score), 0)
  const recent = visible.slice(0, 12).reverse()
  const average = visible.reduce((sum, session) => sum + session.accuracy, 0) / Math.max(1, visible.length)
  const seconds = visible.reduce((sum, session) => sum + session.targetSeconds, 0)
  return <>
    <PageHeader title="Analytics" description="See how your voice develops across practice sessions."
      action={<select aria-label="Filter analytics by song" value={filter} onChange={event => setFilter(event.target.value)}><option value="">All songs</option>
        {[...songs].map(([id, title]) => <option key={id} value={id}>{title}</option>)}
      </select>} />
    <div className="analytics-metrics">
      <Metric title="Practice takes" value={visible.length} icon={<CalendarDays size={18} />} />
      <Metric title="Personal best" value={best.toLocaleString()} icon={<Trophy size={18} />} />
      <Metric title="Average accuracy" value={pct(average)} icon={<CircleCheck size={18} />} />
      <Metric title="Scored practice time" value={timestamp(seconds)} icon={<Headphones size={18} />} />
    </div>
    <section className="card history-chart">
      <div className="card-header"><div><h2>Pitch accuracy over time</h2><p>Most recent {recent.length} {recent.length === 1 ? 'take' : 'takes'}</p></div><ChartNoAxesColumnIncreasing size={21} /></div>
      <div className="history-bars">
        {recent.map(session => <button key={session.id} onClick={() => open(session)} aria-label={`${session.title}, ${pct(session.accuracy)} accuracy, ${fmt.format(new Date(session.created_at))}`}>
          <div className="history-bar" style={{ height: `${Math.max(1, session.accuracy)}%` }}><b>{pct(session.accuracy)}</b></div>
          <small>{day.format(new Date(session.created_at))}</small>
        </button>)}
      </div>
    </section>
    <section className="card history-list">
      <div className="card-header"><div><h2>Session history</h2><p>{visible.length} saved {visible.length === 1 ? 'take' : 'takes'}</p></div></div>
      {visible.map(session => <button className="history-row" onClick={() => open(session)} key={session.id}>
        <span className="workflow-icon"><Music2 size={16} /></span><span><b>{session.title}</b><small>{fmt.format(new Date(session.created_at))}</small></span>
        <b>{pct(session.accuracy)}</b><span>{session.score.toLocaleString()} pts</span><ArrowRight size={16} />
      </button>)}
    </section>
  </>
}

function Metric({ title, value, icon }: { title: string; value: string | number; icon?: React.ReactNode }) {
  return <div className="card analytics-metric"><small>{title}{icon}</small><strong>{value}</strong></div>
}

export function Results({ id, history, retry, back, onDelete }: {
  id: string | null
  history: Session[]
  retry: (song: string, range?: Loop) => void
  back: () => void
  onDelete: (id: string) => Promise<void>
}) {
  const [data, setData] = useState<{ session: Session; melody: Melody | null }>()
  const [error, setError] = useState('')
  const [allNotes, setAllNotes] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const selected = id ?? history[0]?.id
  useEffect(() => {
    if (!selected) return
    const signal = new AbortController()
    setError('')
    setData(undefined)
    setAllNotes(false)
    setConfirmDelete(false)
    void api.session(selected, signal.signal).then(async session => {
      const melody = session.song_available ? await api.melody(session.song_id, signal.signal) : null
      if (!signal.signal.aborted) setData({ session, melody })
    }).catch(error => { if (!signal.signal.aborted) setError(errorText(error)) })
    return () => signal.abort()
  }, [selected])
  const overview = useMemo(() => ({ trace: data?.session.trace ?? [], transpose: data?.session.transpose ?? 0 }), [data])
  if (!selected) return <><PageHeader title="Session results" description="Review the details of your latest take." /><EmptyHistory results back={back} /></>
  if (!data || data.session.id !== selected) return <><PageHeader title="Session results" description="Review your take." />
    {error ? <ErrorNotice message={error} /> : <Loading>Loading take</Loading>}</>
  const { session, melody } = data
  const best = history.filter(item => item.song_id === session.song_id).every(item => item.score <= session.score)
  const canLoop = (section: Section) => melody?.sections.some(item => item.start === section.start && item.end === section.end)
  const weakest = session.sections?.filter(item => item.coverage > 0 && canLoop(item)).sort((a, b) => a.accuracy - b.accuracy)[0]
  return <>
    <PageHeader title="Session results" description={`${session.title} · ${fmt.format(new Date(session.created_at))}`}
      action={<div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
        {melody && <Button variant="primary" onClick={() => retry(session.song_id)}><Repeat2 size={16} /> Practice again</Button>}
        <Button variant="ghost" className="delete-action" onClick={() => setConfirmDelete(true)}><Trash2 size={15} /> Delete session</Button>
      </div>} />
    <section className="card result-hero">
      <div className="score-ring" style={{ '--score': `${session.accuracy}%` } as React.CSSProperties}>
        <div><strong>{pct(session.accuracy)}</strong><small>Pitch accuracy</small></div>
      </div>
      <div className="result-summary">
        <div><small>Score</small><strong>{session.score.toLocaleString()}</strong></div>
        <div><small>Longest streak</small><strong>{session.longest} <em>notes</em></strong></div>
        <div><small>Vocal coverage</small><strong>{pct(session.coverage)}</strong></div>
        <div><small>Vocal range</small><strong>{session.low !== null ? `${noteName(session.low)} – ${noteName(session.high)}` : '—'}</strong></div>
      </div>
      {best && <span className="status ready best-badge"><Trophy size={15} /> Personal best</span>}
    </section>
    <div className="results-grid">
      <section className="card results-pitch">
        <div className="card-header"><div><h2>Pitch performance</h2><p>{session.speed}× speed · {session.transpose ? `${session.transpose > 0 ? '+' : ''}${session.transpose} semitones` : 'Original key'}</p></div><BarChart3 size={19} /></div>
        {melody ? <><PitchGraph melody={melody} overview={overview} /><Legend /></> :
          <p className="muted text-sm">Import and analyze this song to see the pitch graph and practice it again.</p>}
      </section>
      <section className="card settings-group">
        <div className="card-header"><h2>Pitch details</h2></div>
        <div className="control-row"><span>Mean absolute error</span><b>{session.meanAbsoluteCents === null ? '—' : `${session.meanAbsoluteCents} cents`}</b></div>
        <div className="control-row"><span>Pitch tendency</span><b>{session.meanCents === null ? '—' : Math.abs(session.meanCents) < 4 ? 'Centered' : `${Math.abs(session.meanCents)}¢ ${session.meanCents > 0 ? 'sharp' : 'flat'}`}</b></div>
        <div className="control-row"><span>On-pitch tolerance</span><b>±{session.threshold} cents</b></div>
        {weakest && <div className="focus-section"><b>Practice focus</b><p>{weakest.label} had {pct(weakest.accuracy)} pitch accuracy.</p><Button size="small" onClick={() => retry(session.song_id, weakest)}><Repeat2 size={14} /> Loop this section</Button></div>}
      </section>
      <section className="card">
        <div className="card-header"><h2>Sections</h2></div>
        {session.sections?.map(section => <div key={section.start} className="data-row">
          <div><b>{section.label}</b><small>{timestamp(section.start)} – {timestamp(section.end)}</small></div>
          <strong>{pct(section.accuracy)}</strong>{canLoop(section) && <Button size="small" onClick={() => retry(session.song_id, section)}><Repeat2 size={14} /> Loop</Button>}
        </div>)}
        {!session.sections?.length && <p className="muted">No section data in this take.</p>}
      </section>
      <section className="card">
        <div className="card-header"><h2>Note breakdown</h2></div>
        {session.notes?.slice(0, allNotes ? undefined : 6).map(note => <div key={note.start} className="data-row note-row">
          <div><b>{note.label}</b><small>{timestamp(note.start, true)}</small></div><span>{note.meanAbsoluteCents === null ? '—' : `${note.meanAbsoluteCents}¢ error`}</span><strong>{pct(note.accuracy)}</strong>
        </div>)}
        {!session.notes?.length && <p className="muted">This take contains pitch contour data without stable notes.</p>}
        {(session.notes?.length ?? 0) > 6 && <Button variant="ghost" size="small" onClick={() => setAllNotes(value => !value)}><ChevronDown size={15} />{allNotes ? 'Show fewer notes' : `Show all ${session.notes?.length} notes`}</Button>}
      </section>
    </div>
    {confirmDelete && <DeleteDialog heading="Delete this practice session?" label="Delete session"
      description="This permanently removes this take, including its score, note breakdown, and pitch trail."
      onClose={() => setConfirmDelete(false)} onDelete={() => onDelete(session.id)} />}
  </>
}
