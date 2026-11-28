import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'
import { compileScript, parse } from '@vue/compiler-sfc'
import { createServer } from 'vite'

test('instrument type changes keep synchronous settings observers consistent', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  const scope = vue.effectScope()
  try {
    const modules = {}
    for (const [key, path] of [
      ['../grid', '/src/grid.ts'], ['../parameters', '/src/parameters.ts'], ['../instruments', '/src/instruments/index.ts'],
      ['../settingsAutomation', '/src/settingsAutomation.ts'], ['../audio/audioRoutes', '/src/audio/audioRoutes.ts'],
      ['./gridControlTypes', '/src/components/gridControlTypes.ts'],
    ]) modules[key] = await server.ssrLoadModule(path)
    const { createControl } = modules['../grid']
    const { captureSettings } = modules['../settingsAutomation']
    const { InstrumentFactory } = modules['../instruments']
    const item = vue.reactive(createControl('instrument', 0, 0, 'instrument-pad', 'sample-hit'))
    item.settings.mode = 'toggle'
    item.settings.chokeGroup = 3
    const layout = vue.reactive({ columns: 1, rows: 1, items: [item], connections: [] })
    const props = vue.reactive({ draft: item, selectedId: item.id, newControl: false, layout, bpm: 120, message: '' })
    const events = []
    const vueMock = { ...vue, provide() {} }
    const source = await readFile(new URL('../src/components/GridControlSettingsDialog.vue', import.meta.url), 'utf8')
    const script = compileScript(parse(source).descriptor, { id: 'instrument-transition' }).content
    const code = ts.transpileModule(script, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
    const module = { exports: {} }
    vm.runInNewContext(code, { module, exports: module.exports,
      require: (path) => path === 'vue' ? vueMock : modules[path] ?? { default: {} } })
    scope.run(() => {
      const dialog = module.exports.default.setup(props, { emit: (...args) => events.push(args), expose() {} })
      const observed = []
      const unwatch = vue.watch(() => captureSettings(item), () => {
        observed.push(item.settings.instrumentType)
        assert.deepEqual(item.settings.instrumentParams, InstrumentFactory.getDefaultParams(item.settings.instrumentType))
      }, { flush: 'sync' })

      for (const type of ['808', 'sample-hit', '909', 'sample-loop', '303', 'sample-hit', 'sample-loop']) {
        const before = observed.length
        dialog.changeInstrumentType(type)
        assert.equal(item.settings.instrumentType, type)
        assert.equal(observed.length, before + 1)
        assert.equal(item.settings.mode, 'toggle')
        assert.equal(item.settings.chokeGroup, 3)
      }
      assert.equal(events.some(([event]) => event === 'settingChange'), false)
      unwatch()
      item.settings.instrumentParams.volume = -5
      assert.ok(events.some(([event, change]) => event === 'settingChange' && change.id.endsWith(':volume') && change.value === -5))
      const knob = createControl('knob', 1, 0, 'knob')
      layout.columns = 2
      layout.items.push(knob)
      layout.connections.push({ id: 'wire', sourceId: 'knob', sourceParameter: 'value',
        targetId: 'instrument', targetParameter: 'pitch' })
      const settings = item.settings
      dialog.changeInstrumentType('303')
      assert.equal(item.settings, settings)
      assert.equal(item.settings.instrumentType, 'sample-loop')
      assert.ok(events.some(([event, message]) => event === 'update:message' && message.includes('incompatible wires')))
    })
  } finally {
    scope.stop()
    await server.close()
  }
})
