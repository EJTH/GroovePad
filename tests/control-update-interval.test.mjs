import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'
import { compileScript, parse } from '@vue/compiler-sfc'
import { createServer } from 'vite'

const compile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText

async function loadTiming(globals = {}) {
  const source = await readFile(new URL('../src/controlUpdate.ts', import.meta.url), 'utf8')
  const module = { exports: {} }
  vm.runInNewContext(compile(source), { module, exports: module.exports, ...globals })
  return module.exports
}

async function knobEnvironment() {
  let beat = 0
  let now = 0
  let frame
  let unmount
  const timingModule = await loadTiming({
    performance: { now: () => now },
    requestAnimationFrame: (callback) => { frame = callback; return 1 },
    cancelAnimationFrame: () => { frame = undefined },
  })
  const interval = vue.ref('1/32')
  const timing = { interval, position: () => beat }
  const source = await readFile(new URL('../src/components/UI/Knob.vue', import.meta.url), 'utf8')
  const script = compileScript(parse(source).descriptor, { id: 'knob' }).content
  const module = { exports: {} }
  class Element { setPointerCapture() {} }
  const vueMock = { ...vue, inject: () => timing, onMounted: () => {},
    onBeforeUnmount: (callback) => { unmount = callback } }
  vm.runInNewContext(compile(script), { module, exports: module.exports, HTMLElement: Element,
    performance: { now: () => now },
    requestAnimationFrame: (callback) => { frame = callback; return 1 },
    cancelAnimationFrame: () => { frame = undefined },
    require: (path) => path === 'vue' ? vueMock : timingModule })
  const settings = { color: '', min: 0, max: 100, value: 0, step: 1, unit: '' }
  const events = []
  const api = module.exports.default.setup({ label: '', settings }, { expose() {}, emit: (name, value) => {
    events.push({ name, value })
    if (name === 'output') settings.value += value.delta
  } })
  return { api, settings, events, interval, Element, unmount: () => unmount(),
    tick: (nextBeat, nextTime) => { beat = nextBeat; now = nextTime; if (frame) { const next = frame; frame = undefined; next(now) } } }
}

test('shares musical boundaries while running and tempo-based time while stopped', async () => {
  const { createControlUpdateTiming, controlUpdateStep } = await loadTiming()
  let now = 0
  let bpm = 120
  let playing = false
  let transport = 0
  const timing = createControlUpdateTiming({ interval: vue.ref('1/32'), now: () => now,
    bpm: () => bpm, playing: () => playing, transportPosition: () => transport })
  now = 62.5
  assert.equal(controlUpdateStep(timing.position(now), '1/32'), 1)
  bpm = 240
  timing.refresh()
  now = 93.75
  assert.equal(controlUpdateStep(timing.position(now), '1/32'), 2)
  playing = true
  transport = 1
  timing.refresh()
  assert.equal(controlUpdateStep(timing.position(now), '1/16'), 4)
  playing = false
  transport = 1.125
  timing.refresh()
  now += 31.25
  assert.equal(controlUpdateStep(timing.position(now), '1/32'), 10)
})

test('coalesces drag changes and ends automation after the boundary', async () => {
  const env = await knobEnvironment()
  const event = { button: 0, currentTarget: new env.Element(), pointerId: 1, clientX: 0, clientY: 0, preventDefault() {} }
  env.api.start(event)
  env.api.move({ pointerId: 1, clientX: 10, clientY: 0 })
  env.api.move({ pointerId: 1, clientX: 30, clientY: 0 })
  env.api.end({ pointerId: 1 })
  env.tick(0.124, 50)
  assert.equal(env.events.length, 1)
  env.tick(0.125, 63)
  assert.equal(env.settings.value, 30)
  assert.deepEqual(env.events.map((event) => event.name), ['activity', 'output', 'activity'])
  assert.equal(env.events[1].value.delta, 30)
  assert.equal(env.events[1].value.pointer, true)
  assert.equal(env.events[2].value, false)
})

