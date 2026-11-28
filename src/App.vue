<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, provide, ref, watch } from 'vue'
import * as Tone from 'tone'
import GrooveGrid from './components/GrooveGrid.vue'
import AboutDialog from './components/AboutDialog.vue'
import SampleAssetsDialog from './components/SampleAssetsDialog.vue'
import SettingsDialog from './components/UI/SettingsDialog.vue'
import TempoDialog from './components/TempoDialog.vue'
import NumericSetting from './components/UI/NumericSetting.vue'
import ToolBar from './components/ToolBar.vue'
import PresetFilters from './components/PresetFilters.vue'
import { gridScopes, MAX_GRID_COLUMNS, MAX_GRID_ROWS, type GridLayout, type ToolMode, type RepeatDivision } from './grid'
import { loadDefaultProject } from './defaultProject'
import { DEFAULT_INFO_SCROLL_SPEED, isSavedProject, migrateSavedProject, type Bank } from './project'
import { loadProjectFromFile, saveProjectToFile } from './saveManager'
import { loadGridPresets, loadStoredProject, saveGridPresets, saveStoredProject } from './projectStorage'
import { replaceSampleInBanks, sampleAssetKey, samplesInBanks, type SampleAsset } from './sampleAssets'
import { BankEventBus } from './sequencedLoop'
import { keepScreenAwake } from './screenWakeLock'
import { useTransport } from './composables/useTransport'
import { RECORDING_FORMATS, startSessionRecording, supportedRecordingFormats, type RecordingFormat } from './audio/sessionRecording'
import { version } from '../package.json'
import { isBeta } from './appChannel'
import { registerSW } from 'virtual:pwa-register'
import { cloneLayout, copyBankAsSubGrid, type SubGridClipboard } from './subGridClipboard'
import { controlUpdateTimingKey, createControlUpdateTiming, DEFAULT_CONTROL_UPDATE_INTERVAL, type ControlUpdateInterval } from './controlUpdate'
import { createBankPreset, createSubgridPreset, exportGridPreset, gridPresetKey, importGridPreset, insertSubgridPreset, loadFactoryGridPreset, matchesPresetFilter, saveNamedGridPreset, sortPresetEntries, type GridPreset, type PresetCategory, type PresetSort, type PresetSortDirection } from './gridPresets'

function createLayout(): GridLayout {
  return { columns: 4, rows: 4, items: [], connections: [] }
}

const banks = ref<Bank[]>([])

const selectedBankId = ref('A')
const bpm = ref(120)
const controlUpdateInterval = ref<ControlUpdateInterval>(DEFAULT_CONTROL_UPDATE_INTERVAL)
const infoText = ref('')
const infoScrollSpeed = ref(DEFAULT_INFO_SCROLL_SPEED)
const supportedFormats = supportedRecordingFormats()
const defaultRecordingFormat: RecordingFormat = supportedFormats[0] ?? 'wav'
const recordingFormat = ref<RecordingFormat>(defaultRecordingFormat)
const infoScroll = ref<HTMLElement | null>(null)
const infoScrollWidth = ref(0)
const infoScrollDuration = computed(() => infoScrollWidth.value ? infoScrollWidth.value / infoScrollSpeed.value : 30)
watch(infoScroll, (element, _previous, onCleanup) => {
  if (!element) {
    infoScrollWidth.value = 0
    return
  }
  const observer = new ResizeObserver(() => {
    infoScrollWidth.value = element.getBoundingClientRect().width
  })
  observer.observe(element)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })
const assets = ref<SampleAsset[]>([])
const storageKey = isBeta ? 'groovepad.beta.project.v1' : 'groovepad.project.v1'
const storageError = ref('')
const storageBlocked = ref(false)
const storageReady = ref(false)
let saveTimer: number | undefined
let saveQueue = Promise.resolve()
const updateAvailable = ref(false)
const updateError = ref('')
const updating = ref(false)
let updateActivated = false
let updateServiceWorker: (() => Promise<void>) | undefined

function registerUpdates() {
  updateServiceWorker = registerSW({
    immediate: true,
    onNeedRefresh: () => { updateAvailable.value = true },
    onNeedReload: () => {
      updateActivated = true
      if (updating.value) window.location.reload()
      else updateAvailable.value = true
    },
    onRegisterError: (error: unknown) => console.warn('Could not register the app service worker:', error),
  })
}

async function initializeStorage() {
  storageReady.value = false
  storageBlocked.value = false
  storageError.value = ''
  let loadingDefault = false
  try {
    let data = await loadStoredProject()
    if (!data) {
      const saved = localStorage.getItem(storageKey)
      if (saved !== null) {
        const legacy: unknown = JSON.parse(saved)
        migrateSavedProject(legacy)
        if (!isSavedProject(legacy)) throw new Error('Saved project is invalid or unsupported.')
        await saveStoredProject(legacy)
        localStorage.removeItem(storageKey)
        data = legacy
      }
    }
    if (!data) {
      loadingDefault = true
      data = await loadDefaultProject()
    }
    banks.value = data.banks
    selectedBankId.value = data.selectedBankId
    bpm.value = data.bpm
    controlUpdateInterval.value = data.controlUpdateInterval ?? DEFAULT_CONTROL_UPDATE_INTERVAL
    infoText.value = data.infoText ?? ''
    infoScrollSpeed.value = data.infoScrollSpeed ?? DEFAULT_INFO_SCROLL_SPEED
    recordingFormat.value = data.recordingFormat ?? defaultRecordingFormat
    assets.value = data.assets ?? []
    for (const asset of samplesInBanks(data.banks)) addAsset(asset)
  } catch (error) {
    storageBlocked.value = true
    storageError.value = `${loadingDefault ? 'Default project' : 'Local project'} could not be loaded: ${error instanceof Error ? error.message : String(error)}. Saved data has not been overwritten.`
  } finally {
    await nextTick()
    storageReady.value = true
  }
}

