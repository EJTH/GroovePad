import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import ts from 'typescript'

async function setup({ failRender = false } = {}) {
  const source = await readFile(new URL('../src/instruments/DrumKit.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
  const timers = []
  const liveHits = []
  const players = []
  const errors = []
  let renders = 0

  class Node {
    constructor(options = {}) {
      this.context = options.context
      this.envelope = { ...(options.envelope || {}) }
      this.frequency = { setValueAtTime() {} }
      this.gain = { rampTo() {} }
    }
    connect() { return this }
    toDestination() { return this }
    triggerAttackRelease(...args) {
      if (!this.context) liveHits.push(args)
    }
    dispose() { this.disposed = true }
  }
  class Player extends Node {
    constructor(options) {
      super(options)
      this.options = options
      players.push(this)
    }
    start(time) { this.time = time; return this }
  }
  class OfflineContext {
    constructor() { this.destination = {}; this.currentTime = 0 }
    immediate() { return 0 }
    async render() {
      renders++
      if (failRender) throw new Error('render failed')
      return { get: () => ({ duration: 1 }) }
    }
    async close() {}
  }
  const tone = {
    immediate: () => 1,
    getContext: () => ({ sampleRate: 44100 }),
    Gain: Node, Filter: Node, MembraneSynth: Node, MetalSynth: Node, NoiseSynth: Node, Synth: Node,
    ToneBufferSource: Player, OfflineContext,
  }
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module, exports: module.exports,
    require: (name) => name === 'tone' ? tone : {
      defaultEnvelope: () => ({ attack: 0.001, decay: 0.25, sustain: 0, release: 0.05 }),
    },
    setTimeout: (callback) => { timers.push(callback) },
    console: { error: (...args) => errors.push(args) },
  })
  async function flush() {
    for (let i = 0; i < 50; i++) {
      if (timers.length) timers.shift()()
      await Promise.resolve()
    }
  }
  return { DrumKit: module.exports.DrumKit, liveHits, players, errors, flush, get renders() { return renders } }
}

test('caches observed variants for each 808 and 909 drum type', async () => {
  const state = await setup()
  for (const type of ['808', '909']) {
    for (const drum of ['kick', 'snare', 'closed-hat', 'open-hat', 'rim', 'tom']) {
      const kit = new state.DrumKit({ drum }, type)
      kit.setCacheEnabled(true)
      kit.trigger(100, 60, 2)
      await state.flush()
      const before = state.players.length
      kit.trigger(100, 60, 3)
      assert.equal(state.players.length, before + 1, `${type} ${drum}`)
      assert.equal(state.players.at(-1).time, 3)
      kit.dispose()
    }
  }
  assert.equal(state.renders, 12)
})

test('uses live synthesis for new or disabled variants and reuses matching ones', async () => {
  const state = await setup()
  const kit = new state.DrumKit({ drum: 'closed-hat' }, '808')
  kit.setCacheEnabled(true)
  kit.trigger(100, 60, 2)
  await state.flush()
  kit.trigger(90, 60, 3)
  assert.equal(state.players.length, 0)
  await state.flush()
  kit.setPitchBend(2)
  kit.trigger(90, 60, 4)
  assert.equal(state.players.length, 0)
  await state.flush()
  kit.updateParameter('tone', 0.2)
  kit.trigger(90, 60, 5)
  assert.equal(state.players.length, 0)
  await state.flush()
  kit.setCacheEnabled(false)
  kit.trigger(90, 60, 6)
  assert.equal(state.players.length, 0)
  kit.setCacheEnabled(true)
  kit.trigger(90, 60, 7)
  assert.equal(state.players.length, 1)
  kit.updateParameter('volume', -24)
  kit.trigger(90, 60, 8)
  assert.equal(state.players.length, 2)
  kit.dispose()
})

test('bounds cached variants and skips sounds with long release tails', async () => {
  const state = await setup()
  const kit = new state.DrumKit({ drum: 'closed-hat' }, '808')
  kit.setCacheEnabled(true)
  for (let velocity = 1; velocity <= 17; velocity++) {
    kit.trigger(velocity, 60, velocity)
    await state.flush()
  }
  assert.equal(state.renders, 17)
  kit.trigger(1, 60, 20)
  assert.equal(state.players.length, 0)
  kit.updateParameter('envelope.release', 10)
  kit.trigger(127, 60, 21)
  await state.flush()
  assert.equal(state.renders, 18)
  kit.dispose()
})

test('disposal stops cached sources and another drum can reuse the rendering', async () => {
  const state = await setup()
  const first = new state.DrumKit({ drum: 'open-hat' }, '909')
  first.setCacheEnabled(true)
  first.trigger(127, 60, 2)
  await state.flush()
  first.trigger(127, 60, 3)
  const player = state.players[0]
  first.dispose()
  assert.equal(player.disposed, true)
  const second = new state.DrumKit({ drum: 'open-hat' }, '909')
  second.setCacheEnabled(true)
  second.trigger(127, 60, 4)
  assert.equal(state.players.length, 2)
  assert.equal(state.renders, 1)
  second.dispose()
})

test('logs a failed render and continues using live synthesis', async () => {
  const state = await setup({ failRender: true })
  const kit = new state.DrumKit({ drum: 'closed-hat' }, '808')
  kit.setCacheEnabled(true)
  kit.trigger(100, 60, 2)
  await state.flush()
  kit.trigger(100, 60, 3)
  await state.flush()
  assert.equal(state.players.length, 0)
  assert.equal(state.liveHits.length, 2)
  assert.equal(state.renders, 1)
  assert.equal(state.errors.length, 1)
  kit.dispose()
})

test('disables caching for numeric wires, exposed controls, and recorded settings automation', async () => {
  const source = await readFile(new URL('../src/components/drumCacheEligibility.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module, exports: module.exports,
    require: () => ({ gridScopes: (banks) => banks }),
  })
  const layout = {
    connections: [
      { targetId: 'notes-only', targetParameter: 'note' },
      { targetId: 'modulated', targetParameter: 'pitch' },
    ],
    items: [],
  }
  const otherLayout = { connections: [], items: [{
    type: 'sequenced-loop',
    settings: { automation: { 0: [
      { bankId: 'target-bank', sourceId: 'automated', parameter: 'setting:instrument-pad:808:tone' },
      { bankId: 'other-bank', sourceId: 'other', parameter: 'setting:instrument-pad:808:tone' },
    ] } },
  }] }
  const ids = module.exports.uncachedDrumIds(layout, 'target-bank',
    [{ id: 'other-bank', layout: otherLayout }],
    [{ kind: 'numeric', direction: 'input', itemId: 'exposed' }])
  assert.equal(ids.has('modulated'), true)
  assert.equal(ids.has('exposed'), true)
  assert.equal(ids.has('automated'), true)
  assert.equal(ids.has('notes-only'), false)
  assert.equal(ids.has('other'), false)
})