test('coalesces wheel and keyboard input and commits pending input on removal', async () => {
  const env = await knobEnvironment()
  env.api.wheel({ deltaX: 0, deltaY: -1 })
  env.api.wheel({ deltaX: 0, deltaY: -1 })
  env.api.keyDown({ key: 'ArrowUp', preventDefault() {} })
  assert.equal(env.events.length, 0)
  env.tick(0.125, 63)
  assert.equal(env.settings.value, 3)
  env.interval.value = '1/16'
  env.api.keyDown({ key: 'End', preventDefault() {} })
  env.tick(0.249, 124)
  assert.equal(env.settings.value, 3)
  env.tick(0.25, 125)
  assert.equal(env.settings.value, 100)
  env.api.keyDown({ key: 'Home', preventDefault() {} })
  env.unmount()
  assert.equal(env.settings.value, 0)
})

async function modWheelEnvironment(autoCenter) {
  let beat = 0
  let now = 0
  let frame
  let mounted
  let unmount
  const timingModule = await loadTiming({
    performance: { now: () => now },
    requestAnimationFrame: (callback) => { frame = callback; return 1 },
    cancelAnimationFrame: () => { frame = undefined },
  })
  const timing = { interval: vue.ref('1/32'), position: () => beat }
  const source = await readFile(new URL('../src/components/widgets/ModWheel.vue', import.meta.url), 'utf8')
  const script = compileScript(parse(source).descriptor, { id: 'wheel' }).content
  class Element {
    setPointerCapture() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 } }
  }
  const vueMock = { ...vue, inject: () => timing, onMounted: (callback) => { mounted = callback },
    onBeforeUnmount: (callback) => { unmount = callback } }
  const module = { exports: {} }
  vm.runInNewContext(compile(script), { module, exports: module.exports, HTMLElement: Element,
    require: (path) => path === 'vue' ? vueMock : timingModule })
  const events = []
  const scope = vue.effectScope()
  const api = scope.run(() => module.exports.default.setup(vue.reactive({ label: '', settings: {
    depth: 1, autoCenter, recordAutomation: true } }), { expose() {}, emit: (name, value) => events.push({ name, value }) }))
  mounted()
  events.length = 0
  return { api, events, Element, unmount: () => { unmount(); scope.stop() },
    tick: (nextBeat, nextTime) => { beat = nextBeat; now = nextTime; if (frame) { const next = frame; frame = undefined; next(now) } } }
}

test('coalesces mod-wheel gestures and preserves auto-center and activity order', async () => {
  const wheel = await modWheelEnvironment(false)
  const element = new wheel.Element()
  wheel.api.start({ button: 0, currentTarget: element, pointerId: 1, clientY: 60, preventDefault() {} })
  wheel.api.move({ currentTarget: element, pointerId: 1, clientY: 20 })
  wheel.api.end({ pointerId: 1 })
  wheel.tick(0.124, 50)
  assert.deepEqual(wheel.events.map((event) => event.name), ['activity'])
  wheel.tick(0.125, 63)
  assert.deepEqual(wheel.events.map((event) => event.name), ['activity', 'output', 'activity'])
  assert.equal(wheel.events[1].value.value, 0.8)
  assert.equal(wheel.events[2].value, false)
  wheel.api.key({ key: 'ArrowDown', preventDefault() {} })
  wheel.api.key({ key: 'ArrowDown', preventDefault() {} })
  wheel.tick(0.25, 125)
  assert.ok(Math.abs(wheel.events[3].value.value - 0.7) < 1e-10)
  wheel.unmount()

  const centered = await modWheelEnvironment(true)
  const target = new centered.Element()
  centered.api.start({ button: 0, currentTarget: target, pointerId: 2, clientY: 10, preventDefault() {} })
  centered.api.end({ pointerId: 2 })
  centered.tick(0.125, 63)
  assert.equal(centered.events[1].value.value, 0)
  assert.equal(centered.events[2].value, false)
  centered.unmount()

  const removed = await modWheelEnvironment(true)
  removed.api.start({ button: 0, currentTarget: new removed.Element(), pointerId: 3, clientY: 10, preventDefault() {} })
  removed.unmount()
  assert.deepEqual(removed.events.map((event) => event.name), ['activity', 'output', 'activity'])
  assert.equal(removed.events[1].value.value, 0)
})

