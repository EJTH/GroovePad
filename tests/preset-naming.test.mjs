import assert from 'node:assert/strict'
import { test } from 'node:test'
import 'fake-indexeddb/auto'
import { createServer } from 'vite'

test('named grid presets replace matching personal presets', async (t) => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { createControl } = await server.ssrLoadModule('/src/grid.ts')
    const { createBankPreset, createSubgridPreset, exportGridPreset, importGridPreset, loadFactoryGridPreset, matchesPresetFilter, saveNamedGridPreset, sortPresetEntries } =
      await server.ssrLoadModule('/src/gridPresets.ts')
    const { loadGridPresets, saveGridPresets } = await server.ssrLoadModule('/src/projectStorage.ts')
    const bank = { id: 'A', title: 'Original bank', icon: 'A', color: '#ffffff',
      layout: { columns: 4, rows: 4, items: [], connections: [] } }
    const bankPreset = createBankPreset(bank)
    const subgrid = createControl('sub', 0, 0, 'sub-grid')
    const subgridPreset = createSubgridPreset(subgrid, 'A/sub')

    await t.test('adds a trimmed name and preserves it through ZIP export', async () => {
      const saved = saveNamedGridPreset([], bankPreset, '  My kit  ')
      assert.equal(saved[0].name, 'My kit')
      const restored = await importGridPreset(await exportGridPreset(saved[0]))
      assert.equal(restored.name, 'My kit')
      assert.equal(restored.project.banks[0].title, 'Original bank')
    })

    await t.test('replaces matching names across types and removes existing duplicates', () => {
      const existing = [{ ...bankPreset, name: 'My Kit' }, { ...bankPreset, id: 'duplicate', name: 'my kit' }]
      const saved = saveNamedGridPreset(existing, subgridPreset, ' MY KIT ')
      assert.equal(saved.length, 1)
      assert.equal(saved[0].name, 'MY KIT')
      assert.equal(saved[0].kind, 'subgrid')
      assert.equal(saved[0].id, bankPreset.id)
    })

    await t.test('rejects blank names without changing the existing library', () => {
      const existing = [bankPreset]
      assert.throws(() => saveNamedGridPreset(existing, subgridPreset, '  '), /Enter a preset name/)
      assert.deepEqual(existing, [bankPreset])
    })

    await t.test('loading a factory preset does not modify the personal library', async () => {
      await saveGridPresets([bankPreset])
      const archive = await exportGridPreset(subgridPreset)
      const originalFetch = globalThis.fetch
      try {
        globalThis.fetch = async (url) => {
          assert.equal(url, 'factory.zip')
          return new Response(archive)
        }
        const loaded = await loadFactoryGridPreset(async () => 'factory.zip')
        assert.equal(loaded.kind, 'subgrid')
        assert.deepEqual(await loadGridPresets(), [bankPreset])
      } finally {
        globalThis.fetch = originalFetch
      }
    })

    await t.test('filters prefixes and search together', () => {
      assert.equal(matchesPresetFilter('fx-Reverb.zip', 'REVERB', 'fx'), true)
      assert.equal(matchesPresetFilter('INST-303BassLoop.zip', 'bass', 'inst'), true)
      assert.equal(matchesPresetFilter('INST-303BassLoop.zip', 'bass', 'other'), false)
      assert.equal(matchesPresetFilter('Bass.zip', 'bass', 'other'), true)
      assert.equal(matchesPresetFilter('OtherFX-Reverb.zip', '', 'other'), true)
      assert.equal(matchesPresetFilter('FX-Reverb.zip', 'bass', 'fx'), false)
      assert.equal(matchesPresetFilter('Reverb', 'reverb', 'fx', 'FX-Reverb.zip'), true)
      assert.equal(matchesPresetFilter('FX-Reverb', '', 'other', 'Reverb.zip'), true)
    })

    await t.test('sorts combined presets by name or source in both directions', () => {
      const entries = [
        { name: 'Zulu', source: 'user' },
        { name: 'Beta', source: 'factory' },
        { name: 'Alpha', source: 'user' },
      ]
      const names = (sort, direction) => sortPresetEntries(entries, sort, direction).map((entry) => entry.name)
      assert.deepEqual(names('name', 'asc'), ['Alpha', 'Beta', 'Zulu'])
      assert.deepEqual(names('name', 'desc'), ['Zulu', 'Beta', 'Alpha'])
      assert.deepEqual(names('factory', 'asc'), ['Beta', 'Alpha', 'Zulu'])
      assert.deepEqual(names('factory', 'desc'), ['Zulu', 'Alpha', 'Beta'])
      assert.deepEqual(names('user', 'asc'), ['Alpha', 'Zulu', 'Beta'])
      assert.deepEqual(names('user', 'desc'), ['Beta', 'Zulu', 'Alpha'])
      assert.equal(entries[0].name, 'Zulu')
    })
  } finally {
    await server.close()
  }
})
