import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'

test('synced delay wires add offsets while free delay retains absolute mappings', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { createControl } = await server.ssrLoadModule('/src/grid.ts')
    const { effectiveControls } = await server.ssrLoadModule('/src/modulation.ts')
    const knob = createControl('knob', 0, 0, 'knob')
    const delay = createControl('delay', 1, 0, 'tone-element')
    delay.settings.elementType = 'delay'
    delay.settings.delayTime = 0.25
    const wire = { id: 'wire', sourceId: 'knob', sourceParameter: 'value', targetId: 'delay', targetParameter: 'delayTime', mappingMode: 'abs' }
    const layout = { columns: 2, rows: 1, items: [knob, delay], connections: [wire] }
    knob.settings.value = knob.settings.max
    const value = () => effectiveControls(layout, new Map())[1].settings.delayTime

    assert.equal(value(), 5)
    delay.settings.delaySync = true
    assert.equal(value(), 5.25)
    wire.mappingMode = 'mod'
    wire.modulationMin = -100
    wire.modulationMax = 0
    knob.settings.value = knob.settings.min
    assert.equal(value(), -4.75)
    assert.equal(delay.settings.delayTime, 0.25)
    delay.settings.delaySync = false
    assert.equal(value(), 0)
  } finally { await server.close() }
})

test('delay sync settings round-trip and older projects remain valid', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { createControl } = await server.ssrLoadModule('/src/grid.ts')
    const { isSavedProject, migrateSavedProject } = await server.ssrLoadModule('/src/project.ts')
    const delay = createControl('delay', 0, 0, 'tone-element')
    delay.settings.elementType = 'delay'
    delay.settings.delaySync = true
    delay.settings.delayDivision = '1/16'
    const project = { version: 1, bpm: 120, selectedBankId: 'A', banks: [{
      id: 'A', title: 'A', icon: 'A', color: '#ffffff',
      layout: { columns: 2, rows: 2, items: [delay], connections: [] },
    }] }
    const saved = JSON.parse(JSON.stringify(project))
    assert.equal(isSavedProject(saved), true)
    assert.equal(saved.banks[0].layout.items[0].settings.delayDivision, '1/16')
    saved.banks[0].layout.items[0].settings.delayDivision = 'invalid'
    assert.equal(isSavedProject(saved), false)
    delete saved.banks[0].layout.items[0].settings.delayDivision
    delete saved.banks[0].layout.items[0].settings.delaySync
    migrateSavedProject(saved)
    assert.equal(isSavedProject(saved), true)
  } finally { await server.close() }
})
