import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

async function createInstrument(release = 0.5) {
  const attacks = []
  const releases = []
  const context = { currentTime: 0 }
  class Node {
    connect() { return this }
    disconnect() { return this }
    toDestination() { return this }
    dispose() {}
  }
  class MonoSynth extends Node {
    context = context
    sampleTime = 1 / 48000
    filter = { frequency: {}, Q: {} }
    filterEnvelope = new Node()
    constructor(options) {
      super()
      this.envelope = options.envelope
    }
    triggerAttack(pitch, time, velocity) {
      const previous = attacks.at(-1)
      if (previous && time >= previous.time && time <= previous.time + 0.000001) {
        throw new Error('Start time must be strictly greater than previous start time')
      }
      attacks.push({ pitch, time, velocity })
    }
    triggerRelease(time) { releases.push(time) }
  }
  class Multiply extends Node {
    factor = {}
  }
  const tone = {
    MonoSynth, Multiply, immediate: () => context.currentTime,
    Frequency: (pitch) => ({ toFrequency: () => pitch }),
  }
  const envelope = { attack: 0.01, decay: 0.1, sustain: 1, release }
  const source = await readFile(new URL('../src/instruments/Bass303.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const module = { exports: {} }
  vm.runInNewContext(code, { module, exports: module.exports, require: (name) => {
    if (name === 'tone') return tone
    if (name === './defaultEnvelope') return { defaultEnvelope: () => envelope }
    throw new Error(`Unexpected import: ${name}`)
  } })
  return { instrument: new module.exports.Bass303({ envelope }), attacks, releases, context }
}

test('303 plays simultaneous note changes without repeating the oscillator start time', async () => {
  const { instrument, attacks } = await createInstrument()
  instrument.trigger(100, 60, 1)
  instrument.release(undefined, 1)
  instrument.trigger(90, 64, 1)
  instrument.release(undefined, 1)
  instrument.trigger(80, 67, 1)
  assert.deepEqual(attacks.map(({ pitch }) => pitch), [60, 64, 67])
  assert.ok(attacks[1].time > attacks[0].time + 0.000001)
  assert.ok(attacks[2].time > attacks[1].time + 0.000001)
})

test('303 releases a shifted attack at the same time even with zero release', async () => {
  const { instrument, attacks, releases } = await createInstrument(0)
  instrument.trigger(100, 60, 1)
  instrument.release(undefined, 1)
  instrument.trigger(100, 64, 1)
  instrument.release(undefined, 1)
  assert.equal(releases[1], attacks[1].time)
})

test('303 preserves later note times and handles late events clamped to current time', async () => {
  const { instrument, attacks, context } = await createInstrument()
  context.currentTime = 2
  instrument.trigger(100, 60, 1)
  instrument.trigger(100, 64, 1)
  instrument.release(undefined, 2.5)
  instrument.trigger(100, 67, 3)
  assert.equal(attacks[0].time, 2)
  assert.ok(attacks[1].time > 2)
  assert.equal(attacks[2].time, 3)
})
