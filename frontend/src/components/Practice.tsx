import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, AudioLines, Check, Flag, Headphones, Mic, MicOff, Pause, Play, Repeat2, RotateCcw, SkipBack, SkipForward, SlidersHorizontal, Square, Trash2 } from 'lucide-react'
import { api } from '../api'
import { audioContext, Microphone, outputLatency, Transport } from '../audio/engine'
import type { Loop } from '../audio/clock'
import { clamp, noteName, targetAt, timestamp, toMidi } from '../audio/music'
import { noFeedback, Scorer } from '../audio/scoring'
import type { Feedback } from '../audio/scoring'
import { useStudio } from '../store'
import type { Mode } from '../store'
import type { Lyric, Section, Session, Song, Stats } from '../types'
import type { TrackData } from './Library'
import { ArrangementControls, ErrorNotice, errorText, Legend, Loading, PageHeader, Range } from './shared'
import { PitchGraph } from './PitchGraph'
import { Button } from './ui/button'
import { DeleteDialog } from './DeleteDialog'

const modes: { id: Mode; name: string }[] = [
  { id: 'karaoke', name: 'Karaoke' }, { id: 'guide', name: 'Guide' }, { id: 'solo', name: 'Solo' },
]
const emptyStats: Stats = {
  accuracy: 0, coverage: 0, score: 0, streak: 0, longest: 0,
  targetSeconds: 0, voicedSeconds: 0, meanCents: null, meanAbsoluteCents: null, low: null, high: null,
}

function lyricAt(lyrics: Lyric[], time: number) {
  let low = 0
  let high = lyrics.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (lyrics[middle].end <= time) low = middle + 1
    else high = middle
  }
  const entry = lyrics[low]
  if (entry && entry.start <= time) return { current: entry, next: lyrics[low + 1] }
  return { current: undefined, next: entry }
}

