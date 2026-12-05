import workletURL from './pitch.worklet.ts?worker&url'
import { request } from '../api'
import type { PitchFrame } from '../types'
import type { Mode } from '../store'
import { positionAt } from './clock'
import type { ClockAnchor, Loop } from './clock'
import { clamp } from './music'

let context: AudioContext | undefined
let worklet: Promise<void> | undefined

export function audioContext() {
  return context ??= new AudioContext({ latencyHint: 'interactive' })
}
export function outputLatency(ctx: AudioContext) {
  const now = ctx.getOutputTimestamp?.()
  if (now?.contextTime !== undefined && now.performanceTime !== undefined && now.performanceTime > 0) {
    const audible = now.contextTime + (performance.now() - now.performanceTime) / 1000
    return clamp(ctx.currentTime - audible, 0, 0.4)
  }
  return (ctx.baseLatency || 0) + (ctx.outputLatency || 0)
}

export class Microphone {
  private stream: MediaStream | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private node: AudioWorkletNode | null = null
  private guard = 0
  private silence: GainNode | null = null
  onFrame: ((frame: PitchFrame) => void) | null = null
  onClick: ((time: number, amplitude: number) => void) | null = null

  get active() { return this.stream?.getAudioTracks().some(track => track.readyState === 'live') ?? false }
  get inputLatency() {
    return (this.stream?.getAudioTracks()[0]?.getSettings() as MediaTrackSettings & { latency?: number } | undefined)?.latency ?? 0.012
  }

  async start(device = '', calibration = false) {
    this.stop()
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access requires a browser on localhost.')
    const revision = this.guard
    const ctx = audioContext()
    await ctx.resume()
    worklet ??= ctx.audioWorklet.addModule(workletURL).catch(error => { worklet = undefined; throw error })
    await worklet
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(device ? { deviceId: { exact: device } } : {}),
        channelCount: 1, autoGainControl: false, noiseSuppression: false, echoCancellation: false,
      },
    })
    if (revision !== this.guard) {
      stream.getTracks().forEach(track => track.stop())
      return
    }
    this.stream = stream
    try {
      this.source = ctx.createMediaStreamSource(stream)
      this.node = new AudioWorkletNode(ctx, 'vocal-pitch', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
      this.node.port.onmessage = ({ data }) => {
        if ('click' in data) this.onClick?.(data.time, data.click)
        else this.onFrame?.(data)
      }
      this.silence = ctx.createGain()
      this.silence.gain.value = 0
      this.source.connect(this.node).connect(this.silence).connect(ctx.destination)
      if (calibration) this.node.port.postMessage({ calibrate: true })
    } catch (error) {
      this.stop()
      throw error
    }
  }

  stop() {
    this.guard++
    this.stream?.getTracks().forEach(track => track.stop())
    this.source?.disconnect()
    this.node?.disconnect()
    this.silence?.disconnect()
    this.node?.port.close()
    this.stream = this.source = this.node = this.silence = null
  }
}

export async function calibrateLatency(mic: Microphone, device: string) {
  try {
    await mic.start(device, true)
    if (!mic.active) throw new Error('Calibration was interrupted.')
    const ctx = audioContext()
    const rounds = Array.from({ length: 5 }, (_, i) => ({ start: ctx.currentTime + 0.35 + i * 0.43, delay: -1 }))
    const noise: number[] = []
    mic.onClick = (time, amplitude) => {
      if (time < rounds[0].start) noise.push(amplitude)
      const floor = Math.max(0.002, (noise.length ? [...noise].sort((a, b) => a - b)[Math.floor(noise.length * 0.9)] : 0) * 6)
      if (amplitude < floor) return
      const click = rounds.find(round => time >= round.start && time - round.start < 0.33)
      if (click && click.delay === -1) click.delay = time - click.start
    }
    for (const { start } of rounds) {
      const tone = ctx.createOscillator()
      const envelope = ctx.createGain()
      tone.frequency.value = 1760
      envelope.gain.setValueAtTime(0, start)
      envelope.gain.linearRampToValueAtTime(0.32, start + 0.002)
      envelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.036)
      tone.connect(envelope).connect(ctx.destination)
      tone.start(start)
      tone.stop(start + 0.04)
      tone.onended = () => { tone.disconnect(); envelope.disconnect() }
    }
    await new Promise(resolve => window.setTimeout(resolve, 2600))
    const values = rounds.map(round => round.delay).filter(delay => delay >= 0).sort((a, b) => a - b)
    const median = values[Math.floor(values.length / 2)]
    if (values.filter(value => Math.abs(value - median) <= 0.026).length < 3) {
      throw new Error('The microphone could not hear enough calibration clicks. Use your speakers, raise the volume, or set the offset manually.')
    }
    return Math.round(median * 1000)
  } finally {
    mic.onClick = null
    mic.stop()
  }
}

