import assert from 'node:assert/strict'
import { test } from 'node:test'
import 'fake-indexeddb/auto'
import { createServer } from 'vite'

test('grid preset archives and personal library', async (t) => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { createControl } = await server.ssrLoadModule('/src/grid.ts')
    const { createBankPreset, createSubgridPreset, exportGridPreset, importGridPreset, insertSubgridPreset, loadFactoryGridPreset } =
      await server.ssrLoadModule('/src/gridPresets.ts')
    const { saveGridPresets, loadGridPresets, saveStoredProject } = await server.ssrLoadModule('/src/projectStorage.ts')
    const { saveProjectToFile } = await server.ssrLoadModule('/src/saveManager.ts')
    const source = 'data:audio/wav;base64,YWJj'
    const sub = createControl('sub', 0, 0, 'sub-grid')
    const hit = createControl('hit', 0, 0, 'instrument-pad', 'sample-hit')
    hit.settings.instrumentParams.sample = source
    hit.settings.instrumentParams.sampleName = 'beat.wav'
    const tone = createControl('tone', 1, 0, 'tone-element')
    const loop = createControl('loop', 2, 0, 'sequenced-loop')
    const inner = createControl('inner', 0, 1, 'sub-grid')
    const innerLoop = createControl('inner-loop', 0, 0, 'sequenced-loop')
    innerLoop.settings.clips[0].push({ bankId: 'A/sub', instrumentId: 'hit', note: 60, velocity: 100, position: 0, duration: 1 })
    innerLoop.settings.automation[0].push({ bankId: 'A/sub', sourceId: 'tone', parameter: 'gain', value: 0.5, position: 0 })
    inner.settings.layout.items.push(innerLoop)
    loop.settings.armed = true
    loop.settings.clips[0].push({ bankId: 'A/sub', instrumentId: 'hit', note: 60, velocity: 100, position: 0, duration: 1 })
    sub.settings.layout.items.push(hit, tone, loop, inner)
    sub.settings.surfaceItemIds.push('hit')
    sub.settings.exposedPorts.push({ id: 'pitch', name: 'Pitch', kind: 'note', direction: 'input', itemId: 'tone', parameterId: 'note' })
    const bank = { id: 'A', title: 'Kit', icon: 'K', color: '#ffffff',
      layout: { columns: 4, rows: 4, items: [sub], connections: [] } }

    await t.test('bank and subgrid ZIPs preserve samples, ports and internal references', async () => {
      const bankPreset = createBankPreset(bank)
      const bankRestored = await importGridPreset(await exportGridPreset(bankPreset))
      assert.equal(bankRestored.kind, 'bank')
      assert.equal(bankRestored.project.banks[0].layout.items[0].settings.layout.items[0].settings.instrumentParams.sample, source)
      const preset = createSubgridPreset(sub, 'A/sub')
      const restored = await importGridPreset(await exportGridPreset(preset))
      const inserted = insertSubgridPreset(restored, 'B', 'new', 1, 1)
      assert.equal(inserted.settings.exposedPorts[0].itemId, 'tone')
      assert.equal(inserted.settings.surfaceItemIds[0], 'hit')
      assert.equal(inserted.settings.layout.items[0].settings.instrumentParams.sample, source)
      assert.equal(inserted.settings.layout.items[2].settings.armed, false)
      assert.equal(inserted.settings.layout.items[2].settings.clips[0][0].bankId, undefined)
      assert.equal(inserted.settings.layout.items[3].settings.layout.items[0].settings.clips[0][0].bankId, 'B/new')
      assert.equal(inserted.settings.layout.items[3].settings.layout.items[0].settings.automation[0][0].parameter, 'gain')
    })

    await t.test('factory loading omits recorded loop sequences recursively', async () => {
      const archive = await exportGridPreset(createSubgridPreset(sub, 'A/sub'))
      const originalFetch = globalThis.fetch
      globalThis.fetch = async () => new Response(await archive.arrayBuffer())
      try {
        const preset = await loadFactoryGridPreset(async () => 'factory-preset.zip')
        const items = preset.project.banks[0].layout.items[0].settings.layout.items
        assert.deepEqual(items[2].settings.clips[0], [])
        assert.equal(items[2].settings.barLength, loop.settings.barLength)
        assert.deepEqual(items[3].settings.layout.items[0].settings.clips[0], [])
        assert.deepEqual(items[3].settings.layout.items[0].settings.automation[0], [])
      } finally {
        globalThis.fetch = originalFetch
      }
    })

    await t.test('rejects external loop references and non-preset archives', async () => {
      loop.settings.clips[0][0].bankId = 'other'
      assert.throws(() => createBankPreset(bank), /outside the grid/)
      assert.throws(() => createSubgridPreset(sub, 'A/sub'), /outside the grid/)
      loop.settings.clips[0][0].bankId = 'A/sub'
      const project = { version: 1, bpm: 120, banks: [bank], selectedBankId: 'A' }
      await assert.rejects(importGridPreset(await saveProjectToFile(project)), /not a preset/)
      await assert.rejects(importGridPreset(new Blob(['invalid'])))
    })

    await t.test('library persists separately from the current project', async () => {
      const preset = createSubgridPreset(sub, 'A/sub')
      await saveGridPresets([preset])
      await saveStoredProject({ version: 1, bpm: 120, banks: [bank], selectedBankId: 'A' })
      assert.deepEqual(await loadGridPresets(), [preset])
      await assert.rejects(saveGridPresets([{ ...preset, kind: 'invalid' }]))
      assert.deepEqual(await loadGridPresets(), [preset])
    })
  } finally {
    await server.close()
  }
})
