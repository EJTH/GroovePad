import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'
import { createServer } from 'vite'
import vuePlugin from '@vitejs/plugin-vue'
import { renderToString } from '@vue/server-renderer'
import { BlobReader, BlobWriter, TextReader, TextWriter, ZipReader, ZipWriter } from '@zip.js/zip.js'

async function loadSettings(storage) {
  const source = await readFile(new URL('../src/appSettings.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module, exports: module.exports, localStorage: storage,
    require: (path) => {
      if (path === 'vue') return vue
      if (path === './appChannel') return { isBeta: false }
      if (path === './controlUpdate') return { CONTROL_UPDATE_INTERVALS: ['1/4', '1/8', '1/16', '1/32'] }
      if (path === './audio/sessionRecording') return { RECORDING_FORMATS: [{ id: 'wav' }, { id: 'webm' }] }
      throw new Error(`Unexpected import: ${path}`)
    },
  })
  return module.exports
}

function memoryStorage(initial = null) {
  let value = initial
  return { getItem: () => value, setItem: (_key, next) => { value = next }, current: () => value }
}

test('app settings persist independently and reject invalid stored values without overwriting them', async () => {
  const storage = memoryStorage()
  const first = await loadSettings(storage)
  assert.equal(first.appSettings.recordingFormat, 'wav')
  assert.equal(first.appSettings.controlUpdateInterval, 'auto')
  first.appSettings.previewThickness = 2
  first.appSettings.latencyHint = 'playback'
  first.appSettings.sampleRate = 48000
  first.appSettings.recordingFormat = 'webm'
  const second = await loadSettings(storage)
  assert.equal(second.appSettings.previewThickness, 2)
  assert.equal(second.appSettings.latencyHint, 'playback')
  assert.equal(second.appSettings.sampleRate, 48000)
  assert.equal(second.appSettings.recordingFormat, 'webm')

  const invalid = memoryStorage('{"sampleRate":-1}')
  const recovered = await loadSettings(invalid)
  assert.match(recovered.appSettingsError.value, /invalid/)
  assert.equal(invalid.current(), '{"sampleRate":-1}')
  recovered.appSettings.previewThickness = 3
  assert.equal(recovered.appSettingsError.value, '')

  const failing = await loadSettings({ getItem: () => null, setItem: () => { throw new Error('storage blocked') } })
  failing.appSettings.previewThickness = 2
  assert.match(failing.appSettingsError.value, /could not be saved.*storage blocked/i)
})

test('app control interval uses the project in Auto and forces an explicit override', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { effectiveControlUpdateInterval } = await server.ssrLoadModule('/src/controlUpdate.ts')
    assert.equal(effectiveControlUpdateInterval('1/8', 'auto'), '1/8')
    assert.equal(effectiveControlUpdateInterval('1/8', '1/32'), '1/32')
    assert.equal(effectiveControlUpdateInterval('1/32', '1/4'), '1/4')
  } finally { await server.close() }
})

test('legacy recording formats load but are not exported with projects', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { loadProjectFromFile, saveProjectToFile } = await server.ssrLoadModule('/src/saveManager.ts')
    const bank = { id: 'A', title: 'A', icon: 'A', color: '#ffffff', layout: { columns: 4, rows: 4, items: [], connections: [] } }
    const writer = new ZipWriter(new BlobWriter())
    await writer.add('manifest.json', new TextReader(JSON.stringify({
      version: 1, bpm: 120, selectedBankId: 'A', recordingFormat: 'm4a', bankFiles: ['banks/bank-1.json'],
    })))
    await writer.add('banks/bank-1.json', new TextReader(JSON.stringify(bank)))
    const project = await loadProjectFromFile(await writer.close())
    assert.equal(project.recordingFormat, 'm4a')
    const reader = new ZipReader(new BlobReader(await saveProjectToFile(project)))
    try {
      const entries = await reader.getEntries()
      const manifest = JSON.parse(await entries.find((entry) => entry.filename === 'manifest.json').getData(new TextWriter()))
      assert.equal('recordingFormat' in manifest, false)
    } finally { await reader.close() }
  } finally { await server.close() }
})

test('recording format appears in app settings instead of project settings', async () => {
  const previousStorage = globalThis.localStorage
  globalThis.localStorage = memoryStorage()
  const server = await createServer({
    configFile: false, plugins: [vuePlugin()], server: { middlewareMode: true }, logLevel: 'silent',
  })
  try {
    const { default: AppSettingsDialog } = await server.ssrLoadModule('/src/components/AppSettingsDialog.vue')
    const { default: TempoDialog } = await server.ssrLoadModule('/src/components/TempoDialog.vue')
    const app = await renderToString(vue.createSSRApp(AppSettingsDialog))
    const project = await renderToString(vue.createSSRApp(TempoDialog, {
      projectName: 'Test', bpm: 120, controlUpdateInterval: '1/32', infoText: '', infoScrollSpeed: 20,
    }))
    assert.match(app, /Session recording format/)
    assert.doesNotMatch(project, /Session recording format/)
  } finally {
    await server.close()
    if (previousStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previousStorage
  }
})

test('audio startup uses saved options and reports unsupported sample rates', async () => {
  const source = await readFile(new URL('../src/main.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
  function start(settings, fail) {
    const created = []
    const audioSettingsError = { value: '' }
    class AudioContext {
      constructor(options) {
        if (fail) throw new Error('unsupported rate')
        this.options = options
      }
    }
    class Context {
      constructor(options) { this.options = options; created.push(this) }
    }
    const module = { exports: {} }
    vm.runInNewContext(outputText, {
      module, exports: module.exports, AudioContext, window: {},
      require: (path) => {
        if (path === 'vue') return { createApp: () => ({ mount() {} }) }
        if (path === 'tone') return { Context, setContext() {} }
        if (path === './appSettings') return { appSettings: settings, audioSettingsError }
        return { default: {} }
      },
    })
    return { created, audioSettingsError }
  }
  const custom = start({ latencyHint: 'playback', sampleRate: 48000 }, false)
  assert.equal(custom.created[0].options.context.options.latencyHint, 'playback')
  assert.equal(custom.created[0].options.context.options.sampleRate, 48000)
  const automatic = start({ latencyHint: 'interactive', sampleRate: null }, false)
  assert.equal(automatic.created[0].options.latencyHint, 'interactive')
  assert.equal(automatic.created[0].options.context, undefined)
  const failed = start({ latencyHint: 'playback', sampleRate: 48000 }, true)
  assert.match(failed.audioSettingsError.value, /unsupported rate/)
  assert.equal(failed.created[0].options.latencyHint, 'balanced')
})
