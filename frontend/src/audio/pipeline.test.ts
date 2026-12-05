import { strict as assert } from 'node:assert'
import test from 'node:test'
import { positionAt } from './clock.ts'
import { comparePitch, targetAt, toMidi } from './music.ts'
import { Scorer } from './scoring.ts'
import type { Melody } from '../types.ts'

const melody: Melody = {
  duration: 0.7, hop: 0.01,
  pitch: Array.from({ length: 70 }, (_, i) => i < 25 ? 57 + 0.1 * Math.sin(i) : i < 35 ? null : 60),
  notes: [{ start: 0, end: 0.25, midi: 57 }, { start: 0.35, end: 0.7, midi: 60 }],
  sections: [{ start: 0, end: 0.7, label: 'Section 1' }],
  waveform: [],
}
const options = { transpose: 2, octave: true, contour: true, threshold: 30, nearThreshold: 65 }

test('AudioContext clock maps speed, seek and repeated A/B loop positions', () => {
  const anchor = { start: 2, offset: 30, speed: 0.75, duration: 180, loop: null }
  assert.equal(positionAt(anchor, 10), 36)
  assert.equal(positionAt(anchor, 1), 30)
  assert.equal(positionAt(anchor, 1000), 180)
  const loop = { ...anchor, loop: { start: 28, end: 33 } }
  assert.equal(positionAt(loop, 6), 28)
  assert.equal(positionAt(loop, 26), 28)
  assert.equal(positionAt(loop, 30), 31)
})

test('cents scoring distinguishes accurate, close and missed pitches across octaves', () => {
  assert.equal(toMidi(220), 57)
  assert.equal(comparePitch(69.18, 57, true, 30, 65).grade, 'hit')
  assert.equal(comparePitch(57.52, 57, true, 30, 65).grade, 'close')
  assert.equal(comparePitch(56.25, 57, true, 30, 65).grade, 'miss')
  assert.equal(comparePitch(69, 57, false, 30, 65).grade, 'miss')
})

test('the target preserves bends and gaps and silence reduces coverage only on target notes', () => {
  const point = targetAt(melody, 0.015)
  assert.ok(point !== null && point > 57)
  assert.equal(targetAt(melody, 0.3), null)
  const scorer = new Scorer(melody)
  const first = scorer.update(0.01, 71, options, 0.02)
  assert.equal(first.grade, 'hit')
  assert.ok(first.cents !== null && Math.abs(first.cents) < 10)
  scorer.update(0.03, 71, options, 0.02)
  scorer.update(0.05, 71, options, 0.02)
  scorer.update(0.07, null, options, 0.02)
  const beforeRest = scorer.stats().targetSeconds
  scorer.update(0.3, 71, options, 0.02)
  assert.equal(scorer.stats().targetSeconds, beforeRest)
  const result = scorer.finish('take', 'song', 1, options)
  assert.equal(result.accuracy, 75)
  assert.equal(result.coverage, 75)
  assert.equal(result.score, 7500)
  assert.equal(result.longest, 1)
  assert.equal(result.notes[0].label, 'B3')
  assert.equal(result.sections.length, 1)
})

test('removing a practice section preserves scoring for later sections in the same take', () => {
  const first = { start: 0, end: 0.3, label: 'Section 1' }
  const second = { start: 0.3, end: 0.7, label: 'Section 2' }
  const scorer = new Scorer({ ...melody, sections: [first, second] })
  scorer.update(0.01, null, options, 0.02)
  scorer.update(0.4, 62, options, 0.02)
  scorer.setSections([second])
  scorer.update(0.42, 62, options, 0.02)
  const result = scorer.finish('take', 'song', 1, options)
  assert.equal(result.accuracy, 66.7)
  assert.deepEqual(result.sections.map(section => [section.label, section.accuracy]), [['Section 2', 100]])
})
