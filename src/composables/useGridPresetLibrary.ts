import { computed, provide, ref, type Ref } from 'vue'
import type { ToolMode } from '../grid'
import type { Bank } from '../project'
import {
  createSubgridPreset,
  exportGridPreset,
  gridPresetKey,
  importGridPreset,
  insertSubgridPreset,
  loadFactoryGridPreset,
  matchesPresetFilter,
  saveNamedGridPreset,
  sortPresetEntries,
  type GridPreset,
  type PresetCategory,
  type PresetSort,
  type PresetSortDirection,
} from '../gridPresets'
import { loadGridPresets, saveGridPresets } from '../projectStorage'

interface FactoryPreset {
  name: string
  load: () => Promise<string>
}

export function useGridPresetLibrary(options: {
  bankSettings: Ref<Bank | null>
  addImportedBank: (bank: Bank) => void
  tool: Ref<ToolMode>
}) {
  const bankPresetSearch = ref('')
  const bankPresetCategory = ref<PresetCategory>('all')
  const bankPresetSort = ref<PresetSort>('name')
  const bankPresetDirection = ref<PresetSortDirection>('asc')
  const factoryBankPresets = ref<GridPreset[]>([])
  const factoryBanksLoading = ref(false)
  const factoryBanksError = ref('')
  const presetsOpen = ref(false)
  const presets = ref<GridPreset[]>([])
  const presetsReady = ref(false)
  const presetError = ref('')
  const presetBusy = ref(false)
  const presetDraft = ref<GridPreset | null>(null)
  const presetName = ref('')
  const presetSaveError = ref('')
  const presetSaving = ref(false)
  const presetNotice = ref('')
  const presetSearch = ref('')
  const presetCategory = ref<PresetCategory>('all')
  const presetSort = ref<PresetSort>('name')
  const presetDirection = ref<PresetSortDirection>('asc')
  const pendingFactoryPreset = ref<GridPreset | null>(null)
  const factoryFiles = import.meta.glob('../../presets/*.zip', { query: '?url', import: 'default' }) as Record<string, () => Promise<string>>
  const factoryPresets: FactoryPreset[] = Object.entries(factoryFiles).map(([path, load]) => ({
    name: path.split('/').pop()!.replace(/\.zip$/i, ''),
    load,
  }))
  const visiblePresets = computed(() => sortPresetEntries([
    ...presets.value.filter((preset) => matchesPresetFilter(preset.name, presetSearch.value, presetCategory.value, preset.categoryName))
      .map((preset) => ({ source: 'user' as const, name: preset.name, preset })),
    ...factoryPresets.filter((preset) => matchesPresetFilter(preset.name, presetSearch.value, presetCategory.value))
      .map((preset) => ({ source: 'factory' as const, name: preset.name, preset })),
  ], presetSort.value, presetDirection.value))
  const visibleBankPresets = computed(() => sortPresetEntries([
    ...presets.value.filter((preset) => preset.kind === 'bank' &&
      matchesPresetFilter(preset.name, bankPresetSearch.value, bankPresetCategory.value, preset.categoryName))
      .map((preset) => ({ source: 'user' as const, name: preset.name, preset })),
    ...factoryBankPresets.value.filter((preset) =>
      matchesPresetFilter(preset.name, bankPresetSearch.value, bankPresetCategory.value, preset.categoryName))
      .map((preset) => ({ source: 'factory' as const, name: preset.name, preset })),
  ], bankPresetSort.value, bankPresetDirection.value))
  let presetQueue = Promise.resolve()
  let factoryBankRequest = 0

  async function initializePresets() {
    try {
      presets.value = await loadGridPresets()
      presetsReady.value = true
    } catch (error) {
      presetError.value = `Preset library could not be loaded: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  async function updatePresets(update: (current: GridPreset[]) => GridPreset[]) {
    if (!presetsReady.value) throw new Error('The preset library is not available.')
    const operation = presetQueue.then(async () => {
      const next = update(presets.value)
      await saveGridPresets(next)
      presets.value = next
    })
    presetQueue = operation.catch(() => {})
    await operation
  }

  async function saveFactoryPreset(preset: GridPreset) {
    await updatePresets((current) => {
      if (current.some((entry) => entry.factoryName === preset.name)) return current
      const names = new Set(current.map((entry) => entry.name.trim().toLowerCase()))
      let name = preset.name
      let suffix = 2
      while (names.has(name.trim().toLowerCase())) name = `${preset.name} (${suffix++})`
      return saveNamedGridPreset(current, { ...preset, factoryName: preset.name }, name)
    })
  }

  function openPresetSave(preset: GridPreset) {
    presetName.value = preset.name
    presetSaveError.value = ''
    presetDraft.value = preset
  }

  provide(gridPresetKey, {
    presets,
    pendingFactoryPreset,
    saveSubgrid(item, scope) {
      try {
        openPresetSave(createSubgridPreset(item, scope))
      } catch (error) {
        presetNotice.value = `Could not prepare preset: ${error instanceof Error ? error.message : String(error)}`
      }
    },
    insertSubgrid: insertSubgridPreset,
    saveFactoryPreset,
    async loadFactorySubgrids() {
      const loaded = await Promise.all(factoryPresets.map(async (preset) => ({
        ...await loadFactoryGridPreset(preset.load), name: preset.name, categoryName: preset.name,
      })))
      return loaded.filter((preset) => preset.kind === 'subgrid')
    },
  })

  async function savePreset() {
    const preset = presetDraft.value
    if (!preset || presetSaving.value) return
    presetSaving.value = true
    presetSaveError.value = ''
    try {
      await updatePresets((current) => saveNamedGridPreset(current, preset, presetName.value))
      presetNotice.value = `Preset "${presetName.value.trim()}" saved.`
      presetDraft.value = null
    } catch (error) {
      presetSaveError.value = `Could not save preset: ${error instanceof Error ? error.message : String(error)}`
    } finally {
      presetSaving.value = false
    }
  }

  async function loadPresetFile(file: File) {
    presetBusy.value = true
    presetError.value = ''
    try {
      const preset = { ...await importGridPreset(file), categoryName: file.name }
      await updatePresets((current) => [...current, preset])
    } catch (error) {
      presetError.value = `Preset could not be imported: ${error instanceof Error ? error.message : String(error)}`
    } finally {
      presetBusy.value = false
    }
  }

  async function loadFactoryPreset(factory: FactoryPreset, destination: 'project' | 'library') {
    presetBusy.value = true
    presetError.value = ''
    try {
      const preset = { ...await loadFactoryGridPreset(factory.load), name: factory.name, categoryName: factory.name }
      if (destination === 'library') {
        await saveFactoryPreset(preset)
        presetNotice.value = `Preset "${preset.name}" added to your library.`
      } else if (preset.kind === 'bank') {
        await saveFactoryPreset(preset)
        options.addImportedBank(preset.project.banks[0]!)
        presetsOpen.value = false
      } else {
        prepareSubgridPreset(preset)
      }
    } catch (error) {
      presetError.value = `Factory preset could not be loaded: ${error instanceof Error ? error.message : String(error)}`
    } finally {
      presetBusy.value = false
    }
  }

  async function addBankPreset(preset: GridPreset, source: 'user' | 'factory'): Promise<boolean> {
    presetBusy.value = true
    presetError.value = ''
    try {
      if (source === 'factory') await saveFactoryPreset(preset)
      options.addImportedBank(preset.project.banks[0]!)
      return true
    } catch (error) {
      presetError.value = `Preset could not be added: ${error instanceof Error ? error.message : String(error)}`
      return false
    } finally {
      presetBusy.value = false
    }
  }

  function prepareSubgridPreset(preset: GridPreset) {
    pendingFactoryPreset.value = preset
    options.tool.value = 'edit'
    presetsOpen.value = false
    presetNotice.value = `Choose an empty cell, then Add preset, to place "${preset.name}".`
  }

  async function downloadPreset(preset: GridPreset) {
    presetBusy.value = true
    presetError.value = ''
    try {
      const url = URL.createObjectURL(await exportGridPreset(preset))
      const link = document.createElement('a')
      link.href = url
      link.download = `${(preset.categoryName ?? preset.name).replace(/\.zip$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') || 'preset'}.zip`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch (error) {
      presetError.value = `Preset could not be exported: ${error instanceof Error ? error.message : String(error)}`
    } finally {
      presetBusy.value = false
    }
  }

  async function deletePreset(preset: GridPreset) {
    if (!window.confirm(`Delete preset "${preset.name}" from this browser?`)) return
    try {
      await updatePresets((current) => current.filter((entry) => entry.id !== preset.id))
    } catch (error) {
      presetError.value = `Preset could not be deleted: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  async function openBankPresetPicker() {
    const request = ++factoryBankRequest
    factoryBanksLoading.value = true
    factoryBanksError.value = ''
    const results = await Promise.allSettled(factoryPresets.map(async (factory) => ({
      ...await loadFactoryGridPreset(factory.load), name: factory.name, categoryName: factory.name,
    })))
    if (request !== factoryBankRequest) return
    factoryBankPresets.value = results.flatMap((result) =>
      result.status === 'fulfilled' && result.value.kind === 'bank' ? [result.value] : [])
    const failures = results.flatMap((result, index) => result.status === 'rejected'
      ? [`${factoryPresets[index]!.name}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`]
      : [])
    if (failures.length) factoryBanksError.value = `Some factory presets could not be loaded: ${failures.join('; ')}`
    factoryBanksLoading.value = false
  }

  return {
    bankPresetSearch, bankPresetCategory, bankPresetSort, bankPresetDirection,
    factoryBankPresets, factoryBanksLoading, factoryBanksError,
    presetsOpen, presets, presetsReady, presetError, presetBusy,
    presetDraft, presetName, presetSaveError, presetSaving, presetNotice,
    presetSearch, presetCategory, presetSort, presetDirection, pendingFactoryPreset,
    factoryPresets, visiblePresets, visibleBankPresets,
    initializePresets, openPresetSave, savePreset, loadPresetFile, loadFactoryPreset,
    prepareSubgridPreset, addBankPreset, downloadPreset, deletePreset, openBankPresetPicker,
  }
}
