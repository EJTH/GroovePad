import { computed, ref, type Ref } from 'vue'
import type { GridItem, GridLayout } from '../grid'
import { isValidPlacement } from '../grid'
import {
  matchesPresetFilter,
  sortPresetEntries,
  type GridPreset,
  type GridPresetStore,
  type PresetCategory,
  type PresetSort,
  type PresetSortDirection,
} from '../gridPresets'
import { samplesInBanks, type SampleAssetStore } from '../sampleAssets'

export function useSubgridPresetPicker(options: {
  presetStore: GridPresetStore | null
  sampleStore: SampleAssetStore | null
  layout: () => GridLayout
  bankId: string
  addPosition: Ref<{ x: number; y: number } | null>
  selectedId: Ref<string | null>
  newControl: Ref<boolean>
  message: Ref<string>
  nextControlId: () => string
  audioItemsCompatible: (items: GridItem[]) => boolean
}) {
  const presetPickerOpen = ref(false)
  const factoryPresetOptions = ref<GridPreset[]>([])
  const factoryPresetsLoading = ref(false)
  const factoryPresetsError = ref('')
  const presetAdding = ref(false)
  const presetSearch = ref('')
  const presetCategory = ref<PresetCategory>('all')
  const presetSort = ref<PresetSort>('name')
  const presetDirection = ref<PresetSortDirection>('asc')
  const visibleSubgridPresets = computed(() => {
    const pending = options.presetStore?.pendingFactoryPreset.value
    const personal = options.presetStore?.presets.value.filter((preset) => preset.kind === 'subgrid') ?? []
    const pendingSource = personal.some((preset) => preset.id === pending?.id) ? 'user' : 'factory'
    const entries: { preset: GridPreset; name: string; source: 'user' | 'factory'; selected: boolean }[] = [
      ...personal.filter((preset) => preset.id !== pending?.id)
        .map((preset) => ({ preset, name: preset.name, source: 'user' as const, selected: false })),
      ...factoryPresetOptions.value.filter((preset) => !(pending && pendingSource === 'factory' && preset.name === pending.name))
        .map((preset) => ({ preset, name: preset.name, source: 'factory' as const, selected: false })),
    ]
    if (pending) entries.push({ preset: pending, name: pending.name, source: pendingSource, selected: true })
    return sortPresetEntries(entries.filter((entry) => matchesPresetFilter(entry.name, presetSearch.value,
      presetCategory.value, entry.preset.categoryName)), presetSort.value, presetDirection.value)
  })

  async function openPresetPicker() {
    if (!options.presetStore) return
    presetPickerOpen.value = true
    factoryPresetsLoading.value = true
    factoryPresetsError.value = ''
    try {
      factoryPresetOptions.value = await options.presetStore.loadFactorySubgrids()
    } catch (error) {
      factoryPresetOptions.value = []
      factoryPresetsError.value = `Factory presets could not be loaded: ${error instanceof Error ? error.message : String(error)}`
    } finally {
      factoryPresetsLoading.value = false
    }
  }

  async function addSubgridPreset(preset: GridPreset, source: 'user' | 'factory') {
    const position = options.addPosition.value
    if (!position || !options.presetStore || presetAdding.value) return
    presetAdding.value = true
    try {
      const item = options.presetStore.insertSubgrid(preset, options.bankId, options.nextControlId(), position.x, position.y)
      if (!isValidPlacement(options.layout(), item)) {
        options.message.value = 'There is not enough space for this SubGrid preset here.'
        return
      }
      if (!options.audioItemsCompatible([...options.layout().items, item])) return
      if (source === 'factory') {
        await options.presetStore.saveFactoryPreset(preset)
        if (options.addPosition.value !== position) return
        if (!isValidPlacement(options.layout(), item)) {
          options.message.value = 'There is not enough space for this SubGrid preset here.'
          return
        }
        if (!options.audioItemsCompatible([...options.layout().items, item])) return
      }
      options.layout().items.push(item)
      for (const asset of samplesInBanks(preset.project.banks)) options.sampleStore?.add(asset)
      if (options.presetStore.pendingFactoryPreset.value?.id === preset.id) {
        options.presetStore.pendingFactoryPreset.value = null
      }
      options.addPosition.value = null
      presetPickerOpen.value = false
      options.selectedId.value = item.id
      options.newControl.value = true
    } catch (error) {
      options.message.value = `Could not add preset: ${error instanceof Error ? error.message : String(error)}`
    } finally {
      presetAdding.value = false
    }
  }

  return {
    presetPickerOpen, factoryPresetOptions, factoryPresetsLoading, factoryPresetsError, presetAdding,
    presetSearch, presetCategory, presetSort, presetDirection, visibleSubgridPresets,
    openPresetPicker, addSubgridPreset,
  }
}
