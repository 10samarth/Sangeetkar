import { PitchDetector } from 'pitchy'

declare const sampleRate: number
declare const currentFrame: number
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void

class VocalPitchProcessor extends AudioWorkletProcessor {
  private readonly step = Math.max(1, Math.round(sampleRate / 16000))
  private readonly rate = sampleRate / this.step
  private readonly window = new Float32Array(1024)
  private readonly frame = new Float32Array(this.window.length)
  private readonly detector = PitchDetector.forFloat32Array(this.window.length)
  private readonly hop = Math.round(this.rate / 50)
  private cursor = 0
  private filled = 0
  private since = 0
  private sum = 0
  private decimation = 0
  private envelope = 0.001
  private previousInput = 0
  private previousHighpass = 0
  private calibrating = false
  private calibrationSamples = 0
  private clickReal = 0
  private clickImaginary = 0

  constructor() {
    super()
    this.port.onmessage = ({ data }) => {
      this.calibrating = Boolean(data.calibrate)
      this.calibrationSamples = this.clickReal = this.clickImaginary = 0
    }
    this.detector.clarityThreshold = 0.9
  }

  process(inputs: Float32Array[][]) {
    const channel = inputs[0]?.[0]
    if (!channel) return true
    for (let i = 0; i < channel.length; i++) {
      const sample = channel[i]
      const dcFree = sample - this.previousInput + 0.992 * this.previousHighpass
      this.previousInput = sample
      this.previousHighpass = dcFree
      this.sum += dcFree
      if (this.calibrating) this.detectClick(sample, currentFrame + i)
      if (++this.decimation !== this.step) continue

      this.window[this.cursor] = this.sum / this.step
      this.decimation = this.sum = 0
      this.cursor = (this.cursor + 1) % this.window.length
      this.filled = Math.min(this.window.length, this.filled + 1)
      if (++this.since < this.hop || this.filled !== this.window.length) continue
      this.since = 0
      this.measure((currentFrame + i + 1) / sampleRate)
    }
    return true
  }

  private detectClick(sample: number, index: number) {
    const angle = 2 * Math.PI * 1760 * index / sampleRate
    this.clickReal += sample * Math.cos(angle)
    this.clickImaginary += sample * Math.sin(angle)
    const size = Math.round(sampleRate * 0.005)
    if (++this.calibrationSamples < size) return
    this.port.postMessage({
      click: 2 * Math.hypot(this.clickReal, this.clickImaginary) / size,
      time: (index + 1 - size / 2) / sampleRate,
    })
    this.calibrationSamples = this.clickReal = this.clickImaginary = 0
  }

  private measure(end: number) {
    let energy = 0
    for (let i = 0; i < this.window.length; i++) {
      const value = this.window[(this.cursor + i) % this.window.length]
      this.frame[i] = value
      energy += value * value
    }
    const rms = Math.sqrt(energy / this.window.length)
    const [frequency, clarity] = rms > Math.max(0.0016, this.envelope * 2.4)
      ? this.detector.findPitch(this.frame, this.rate)
      : [0, 0]
    const voiced = clarity >= 0.82 && frequency >= 60 && frequency <= 1400
    if (!voiced) this.envelope += (Math.min(rms, 0.009) - this.envelope) * 0.035
    this.port.postMessage({
      time: end - this.window.length / (2 * this.rate),
      hz: voiced ? frequency : 0,
      clarity,
      rms,
    })
  }
}

registerProcessor('vocal-pitch', VocalPitchProcessor)