function saveLocalProject() {
  if (saveTimer !== undefined) window.clearTimeout(saveTimer)
  saveTimer = undefined
  if (!storageReady.value || storageBlocked.value) return
  const project = { version: 1 as const, bpm: bpm.value, controlUpdateInterval: controlUpdateInterval.value, infoText: infoText.value, infoScrollSpeed: infoScrollSpeed.value, recordingFormat: recordingFormat.value,
    banks: banks.value, selectedBankId: selectedBankId.value, assets: assets.value }
  saveQueue = saveQueue.then(async () => {
    await saveStoredProject(project)
    storageError.value = ''
  }).catch((error: unknown) => {
    storageError.value = `Local project could not be saved: ${error instanceof Error ? error.message : String(error)}.`
  })
}

function replaceInvalidProject() {
  storageBlocked.value = false
  saveLocalProject()
}

async function applyUpdate() {
  if (updating.value || recordingState.value !== 'idle') return
  updateError.value = ''
  updating.value = true
  try {
    if (!storageReady.value || storageBlocked.value) throw new Error('Project storage is not ready.')
    await nextTick()
    do {
      saveLocalProject()
      await saveQueue
      if (storageError.value) throw new Error('The project could not be saved.')
      await nextTick()
    } while (saveTimer !== undefined)
    if (updateActivated) {
      window.location.reload()
    } else {
      if (!updateServiceWorker) throw new Error('The update is not ready yet.')
      await updateServiceWorker()
    }
  } catch (error) {
    updateError.value = `Could not apply the update: ${error instanceof Error ? error.message : String(error)}`
    updating.value = false
  }
}

watch([banks, selectedBankId, bpm, controlUpdateInterval, infoText, infoScrollSpeed, recordingFormat, assets], () => {
  if (!storageReady.value || storageBlocked.value) return
  if (saveTimer !== undefined) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(saveLocalProject, 300)
}, { deep: true })

const fullScreen = ref(false)

function syncFullScreen() {
  fullScreen.value = document.fullscreenElement !== null
}

async function toggleFullScreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch (error) {
    projectError.value = `Full screen mode could not be changed: ${error instanceof Error ? error.message : String(error)}`
  }
}

let stopKeepingScreenAwake: (() => void) | undefined
onMounted(() => {
  void initializeStorage()
  void initializePresets()
  window.addEventListener('pagehide', saveLocalProject)
  document.addEventListener('fullscreenchange', syncFullScreen)
  syncFullScreen()
  stopKeepingScreenAwake = keepScreenAwake(document, navigator)
  registerUpdates()
})
const selectedBank = computed(() => banks.value.find((bank) => bank.id === selectedBankId.value)!)
const bankEvents = new BankEventBus()
const menuOpen = ref(false)
const tool = ref<ToolMode>(null)
const repeatDivision = ref<RepeatDivision>('1/16')
const editing = computed(() => tool.value === 'edit')
const wiring = computed(() => tool.value === 'wire')
const toolLabel = computed(() => tool.value ? ({ edit: 'EDIT MODE', wire: 'WIRE MODE', volume: 'VOLUME MODE', repeat: 'NOTE REPEAT' })[tool.value] : '')
const gridSettingsOpen = ref(false)
const projectSettingsOpen = ref(false)
const assetsOpen = ref(false)
const aboutOpen = ref(false)
const projectError = ref('')
const recordingError = ref('')
const recordingState = ref<'idle' | 'starting' | 'recording' | 'stopping'>('idle')
let sessionRecording: Awaited<ReturnType<typeof startSessionRecording>> | undefined
let appUnmounted = false

function downloadSession(audio: Blob, format: RecordingFormat) {
  const extension = RECORDING_FORMATS.find((item) => item.id === format)!.extension
  const url = URL.createObjectURL(audio)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = `groovepad-session.${extension}`
    link.click()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
}

async function toggleSessionRecording() {
  if (recordingState.value === 'recording') {
    recordingState.value = 'stopping'
    sessionRecording?.stop()
    return
  }
  if (recordingState.value !== 'idle') return
  recordingError.value = ''
  recordingState.value = 'starting'
  try {
    await Tone.start()
    if (appUnmounted) return
    const format = recordingFormat.value
    const session = await startSessionRecording(Tone.getContext(), Tone.getDestination(), format, (audio) => {
      sessionRecording = undefined
      recordingState.value = 'idle'
      try { downloadSession(audio, format) } catch (error) {
        recordingError.value = `Could not download session recording: ${error instanceof Error ? error.message : String(error)}`
      }
    }, (error) => {
      sessionRecording = undefined
      recordingState.value = 'idle'
      recordingError.value = error.message
    })
    if (appUnmounted) { session.dispose(); return }
    sessionRecording = session
    recordingState.value = 'recording'
  } catch (error) {
    recordingState.value = 'idle'
    recordingError.value = `Could not start session recording: ${error instanceof Error ? error.message : String(error)}`
  }
}

