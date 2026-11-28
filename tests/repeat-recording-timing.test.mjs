import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'
import { compileScript, parse } from '@vue/compiler-sfc'

async function createPad(onLiveNote = () => {}) {
  const source = await readFile(new URL('../src/components/widgets/tone/InstrumentPad.vue', import.meta.url), 'utf8')
  const script = compileScript(parse(source).descriptor, { id: 'repeat-recording' }).content
  const code = ts.transpileModule(script, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const calls = []
  const events = []
  class SampleHit {
    constructor(params) { this.params = { ...params } }
    updateParameters(params) { Object.assign(this.params, params) }
    trigger(...args) { calls.push(['trigger', ...args]); return Promise.resolve() }
    release(...args) { calls.push(['release', ...args]) }
    dispose() {}
  }
  const tone = { immediate: () => 10, getContext: () => ({ state: 'running' }) }
  const instruments = {
    SampleHit, SampleLoop: class {}, Bass303: class {}, DrumKit: class {},
    InstrumentFactory: { create: (_type, params) => new SampleHit(params) },
  }
  const module = { exports: {} }
  vm.runInNewContext(code, { module, exports: module.exports, console,
    require: (path) => path === 'vue' ? { ...vue, onBeforeUnmount() {} } : path === 'tone' ? tone
      : path === '../../../instruments' ? instruments : { default: {} } })
  const scope = vue.effectScope()
  const settings = { instrumentType: 'sample-hit', instrumentParams: { polyphony: 1, sample: '' }, mode: 'trigger' }
  const api = scope.run(() => module.exports.default.setup(vue.reactive({ settings, playing: false }), {
    emit: (...args) => {
      events.push(args)
      if (args[0] === 'liveNote') onLiveNote(...args.slice(1))
    }, expose() {},
  }))
  return { api, calls, events, scope }
}

test('scheduled repeat gate times reach live recording events and the instrument', async () => {
  const source = await readFile(new URL('../src/sequencedLoop.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const module = { exports: {} }
  const transport = { PPQ: 192, getTicksAtTime: (time) => time * 192 }
  vm.runInNewContext(code, { module, exports: module.exports, performance,
    require: (path) => path === 'tone' ? { getTransport: () => transport } : {} })
  const loop = { id: 'loop', settings: { armed: true, recordScope: 'bank', barLength: 1,
    clipIndex: 0, quantize: '1/32', clips: { 0: [] } } }
  const engine = new module.exports.SequencedLoopEngine(() => [loop], () => 10, () => {}, undefined, 'bank')
  engine.setScheduled(true)
  const pad = await createPad((note, on, velocity, bend, time) => {
    engine.record('pad', note, velocity, bend, on, 'bank', time)
  })
  try {
    pad.api.handlePadOutput({ parameter: 'gate', value: 1, time: 12 })
    pad.api.handlePadOutput({ parameter: 'gate', value: 0, time: 12.1 })
    assert.deepEqual(pad.events.filter(([name]) => name === 'liveNote'), [
      ['liveNote', 60, true, 100, undefined, 12],
      ['liveNote', 60, false, 100, undefined, 12.1],
    ])
    assert.deepEqual(pad.calls.map((call) => [call[0], call[3] ?? call[2]]), [
      ['trigger', 12], ['release', 12.1],
    ])
    assert.equal(loop.settings.clips[0].length, 1)
    assert.equal(loop.settings.clips[0][0].position, 0)
    assert.ok(Math.abs(loop.settings.clips[0][0].duration - 0.1) < 1e-8)
  } finally { pad.scope.stop() }
})

test('unscheduled pad gates retain immediate playback and recording behavior', async () => {
  const pad = await createPad()
  try {
    pad.api.handlePadOutput({ parameter: 'gate', value: 1 })
    pad.api.handlePadOutput({ parameter: 'gate', value: 0 })
    assert.deepEqual(pad.events.filter(([name]) => name === 'liveNote').map((event) => event[5]), [undefined, undefined])
    assert.deepEqual(pad.calls.map((call) => [call[0], call[3] ?? call[2]]), [
      ['trigger', 10], ['release', 10],
    ])
  } finally { pad.scope.stop() }
})
