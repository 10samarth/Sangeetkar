import { useEffect, useRef, useState } from 'react'
import { AudioLines, Check, Headphones, Mic, MicOff, Timer, SlidersHorizontal, Waves } from 'lucide-react'
import { audioContext, calibrateLatency, Microphone, outputLatency } from '../audio/engine'
import { clamp, noteName, toMidi } from '../audio/music'
import { presets, useStudio } from '../store'
import { ErrorNotice, errorText, Loading, PageHeader } from './shared'
import { Button } from './ui/button'

export function Settings() {
  const { threshold, nearThreshold, octave, contour, latency, device, set } = useStudio()
  const [mic] = useState(() => new Microphone())
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [testing, setTesting] = useState(false)
  const [busy, setBusy] = useState<'mic' | 'calibration' | null>(null)
  const [error, setError] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const readings = useRef({ note: '—', cents: 0, level: 0, hz: 0 })
  const [pitch, setPitch] = useState(readings.current)
  const selectedPreset = Object.entries(presets).find(([, pair]) => pair[0] === threshold && pair[1] === nearThreshold)?.[0]
  const automatic = audioContextEstimate()

  async function listInputs() {
    try {
      const available = await navigator.mediaDevices?.enumerateDevices()
      setDevices(available?.filter(item => item.kind === 'audioinput' && item.deviceId && item.deviceId !== 'default') ?? [])
    } catch { setDevices([]) }
  }

  useEffect(() => {
    void listInputs()
    const change = () => { void listInputs() }
    navigator.mediaDevices?.addEventListener('devicechange', change)
    return () => {
      navigator.mediaDevices?.removeEventListener('devicechange', change)
      mic.stop()
    }
  }, [mic])

  useEffect(() => {
    if (!testing) return
    const timer = window.setInterval(() => setPitch(readings.current), 40)
    return () => window.clearInterval(timer)
  }, [testing])

  async function toggleMic() {
    setError('')
    setConfirmation('')
    if (testing) { mic.stop(); setTesting(false); return }
    setBusy('mic')
    try {
      mic.onFrame = frame => {
        const midi = frame.hz > 0 ? toMidi(frame.hz) : null
        readings.current = { note: noteName(midi), cents: midi === null ? 0 : (midi - Math.round(midi)) * 100, level: frame.rms, hz: frame.hz }
      }
      await mic.start(device)
      setTesting(mic.active)
      await listInputs()
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(null) }
  }

  async function calibrate() {
    setTesting(false)
    setError('')
    setConfirmation('')
    setBusy('calibration')
    mic.onFrame = null
    try {
      const latency = await calibrateLatency(mic, device)
      set({ latency })
      setConfirmation(`Saved a ${latency} ms timing correction for this audio setup.`)
      await listInputs()
    } catch (error) { setError(errorText(error)) }
    finally { setBusy(null) }
  }

  return <>
    <PageHeader title="Settings" description="Tune the studio to your microphone and singing style." />
    {error && <ErrorNotice message={error} />}
    {confirmation && <div role="status" className="success-notice"><Check size={17} />{confirmation}</div>}
    <div className="settings-grid">
      <section className="card settings-group">
        <div className="card-header"><div><h2>Microphone</h2><p>Check your input and see your note as you sing.</p></div><Mic size={20} /></div>
        <label className="control-row"><span>Input device</span><select className="device-select" value={device} disabled={Boolean(busy)} onChange={event => { mic.stop(); setTesting(false); set({ device: event.target.value, latency: null }) }}>
          <option value="">System default</option>
          {device && !devices.some(item => item.deviceId === device) && <option value={device}>Previously selected input</option>}
          {devices.map((item, index) => <option key={item.deviceId} value={item.deviceId}>{item.label || `Microphone ${index + 1}`}</option>)}
        </select></label>
        <div className="microphone-test">
          <AudioLines size={20} />
          <strong>{testing ? pitch.note : '—'}</strong>
          <p>{testing && pitch.hz > 0 ? `${pitch.hz.toFixed(1)} Hz · ${Math.round(pitch.cents)} cents` : testing ? 'Sing a steady note' : 'Live pitch tuner'}</p>
          <div className="tuning-meter"><span style={{ left: `${50 + (testing ? clamp(pitch.cents, -50, 50) : 0)}%` }} /></div>
          <div className="control-row"><span>Input level</span><div className="input-meter"><i style={{ width: `${testing ? clamp(pitch.level * 1300, 0, 100) : 0}%` }} /></div></div>
          <Button variant={testing ? 'secondary' : 'primary'} disabled={Boolean(busy)} onClick={() => void toggleMic()}>{testing ? <MicOff size={16} /> : <Mic size={16} />}{testing ? 'Stop mic test' : 'Start mic test'}</Button>
        </div>
      </section>
      <section className="card settings-group">
        <div className="card-header"><div><h2>Scoring</h2><p>Set how close to the target a note needs to be.</p></div><SlidersHorizontal size={20} /></div>
        <div className="segmented">{Object.entries(presets).map(([name, [threshold, nearThreshold]]) =>
          <button key={name} aria-pressed={selectedPreset === name} className={selectedPreset === name ? 'active' : ''} onClick={() => set({ threshold, nearThreshold })}>{name}</button>)}</div>
        <label className="control-row"><span>On-pitch tolerance</span><span className="number-control"><input type="number" min="5" max="100" value={threshold} onChange={event => {
          if (Number.isFinite(event.target.valueAsNumber)) {
            const threshold = clamp(event.target.valueAsNumber, 5, 100)
            set({ threshold, nearThreshold: Math.max(threshold, nearThreshold) })
          }
        }} /> cents</span></label>
        <label className="control-row"><span>Near-miss tolerance</span><span className="number-control"><input type="number" min={threshold} max="200" value={nearThreshold} onChange={event => {
          if (Number.isFinite(event.target.valueAsNumber)) set({ nearThreshold: clamp(event.target.valueAsNumber, threshold, 200) })
        }} /> cents</span></label>
        <label className="toggle-row"><div><b>Octave-independent scoring</b><small>Match the note in a comfortable register.</small></div><input className="switch" type="checkbox" checked={octave} onChange={event => set({ octave: event.target.checked })} /></label>
        <label className="toggle-row"><div><b>Follow vocal ornaments</b><small>Score against the singer’s pitch contour, including slides and vibrato.</small></div><input className="switch" type="checkbox" checked={contour} onChange={event => set({ contour: event.target.checked })} /></label>
      </section>
      <section className="card settings-group latency-card">
        <div className="card-header"><div><h2>Latency calibration</h2><p>Align microphone feedback with the track you hear.</p></div><Timer size={20} /></div>
        <label className="control-row"><span>Timing correction</span><span className="number-control">
          <input type="number" min="0" max="700" placeholder="Auto" value={latency ?? ''} disabled={busy === 'calibration'} onChange={event => set({
            latency: Number.isFinite(event.target.valueAsNumber) ? clamp(event.target.valueAsNumber, 0, 700) : null,
          })} /> ms
        </span></label>
        <div className="control-row"><span>Default correction</span><small>Browser output estimate + input delay{automatic ? ` (~${automatic} ms)` : ''}</small></div>
        <p className="hint"><Headphones size={16} /> For click calibration, play through speakers so the microphone can hear the test tones. Recalibrate if you change devices.</p>
        <div className="action-row">
          <Button onClick={() => void calibrate()} disabled={Boolean(busy)}><Waves size={16} /> Calibrate with clicks</Button>
          <Button variant="ghost" onClick={() => { set({ latency: null }); setConfirmation('') }} disabled={latency === null || busy === 'calibration'}>Use automatic</Button>
        </div>
        {busy && <Loading>{busy === 'calibration' ? 'Measuring five test clicks…' : 'Opening microphone…'}</Loading>}
      </section>
    </div>
  </>
}

function audioContextEstimate() {
  // Read the browser estimate only when visiting settings. A user action resumes audio.
  try {
    const ctx = audioContext()
    return Math.round((outputLatency(ctx) + 0.012) * 1000)
  } catch { return 0 }
}