const { playing, triggeredByInput, metronomeEnabled, transportClock, beat, togglePlayback, startFromInput } = useTransport({
  banks,
  bpm,
  editing,
  projectError,
})
const controlTiming = createControlUpdateTiming({
  interval: controlUpdateInterval, bpm: () => bpm.value, playing: () => playing.value,
  transportPosition: () => transportClock.position(), now: () => performance.now(),
})
watch([bpm, playing], controlTiming.refresh, { flush: 'sync' })
provide(controlUpdateTimingKey, controlTiming)
const busy = ref(false)
const projectInput = ref<HTMLInputElement | null>(null)
const bankInput = ref<HTMLInputElement | null>(null)
const bankSettingsId = ref<string | null>(null)
const bankSettings = computed(() => banks.value.find((bank) => bank.id === bankSettingsId.value) ?? null)
const subGridClipboard = ref<SubGridClipboard | null>(null)
const bankCopyMessage = ref('')
const removeBankOpen = ref(false)
const importedBanks = ref<Bank[] | null>(null)
const addBankDialog = ref<'choices' | 'presets' | null>(null)
const bankPresetSearch = ref('')
const bankPresetCategory = ref<PresetCategory>('all')
const bankPresetSort = ref<PresetSort>('name')
const bankPresetDirection = ref<PresetSortDirection>('asc')
const factoryBankPresets = ref<GridPreset[]>([])
const factoryBanksLoading = ref(false)
const factoryBanksError = ref('')
let factoryBankRequest = 0
const presetInput = ref<HTMLInputElement | null>(null)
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
const factoryFiles = import.meta.glob('../presets/*.zip', { query: '?url', import: 'default' }) as Record<string, () => Promise<string>>
const factoryPresets = Object.entries(factoryFiles).map(([path, load]) => ({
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
  async loadFactorySubgrids() {
    const loaded = await Promise.all(factoryPresets.map(async (preset) => ({
      ...await loadFactoryGridPreset(preset.load), name: preset.name, categoryName: preset.name,
    })))
    return loaded.filter((preset) => preset.kind === 'subgrid')
  },
})

function openPresetSave(preset: GridPreset) {
  presetName.value = preset.name
  presetSaveError.value = ''
  presetDraft.value = preset
}

function saveBankPreset() {
  if (!bankSettings.value) return
  try {
    openPresetSave(createBankPreset(bankSettings.value))
  } catch (error) {
    bankCopyMessage.value = `Could not save preset: ${error instanceof Error ? error.message : String(error)}`
  }
}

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

async function addPresetFile(file: File) {
  const preset = { ...await importGridPreset(file), categoryName: file.name }
  await updatePresets((current) => [...current, preset])
}

async function loadPresetFile(event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  presetBusy.value = true
  presetError.value = ''
  try {
    await addPresetFile(file)
  } catch (error) {
    presetError.value = `Preset could not be imported: ${error instanceof Error ? error.message : String(error)}`
  } finally {
    presetBusy.value = false
  }
}

async function loadFactoryPreset(factory: (typeof factoryPresets)[number], destination: 'project' | 'library') {
  presetBusy.value = true
  presetError.value = ''
  try {
    const preset = { ...await loadFactoryGridPreset(factory.load), name: factory.name, categoryName: factory.name }
    if (destination === 'library') {
      await updatePresets((current) => saveNamedGridPreset(current, preset, preset.name))
      presetNotice.value = `Preset "${preset.name}" added to your library.`
    } else if (preset.kind === 'bank') {
      addImportedBank(preset.project.banks[0]!)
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

function prepareSubgridPreset(preset: GridPreset) {
  pendingFactoryPreset.value = preset
  tool.value = 'edit'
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
const workspaceRevision = ref(0)
let longPressTimer: number | undefined
let longPressPosition: { x: number; y: number } | undefined
let suppressBankClick = false

function addAsset(asset: SampleAsset) {
  if (!assets.value.some((entry) => entry.source === asset.source)) assets.value.push(asset)
}

provide(sampleAssetKey, {
  assets,
  add: addAsset,
  remove(source) {
    replaceSampleInBanks(banks.value, source)
    assets.value = assets.value.filter((asset) => asset.source !== source)
  },
  swap(source, replacement) {
    replaceSampleInBanks(banks.value, source, replacement)
    assets.value = assets.value.filter((asset) => asset.source !== source)
    addAsset(replacement)
  },
})

function nextBankId() {
  const reserved = new Set(banks.value.map((bank) => bank.id))
  for (const bank of banks.value) for (const item of bank.layout.items) if (item.type === 'sequenced-loop') {
    for (const notes of Object.values(item.settings.clips)) for (const note of notes) if (note.bankId) reserved.add(note.bankId)
    for (const events of Object.values(item.settings.automation)) for (const event of events) if (event.bankId) reserved.add(event.bankId)
  }
  let number = 1
  while (reserved.has(`bank-${number}`)) number++
  return `bank-${number}`
}

function editBank(bank?: Bank) {
  if (!bank) {
    bank = { id: nextBankId(), title: `Bank ${banks.value.length + 1}`, icon: '▦', color: '#b8d986', layout: createLayout() }
    banks.value.push(bank)
    selectedBankId.value = bank.id
  }
  bankSettingsId.value = bank.id
  bankCopyMessage.value = ''
}

async function openBankPresetPicker() {
  const request = ++factoryBankRequest
  addBankDialog.value = 'presets'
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

function copyBank() {
  if (!bankSettings.value) return
  try {
    subGridClipboard.value = copyBankAsSubGrid(bankSettings.value)
    const warnings = [
      subGridClipboard.value.adjustedAudioRoutes ? 'Main audio routes were changed to the enclosing grid.' : '',
      subGridClipboard.value.externalReferences ? 'External bank references still point to their original banks.' : '',
    ].filter(Boolean).join(' ')
    bankCopyMessage.value = `Copied. Choose Paste SubGrid from Add control. ${warnings}`
  } catch (error) {
    bankCopyMessage.value = `Could not copy bank as SubGrid: ${error instanceof Error ? error.message : String(error)}`
  }
}

function updateBankText(event: Event, field: 'title' | 'icon', finish = false) {
  const input = event.target
  const bank = bankSettings.value
  if (!(input instanceof HTMLInputElement) || !bank) return
  if (input.value.trim()) bank[field] = finish ? input.value.trim() : input.value
  if (finish) input.value = bank[field]
}

function closeBankSettings() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  bankSettingsId.value = null
}

function removeCurrentBank() {
  if (banks.value.length <= 1) return
  const index = banks.value.findIndex((bank) => bank.id === selectedBankId.value)
  if (index < 0) return
  banks.value.splice(index, 1)
  selectedBankId.value = banks.value[Math.min(index, banks.value.length - 1)]!.id
  removeBankOpen.value = false
}

function beginBankPress(event: PointerEvent, bank: Bank) {
  if (event.button !== 0) return
  cancelBankPress()
  suppressBankClick = false
  longPressPosition = { x: event.clientX, y: event.clientY }
  longPressTimer = window.setTimeout(() => {
    longPressTimer = undefined
    suppressBankClick = true
    editBank(bank)
  }, 600)
}

function moveBankPress(event: PointerEvent) {
  if (longPressPosition && Math.hypot(event.clientX - longPressPosition.x, event.clientY - longPressPosition.y) > 10) cancelBankPress()
}

function cancelBankPress() {
  if (longPressTimer !== undefined) window.clearTimeout(longPressTimer)
  longPressTimer = undefined
  longPressPosition = undefined
}

function selectBank(id: string) {
  if (suppressBankClick) {
    suppressBankClick = false
    return
  }
  selectedBankId.value = id
}

async function saveProject() {
  busy.value = true
  projectError.value = ''
  try {
    const blob = await saveProjectToFile(JSON.parse(JSON.stringify({
      version: 1, bpm: bpm.value, controlUpdateInterval: controlUpdateInterval.value, infoText: infoText.value, infoScrollSpeed: infoScrollSpeed.value, recordingFormat: recordingFormat.value,
      banks: banks.value, selectedBankId: selectedBankId.value, assets: assets.value,
    })))
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'groovepad-project.zip'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 60000)
  } catch (error) {
    projectError.value = `Project could not be saved: ${error instanceof Error ? error.message : String(error)}`
  } finally {
    busy.value = false
  }
}

async function loadProject(event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  busy.value = true
  projectError.value = ''
  try {
    const project = await loadProjectFromFile(file)
    if (!window.confirm('Replace the current project with the loaded project?')) return
    gridSettingsOpen.value = false
    bankSettingsId.value = null
    banks.value = project.banks
    subGridClipboard.value = null
    pendingFactoryPreset.value = null
    selectedBankId.value = project.selectedBankId
    bpm.value = project.bpm
    controlUpdateInterval.value = project.controlUpdateInterval ?? DEFAULT_CONTROL_UPDATE_INTERVAL
    infoText.value = project.infoText ?? ''
    infoScrollSpeed.value = project.infoScrollSpeed ?? DEFAULT_INFO_SCROLL_SPEED
    recordingFormat.value = project.recordingFormat ?? defaultRecordingFormat
    assets.value = project.assets ?? []
    for (const asset of samplesInBanks(project.banks)) addAsset(asset)
    workspaceRevision.value++
    storageBlocked.value = false
    saveLocalProject()
  } catch (error) {
    projectError.value = `Project could not be loaded: ${error instanceof Error ? error.message : String(error)}`
  } finally {
    busy.value = false
  }
}

async function loadBank(event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  projectError.value = ''
  busy.value = true
  try {
    const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer())
    if (file.name.toLowerCase().endsWith('.zip') || file.name.toLowerCase().endsWith('.gpz') ||
      (signature[0] === 0x50 && signature[1] === 0x4b)) {
      const project = await loadProjectFromFile(file)
      importedBanks.value = project.banks
      return
    }
    if (file.size > 20 * 1024 * 1024) throw new Error('Bank file is too large.')
    const bank: unknown = JSON.parse(await file.text())
    const candidate: unknown = { version: 1, bpm: 120, banks: [bank], selectedBankId:
      typeof bank === 'object' && bank !== null && 'id' in bank ? bank.id : null }
    migrateSavedProject(candidate)
    if (!isSavedProject(candidate)) throw new Error('Invalid bank configuration.')
    addImportedBank(candidate.banks[0]!)
  } catch (error) {
    projectError.value = `Bank could not be loaded: ${error instanceof Error ? error.message : String(error)}`
  } finally {
    busy.value = false
  }
}

function addImportedBank(bank: Bank) {
  const scopes = gridScopes([bank])
  const ids = new Set(scopes.map((scope) => scope.id))
  const hasExternalTargets = scopes.some((scope) => scope.layout.items.some((item) => item.type === 'sequenced-loop' &&
    [...Object.values(item.settings.clips).flat(), ...Object.values(item.settings.automation).flat(),
      ...Object.values(item.settings.mutedRows ?? {}).flat()].some((entry) => entry.bankId && !ids.has(entry.bankId))))
  if (hasExternalTargets) {
    importedBanks.value = null
    projectError.value = 'This bank contains loops targeting other banks. Load the complete project to preserve those targets.'
    return
  }
  const id = nextBankId()
  const disarm = gridScopes(banks.value).some((scope) => scope.layout.items.some((item) =>
    item.type === 'sequenced-loop' && item.settings.armed))
  const imported = { ...bank, id, layout: cloneLayout(bank.layout, bank.id, id, bank.id, id, disarm) }
  banks.value.push(imported)
  for (const asset of samplesInBanks([imported])) addAsset(asset)
  selectedBankId.value = imported.id
  importedBanks.value = null
}

async function newProject() {
  if (!window.confirm('Start a new project? The current project will be replaced.')) return
  busy.value = true
  projectError.value = ''
  try {
    const project = await loadDefaultProject()
    gridSettingsOpen.value = false
    bankSettingsId.value = null
    banks.value = project.banks
    subGridClipboard.value = null
    pendingFactoryPreset.value = null
    selectedBankId.value = project.selectedBankId
    bpm.value = project.bpm
    controlUpdateInterval.value = project.controlUpdateInterval ?? DEFAULT_CONTROL_UPDATE_INTERVAL
    infoText.value = project.infoText ?? ''
    infoScrollSpeed.value = project.infoScrollSpeed ?? DEFAULT_INFO_SCROLL_SPEED
    recordingFormat.value = project.recordingFormat ?? defaultRecordingFormat
    assets.value = project.assets ?? []
    for (const asset of samplesInBanks(project.banks)) addAsset(asset)
    workspaceRevision.value++
    storageBlocked.value = false
    saveLocalProject()
  } catch (error) {
    projectError.value = `Default project could not be loaded: ${error instanceof Error ? error.message : String(error)}`
  } finally {
    busy.value = false
  }
}

onUnmounted(() => {
  appUnmounted = true
  sessionRecording?.dispose()
  stopKeepingScreenAwake?.()
  window.removeEventListener('pagehide', saveLocalProject)
  document.removeEventListener('fullscreenchange', syncFullScreen)
  saveLocalProject()
  cancelBankPress()
})
</script>

<template>
  <p v-if="!storageReady" role="status">Loading project...</p>
  <div v-else-if="!selectedBank" class="storage-error" role="alert">
    {{ storageError }}
    <p v-if="projectError">{{ projectError }}</p>
    <button type="button" @click="initializeStorage">Retry</button>
    <button type="button" :disabled="busy" @click="newProject">Replace saved project</button>
  </div>
  <main v-else class="app">
    <header class="header">
      <div class="header-controls">
      <section class="transport" aria-label="Transport">
        <button class="transport-button record" type="button"
          :disabled="updating || recordingState === 'starting' || recordingState === 'stopping'"
          :class="{ 'is-recording': recordingState === 'recording' }"
          :aria-label="recordingState === 'recording' ? 'Stop session recording' : 'Record session'"
          :aria-pressed="recordingState === 'recording'"
          :title="recordingState === 'recording' ? 'Stop and download session recording' : 'Record session'"
          @click="toggleSessionRecording">
          <span class="record-icon" aria-hidden="true"></span>
        </button>
        <button
          class="transport-button"
          type="button"
          :aria-label="playing ? 'Pause' : 'Play'"
          :aria-pressed="playing"
          @click="togglePlayback"
        >
          <svg v-if="playing" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 5h3v14H8zM14 5h3v14h-3z" />
          </svg>
          <svg v-else viewBox="0 0 24 24" aria-hidden="true">
            <path d="M7 4v16l13-8z" />
          </svg>
        </button>

        <div class="display" aria-label="Tempo, project info and current bank">
          <div class="display-top">
            <button class="display-tempo" type="button" aria-label="Change tempo" @click="projectSettingsOpen = true"><strong>{{ bpm }}</strong><span>BPM</span></button>
            <div v-if="infoText" class="display-info" :title="infoText" tabindex="0">
              <div ref="infoScroll" class="display-info-scroll" :style="{ animationDuration: `${infoScrollDuration}s` }">{{ infoText }}</div>
            </div>
          </div>
          <div class="display-bank" :class="{ 'mode-indicator': tool }" :title="toolLabel || selectedBank.title">{{ toolLabel || selectedBank.title }}</div>
        </div>

        <div class="beat-controls">
          <button class="metronome-toggle" type="button" aria-label="Metronome"
            :aria-pressed="metronomeEnabled" title="Toggle metronome" @click="metronomeEnabled = !metronomeEnabled">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 3h6l5 18H4L9 3zM12 12l5-7M8 17h8" />
              <circle cx="12" cy="12" r="1" />
            </svg>
          </button>
          <div class="beats" aria-label="Beat indicator">
            <span
              v-for="index in 4"
              :key="index"
              :class="{ active: playing && beat === index - 1 }"
            ></span>
          </div>
        </div>
      </section>
        <ToolBar :mode="tool" :division="repeatDivision" @select="tool = $event" @division="repeatDivision = $event" />
      </div>
      <div class="menu-container" @keydown.esc="menuOpen = false">
        <button
          class="icon-button"
          type="button"
          aria-label="Menu"
          aria-controls="main-menu"
          :aria-expanded="menuOpen"
          @click="menuOpen = !menuOpen"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        <template v-if="menuOpen">
          <div class="menu-dismiss" @click="menuOpen = false"></div>
          <nav id="main-menu" class="menu" aria-label="Main menu">
            <div class="brand">GroovePad<span>.io</span> <span class="brand-version">v{{ version }}</span></div>
            <p>Project</p>
            <button type="button" @click="newProject(); menuOpen = false">New project</button>
            <button type="button" :disabled="busy" @click="projectInput?.click(); menuOpen = false">Load project</button>
            <button type="button" :disabled="busy" @click="saveProject(); menuOpen = false">Save project</button>
            <button type="button" @click="assetsOpen = true; menuOpen = false">Manage assets</button>
            <button type="button" @click="projectSettingsOpen = true; menuOpen = false">Project settings</button>
            <p>View</p>
            <button type="button" :aria-pressed="fullScreen" @click="toggleFullScreen(); menuOpen = false">
              {{ fullScreen ? 'Exit full screen' : 'Enter full screen' }}
            </button>
            <p>Bank</p>
            <button type="button" :disabled="busy" @click="addBankDialog = 'choices'; menuOpen = false">Add Bank</button>
            <button type="button" :disabled="banks.length <= 1" @click="removeBankOpen = true; menuOpen = false">Remove current bank</button>
            <button type="button" @click="editBank(selectedBank); menuOpen = false">Bank settings</button>
            <button type="button" @click="gridSettingsOpen = true; menuOpen = false">Grid settings</button>
            <button type="button" @click="presetsOpen = true; menuOpen = false">Preset library</button>
            <p>Help</p>
            <a href="https://github.com/EJTH/GroovePad/blob/main/docs/README.md" target="_blank" rel="noopener noreferrer" @click="menuOpen = false">User Manual</a>
            <button type="button" @click="aboutOpen = true; menuOpen = false">About</button>
          </nav>
        </template>
      </div>
    </header>
    <div v-if="updateAvailable" class="update-banner" role="status">
      <span>{{ recordingState === 'idle' ? 'An update is ready. Updating reloads the app and stops playback.' : 'An update is ready. Stop recording before updating.' }}</span>
      <button type="button" :disabled="updating || recordingState !== 'idle'" @click="applyUpdate">
        {{ updating ? 'Updating…' : 'Update' }}
      </button>
      <span v-if="updateError" role="alert">{{ updateError }}</span>
    </div>
    <div id="repeat-banner"></div>
    <input ref="projectInput" type="file" accept=".zip,.gpz,application/zip" hidden @change="loadProject">
    <input ref="bankInput" type="file" accept=".json,.zip,.gpz,application/json,application/zip" hidden @change="loadBank">
    <input ref="presetInput" type="file" accept=".zip,application/zip" hidden @change="loadPresetFile">
    <div v-if="storageError" class="storage-error" role="alert">
      {{ storageError }}
      <button v-if="storageBlocked" type="button" @click="replaceInvalidProject">Replace saved project</button>
    </div>
    <div v-if="recordingError" class="storage-error" role="alert">
      {{ recordingError }}
      <button type="button" @click="recordingError = ''">Dismiss</button>
    </div>
    <div v-if="projectError" class="storage-error" role="alert">
      {{ projectError }}
      <button type="button" @click="projectError = ''">Dismiss</button>
    </div>
    <div v-if="presetNotice" class="storage-error" role="status">
      {{ presetNotice }}
      <button type="button" @click="presetNotice = ''">Dismiss</button>
    </div>

    <section class="banks" aria-label="Banks">
      <button
        v-for="bank in banks"
        :key="bank.id"
        type="button"
        class="bank"
        :class="{ selected: selectedBankId === bank.id }"
        :style="{ '--bank-color': bank.color }"
        :aria-label="bank.title"
        :aria-pressed="selectedBankId === bank.id"
        @pointerdown="beginBankPress($event, bank)"
        @pointermove="moveBankPress"
        @pointerup="cancelBankPress"
        @pointercancel="cancelBankPress"
        @pointerleave="cancelBankPress"
        @contextmenu.prevent="cancelBankPress(); suppressBankClick = true; editBank(bank)"
        @click="selectBank(bank.id)"
      >
        <span class="bank-icon" aria-hidden="true">{{ bank.icon }}</span>
        <span class="bank-label">{{ bank.title }}</span>
      </button>
    </section>

    <section class="workspace" :aria-label="`${selectedBank.title} workspace`">
      <GrooveGrid
        v-for="bank in banks"
        v-show="bank.id === selectedBankId"
        :key="`${workspaceRevision}:${bank.id}`"
        :bank-id="bank.id"
        :banks="banks"
        :bank-events="bankEvents"
        :layout="bank.layout"
        :editing="editing && bank.id === selectedBankId"
        :wiring="wiring && bank.id === selectedBankId"
        :volume-mode="tool === 'volume' && bank.id === selectedBankId"
        :repeat-division="tool === 'repeat' && bank.id === selectedBankId ? repeatDivision : undefined"
        :settings-open="gridSettingsOpen && bank.id === selectedBankId"
        :bpm="bpm"
        :playing="playing"
        :transport-clock="transportClock"
        :start-on-input="startFromInput"
        :transport-start-immediate="true"
        :triggered-by-input="triggeredByInput"
        :sub-grid-clipboard="subGridClipboard"
        @close-settings="gridSettingsOpen = false"
      />
    </section>
    <SampleAssetsDialog v-if="assetsOpen" @close="assetsOpen = false" />
    <AboutDialog v-if="aboutOpen" :version="version" @close="aboutOpen = false" />
    <SettingsDialog v-if="addBankDialog" :title="addBankDialog === 'choices' ? 'Add Bank' : 'Add bank from preset'" @close="addBankDialog = null">
      <template v-if="addBankDialog === 'choices'">
        <p class="control-picker-hint">Choose how to add a bank.</p>
        <div class="control-picker bank-source-choices">
          <button type="button" class="control-picker-button" @click="addBankDialog = null; editBank()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h11v11H3zM3 9.5h11M8.5 4v11M18 13v8M14 17h8" /></svg>
            <span><strong>Blank</strong><small>Start with an empty bank</small></span>
          </button>
          <button type="button" class="control-picker-button" @click="openBankPresetPicker">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h12l4 4v14H4zM8 3v6h8V3M8 16h8M12 12v8" /></svg>
            <span><strong>From preset</strong><small>Choose a personal or factory bank</small></span>
          </button>
          <button type="button" class="control-picker-button" :disabled="busy" @click="bankInput?.click(); addBankDialog = null">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h6l2 2h8v11H4zM12 16V10M9 13l3-3 3 3" /></svg>
            <span><strong>From file</strong><small>Import a bank or project archive</small></span>
          </button>
        </div>
      </template>
      <template v-else>
        <PresetFilters v-model:search="bankPresetSearch" v-model:category="bankPresetCategory"
          v-model:sort="bankPresetSort" v-model:direction="bankPresetDirection" />
        <p v-if="!presetsReady" role="alert">{{ presetError || 'Personal presets are still loading.' }}</p>
        <p v-if="factoryBanksLoading" role="status">Loading factory presets…</p>
        <p v-if="factoryBanksError" role="alert">{{ factoryBanksError }}</p>
        <div class="settings-actions">
          <button type="button" @click="addBankDialog = 'choices'">Back</button>
          <button v-if="factoryBanksError" type="button" :disabled="factoryBanksLoading" @click="openBankPresetPicker">Retry factory presets</button>
        </div>
        <p v-if="!factoryBanksLoading && !visibleBankPresets.length">No matching bank presets.</p>
        <div class="preset-list">
          <div v-for="entry in visibleBankPresets" :key="`${entry.source}:${entry.preset.id}`" class="preset-row">
            <div class="preset-info"><strong>{{ entry.name }}</strong><small>{{ entry.source === 'factory' ? 'Factory' : 'User' }}</small></div>
            <button type="button" class="preset-icon-button" :aria-label="`Add ${entry.name} bank`" title="Add bank"
              @click="addImportedBank(entry.preset.project.banks[0]!); addBankDialog = null">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16" /></svg>
            </button>
          </div>
        </div>
      </template>
    </SettingsDialog>
    <SettingsDialog v-if="bankSettings" title="Bank settings" @close="closeBankSettings">
      <form class="settings-form bank-form" @submit.prevent="closeBankSettings">
        <label>Title <input :value="bankSettings.title" required maxlength="80" @input="updateBankText($event, 'title')" @blur="updateBankText($event, 'title', true)"></label>
        <label>Icon <input :value="bankSettings.icon" required maxlength="16" @input="updateBankText($event, 'icon')" @blur="updateBankText($event, 'icon', true)"></label>
        <label>Color <input v-model="bankSettings.color" type="color"></label>
        <NumericSetting v-model="bankSettings.layout.columns" label="Columns" :min="Math.max(1, ...bankSettings.layout.items.map((item) => item.x + item.width))" :max="MAX_GRID_COLUMNS" integer />
        <NumericSetting v-model="bankSettings.layout.rows" label="Rows" :min="Math.max(1, ...bankSettings.layout.items.map((item) => item.y + item.height))" :max="MAX_GRID_ROWS" integer />
        <div class="settings-actions"><button type="button" @click="copyBank">Copy as SubGrid</button>
          <button type="button" :disabled="!presetsReady" @click="saveBankPreset">Save bank preset</button></div>
        <p v-if="bankCopyMessage" role="status">{{ bankCopyMessage }}</p>
      </form>
    </SettingsDialog>
    <SettingsDialog v-if="presetsOpen" title="Preset library" @close="presetsOpen = false">
      <template #header-actions>
        <button type="button" class="preset-icon-button" :disabled="!presetsReady || presetBusy"
          aria-label="Import preset ZIP" title="Import preset ZIP" @click="presetInput?.click()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4M4 17v3h16v-3" /></svg>
        </button>
      </template>
      <p>Personal presets are stored in this browser and are available across projects.</p>
      <p v-if="presetError" role="alert">{{ presetError }}</p>
      <PresetFilters v-model:search="presetSearch" v-model:category="presetCategory"
        v-model:sort="presetSort" v-model:direction="presetDirection" />
      <p v-if="!visiblePresets.length">No matching presets.</p>
      <div class="preset-list">
        <div v-for="entry in visiblePresets" :key="`${entry.source}:${entry.source === 'user' ? entry.preset.id : entry.name}`" class="preset-row">
          <div class="preset-info"><strong>{{ entry.name }}</strong>
            <small v-if="entry.source === 'user'">User · {{ entry.preset.kind === 'bank' ? 'Bank' : 'SubGrid' }}</small>
            <small v-else>Factory</small>
          </div>
          <div class="preset-actions">
            <template v-if="entry.source === 'user'">
              <button type="button" class="preset-icon-button" :disabled="presetBusy" :aria-label="`Delete ${entry.name}`"
                title="Delete preset" @click="deletePreset(entry.preset)">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M9 6V3h6v3M7 6l1 14h8l1-14M10 10v7M14 10v7" /></svg>
              </button>
              <button type="button" class="preset-icon-button" :disabled="presetBusy" :aria-label="`Export ${entry.name} as ZIP`"
                title="Export ZIP" @click="downloadPreset(entry.preset)">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 11l4 4 4-4M4 17v3h16v-3" /></svg>
              </button>
              <button type="button" class="preset-icon-button" :aria-label="`Add ${entry.name} to project`"
                :title="entry.preset.kind === 'bank' ? 'Add bank' : 'Add SubGrid'"
                @click="entry.preset.kind === 'bank' ? (addImportedBank(entry.preset.project.banks[0]!), presetsOpen = false) : prepareSubgridPreset(entry.preset)">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16" /></svg>
              </button>
            </template>
            <template v-else>
              <button type="button" class="preset-icon-button" :disabled="!presetsReady || presetBusy"
                :aria-label="`Duplicate ${entry.name} to library`" title="Duplicate to library" @click="loadFactoryPreset(entry.preset, 'library')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 8h12v12H8zM4 16V4h12M14 11v6M11 14h6" /></svg>
              </button>
              <button type="button" class="preset-icon-button" :disabled="presetBusy"
                :aria-label="`Add ${entry.name} to project`" title="Add to project" @click="loadFactoryPreset(entry.preset, 'project')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16" /></svg>
              </button>
            </template>
          </div>
        </div>
      </div>
    </SettingsDialog>
    <SettingsDialog v-if="presetDraft" title="Save preset" @close="!presetSaving && (presetDraft = null)">
      <form class="settings-form" @submit.prevent="savePreset">
        <label>Preset name <input v-model="presetName" required maxlength="80" autofocus></label>
        <p>Saving replaces any personal preset with the same name, ignoring case.</p>
        <p v-if="presetSaveError" role="alert">{{ presetSaveError }}</p>
        <div class="settings-actions">
          <button type="submit" :disabled="presetSaving">Save</button>
          <button type="button" :disabled="presetSaving" @click="presetDraft = null">Cancel</button>
        </div>
      </form>
    </SettingsDialog>
    <SettingsDialog v-if="removeBankOpen" title="Remove bank" @close="removeBankOpen = false">
      <p>Remove {{ selectedBank.title }} and its controls?</p>
      <div class="settings-actions">
        <button type="button" @click="removeCurrentBank">Remove bank</button>
        <button type="button" @click="removeBankOpen = false">Cancel</button>
      </div>
    </SettingsDialog>
    <SettingsDialog v-if="importedBanks" title="Choose a bank to import" @close="importedBanks = null">
      <div class="import-bank-list">
        <button v-for="bank in importedBanks" :key="bank.id" type="button" @click="addImportedBank(bank)">
          <span :style="{ color: bank.color }">{{ bank.icon }}</span> {{ bank.title }}
          ({{ bank.layout.columns }} × {{ bank.layout.rows }})
        </button>
      </div>
    </SettingsDialog>
    <TempoDialog v-if="projectSettingsOpen" v-model:bpm="bpm" v-model:control-update-interval="controlUpdateInterval" v-model:info-text="infoText" v-model:info-scroll-speed="infoScrollSpeed"
      v-model:recording-format="recordingFormat" :supported-formats="supportedFormats" @close="projectSettingsOpen = false" />
  </main>
</template>
