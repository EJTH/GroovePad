import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'
import { compileScript, parse } from '@vue/compiler-sfc'

async function createLfo(overrides = {}) {
  const source = await readFile(new URL('../src/components/widgets/LFO.vue', import.meta.url), 'utf8')
  const lfoSource = await readFile(new URL('../src/lfo.ts', import.meta.url), 'utf8')
  const timingSource = await readFile(new URL('../src/controlUpdate.ts', import.meta.url), 'utf8')
  const compile = (text) => ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const lfoModule = { exports: {} }
  vm.runInNewContext(compile(lfoSource), { module: lfoModule, exports: lfoModule.exports })
  const timingModule = { exports: {} }
  vm.runInNewContext(compile(timingSource), { module: timingModule, exports: timingModule.exports })

  let mounted
  let frame
  const vueMock = { ...vue, onMounted: (callback) => { mounted = callback }, onBeforeUnmount: () => {} }
  const module = { exports: {} }
  const script = compileScript(parse(source).descriptor, { id: 'lfo' }).content
  vm.runInNewContext(compile(script), { module, exports: module.exports,
    require: (path) => path === 'vue' ? vueMock : path === '../../lfo' ? lfoModule.exports
      : path === '../../controlUpdate' ? timingModule.exports : { default: {} },
    requestAnimationFrame: (callback) => { frame = callback; return 1 },
    cancelAnimationFrame: () => {},
  })
  const values = []
  const props = vue.reactive({ label: 'LFO', bpm: 120, playing: false, sourceId: 'lfo',
    settings: { waveform: 'sine', rateMode: 'free', rate: 1, depth: 1, offset: 0, smoothness: 0 },
    publishValue: (value, audioAvailable) => values.push({ value, audioAvailable }),
    ...overrides })
  module.exports.default.setup(props, { expose() {}, emit() {} })
  mounted()
  return { props, values, tick: (time) => frame(time) }
}

test('publishes at transport 32nd-note boundaries and follows restarts', async () => {
  let beat = 0
  let samples = 0
  const lfo = await createLfo({ playing: true, transportClock: { position: () => beat },
    sampleLfo: () => { samples++; return { value: 0.5, phase: 0.25 } } })
  lfo.tick(0)
  lfo.tick(10)
  beat = 0.124
  lfo.tick(50)
  assert.equal(lfo.values.length, 1)
  beat = 0.125
  lfo.tick(65)
  lfo.tick(80)
  assert.equal(lfo.values.length, 2)
  assert.equal(samples, 2)
  assert.equal(lfo.values[1].audioAvailable, true)
  beat = 0
  lfo.tick(90)
  assert.equal(lfo.values.length, 3)
  lfo.props.playing = false
  lfo.tick(100)
  lfo.props.playing = true
  lfo.tick(110)
  assert.equal(lfo.values.length, 5)
})

test('continues at the current tempo when stopped, including tempo changes', async () => {
  const lfo = await createLfo()
  lfo.tick(0)
  lfo.tick(10)
  lfo.tick(62)
  assert.equal(lfo.values.length, 1)
  lfo.tick(63)
  assert.equal(lfo.values.length, 2)
  lfo.props.bpm = 240
  lfo.tick(93)
  assert.equal(lfo.values.length, 2)
  lfo.tick(94)
  assert.equal(lfo.values.length, 3)
  assert.equal(lfo.values[2].audioAvailable, false)
})

test('scales smoothing by elapsed time between sampled control updates', async () => {
  const lfo = await createLfo({ sampleLfo: () => ({ value: 1, phase: 0 }),
    settings: { waveform: 'square', rateMode: 'free', rate: 1, depth: 1, offset: 0, smoothness: 0.5 } })
  lfo.tick(0)
  lfo.tick(1000 / 60)
  assert.ok(Math.abs(lfo.values[0].value - 0.5) < 1e-10)
  lfo.tick(1000 / 60 + 50)
  assert.ok(Math.abs(lfo.values[1].value - 0.9375) < 1e-10)
  assert.equal(lfo.values[1].audioAvailable, true)
})
