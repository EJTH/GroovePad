import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

async function load(path, imports) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const module = { exports: {} }
  vm.runInNewContext(code, { module, exports: module.exports, require(name) {
    if (!(name in imports)) throw new Error(`Unexpected import: ${name}`)
    return imports[name]
  } })
  return module.exports
}

async function setup({ pending = false, loopMode = 'once' } = {}) {
  const envelopes = []
  const players = []
  let finishLoading
  const audio = { duration: 2, length: 200, sampleRate: 100, numberOfChannels: 1,
    getChannelData: () => new Float32Array(200) }
  class Buffer {
    loaded = !pending
    duration = 2
    load() {
      return new Promise((resolve) => {
        finishLoading = () => { this.loaded = true; resolve(this) }
      })
    }
    get() { return audio }
    dispose() {}
  }
  class Node {
    connect() { return this }
    toDestination() { return this }
    dispose() {}
  }
  class Envelope extends Node {
    constructor(params) { super(); Object.assign(this, params); this.calls = []; envelopes.push(this) }
    triggerAttack(...args) { this.calls.push(['attack', ...args]) }
    triggerAttackRelease(...args) { this.calls.push(['attackRelease', ...args]) }
    triggerRelease(...args) { this.calls.push(['release', ...args]) }
  }
  class Gain extends Node { constructor() { super(); this.gain = { rampTo() {} } } }
  class Source extends Node {
    constructor(options) { super(); this.options = options; this.playbackRate = { setValueAtTime() {} }; players.push(this) }
    start(...args) { this.started = args }
    stop(...args) { this.stopped = args }
  }
  const tone = { ToneAudioBuffer: Buffer, AmplitudeEnvelope: Envelope, Gain, ToneBufferSource: Source,
    immediate: () => 0, getContext: () => ({ createBuffer: () => audio }) }
  const region = await load('../src/instruments/sampleRegion.ts', {})
  const loops = await load('../src/instruments/sampleHitLoop.ts', {})
  const { SamplePlayer } = await load('../src/instruments/SamplePlayer.ts', {
    tone, './sampleRegion': region, './sampleHitLoop': loops,
  })
  const { SampleHit } = await load('../src/instruments/SampleHit.ts', {
    './SamplePlayer': { SamplePlayer },
    './defaultEnvelope': { defaultEnvelope: () => ({ attack: 0.1, decay: 0.2, sustain: 0.5, release: 0.5 }) },
  })
  const instrument = new SampleHit({ sample: 'data:audio/wav;base64,AA==', loopMode, polyphony: 4 })
  return { instrument, envelopes, players, finishLoading: () => finishLoading() }
}

test('one-shot pad and wired voices release independently on note-off', async () => {
  const { instrument, envelopes } = await setup()
  await instrument.trigger(100, 60, 0, 'local')
  await instrument.trigger(100, 64, 0, 'note:64:0')
  instrument.release('local', 0.3)
  assert.equal(envelopes[0].calls.at(-1)[0], 'release')
  assert.equal(envelopes[0].calls.at(-1)[1], 0.3)
  assert.equal(envelopes[1].calls.length, 1)
  instrument.release('note:64:0', 0.4)
  assert.equal(envelopes[1].calls.at(-1)[1], 0.4)
  instrument.release('note:64:0', 0.5)
  assert.equal(envelopes[1].calls.length, 2)
})

test('one-shot keeps its automatic release when held or released after it starts', async () => {
  const { instrument, envelopes } = await setup()
  await instrument.trigger(100, 60, 0)
  assert.equal(envelopes[0].calls[0][0], 'attackRelease')
  assert.equal(envelopes[0].calls[0][1], 1.5)
  instrument.release(undefined, 1.7)
  assert.equal(envelopes[0].calls.length, 1)
})

test('note-off cancels a one-shot still loading', async () => {
  const { instrument, players, finishLoading } = await setup({ pending: true })
  const triggered = instrument.trigger(100, 60, 0)
  instrument.release(undefined, 0.1)
  finishLoading()
  await triggered
  assert.equal(players.length, 0)
})

test('loop mode without cuts repeats the entire region until release', async () => {
  const { instrument, envelopes, players } = await setup({ loopMode: 'loop' })
  await instrument.trigger(100, 60, 0)
  assert.equal(players[0].options.loop, true)
  assert.equal(players[0].options.loopStart, 0)
  assert.equal(players[0].options.loopEnd, 2)
  instrument.release(undefined, 0.3)
  assert.equal(envelopes[0].calls.at(-1)[0], 'release')
  assert.equal(players[0].stopped[0], 0.8)
})