interface Props {
  song: Song
  track: TrackData
  initial?: Loop
  onSaved: (session: Session, show: boolean) => void
  onSections: (id: string, sections: Section[]) => void
}
export function Practice({ song, track: { melody, lyrics }, initial, onSaved, onSections }: Props) {
  const { speed, transpose, mode, instrumental, guide, octave, contour, threshold, nearThreshold, set } = useStudio()
  const [transport] = useState(() => new Transport())
  const [microphone] = useState(() => new Microphone())
  const [initialTake] = useState(() => ({ scorer: new Scorer(melody), id: crypto.randomUUID(), hasMelody: melody.pitch.some(value => value !== null) }))
  const scorer = useRef(initialTake.scorer)
  const take = useRef(initialTake.id)
  const renderData = useRef({ feedback: noFeedback, level: 0 })
  const lastFrame = useRef(0)
  const lastSettings = useRef({ speed, transpose, octave, contour, threshold, nearThreshold })
  const [useMic, setUseMic] = useState(initialTake.hasMelody)
  const [loaded, setLoaded] = useState(false)
  const [loadingError, setLoadingError] = useState('')
  const [arrangementRetry, retryArrangement] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [starting, setStarting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [time, setTime] = useState(initial?.start ?? 0)
  const [stats, setStats] = useState(emptyStats)
  const [feedback, setFeedback] = useState<Feedback>(noFeedback)
  const [level, setLevel] = useState(0)
  const [loop, setLoop] = useState<Loop | null>(initial ?? null)
  const [marks, setMarks] = useState<Loop>(initial ?? { start: 0, end: Math.min(12, melody.duration) })
  const [sectionId, setSectionId] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<Section | null>(null)
  const section = melody.sections.find(item => String(item.start) === sectionId)
  const initialCursor = useRef(initial?.start ?? 0)
  const mounted = useRef(false)
  const firstLoad = useRef(true)
  const runningSave = useRef<Promise<Session> | null>(null)

  function refresh() {
    setTime(transport.audible())
    setStats(scorer.current.stats())
    setFeedback(renderData.current.feedback)
    setLevel(renderData.current.level)
  }

  function disconnect() {
    microphone.stop()
    scorer.current.disconnect()
    lastFrame.current = 0
    renderData.current = { level: 0, feedback: noFeedback }
  }

  function pause() {
    transport.pause()
    setPlaying(false)
    disconnect()
    refresh()
  }

  function archive() {
    if (runningSave.current) return runningSave.current
    if (scorer.current.stats().targetSeconds < 0.2) return null
    const config = lastSettings.current
    const payload = scorer.current.finish(take.current, song.id, config.speed, config)
    const savingTake = api.save(payload)
    runningSave.current = savingTake
    void savingTake.finally(() => { if (runningSave.current === savingTake) runningSave.current = null }).catch(() => {})
    return savingTake
  }

  function newTake() {
    scorer.current = new Scorer(melody)
    take.current = crypto.randomUUID()
    if (mounted.current) setStats(emptyStats)
  }

  async function finish(show = true) {
    pause()
    const saved = archive()
    if (!saved) {
      if (show) setError('Sing along with a target note to save a take.')
      return !show
    }
    setError('')
    setSaving(true)
    try {
      const result = await saved
      newTake()
      onSaved(result, show && mounted.current)
      return true
    } catch (error) {
      if (mounted.current) setError(errorText(error))
      return false
    } finally { if (mounted.current) setSaving(false) }
  }

  async function changeArrangement(update: { speed?: number; transpose?: number }) {
    initialCursor.current = transport.audible()
    if (await finish(false)) set(update)
  }

  const finishRef = useRef(finish)
  finishRef.current = finish
  useEffect(() => {
    mounted.current = true
    microphone.onFrame = frame => {
      const ctx = audioContext()
      const settings = useStudio.getState()
      const correction = settings.latency === null ? outputLatency(ctx) + microphone.inputLatency : settings.latency / 1000
      const songTime = transport.songAt(frame.time - correction)
      const elapsed = clamp(lastFrame.current ? frame.time - lastFrame.current : 0.02, 0.003, 0.05)
      lastFrame.current = frame.time
      const heard = frame.hz > 0 ? toMidi(frame.hz) : null
      const feedback = songTime === null ? { ...noFeedback, heard } : scorer.current.update(songTime, heard, lastSettings.current, elapsed)
      renderData.current = { feedback, level: clamp(frame.rms * 12, 0, 1) }
    }
    transport.onEnd = () => { void finishRef.current(scorer.current.stats().targetSeconds >= 0.2) }
    return () => {
      mounted.current = false
      disconnect()
      transport.close()
      // Preserve an interrupted take when leaving the studio.
      const pending = archive()
      if (pending) void pending.then(session => onSaved(session, false)).catch(() => {})
    }
  // Transport and microphone live for the lifetime of this song view.
  }, [microphone, transport, song.id, onSaved])

  useEffect(() => {
    const signal = new AbortController()
    setLoaded(false)
    setLoadingError('')
    transport.load(song.id, melody.duration, speed, transpose, signal.signal).then(() => {
      if (signal.signal.aborted) return
      const position = firstLoad.current ? (initial?.start ?? 0) : initialCursor.current
      firstLoad.current = false
      transport.seek(position)
      lastSettings.current = { speed, transpose, octave, contour, threshold, nearThreshold }
      setLoaded(true)
      refresh()
    }).catch(error => {
      if (!signal.signal.aborted) setLoadingError(errorText(error))
    })
    return () => signal.abort()
  }, [transport, melody.duration, song.id, speed, transpose, arrangementRetry])

  useEffect(() => {
    transport.mix(mode, instrumental, guide)
  }, [transport, mode, instrumental, guide])

  useEffect(() => { transport.setLoop(loop) }, [transport, loop])

  useEffect(() => {
    if (!playing) return
    const id = window.setInterval(refresh, 33)
    return () => clearInterval(id)
  }, [playing, transport])

  async function toggle() {
    if (transport.playing) { pause(); return }
    setStarting(true)
    setError('')
    try {
      if (useMic && !microphone.active) await microphone.start(useStudio.getState().device)
      if (!mounted.current) return
      await transport.play()
      setPlaying(transport.playing)
    } catch (error) {
      if (!mounted.current) return
      microphone.stop()
      setError(`${errorText(error)} You can choose Listen only or select a different input in Settings.`)
    } finally { if (mounted.current) setStarting(false) }
  }

  function seek(position: number) {
    scorer.current.disconnect()
    renderData.current.feedback = noFeedback
    transport.seek(position)
    refresh()
  }

  function selectLoop(value: string) {
    setSectionId(value)
    const selected = melody.sections.find(item => String(item.start) === value)
    if (selected) {
      const range = { start: selected.start, end: selected.end }
      setMarks(range)
      setLoop(range)
      transport.setLoop(range)
      seek(range.start)
    }
  }

  async function deleteSection(target: Section) {
    const sections = await api.deleteSection(song.id, target.start)
    scorer.current.setSections(sections)
    onSections(song.id, sections)
    setSectionId('')
    setMarks({ start: 0, end: Math.min(12, melody.duration) })
    setLoop(null)
  }

  const minLoop = Math.min(0.25, melody.duration)
  function changeMarks(next: Loop) {
    setMarks(next)
    setSectionId('')
    if (loop) setLoop(next)
  }
  const { current, next } = lyricAt(lyrics, time)
  const target = targetAt(melody, time)
  const cents = feedback.cents === null ? null : Math.round(feedback.cents)
  const quality = feedback.grade === 'hit' ? 'On pitch' : cents === null ? (playing ? (useMic ? (target === null ? 'Rest' : 'Sing the target') : 'Listening') : 'Ready when you are') : cents > 0 ? 'Sing lower' : 'Sing higher'

  return <>
    <PageHeader title={song.title} description={song.artist || 'Practice studio'}
      action={<Button onClick={() => set({ page: 'library' })}><ArrowLeft size={16} /> Library</Button>} />
    {error && <ErrorNotice message={error} />}
    {!initialTake.hasMelody && <p className="muted mb-3 text-sm">No clear vocal melody was detected. You can still listen to the track and use the practice controls.</p>}
    {loadingError && <div className="error-row"><ErrorNotice message={loadingError} /><Button onClick={() => retryArrangement(value => value + 1)}>Retry audio</Button></div>}
    <div className="practice-grid">
      <section className="card studio-card">
        <div className="live-heading"><span><AudioLines size={17} /> Pitch monitor</span><span className={`status ${playing && useMic ? 'ready' : ''}`}><i />{playing && useMic ? 'Microphone live' : 'Mic standby'}</span></div>
        <div className="metrics">
          <div><small>Accuracy</small><strong className="lime">{stats.targetSeconds ? `${Math.round(stats.accuracy)}%` : '—'}</strong></div>
          <div><small>Score</small><strong>{stats.score.toLocaleString()}</strong></div>
          <div><small>Streak</small><strong>{stats.streak}<em>×</em></strong></div>
          <div><small>Current note</small><strong>{noteName(feedback.heard)}</strong></div>
        </div>
        <PitchGraph melody={melody} source={() => ({ time: transport.audible(), trace: scorer.current.live, transpose, playing: transport.playing })} />
        <Legend live />
        <div className="lyrics-display">
          <div className="lyrics-current">{current?.text ?? (lyrics.length ? (next ? 'Lyrics coming up' : 'Instrumental') : target === null ? 'Follow the melody' : noteName(target + transpose))}</div>
          <div className="lyrics-next">{next?.text ?? (!lyrics.length ? 'Add timed lyrics from the song library.' : ' ')}</div>
        </div>
        <div className="seek-row">
          <time>{timestamp(time)}</time>
          <input type="range" aria-label="Playback position" min="0" max={melody.duration} step=".01" value={time} disabled={!loaded}
            style={{ '--progress': `${100 * time / melody.duration}%` } as React.CSSProperties}
            onChange={event => seek(event.target.valueAsNumber)} />
          <time>{timestamp(melody.duration)}</time>
        </div>
        <div className="transport">
          <Button size="icon" variant="ghost" aria-label="Restart" title="Restart" disabled={!loaded} onClick={() => seek(loop?.start ?? 0)}><RotateCcw size={18} /></Button>
          <Button size="icon" variant="ghost" aria-label="Back five seconds" title="Back five seconds" disabled={!loaded} onClick={() => seek(transport.audible() - 5)}><SkipBack size={19} /></Button>
          <Button size="icon" variant="primary" className="play-button" aria-label={playing ? 'Pause' : 'Play'} disabled={!loaded || starting || saving} onClick={() => void toggle()}>
            {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
          </Button>
          <Button size="icon" variant="ghost" aria-label="Forward five seconds" title="Forward five seconds" disabled={!loaded} onClick={() => seek(transport.audible() + 5)}><SkipForward size={19} /></Button>
          <Button size="small" disabled={!loaded || starting || saving} onClick={() => void finish()}><Square size={13} /> Finish</Button>
        </div>
        <div className="session-status">
          {starting ? <Loading>{useMic ? 'Opening microphone' : 'Starting audio'}</Loading> : saving ? <Loading>Saving take</Loading> : !loaded && !loadingError ? <Loading>Preparing practice audio</Loading> :
            <Button size="small" variant="ghost" disabled={saving} aria-pressed={useMic} onClick={() => {
              pause(); setUseMic(!useMic); setError('')
            }}>{useMic ? <Mic size={15} /> : <MicOff size={15} />}{useMic ? 'Microphone on for practice' : 'Listen only'}</Button>}
        </div>
      </section>

      <aside className="practice-side">
        <section className="card feedback-card">
          <div className="card-header"><h2>Live feedback</h2><Mic size={18} /></div>
          <div className={`feedback-value ${feedback.grade ?? ''}`}>{quality}</div>
          <div className="feedback-description">{cents !== null ? `${cents > 0 ? '+' : ''}${cents} cents${cents === 0 ? '' : cents > 0 ? ' · sharp' : ' · flat'}` : 'Pitch deviation in cents'}</div>
          <div className="tuning-meter"><span style={{ left: `${50 + clamp(cents ?? 0, -100, 100) / 2}%`, opacity: cents === null ? 0.3 : 1 }} /></div>
          <div className="tuning-scale"><span>Flat</span><span>In tune</span><span>Sharp</span></div>
          <div className="control-row"><span>Vocal coverage</span><b>{stats.targetSeconds ? `${Math.round(stats.coverage)}%` : '—'}</b></div>
          <div className="control-row"><span>Input level</span><div className="input-meter"><i style={{ width: `${level * 100}%` }} /></div></div>
        </section>
        <section className="card settings-group">
          <div className="card-header"><h2>Practice controls</h2><SlidersHorizontal size={17} /></div>
          <div className="segmented" aria-label="Practice mode">
            {modes.map(item => <button key={item.id} className={mode === item.id ? 'active' : ''} aria-pressed={mode === item.id} onClick={() => set({ mode: item.id })}>{item.name}</button>)}
          </div>
          <ArrangementControls disabled={saving || starting} onSpeed={speed => void changeArrangement({ speed })} onKey={transpose => void changeArrangement({ transpose })} />
          <Range label="Instrumental" value={instrumental} onChange={instrumental => set({ instrumental })} />
          <Range label="Guide vocals" value={guide} onChange={guide => set({ guide, mode: 'guide' })} />
          <div className="control-row"><span>Octave matching</span><b>{octave ? 'Any octave' : 'Exact octave'}</b></div>
          <p className="hint"><Headphones size={14} /> Headphones reduce backing bleed into the mic.</p>
        </section>
        <section className="card settings-group">
          <div className="card-header"><h2>Section loop</h2><Repeat2 size={19} /></div>
          <label className="control-row"><span>Repeat section</span><select value={sectionId} onChange={event => selectLoop(event.target.value)}>
            <option value="">Custom</option>{melody.sections.map(item => <option value={item.start} key={item.start}>{item.label}</option>)}
          </select></label>
          <div className="loop-marks">
            <Button size="small" title="Set loop start to current position" onClick={() => changeMarks({ ...marks, start: clamp(transport.audible(), 0, marks.end - minLoop) })}><Flag size={13} /> A {timestamp(marks.start, true)}</Button>
            <Button size="small" title="Set loop end to current position" onClick={() => changeMarks({ ...marks, end: clamp(transport.audible(), marks.start + minLoop, melody.duration) })}><Flag size={13} /> B {timestamp(marks.end, true)}</Button>
          </div>
          <Button className="w-full" size="small" variant={loop ? 'primary' : 'secondary'} aria-pressed={Boolean(loop)} onClick={() => { setLoop(loop ? null : marks) }}>{loop ? <Check size={15} /> : <Repeat2 size={15} />}{loop ? 'Loop enabled' : 'Enable loop'}</Button>
          {section && <Button variant="ghost" size="small" className="delete-action mt-2" onClick={() => setDeleteTarget(section)}>
            <Trash2 size={14} /> Delete section
          </Button>}
        </section>
      </aside>
    </div>
    {deleteTarget && <DeleteDialog heading={`Delete “${deleteTarget.label}”?`} label="Delete section"
      description="This removes the section from the practice loop menu. Past results keep the scores recorded for this section."
      onClose={() => setDeleteTarget(null)} onDelete={() => deleteSection(deleteTarget)} />}
  </>
}
