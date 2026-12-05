import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioWaveform, BarChart3, BookOpen, CircleHelp, Headphones, Mic2, PanelLeftClose, PanelLeftOpen, Settings2, Trophy } from 'lucide-react'
import { createRoot } from 'react-dom/client'
import { api } from './api'
import type { Loop } from './audio/clock'
import { History, Results } from './components/History'
import { Library } from './components/Library'
import type { TrackData } from './components/Library'
import { Practice } from './components/Practice'
import { Settings } from './components/Settings'
import { ErrorNotice, errorText, Loading, PageHeader, statusPending } from './components/shared'
import { Button } from './components/ui/button'
import { useStudio } from './store'
import type { Page } from './store'
import type { Session, Song } from './types'
import './styles.css'

const pages = [
  { id: 'library', label: 'Song library', icon: BookOpen },
  { id: 'practice', label: 'Practice', icon: Mic2 },
  { id: 'results', label: 'Results', icon: Trophy },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings2 },
] as const

function App() {
  const { page, selected, collapsed, result, set } = useStudio()
  const [songs, setSongs] = useState<Song[]>([])
  const [sessions, setSessions] = useState<Session[]>([])
  const [data, setData] = useState<{ id: string; track: TrackData } | null>(null)
  const [trackError, setTrackError] = useState('')
  const [syncError, setSyncError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [updating, setUpdating] = useState(true)
  const [loop, setLoop] = useState<Loop>()
  const listRequest = useRef(0)
  const historyRequest = useRef(0)
  const song = songs.find(item => item.id === selected) ?? songs[0]
  const track = song && data?.id === song.id ? data.track : null
  const pending = songs.some(song => statusPending(song.status))

  const refresh = useCallback(async () => {
    const request = ++listRequest.current
    try {
      const songs = await api.songs()
      if (request === listRequest.current) { setSongs(songs); setSyncError('') }
    } catch (error) {
      if (request === listRequest.current) setSyncError(errorText(error))
    } finally {
      if (request === listRequest.current) setUpdating(false)
    }
  }, [])
  const refreshHistory = useCallback(async () => {
    const request = ++historyRequest.current
    try {
      const sessions = await api.sessions()
      if (request === historyRequest.current) { setSessions(sessions); setHistoryError('') }
    } catch (error) {
      if (request === historyRequest.current) setHistoryError(errorText(error))
    }
  }, [])
  useEffect(() => { void refresh(); void refreshHistory() }, [refresh, refreshHistory])
  useEffect(() => {
    if (!pending) return
    const id = window.setInterval(() => { void refresh() }, 850)
    return () => window.clearInterval(id)
  }, [pending, refresh])

  useEffect(() => {
    setTrackError('')
    setData(null)
    if (song?.status !== 'ready') return
    const signal = new AbortController()
    void Promise.all([api.melody(song.id, signal.signal), api.lyrics(song.id, signal.signal)])
      .then(([melody, lyrics]) => { if (!signal.signal.aborted) setData({ id: song.id, track: { melody, lyrics } }) })
      .catch(error => { if (!signal.signal.aborted) setTrackError(errorText(error)) })
    return () => signal.abort()
  }, [song?.id, song?.status])

  useEffect(() => { window.scrollTo(0, 0) }, [page])
  const navigate = (page: Page) => {
    if (page === 'practice') setLoop(undefined)
    set({ page })
  }
  const onSaved = useCallback((session: Session, show: boolean) => {
    setSessions(previous => [session, ...previous.filter(item => item.id !== session.id)].sort((a, b) => b.created_at.localeCompare(a.created_at)))
    if (show) useStudio.getState().set({ result: session.id, page: 'results' })
  }, [])

  function retryPractice(id: string, loop?: Loop) {
    const original = sessions.find(session => session.id === (result ?? sessions[0]?.id) && session.song_id === id)
    setLoop(loop)
    set({
      selected: id,
      page: 'practice',
      ...(original ? {
        speed: original.speed, transpose: original.transpose, octave: original.octave, contour: original.contour ?? true,
        threshold: original.threshold, nearThreshold: original.nearThreshold,
      } : {}),
    })
  }

  return <div className={`shell ${collapsed ? 'collapsed' : ''}`}>
    <aside className="sidebar">
      <div className="sidebar-head">
        <button className="brand" aria-label="Sangeetkar song library" onClick={() => navigate('library')}>
          <span className="brand-icon"><AudioWaveform size={23} strokeWidth={2} /></span><span className="brand-word">Sangeetkar<small>VOCAL STUDIO</small></span>
        </button>
        <Button variant="ghost" size="icon" className="sidebar-toggle" onClick={() => set({ collapsed: !collapsed })}
          aria-expanded={!collapsed} aria-controls="primary-nav" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} title={collapsed ? 'Expand navigation' : 'Collapse navigation'}>
          {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </Button>
      </div>
      <nav id="primary-nav" aria-label="Studio" className="nav-list">
        {pages.map(({ id, label, icon: Icon }) => <button key={id} className={`nav-item ${page === id ? 'current' : ''}`} onClick={() => navigate(id)}
          title={label} aria-label={label} aria-current={page === id ? 'page' : undefined}>
          <Icon size={18} strokeWidth={1.75} /><span>{label}</span>
        </button>)}
      </nav>
      <div className="local-status" title={syncError ? 'Local server disconnected' : 'Files stay on this Mac'}><i className={syncError ? 'offline' : ''} /><span><b>{syncError ? 'Server disconnected' : 'Local studio'}</b><small>{syncError ? 'Check startup script' : 'Files stay on this Mac'}</small></span></div>
    </aside>
    <main>
      {syncError && <div className="error-row"><ErrorNotice message={syncError} /><Button size="small" onClick={() => void refresh()}>Reconnect</Button></div>}
      {historyError && (page === 'results' || page === 'analytics') && <div className="error-row"><ErrorNotice message={historyError}/><Button onClick={() => void refreshHistory()}>Retry history</Button></div>}
      {page === 'library' && (updating ? <Loading>Opening your song library</Loading> : <Library songs={songs} selected={song} track={track} trackError={trackError} sessions={sessions}
        onSelect={song => set({ selected: song.id })}
        onUpload={async file => {
          const song = await api.upload(file)
          setSongs(previous => [song, ...previous.filter(item => item.id !== song.id)])
          set({ selected: song.id })
          void refresh()
        }}
        onRetry={async song => { await api.retry(song.id); await refresh() }}
        onDelete={async id => {
          await api.deleteSong(id)
          setSongs(previous => previous.filter(song => song.id !== id))
          if (useStudio.getState().selected === id) set({ selected: null })
          void refresh()
          void refreshHistory()
        }}
        onLyrics={(id, lyrics) => setData(previous => previous?.id === id ? { ...previous, track: { ...previous.track, lyrics } } : previous)}
        onPractice={() => navigate('practice')} />)}
      {page === 'practice' && (track && song ? <Practice key={song.id} song={song} track={track} initial={loop} onSaved={onSaved}
        onSections={(id, sections) => setData(previous => previous?.id === id ?
          { id, track: { ...previous.track, melody: { ...previous.track.melody, sections } } } : previous)} /> : <>
        <PageHeader title="Practice" description="Sing along with the original melody and get live feedback." />
        {song?.status === 'ready' && !trackError ? <Loading>Loading melody</Loading> : <section className="card empty history-empty">
          <span className="empty-icon">{trackError ? <CircleHelp size={25} /> : <Headphones size={25} />}</span>
          <h2>{trackError ? 'Could not open this track' : 'Choose a song to practice'}</h2>
          <p>{trackError || 'Pick an analyzed song in your library or import an MP3 to get started.'}</p>
          <Button variant="primary" onClick={() => navigate('library')}>Open song library</Button>
        </section>}
      </>)}
      {page === 'results' && <Results id={result} history={sessions} retry={retryPractice} back={() => navigate('library')}
        onDelete={async id => {
          await api.deleteSession(id)
          setSessions(previous => previous.filter(session => session.id !== id))
          set({ result: null, page: 'analytics' })
          void refreshHistory()
        }} />}
      {page === 'analytics' && <History sessions={sessions} back={() => navigate('library')} open={session => set({ result: session.id, page: 'results' })} />}
      {page === 'settings' && <Settings />}
    </main>
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
