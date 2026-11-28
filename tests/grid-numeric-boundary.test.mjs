import assert from 'node:assert/strict'
import { test } from 'node:test'
import { effectScope, nextTick, reactive } from 'vue'
import * as vue from 'vue'
import { createServer } from 'vite'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import ts from 'typescript'
import { compileScript, parse } from '@vue/compiler-sfc'
import { loadGridComposables } from './grid-component-harness.mjs'

test('numeric SubGrid boundaries resolve, forward and publish signals', async (t) => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { createControl } = await server.ssrLoadModule('/src/grid.ts')
    const { useGridNumericBoundary } = await server.ssrLoadModule('/src/components/useGridNumericBoundary.ts')

    await t.test('forwards exposed inputs and local numeric wires to nested grids', () => {
      const source = createControl('source', 0, 0, 'knob')
      source.settings.value = 42
      const nested = createControl('nested', 1, 0, 'sub-grid')
      nested.settings.layout.items.push(createControl('inner', 0, 0, 'knob'))
      nested.settings.exposedPorts.push({
        id: 'nested-input', name: 'Input', kind: 'numeric', direction: 'input', itemId: 'inner', parameterId: 'value',
      })
      const wire = { id: 'local', sourceId: 'source', sourceParameter: 'value', targetId: 'nested', targetParameter: 'nested-input' }
      const layout = reactive({ columns: 2, rows: 1, items: [source, nested], connections: [wire] })
      const settings = reactive({ exposedPorts: [
        { id: 'parent-input', name: 'Input', kind: 'numeric', direction: 'input', itemId: 'nested', parameterId: 'nested-input' },
      ] })
      const incoming = [
        { portId: 'parent-input', wire: { id: 'external', sourceId: 'outside', sourceParameter: 'value', targetId: '', targetParameter: '' },
          signal: { source, value: 20, min: 0, max: 100 } },
        { portId: 'unknown', wire, signal: { source, value: 1, min: 0, max: 100 } },
      ]
      const signals = reactive(new Map())
      const boundary = useGridNumericBoundary({
        layout: () => layout, ownerSettings: () => settings, boundaryNumeric: () => incoming,
        modulationLayout: () => layout, selectorPortWires: () => [], effectiveSignals: () => signals,
        displayItems: () => layout.items, signals, emit() {},
      })

      assert.deepEqual([...boundary.modulationBoundaryInputs()], ['nested:nested-input'])
      const forwarded = boundary.boundaryNumericForSubGrid('nested')
      assert.deepEqual(forwarded.map((entry) => [entry.portId, entry.wire.id, entry.signal.value]), [
        ['nested-input', 'external', 20], ['nested-input', 'local', 42],
      ])
      assert.equal(forwarded[0].wire.targetId, 'nested')
      assert.equal(forwarded[0].wire.targetParameter, 'nested-input')
      assert.equal(incoming[0].wire.targetId, '')
      assert.deepEqual(boundary.boundaryNumericForSubGrid('missing'), [])
    })

    await t.test('stores and clears signals from nested output ports', () => {
      const source = createControl('source', 0, 0, 'knob')
      const layout = reactive({ columns: 1, rows: 1, items: [source], connections: [] })
      const signals = reactive(new Map())
      const boundary = useGridNumericBoundary({
        layout: () => layout, ownerSettings: () => undefined, boundaryNumeric: () => undefined,
        modulationLayout: () => layout, selectorPortWires: () => [], effectiveSignals: () => signals,
        displayItems: () => layout.items, signals, emit() {},
      })
      const signal = { source, value: 37, min: 0, max: 100 }
      boundary.setBoundaryOutput('nested', 'output', signal)
      assert.equal(boundary.boundaryOutputSignals.get('nested:output').value, 37)
      assert.equal(signals.get('nested:output'), 37)
      boundary.setBoundaryOutput('nested', 'output')
      assert.equal(boundary.boundaryOutputSignals.has('nested:output'), false)
      assert.equal(signals.has('nested:output'), false)
    })

    await t.test('emits changed and removed exposed outputs', async () => {
      const source = createControl('source', 0, 0, 'knob')
      source.settings.value = 25
      const layout = reactive({ columns: 1, rows: 1, items: [source], connections: [] })
      const settings = reactive({ exposedPorts: [
        { id: 'output', name: 'Output', kind: 'numeric', direction: 'output', itemId: 'source', parameterId: 'value' },
      ] })
      const signals = reactive(new Map())
      const emitted = []
      const scope = effectScope()
      try {
        scope.run(() => {
          const boundary = useGridNumericBoundary({
            layout: () => layout, ownerSettings: () => settings, boundaryNumeric: () => undefined,
            modulationLayout: () => layout, selectorPortWires: () => [], effectiveSignals: () => signals,
            displayItems: () => layout.items, signals, emit: (id, signal) => emitted.push([id, signal?.value]),
          })
          boundary.start()
        })
        assert.deepEqual(emitted, [['output', 25]])
        layout.items[0].settings.value = 75
        await nextTick()
        assert.deepEqual(emitted, [['output', 25], ['output', 75]])
        settings.exposedPorts.splice(0, 1)
        await nextTick()
        assert.deepEqual(emitted, [['output', 25], ['output', 75], ['output', undefined]])
      } finally {
        scope.stop()
      }
    })

    await t.test('publishes only the selected exposed selector output', async () => {
      const source = createControl('source', 0, 0, 'knob')
      source.settings.value = 25
      const selector = createControl('selector', 1, 0, 'output-selector')
      const layout = reactive({ columns: 2, rows: 1, items: [source, selector], connections: [
        { id: 'input', sourceId: 'source', sourceParameter: 'value', targetId: 'selector', targetParameter: 'value' },
      ] })
      const settings = reactive({ exposedPorts: ['first', 'second'].map((id) => ({
        id, name: id, kind: 'numeric', direction: 'output', itemId: 'selector', parameterId: 'value',
      })) })
      const portWires = ['first', 'second'].map((id) => ({
        id: `exposed:${id}`, sourceId: 'selector', sourceParameter: 'value', targetId: '', targetParameter: id,
      }))
      const signals = reactive(new Map())
      const emitted = []
      const scope = effectScope()
      try {
        scope.run(() => {
          const boundary = useGridNumericBoundary({
            layout: () => layout, ownerSettings: () => settings, boundaryNumeric: () => undefined,
            modulationLayout: () => ({ ...layout, connections: [...layout.connections, ...portWires] }),
            selectorPortWires: () => portWires, effectiveSignals: () => signals, displayItems: () => layout.items,
            signals, emit: (id, signal) => emitted.push([id, signal?.value]),
          })
          boundary.start()
        })
        assert.deepEqual(emitted, [['first', 25], ['second', undefined]])
        layout.items[1].settings.index = 1
        await nextTick()
        assert.deepEqual(emitted.slice(2), [['first', undefined], ['second', 25]])
      } finally {
        scope.stop()
      }
    })

    await t.test('tracks exposed pressure but only tracks connected gate and velocity', async () => {
      const modules = {}
      for (const [key, path] of [
        ['../grid', '/src/grid.ts'], ['../parameters', '/src/parameters.ts'], ['../modulation', '/src/modulation.ts'],
        ['../sequencedLoop', '/src/sequencedLoop.ts'], ['../audio/audioRoutes', '/src/audio/audioRoutes.ts'],
        ['../audio/toneOscillator', '/src/audio/toneOscillator.ts'], ['../music', '/src/music.ts'],
        ['../gridPresets', '/src/gridPresets.ts'], ['../sampleAssets', '/src/sampleAssets.ts'],
      ]) modules[key] = await server.ssrLoadModule(path)
      const pad = createControl('pad', 0, 0, 'pad')
      const props = reactive({
        layout: { columns: 1, rows: 1, items: [pad], connections: [] },
        editing: false, wiring: false, settingsOpen: false, bpm: 120, connectedPorts: [],
        ownerSettings: { exposedPorts: ['pressure', 'velocity', 'gate'].map((parameter) => ({
          id: parameter, name: parameter, kind: 'numeric', direction: 'output', itemId: 'pad', parameterId: parameter,
        })) },
      })
      const vueMock = { ...vue, inject: () => null, onBeforeMount() {}, onMounted() {}, onBeforeUnmount() {}, onUnmounted() {} }
      modules.tone = { immediate: () => 0 }
      modules['../audio/bankAudio'] = { BankAudio: class {} }
      modules['./useGridInteraction'] = { useGridInteraction: () => ({ interaction: vue.ref(null), dropAction: vue.ref(null) }) }
      modules['./useGridPlayback'] = { useGridPlayback: (options) => ({
        effectiveSignals: vue.computed(() => new Map(options.signals)),
        automationItems: vue.computed(() => options.layout().items), displayItems: vue.computed(() => options.layout().items),
        displayedAutomation: () => undefined, liveControls: new Set(), recordedNotes: () => [],
        loopPlayheads: vue.ref(new Map()), loopEditorPlayheads: vue.ref(new Map()),
      }) }
      await loadGridComposables(modules, vueMock)
      const source = await readFile(new URL('../src/components/GrooveGrid.vue', import.meta.url), 'utf8')
      const script = compileScript(parse(source).descriptor, { id: 'grid-routing' }).content
      const code = ts.transpileModule(script, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
      const module = { exports: {} }
      vm.runInNewContext(code, { module, exports: module.exports, console, clearTimeout, setTimeout,
        require: (path) => path === 'vue' ? vueMock : modules[path] ?? { default: {} } })
      const scope = effectScope()
      try {
        const api = scope.run(() => module.exports.default.setup(props, { emit() {}, expose() {} }))
        for (const parameter of ['pressure', 'velocity', 'gate']) api.handleOutput(pad, { parameter, value: 1 })
        assert.deepEqual([...api.signals.keys()], ['pad:pressure'])
        props.connectedPorts.push('velocity', 'gate')
        api.handleOutput(pad, { parameter: 'velocity', value: 80 })
        api.handleOutput(pad, { parameter: 'gate', value: 1 })
        assert.equal(api.signals.get('pad:velocity'), 80)
        assert.equal(api.signals.get('pad:gate'), 1)
        props.connectedPorts.splice(0)
        assert.deepEqual([...api.signals.keys()], ['pad:pressure'])
        props.ownerSettings.exposedPorts.splice(0, 1)
        assert.equal(api.signals.has('pad:pressure'), false)
      } finally {
        scope.stop()
      }
    })
  } finally {
    await server.close()
  }
})