test('sequenced knob and wheel automation coalesces while unrelated values remain immediate', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  const originalFrame = globalThis.requestAnimationFrame
  const originalCancel = globalThis.cancelAnimationFrame
  const frames = new Map()
  let nextFrame = 0
  let beat = 0
  globalThis.requestAnimationFrame = (callback) => { const id = ++nextFrame; frames.set(id, callback); return id }
  globalThis.cancelAnimationFrame = (id) => frames.delete(id)
  try {
    const { useGridPlayback } = await server.ssrLoadModule('/src/components/useGridPlayback.ts')
    const { controlUpdateTimingKey } = await server.ssrLoadModule('/src/controlUpdate.ts')
    const { createControl } = await server.ssrLoadModule('/src/grid.ts')
    const { BankEventBus } = await server.ssrLoadModule('/src/sequencedLoop.ts')
    const layout = vue.reactive({ columns: 4, rows: 1, items: [
      createControl('knob', 0, 0, 'knob'), createControl('wheel', 1, 0, 'mod-wheel'),
      createControl('lfo', 2, 0, 'lfo'),
    ], connections: [] })
    const bus = new BankEventBus()
    let playback
    const renderer = vue.createRenderer({ createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
      setText() {}, setElementText() {}, parentNode: () => null, nextSibling: () => null, insert() {}, remove() {}, patchProp() {} })
    const child = { setup() {
      playback = useGridPlayback({ layout: () => layout, banks: () => undefined, bankId: 'A', bankEvents: bus,
        clock: { position: () => beat }, playing: () => false, editing: () => false,
        transportStartImmediate: () => false, triggeredByInput: () => false, startOnInput: () => undefined,
        signals: new Map(), routeNote() {} })
      return () => vue.h('div')
    } }
    const app = renderer.createApp({ setup() {
      vue.provide(controlUpdateTimingKey, { interval: vue.ref('1/32'), position: () => beat })
      return () => vue.h(child)
    } })
    app.mount({})
    try {
      const send = (owner, sourceId, parameter, value, remove = false) => bus.emit({
        kind: 'loop-automation', owner, bankId: 'A', event: { sourceId, parameter, value, position: 0 }, remove })
      send('one', 'knob', 'value', 10)
      send('one', 'knob', 'value', 20)
      send('one', 'wheel', 'value', 0.8)
      send('one', 'lfo', 'value', 0.2)
      assert.equal(playback.playbackAutomation.value.get('lfo:value').value, 0.2)
      assert.equal(playback.playbackAutomation.value.has('knob:value'), false)
      beat = 0.125
      for (const [id, callback] of [...frames]) { frames.delete(id); callback(63) }
      assert.equal(playback.playbackAutomation.value.get('knob:value').value, 20)
      assert.equal(playback.playbackAutomation.value.get('wheel:value').value, 0.8)
      send('one', 'knob', 'setting:knob:value', 40)
      send('one', 'wheel', 'value', 0.1)
      send('one', 'wheel', 'value', 0, true)
      assert.equal(playback.playbackAutomation.value.has('wheel:value'), false)
      beat = 0.25
      for (const [id, callback] of [...frames]) { frames.delete(id); callback(125) }
      assert.equal(playback.playbackAutomation.value.get('knob:setting:knob:value').value, 40)
      assert.equal(playback.playbackAutomation.value.has('wheel:value'), false)
      send('one', 'knob', 'value', 55)
      bus.emit({ kind: 'loop-automation', owner: 'one' })
      beat = 0.375
      for (const [id, callback] of [...frames]) { frames.delete(id); callback(188) }
      assert.equal(playback.playbackAutomation.value.size, 0)
    } finally { app.unmount() }
  } finally {
    globalThis.requestAnimationFrame = originalFrame
    globalThis.cancelAnimationFrame = originalCancel
    await server.close()
  }
})