export class Transport {
  private buffers: AudioBuffer[] = []
  private nodes: AudioBufferSourceNode[] = []
  private gains: GainNode[] = []
  private anchor: ClockAnchor | null = null
  private position = 0
  private duration = 0
  private speed = 1
  private loop: Loop | null = null
  private revision = 0
  private endedTimer = 0
  private parameters: [Mode, number, number] = ['karaoke', 0.85, 0.35]
  onEnd: (() => void) | null = null

  get playing() { return this.anchor !== null }
  get ready() { return this.buffers.length === 2 }
  async load(id: string, duration: number, speed: number, transpose: number, signal: AbortSignal) {
    this.pause()
    const revision = ++this.revision
    this.buffers = []
    const ctx = audioContext()
    const { variant } = await request<{ variant: string }>(`/api/songs/${id}/arrangement`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ speed, transpose }), signal,
    })
    const buffers = await Promise.all(['backing', 'vocals'].map(async stem => {
      const response = await fetch(`/api/songs/${id}/audio/${variant}/${stem}`, { signal })
      if (!response.ok) throw new Error('One of the processed tracks could not be loaded.')
      return ctx.decodeAudioData(await response.arrayBuffer())
    }))
    if (signal.aborted || revision !== this.revision) return
    this.duration = duration
    this.speed = speed
    this.buffers = buffers
  }

  async play() {
    if (!this.ready || this.playing) return
    const revision = this.revision
    const ctx = audioContext()
    await ctx.resume()
    if (revision !== this.revision || this.playing || !this.ready) return
    if (this.position >= this.duration) this.position = 0
    if (this.loop && (this.position < this.loop.start || this.position >= this.loop.end)) this.position = this.loop.start
    this.schedule(ctx.currentTime + 0.012)
  }

  pause() {
    this.revision++
    this.position = this.audible()
    this.stopSources()
  }

  seek(time: number) {
    const wasPlaying = this.playing
    this.stopSources()
    this.position = clamp(time, 0, this.duration)
    if (wasPlaying && this.position < this.duration) {
      if (this.loop && (this.position < this.loop.start || this.position >= this.loop.end)) this.position = this.loop.start
      this.schedule(audioContext().currentTime + 0.012)
    } else if (wasPlaying) this.onEnd?.()
  }

  setLoop(loop: Loop | null) {
    this.loop = loop
    if (this.playing) this.seek(this.audible())
  }

  mix(mode: Mode, instrumental: number, guide: number) {
    this.parameters = [mode, instrumental, guide]
    const gains = [mode === 'solo' ? 0 : instrumental, mode === 'guide' ? guide : 0]
    this.gains.forEach((node, index) => node.gain.setTargetAtTime(gains[index], audioContext().currentTime, 0.012))
  }

  audible() {
    if (!this.anchor) return this.position
    const ctx = audioContext()
    return positionAt(this.anchor, ctx.currentTime - outputLatency(ctx))
  }

  songAt(contextTime: number) {
    const anchor = this.anchor
    if (!anchor || contextTime < anchor.start) return null
    if (!anchor.loop && (contextTime - anchor.start) * anchor.speed + anchor.offset >= anchor.duration) return null
    return positionAt(anchor, contextTime)
  }

  private schedule(start: number) {
    const ctx = audioContext()
    this.anchor = { start, offset: this.position, speed: this.speed, duration: this.duration, loop: this.loop }
    const [mode, backing, guide] = this.parameters
    this.nodes = this.buffers.map((buffer, index) => {
      const source = ctx.createBufferSource()
      source.buffer = buffer
      if (this.loop) {
        source.loop = true
        source.loopStart = this.loop.start / this.speed
        source.loopEnd = this.loop.end / this.speed
      }
      const gain = ctx.createGain()
      gain.gain.value = index === 0 ? (mode === 'solo' ? 0 : backing) : (mode === 'guide' ? guide : 0)
      source.connect(gain).connect(ctx.destination)
      this.gains.push(gain)
      source.start(start, this.position / this.speed)
      return source
    })
    if (!this.loop) {
      // The source renders ahead of both the speakers and captured microphone frames.
      this.nodes[0].onended = () => {
        this.endedTimer = window.setTimeout(() => {
          this.position = this.duration
          this.stopSources()
          this.onEnd?.()
        }, 180 + outputLatency(ctx) * 1000)
      }
    }
  }

  private stopSources() {
    window.clearTimeout(this.endedTimer)
    this.anchor = null
    for (const source of this.nodes) {
      source.onended = null
      try { source.stop() } catch { /* already ended */ }
      source.disconnect()
    }
    this.gains.forEach(gain => gain.disconnect())
    this.nodes = []
    this.gains = []
  }

  close() {
    this.pause()
    this.buffers = []
  }
}
