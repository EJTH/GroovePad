import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { createServer } from 'vite'

test('wire classification follows the active Tone modulation graph', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { createControl } = await server.ssrLoadModule('/src/grid.ts')
    const routes = await server.ssrLoadModule('/src/audio/audioRoutes.ts')
    const modulation = await server.ssrLoadModule('/src/modulation.ts')
    const parameters = await server.ssrLoadModule('/src/parameters.ts')
    const source = await readFile(new URL('../src/audio/bankAudio.ts', import.meta.url), 'utf8')
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText

    class Param {
      inputs = []
      value = 0
      rampTo(value) { this.value = value }
    }
    class Node {
      inputs = []
      disposed = false
      connect(target) { target.inputs.push(this); return this }
      disconnect(target) { target.inputs = target.inputs.filter((node) => node !== this); return this }
      toDestination() { return this }
      dispose() { this.disposed = true; return this }
    }
    class Signal extends Node {
      constructor(value = 0) { super(); this.value = value }
      rampTo(value) { this.value = value }
    }
    class Gain extends Node {
      constructor(value = 1) { super(); this.gain = new Param(); this.gain.value = value }
    }
    class Add extends Node { constructor(value) { super(); this.addend = new Param(); this.addend.value = value } }
    class Multiply extends Node { constructor(value) { super(); this.factor = new Param(); this.factor.value = value } }
    class WaveShaper extends Node {}
    class Waveform extends Node { constructor() { super(); this.context = { state: 'running' } } }
    class LFO extends Node {
      constructor() { super(); this.context = { now: () => 0, currentTime: 0 }; this.frequency = new Signal() }
      start() { return this }
    }
    class Filter extends Node { constructor() { super(); this.frequency = new Signal(); this.Q = new Signal() } }
    class FeedbackDelay extends Node {}
    class Reverb extends Node {}
    class Envelope extends Node {}
    const tone = { ToneAudioNode: Node, Gain, Signal, Add, Multiply, WaveShaper, Waveform, LFO,
      Filter, FeedbackDelay, Reverb, Envelope }
    const module = { exports: {} }
    vm.runInNewContext(code, { module, exports: module.exports,
      require: (name) => name === 'tone' ? tone : name === '../modulation' ? modulation :
        name === '../parameters' ? parameters : routes })
    const graph = new module.exports.BankAudio((error) => { throw new Error(error) })
    try {
      const lfo = createControl('lfo', 0, 0, 'lfo')
      const knob = createControl('knob', 1, 0, 'knob')
      const filter = createControl('filter', 2, 0, 'tone-element')
      const piano = createControl('piano', 3, 0, 'piano-roll')
      filter.settings.elementType = 'filter'
      lfo.settings.smoothness = 0
      const layout = { columns: 4, rows: 1, items: [lfo, knob, filter, piano], connections: [
        { id: 'lfo-knob', sourceId: 'lfo', sourceParameter: 'value', targetId: 'knob', targetParameter: 'value' },
        { id: 'knob-filter', sourceId: 'knob', sourceParameter: 'value', targetId: 'filter', targetParameter: 'cutoff' },
        { id: 'knob-piano', sourceId: 'knob', sourceParameter: 'value', targetId: 'piano', targetParameter: 'scale' },
      ] }
      const wireIds = () => [...graph.getModulationWires()].sort()
      graph.update(layout)
      assert.deepEqual(wireIds(), ['knob-filter', 'lfo-knob'])

      lfo.settings.smoothness = 1
      graph.update(layout)
      assert.deepEqual(wireIds(), [])
      lfo.settings.smoothness = 0
      graph.update(layout, [], { boundaryInputs: new Set(['knob:value']) })
      assert.deepEqual(wireIds(), [])
      graph.update(layout)
      assert.deepEqual(wireIds(), ['knob-filter', 'lfo-knob'])

      const second = createControl('second', 4, 0, 'lfo')
      second.settings.smoothness = 0
      const wheel = createControl('wheel', 5, 0, 'mod-wheel')
      layout.items.push(second, wheel)
      layout.connections = [
        { id: 'lfo-rate', sourceId: 'lfo', sourceParameter: 'value', targetId: 'second', targetParameter: 'rate' },
        { id: 'lfo-depth', sourceId: 'second', sourceParameter: 'value', targetId: 'wheel', targetParameter: 'depth' },
        { id: 'wheel-filter', sourceId: 'wheel', sourceParameter: 'value', targetId: 'filter', targetParameter: 'cutoff' },
      ]
      const wheelPositions = new Map([['wheel', 0.5]])
      graph.update(layout, [], { wheelPositions })
      assert.deepEqual(wireIds(), ['lfo-depth', 'lfo-rate', 'wheel-filter'])
      graph.update(layout, [], { wheelPositions, automatedWheels: new Set(['wheel']), signals: new Map([['wheel:value', 0.5]]) })
      assert.deepEqual(wireIds(), ['wheel-filter'])
      layout.connections = []
      graph.update(layout)
      assert.deepEqual(wireIds(), [])
    } finally {
      graph.dispose()
    }
  } finally {
    await server.close()
  }
})