test('LFO publication follows the shared configured interval', async () => {
  const timingModule = await loadTiming()
  let beat = 0
  let frame
  let mount
  const interval = vue.ref('1/16')
  const timing = { interval, position: () => beat }
  const source = await readFile(new URL('../src/components/widgets/LFO.vue', import.meta.url), 'utf8')
  const lfoSource = await readFile(new URL('../src/lfo.ts', import.meta.url), 'utf8')
  const lfo = { exports: {} }
  vm.runInNewContext(compile(lfoSource), { module: lfo, exports: lfo.exports })
  const module = { exports: {} }
  const script = compileScript(parse(source).descriptor, { id: 'lfo' }).content
  const vueMock = { ...vue, inject: () => timing, onMounted: (callback) => { mount = callback }, onBeforeUnmount: () => {} }
  vm.runInNewContext(compile(script), { module, exports: module.exports,
    require: (path) => path === 'vue' ? vueMock : path === '../../lfo' ? lfo.exports
      : path === '../../controlUpdate' ? timingModule : { default: {} },
    requestAnimationFrame: (callback) => { frame = callback; return 1 }, cancelAnimationFrame: () => {} })
  const output = []
  module.exports.default.setup({ label: '', bpm: 120,
    settings: { waveform: 'sine', rateMode: 'free', rate: 1, depth: 1, offset: 0, smoothness: 0 } },
  { expose() {}, emit: (name, value) => { if (name === 'output') output.push(value) } })
  mount()
  frame(0)
  frame(10)
  beat = 0.249
  frame(100)
  assert.equal(output.length, 1)
  beat = 0.25
  frame(130)
  assert.equal(output.length, 2)
  interval.value = '1/8'
  frame(140)
  beat = 0.499
  frame(200)
  assert.equal(output.length, 3)
  beat = 0.5
  frame(260)
  assert.equal(output.length, 4)
})

test('validates and round-trips the project interval, including legacy projects', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { isSavedProject } = await server.ssrLoadModule('/src/project.ts')
    const { saveProjectToFile, loadProjectFromFile } = await server.ssrLoadModule('/src/saveManager.ts')
    const project = { version: 1, bpm: 120, selectedBankId: 'A',
      banks: [{ id: 'A', title: 'A', icon: 'A', color: '#ffffff',
        layout: { columns: 4, rows: 4, items: [], connections: [] } }] }
    assert.equal(isSavedProject(project), true)
    assert.equal(isSavedProject({ ...project, controlUpdateInterval: '1/64' }), false)
    const loaded = await loadProjectFromFile(await saveProjectToFile({ ...project, controlUpdateInterval: '1/8' }))
    assert.equal(loaded.controlUpdateInterval, '1/8')
    const legacy = await loadProjectFromFile(await saveProjectToFile(project))
    assert.equal(legacy.controlUpdateInterval, undefined)
  } finally { await server.close() }
})

test('migrates disabled loop quantization in projects and presets without changing notes', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { createControl, nextLoopQuantize } = await server.ssrLoadModule('/src/grid.ts')
    const { isSavedProject, migrateSavedProject } = await server.ssrLoadModule('/src/project.ts')
    const { importPresetCollection } = await server.ssrLoadModule('/src/presets.ts')
    const loop = createControl('loop', 0, 0, 'sequenced-loop')
    assert.equal(loop.settings.quantize, '1/32')
    assert.equal(nextLoopQuantize('1/32'), '1/4')
    loop.settings.quantize = 'off'
    loop.settings.clips[0].push({ instrumentId: 'pad', note: 60, velocity: 100, position: 0.18, duration: 0.4 })
    const sub = createControl('sub', 0, 0, 'sub-grid')
    sub.settings.layout.items.push(loop)
    const layout = { columns: 4, rows: 4, items: [sub], connections: [] }
    const preset = { id: 'preset', name: 'Preset', schemaVersion: 1, layout: structuredClone(layout), assets: [] }
    const project = { version: 1, bpm: 120, selectedBankId: 'A', banks: [
      { id: 'A', title: 'A', icon: 'A', color: '#ffffff', layout },
    ], subGridPresets: [structuredClone(preset)] }
    migrateSavedProject(project)
    assert.equal(loop.settings.quantize, '1/32')
    assert.equal(loop.settings.clips[0][0].position, 0.18)
    assert.equal(project.subGridPresets[0].layout.items[0].settings.layout.items[0].settings.quantize, '1/32')
    assert.equal(isSavedProject(project), true)
    const imported = importPresetCollection({ schemaVersion: 1, presets: [preset] })
    assert.equal(imported[0].layout.items[0].settings.layout.items[0].settings.quantize, '1/32')
  } finally { await server.close() }
})
