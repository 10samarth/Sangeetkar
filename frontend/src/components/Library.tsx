import { useEffect, useRef, useState } from 'react'
import { ArrowRight, AudioLines, Check, Clock3, FileMusic, Headphones, ListMusic, Mic, Music2, Pause, Play, Search, Trash2, Upload, Waves } from 'lucide-react'
import { api } from '../api'
import { timestamp } from '../audio/music'
import { useStudio } from '../store'
import type { Lyric, Melody, Session, Song } from '../types'
import { ArrangementControls, ErrorNotice, Loading, PageHeader, Range, stages, Status, TrackIcon } from './shared'
import { Button } from './ui/button'
import { errorText } from './shared'
import { DeleteDialog } from './DeleteDialog'

export interface TrackData { melody: Melody; lyrics: Lyric[] }
const heroBars = Array.from({ length: 72 }, (_, i) => {
  const position = i / 71
  return Math.max(4, 110 * Math.sin(position * Math.PI) ** 0.65 * (0.12 + .88 * Math.abs(Math.sin(i * 1.47 + Math.cos(i / 7)) * Math.cos(i * .22))))
})
const pendingStages = [
  { status: 'decoding', title: 'Reading audio', subtitle: 'MP3 & song details', icon: FileMusic },
  { status: 'separating', title: 'Separating stems', subtitle: 'Demucs MLX', icon: Waves },
  { status: 'analyzing', title: 'Extracting melody', subtitle: 'RMVPE', icon: AudioLines },
] as const

interface Props {
  songs: Song[]
  selected: Song | undefined
  track: TrackData | null
  trackError: string
  sessions: Session[]
  onSelect: (song: Song) => void
  onUpload: (file: File) => Promise<void>
  onRetry: (song: Song) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onLyrics: (id: string, lyrics: Lyric[]) => void
  onPractice: () => void
}
export function Library({ songs, selected, track, trackError, sessions, onSelect, onUpload, onRetry, onDelete, onLyrics, onPractice }: Props) {
  const picker = useRef<HTMLInputElement>(null)
  const lyricPicker = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLAudioElement>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [over, setOver] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [progress, setProgress] = useState(0)
  const [lyricBusy, setLyricBusy] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Song | null>(null)
  const { guide, instrumental, set } = useStudio()

  useEffect(() => { setPlaying(false); setProgress(0) }, [selected?.id])
  const visibleSongs = songs.filter(song => `${song.title} ${song.artist}`.toLowerCase().includes(query.trim().toLowerCase()))
  const history = sessions.filter(session => session.song_id === selected?.id)
  const best = history.reduce((score, session) => Math.max(score, session.score), 0)

  async function upload(file?: File) {
    if (!file || uploading) return
    setError('')
    setUploading(true)
    try { await onUpload(file) } catch (error) { setError(errorText(error)) }
    finally { setUploading(false) }
  }

  async function lyrics(file?: File) {
    if (!selected) return
    setLyricBusy(true)
    setError('')
    try {
      const updated = file ? await api.addLyrics(selected.id, file) : await api.clearLyrics(selected.id)
      onLyrics(selected.id, updated)
    } catch (error) { setError(errorText(error)) }
    finally { setLyricBusy(false) }
  }

  async function togglePreview() {
    if (!preview.current) return
    try {
      if (preview.current.paused) await preview.current.play()
      else preview.current.pause()
    } catch (error) { setError(errorText(error)) }
  }

  return <>
    <PageHeader title="Song library" description="Turn songs you love into a personal practice session."
      action={<Button variant="primary" onClick={() => picker.current?.click()} disabled={uploading}><Upload size={16} /> Import MP3</Button>} />
    <input ref={picker} type="file" className="sr-only" tabIndex={-1} aria-label="Choose MP3" accept=".mp3,audio/mpeg" onChange={event => {
      void upload(event.target.files?.[0])
      event.target.value = ''
    }} />
    {error && <ErrorNotice message={error} />}
    <section className={`library-hero ${over ? 'drag-active' : ''}`} aria-label="Import a song" onDragOver={event => {
      event.preventDefault(); setOver(true)
    }} onDragLeave={event => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
    }} onDrop={event => {
      event.preventDefault(); setOver(false); void upload(event.dataTransfer.files[0])
    }}>
      <div className="hero-art" aria-hidden="true">
        <span className="hero-axis" />
        <div className="hero-bars">{heroBars.map((bar, i) => <i key={i} style={{ height: bar }} />)}</div>
      </div>
      <div className="hero-copy">
        <div className="hero-kicker"><span /> YOUR VOCAL PRACTICE STUDIO</div>
        <h2>Find your pitch.</h2>
        <p>Drop in an MP3 to isolate the original vocal and practice the melody at your own pace.</p>
        <Button variant="primary" onClick={() => picker.current?.click()} disabled={uploading}><Upload size={16} /> {uploading ? 'Importing…' : 'Choose MP3'} <ArrowRight size={15} /></Button>
      </div>
    </section>

    <div className="library-grid">
      <section className="card tracks-card">
        <div className="card-header"><div><h2>Your tracks</h2><p>{songs.length} {songs.length === 1 ? 'song' : 'songs'} in your library</p></div><ListMusic size={20} /></div>
        <label className="search"><Search size={16} /><input type="search" placeholder="Search your songs" aria-label="Search songs" value={query} onChange={event => setQuery(event.target.value)} /></label>
        {visibleSongs.length ? <div className="track-list">{visibleSongs.map(song =>
          <button className={`track-row ${song.id === selected?.id ? 'selected' : ''}`} key={song.id} onClick={() => onSelect(song)} aria-pressed={song.id === selected?.id}>
            <TrackIcon />
            <span className="track-name"><b title={song.title}>{song.title}</b><small>{song.artist || stages[song.status]}</small></span>
            {song.duration > 0 && <span className="tabular track-duration">{timestamp(song.duration)}</span>}
          </button>
        )}</div> : <div className="empty tracks-empty">
          <span className="empty-icon"><Music2 size={22} /></span>
          <h3>{query ? 'No matching songs' : 'Your library is empty'}</h3>
          <p>{query ? 'Try a different title or artist.' : 'Import an MP3 to add your first track.'}</p>
        </div>}
      </section>

      {!selected ? <section className="card detail-card">
        <div className="card-header"><div><h2>From track to practice</h2><p>Audio and analysis stay on this Mac.</p></div><Headphones size={20} /></div>
        <div className="step-list">
          {pendingStages.map(({ title, subtitle, icon: Icon }) => <div className="workflow-row" key={title}><span className="workflow-icon"><Icon size={17} /></span><div><b>{title}</b><small>{subtitle}</small></div></div>)}
        </div>
        <Button className="w-full" onClick={() => set({ page: 'settings' })}><Mic size={16} /> Test microphone</Button>
      </section> : <section className="card detail-card">
        <div className="card-header track-heading"><TrackIcon className="large-icon" /><div><h2>{selected.title}</h2><p>{selected.artist || 'Local MP3'}{selected.duration > 0 && ` · ${timestamp(selected.duration)}`}</p></div><Status status={selected.status} /></div>
        {selected.status !== 'ready' ? <>
          <div className="step-list">
            {pendingStages.map(({ status, title, subtitle, icon: Icon }, i) => {
              const active = pendingStages.findIndex(step => step.status === selected.status)
              return <div className={`workflow-row ${active === i ? 'in-progress' : ''}`} key={status}>
                <span className="workflow-icon">{active > i ? <Check size={16} /> : <Icon size={17} />}</span>
                <div><b>{title}</b><small>{subtitle}</small></div>
                {active === i && <Loading>Working</Loading>}
              </div>
            })}
          </div>
          {selected.status === 'failed' ? <>
            <ErrorNotice message={selected.error || 'Song processing failed.'} />
            <Button onClick={() => void onRetry(selected).catch(error => setError(errorText(error)))}>Retry analysis</Button>
          </> : <p className="muted text-sm">You can import another song while this track processes.</p>}
        </> : <>
          <div className="preview-panel">
            <div className="card-header"><h3>Track preview</h3><Button size="small" onClick={() => void togglePreview()}>
              {playing ? <Pause size={14} /> : <Play size={14} />}{playing ? 'Pause' : 'Play original'}
            </Button></div>
            <audio key={selected.id} ref={preview} preload="metadata" src={`/api/songs/${selected.id}/audio/base/original`} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onTimeUpdate={event => {
              const audio = event.currentTarget
              setProgress(audio.duration ? audio.currentTime / audio.duration : 0)
            }} />
            {trackError ? <ErrorNotice message={trackError} /> : track ? <div className="track-wave" aria-label="Original audio waveform" role="img">
              {track.melody.waveform.map((value, i, all) => <i key={i} className={i / all.length <= progress ? 'passed' : ''} style={{ height: `${Math.max(7, value * 100)}%` }} />)}
            </div> : <Loading>Loading waveform</Loading>}
          </div>
          <div className="controls">
            <Range label="Instrumental" value={instrumental} onChange={instrumental => set({ instrumental })} />
            <Range label="Guide vocals" value={guide} onChange={guide => set({ guide })} />
            <ArrangementControls />
          </div>
          <div className="lyric-actions">
            <span>{track?.lyrics.length ? `${track.lyrics.length} lyric lines` : 'Synchronized lyrics'}</span>
            {track?.lyrics.length ? <Button variant="ghost" size="small" disabled={lyricBusy} onClick={() => void lyrics()}>Clear</Button> : null}
            <Button variant="ghost" size="small" disabled={lyricBusy || !track} onClick={() => lyricPicker.current?.click()}>{track?.lyrics.length ? 'Replace file' : 'Add lyric file'}</Button>
            <input type="file" accept=".lrc,.srt,.vtt" aria-label="Choose timed lyric file" hidden ref={lyricPicker} onChange={event => { const file = event.target.files?.[0]; if (file) void lyrics(file); event.target.value = '' }} />
          </div>
          {history.length > 0 && <div className="best-line"><Clock3 size={15} /> {history.length} {history.length === 1 ? 'session' : 'sessions'} <span>Personal best {best.toLocaleString()} pts</span></div>}
          <Button variant="primary" className="w-full" onClick={onPractice} disabled={!track}>Start practice <ArrowRight size={17} /></Button>
        </>}
        <Button variant="ghost" size="small" className="delete-action" onClick={() => setDeleteTarget(selected)}>
          <Trash2 size={15} /> Delete song
        </Button>
      </section>}
    </div>
    {deleteTarget && <DeleteDialog heading={`Delete “${deleteTarget.title}”?`} label="Delete song"
      description="This removes the studio’s copy of the audio, lyrics, and practice sections. Your saved scores and takes stay in Analytics."
      onClose={() => setDeleteTarget(null)} onDelete={() => onDelete(deleteTarget.id)} />}
  </>
}
