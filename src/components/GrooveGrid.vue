<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, reactive, ref, shallowReactive, watch } from 'vue'
import { createControl, nextLoopQuantize, MAX_GRID_COLUMNS, MAX_GRID_ROWS, type Connection, type GridItem, type GridLayout, type GridItemType, type HeldNote, type ParameterOutput, type RepeatDivision, type SubGridSettings } from '../grid'
import { inputs, outputs } from '../parameters'
import type { BoundaryNumeric, NumericSignal } from '../modulation'
import * as Tone from 'tone'
import MPCPad from './widgets/MPCPad.vue'
import Knob from './UI/Knob.vue'
import LFO from './widgets/LFO.vue'
import ModWheel from './widgets/ModWheel.vue'
import PianoRoll from './widgets/PianoRoll.vue'
import Arpeggiator from './widgets/Arpeggiator.vue'
import InstrumentPad from './widgets/tone/InstrumentPad.vue'
import ToneOscillator from './widgets/tone/ToneOscillator.vue'
import ToneNoise from './widgets/tone/ToneNoise.vue'
import ToneElement from './widgets/tone/ToneElement.vue'
import ADSREnvelopeEditor from './UI/ADSREnvelopeEditor.vue'
import ChannelMixer from './widgets/tone/ChannelMixer.vue'
import type { BoundaryAudio } from '../audio/bankAudio'
import { audioBoundaryKey, audioOutput, AudioRouteError, validateAudioRoutes } from '../audio/audioRoutes'
import { oscillatorPitch } from '../audio/toneOscillator'
import NumericSetting from './UI/NumericSetting.vue'
import SettingsDialog from './UI/SettingsDialog.vue'
import ToastMessage from './UI/ToastMessage.vue'
import OutputSelector from './widgets/OutputSelector.vue'
import ConnectionMapping from './ConnectionMapping.vue'
import GridControlSettingsDialog from './GridControlSettingsDialog.vue'
import SequencedLoopSettingsPanel from './widgets/SequencedLoopSettingsPanel.vue'
import SequencedLoop from './widgets/SequencedLoop.vue'
import SubGrid from './widgets/SubGrid.vue'
import VolumeControl from './widgets/VolumeControl.vue'
import { controlTypes } from './gridControlTypes'
import { useGridInteraction } from './useGridInteraction'
import { BankEventBus, TransportClock } from '../sequencedLoop'
import type { Bank } from '../project'
import { useGridPlayback } from './useGridPlayback'
import { useGridAudioGraph } from './useGridAudioGraph'
import { useGridWiring } from './useGridWiring'
import { useGridNoteRouting, type BoundaryNote, type BoundaryNoteEvent } from './useGridNoteRouting'
import { useGridMidi } from './useGridMidi'
import MidiControl from './widgets/MidiControl.vue'
import { useGridSelectorRouting } from './useGridSelectorRouting'
import { useGridNumericBoundary } from './useGridNumericBoundary'
import { useSubgridPresetPicker } from './useSubgridPresetPicker'
import { uncachedDrumIds } from './drumCacheEligibility'
import { cloneClip } from '../loopRows'
import { pasteSubGridLayout, type SubGridClipboard } from '../subGridClipboard'
import SubGridConfigDialog from './SubGridConfigDialog.vue'
import type { ADSREnvelope } from '../instruments/types'
import { gridPresetKey } from '../gridPresets'
import { sampleAssetKey } from '../sampleAssets'
import PresetFilters from './PresetFilters.vue'

const props = defineProps<{
  layout: GridLayout
  active: boolean
  rootLayout?: GridLayout
  editing: boolean
  duplicating?: boolean
  wiring: boolean
  volumeMode?: boolean
  repeatDivision?: RepeatDivision
  settingsOpen: boolean
  bpm: number
  playing?: boolean
  transportClock?: TransportClock
  bankId?: string
  banks?: Bank[]
  bankEvents?: BankEventBus
  startOnInput?: (bankId: string) => Promise<boolean>
  transportStartImmediate?: boolean
  triggeredByInput?: boolean
  parentAudioInput?: Tone.ToneAudioNode
  parentAudioOutput?: Tone.InputNode
  parentAudioPorts?: BoundaryAudio[]
  subGridClipboard?: SubGridClipboard | null
  surfaceTarget?: HTMLElement
  ownerSettings?: SubGridSettings
  configurationMode?: boolean
  protectedPorts?: string[]
  connectedPorts?: string[]
  boundaryNotes?: BoundaryNote[]
  boundaryNoteEvents?: BoundaryNoteEvent[]
  boundaryNumeric?: BoundaryNumeric[]
}>()
const emit = defineEmits<{ closeSettings: []; output: [itemId: string, output: ParameterOutput]; audioError: [message: string];
  boundaryOutput: [portId: string, output: ParameterOutput]; boundaryNumeric: [portId: string, signal: NumericSignal | undefined] }>()

let selectorConnections = () => props.layout.connections
const noteRouting = useGridNoteRouting({
  layout: () => props.layout,
  ownerSettings: () => props.ownerSettings,
  boundaryNotes: () => props.boundaryNotes,
  boundaryNoteEvents: () => props.boundaryNoteEvents,
  modulationConnections: () => selectorConnections(),
  emitBoundaryOutput: (portId, output) => emit('boundaryOutput', portId, output),
  emitOutput: (itemId, output) => emit('output', itemId, output),
  handleOutput: (item, output) => handleOutput(item, output),
  midiNote: (targetId, sourceId, output) => midi.note(targetId, sourceId, output),
  recordedNotes: (id) => recordedNotes(id),
  setInstrumentNotes: (id, time) => instrumentPadDisplays.get(id)?.setPlaybackNotes(
    noteRouting.receivedNotes(id), recordedNotes(id), time),
})
const {
  activeNotes, boundaryActiveNotes, noteAudioTimes, boundaryNoteEvents, selectorNotes,
  routeNote, padActive, receivedNotes, receivedToneNotes, boundaryNotesForSubGrid,
} = noteRouting
const grid = ref<HTMLElement | null>(null)
const message = ref('')
const presetStore = inject(gridPresetKey, null)
const sampleStore = inject(sampleAssetKey, null)
const audioError = ref('')
const processorError = ref('')
const nestedAudioErrors = reactive(new Map<string, string>())
const displayedAudioError = computed(() => [audioError.value, processorError.value, ...nestedAudioErrors.values()].filter(Boolean).join(' '))
watch(displayedAudioError, (error) => emit('audioError', error))
watch(() => props.layout.items.map((item) => item.id), (ids) => {
  for (const id of nestedAudioErrors.keys()) if (!ids.includes(id)) nestedAudioErrors.delete(id)
  for (const map of [padDisplays, instrumentPadDisplays, toneNoteDisplays, padDisplayRefs, instrumentPadDisplayRefs, toneNoteDisplayRefs,
    controlOutputListenerSets, instrumentPadListenerSets]) {
    for (const id of map.keys()) if (!ids.includes(id)) map.delete(id)
  }
})
function setNestedAudioError(id: string, error: string) {
  if (error) nestedAudioErrors.set(id, error)
  else nestedAudioErrors.delete(id)
}
function changeEnvelope(item: Extract<GridItem, { type: 'tone-element' }>, parameter: keyof ADSREnvelope, output: ParameterOutput) {
  const original = props.layout.items.find((entry) => entry.id === item.id)
  if (original?.type !== 'tone-element' || original.settings.elementType !== 'envelope') return
  const input = inputs(original).find((entry) => entry.id === parameter)
  if (input?.min === undefined || input.max === undefined) return
  const previous = original.settings[parameter]
  const next = Math.max(input.min, Math.min(input.max, previous + (output.delta ?? output.value - item.settings[parameter])))
  if (next === previous && output.value === item.settings[parameter]) return
  original.settings[parameter] = next
  recordSettingChange(item.id, { id: `setting:tone-element:${parameter}`, value: next, continuous: true })
}
const selectedId = ref<string | null>(null)
const openSubgridId = ref<string | null>(null)
const subgridSettingsOpen = ref(false)
const subgridConfig = ref(false)
const configuringId = ref<string | null>(null)
const configuringItem = computed(() => props.layout.items.find((item) => item.id === configuringId.value))
const surfaceTargets = shallowReactive(new Map<string, HTMLElement>())
function setSurfaceTarget(id: string, element: unknown) {
  if (element instanceof HTMLElement) surfaceTargets.set(id, element)
  else surfaceTargets.delete(id)
}
function boundsForSurface(settings?: SubGridSettings) {
  const items = settings?.layout.items.filter((item) => settings.surfaceItemIds.includes(item.id)) ?? []
  if (!items.length) return undefined
  const x = Math.min(...items.map((item) => item.x))
  const y = Math.min(...items.map((item) => item.y))
  return { x, y, columns: Math.max(...items.map((item) => item.x + item.width)) - x,
    rows: Math.max(...items.map((item) => item.y + item.height)) - y }
}
const surfaceBounds = computed(() => boundsForSurface(props.ownerSettings))
function subgridSurfaceStyle(item: Extract<GridItem, { type: 'sub-grid' }>) {
  const bounds = boundsForSurface(item.settings)
  if (!bounds) return { display: 'none' }
  return { gridTemplateColumns: `repeat(${bounds.columns}, minmax(0, 1fr))`,
    gridTemplateRows: `repeat(${bounds.rows}, minmax(0, 1fr))` }
}
function surfaceStyle(item: GridItem) {
  const bounds = surfaceBounds.value
  if (!bounds) return itemStyle(item)
  return { gridColumn: `${item.x - bounds.x + 1} / span ${item.width}`, gridRow: `${item.y - bounds.y + 1} / span ${item.height}` }
}
const openSubgrid = computed(() => props.layout.items.find((item) => item.id === openSubgridId.value && item.type === 'sub-grid'))
watch(openSubgrid, (item) => { if (!item) openSubgridId.value = null })
const widgetEditor = ref<{ id: string; index: number } | null>(null)
const widgetEditorLoop = computed(() => {
  const item = props.layout.items.find((entry) => entry.id === widgetEditor.value?.id)
  return item?.type === 'sequenced-loop' ? item : undefined
})
const selectedControl = computed(() => props.layout.items.find((item) => item.id === selectedId.value) ?? null)
const newControl = ref(false)
const addPosition = ref<{ x: number; y: number } | null>(null)
const signals = reactive(new Map<string, number>())
const wheelPositions = reactive(new Map<string, number>())
const numericBoundary = useGridNumericBoundary({
  layout: () => props.layout,
  ownerSettings: () => props.ownerSettings,
  boundaryNumeric: () => props.boundaryNumeric,
  modulationLayout: () => modulationLayout.value,
  selectorPortWires: () => selectorPortWires.value,
  effectiveSignals: () => effectiveSignals.value,
  displayItems: () => displayItems.value,
  signals,
  emit: (portId, signal) => emit('boundaryNumeric', portId, signal),
})
const {
  boundaryOutputSignals, resolvedBoundaryNumeric, modulationBoundaryInputs, setBoundaryOutput, boundaryNumericForSubGrid,
} = numericBoundary
const selectorRouting = useGridSelectorRouting({
  layout: () => props.layout,
  ownerSettings: () => props.ownerSettings,
  connectedPorts: () => props.connectedPorts,
  resolvedBoundaryNumeric,
  effectiveSignals: () => effectiveSignals.value,
  displayItems: () => displayItems.value,
  boundaryOutputs: boundaryOutputSignals,
  boundaryNotes: () => boundaryActiveNotes,
  receivedNotes,
  selectorNotes,
  routeNote,
})
const {
  selectorPortWires, modulationLayout, selectorFlash,
  selectorDestination, selectorValue, advanceSelector,
} = selectorRouting
selectorConnections = () => modulationLayout.value.connections
const envelopeOutputs = computed(() => props.layout.items.filter((item) =>
  item.type === 'tone-element' && item.settings.elementType === 'envelope' &&
  (props.layout.connections.some((wire) => wire.sourceId === item.id && wire.sourceParameter === 'value') ||
    props.ownerSettings?.exposedPorts.some((port) => port.itemId === item.id && port.parameterId === 'value' &&
      port.direction === 'output' && port.kind === 'numeric'))).map((item) => item.id))
let envelopeFrame: number | undefined
let envelopeMonitoring = false
function sampleEnvelopes() {
  envelopeFrame = undefined
  for (const id of envelopeOutputs.value) {
    const value = audioGraph.value?.getEnvelopeValue(id)
    const key = `${id}:value`
    if (value === undefined) signals.delete(key)
    else if (signals.get(key) !== value) signals.set(key, value)
  }
  if (envelopeMonitoring && envelopeOutputs.value.length) envelopeFrame = requestAnimationFrame(sampleEnvelopes)
}
watch(envelopeOutputs, (current, previous) => {
  for (const id of previous ?? []) if (!current.includes(id)) signals.delete(`${id}:value`)
  if (!current.length && envelopeFrame !== undefined) {
    cancelAnimationFrame(envelopeFrame)
    envelopeFrame = undefined
  } else if (current.length && envelopeMonitoring && envelopeFrame === undefined) {
    envelopeFrame = requestAnimationFrame(sampleEnvelopes)
  }
})
onMounted(() => {
  envelopeMonitoring = true
  if (envelopeOutputs.value.length) envelopeFrame = requestAnimationFrame(sampleEnvelopes)
})
onBeforeUnmount(() => {
  envelopeMonitoring = false
  if (envelopeFrame !== undefined) cancelAnimationFrame(envelopeFrame)
})
const clock = props.transportClock ?? new TransportClock()
const bankId = props.bankId ?? ''
const bankEvents = props.bankEvents ?? new BankEventBus()
const midiAutomationTimers = new Map<string, ReturnType<typeof setTimeout>>()
function endMidiAutomation(id: string, parameter: string) {
  const key = JSON.stringify([id, parameter])
  const timer = midiAutomationTimers.get(key)
  if (timer !== undefined) clearTimeout(timer)
  midiAutomationTimers.delete(key)
  bankEvents.emit({ kind: 'live-automation-end', bankId, sourceId: id, parameter })
}
onBeforeUnmount(() => {
  for (const key of [...midiAutomationTimers.keys()]) {
    const [id, parameter] = JSON.parse(key) as [string, string]
    endMidiAutomation(id, parameter)
  }
})
const uncachedDrums = computed(() => uncachedDrumIds(props.layout, bankId, props.banks, props.ownerSettings?.exposedPorts))
const {
  loopEngine, loopAutomation, liveControls, loopStatus, loopPlayheads, loopEditorPlayheads, effectiveSignals, automationItems, displayItems, startArmedLoops, loopGesture, loopKeyDown, toggleLoop,
  changeLoopIndex,
  recordedNotes, selectedLoopNotes, loopWantsPlayback, previewX, previewY, previewColor, loopPreviewCurves, armLoop,
  setLoopArmed, toggleLoopPlayback, clearLoopClip, beginInput, captureNote, controlActivity, markManualOverride, displayedAutomation,
  recordSettingChange, finishSettingChanges, setSettingGesture,
} = useGridPlayback({
  layout: () => props.layout,
  banks: () => props.banks,
  bankId,
  bankEvents,
  clock,
  playing: () => props.playing,
  editing: () => props.editing,
  transportStartImmediate: () => props.transportStartImmediate,
  triggeredByInput: () => props.triggeredByInput,
  startOnInput: () => props.startOnInput,
  signals,
  routeNote,
  loopNotesChanged: (id, time) => {
    instrumentPadDisplays.get(id)?.setPlaybackNotes(receivedNotes(id), recordedNotes(id), time)
  },
  boundaryNumeric: resolvedBoundaryNumeric,
  boundaryOutputs: boundaryOutputSignals,
  modulationLayout: () => modulationLayout.value,
})
void loopEngine
void loopAutomation
void toggleLoop
void changeLoopIndex
const renderedItems = computed(() => displayItems.value.map((item, index) => ({ item, original: props.layout.items[index]! })))
function effectiveToneSettings() {
  return new Map(displayItems.value.flatMap((item) =>
    item.type === 'tone-element' ? [[item.id, item.settings] as const] : []))
}
const latchedOscillatorNotes = new Map<string, HeldNote>()
watch(() => renderedItems.value.flatMap(({ item, original }) => {
  if (item.type !== 'tone-element' || item.settings.elementType !== 'oscillator' || original.type !== 'tone-element') return []
  const notes = receivedToneNotes(item.id)
  const current = oscillatorPitch(item.settings, original.settings.frequency, notes)
  if (item.settings.noteMode !== 'always-on') latchedOscillatorNotes.delete(item.id)
  else if (current.note) latchedOscillatorNotes.set(item.id, current.note)
  const latched = item.settings.noteMode === 'always-on' && !current.note ? latchedOscillatorNotes.get(item.id) : undefined
  return [{ id: item.id, value: latched
    ? oscillatorPitch(item.settings, original.settings.frequency, [latched]).frequency : current.frequency }]
}), (current, previous) => {
  for (const entry of previous ?? []) {
    if (!current.some((item) => item.id === entry.id)) {
      signals.delete(`${entry.id}:frequency`)
      latchedOscillatorNotes.delete(entry.id)
    }
  }
  for (const entry of current) {
    const key = `${entry.id}:frequency`
    if (signals.get(key) !== entry.value) signals.set(key, entry.value)
  }
}, { immediate: true })
numericBoundary.start()
function automatedModWheels() {
  return new Set(props.layout.items.filter((item) => item.type === 'mod-wheel' &&
    displayedAutomation(item.id, 'value') !== undefined).map((item) => item.id))
}
function audioGraphSignalInputs() {
  const excluded = new Set(props.layout.items.flatMap((item) => {
    if (item.type === 'lfo' || (item.type === 'tone-element' && item.settings.elementType === 'envelope')) {
      return [`${item.id}:value`]
    }
    if (item.type === 'mod-wheel' && wheelPositions.has(item.id) && !automatedModWheels().has(item.id)) {
      return [`${item.id}:value`]
    }
    return []
  }))
  return JSON.stringify([...effectiveSignals.value].filter(([key]) => !excluded.has(key)))
}
function unmanagedToneSettings() {
  const parameters = ['cutoff', 'gain', 'delayTime', 'feedback', 'attack', 'decay', 'sustain', 'release'] as const
  return JSON.stringify([...effectiveToneSettings()].map(([id, settings]) =>
    [id, ...parameters.map((parameter) => audioGraph.value?.isModulationDriven(id, parameter) ? null : settings[parameter])]))
}
const { graph: audioGraph, modulationWires } = useGridAudioGraph({
  layout: () => ({ ...props.layout, items: props.layout.items }),
  parentInput: props.parentAudioInput,
  parentOutput: props.parentAudioOutput,
  audioPorts: () => props.parentAudioPorts,
  modulation: () => ({
    bpm: props.bpm,
    toneSettings: effectiveToneSettings(),
    baseItems: automationItems.value,
    signals: effectiveSignals.value,
    boundaryInputs: modulationBoundaryInputs(),
    wheelPositions,
    automatedWheels: automatedModWheels(),
  }),
  watchSources: [
    () => props.bpm,
    unmanagedToneSettings,
    () => JSON.stringify(automationItems.value.filter((item) => item.type === 'tone-element' || item.type === 'lfo' ||
      item.type === 'knob' || item.type === 'mod-wheel').map((item) => [item.id, item.settings])),
    audioGraphSignalInputs,
    () => JSON.stringify(resolvedBoundaryNumeric()),
    () => JSON.stringify([...wheelPositions]),
    () => JSON.stringify([...automatedModWheels()]),
  ],
  receivedNotes: receivedToneNotes,
  noteTime: (id) => noteAudioTimes.get(id)?.time,
  beforeUpdate: () => audioOnlyLfoCache.clear(),
  onAudioError: (error) => { audioError.value = error },
  onProcessorError: (error) => {
    processorError.value = error
    console.error(error)
  },
})
watch([activeNotes, boundaryActiveNotes, noteAudioTimes], () => {
  for (const item of props.layout.items) if (item.type === 'tone-element') {
    const time = noteAudioTimes.get(item.id)?.time
    const notes = receivedToneNotes(item.id)
    if (item.settings.elementType === 'envelope') audioGraph.value?.setNotes(item.id, notes, time)
    else toneNoteDisplays.get(item.id)?.setPlaybackNotes(notes, time)
  }
}, { deep: true, flush: 'sync' })
function playbackWidgetStates(): Array<
  | { type: 'pad'; id: string; active: boolean }
  | { type: 'instrument-pad'; id: string; notes: HeldNote[]; loopNotes: HeldNote[] }
> {
  const states: Array<
    | { type: 'pad'; id: string; active: boolean }
    | { type: 'instrument-pad'; id: string; notes: HeldNote[]; loopNotes: HeldNote[] }
  > = []
  for (const item of props.layout.items) {
    if (item.type === 'pad') states.push({ type: 'pad', id: item.id, active: padActive(item.id) })
    else if (item.type === 'instrument-pad') states.push({
      type: 'instrument-pad', id: item.id, notes: receivedNotes(item.id), loopNotes: recordedNotes(item.id),
    })
  }
  return states
}
interface PadDisplay {
  setWiredActive(active: boolean): void
}
interface InstrumentPadDisplay {
  setPlaybackNotes(notes: HeldNote[], loopNotes: HeldNote[], time?: number): void
  setDisplaySettings(settings: Extract<GridItem, { type: 'instrument-pad' }>['settings']): void
  choke(time?: number): void
}
interface ToneNoteDisplay {
  setPlaybackNotes(notes: HeldNote[], time?: number): void
}
const padDisplays = new Map<string, PadDisplay>()
const instrumentPadDisplays = new Map<string, InstrumentPadDisplay>()
const toneNoteDisplays = new Map<string, ToneNoteDisplay>()
function isPadDisplay(instance: unknown): instance is PadDisplay {
  return typeof instance === 'object' && instance !== null && 'setWiredActive' in instance &&
    typeof instance.setWiredActive === 'function'
}
function isInstrumentPadDisplay(instance: unknown): instance is InstrumentPadDisplay {
  return typeof instance === 'object' && instance !== null && 'setPlaybackNotes' in instance &&
    typeof instance.setPlaybackNotes === 'function' && 'setDisplaySettings' in instance &&
    typeof instance.setDisplaySettings === 'function' && 'choke' in instance &&
    typeof instance.choke === 'function'
}
function setPadDisplay(id: string, instance: unknown) {
  if (!isPadDisplay(instance)) { padDisplays.delete(id); return }
  padDisplays.set(id, instance)
  instance.setWiredActive(padActive(id))
}
const padDisplayRefs = new Map<string, (instance: unknown) => void>()
function padDisplayRef(id: string) {
  let handler = padDisplayRefs.get(id)
  if (!handler) {
    handler = (instance) => setPadDisplay(id, instance)
    padDisplayRefs.set(id, handler)
  }
  return handler
}
function setInstrumentPadDisplay(id: string, instance: unknown) {
  if (!isInstrumentPadDisplay(instance)) { instrumentPadDisplays.delete(id); return }
  instrumentPadDisplays.set(id, instance)
  const item = displayItems.value.find((entry) => entry.id === id)
  if (item?.type !== 'instrument-pad') return
  instance.setDisplaySettings(item.settings)
  instance.setPlaybackNotes(receivedNotes(id), recordedNotes(id))
}
const instrumentPadDisplayRefs = new Map<string, (instance: unknown) => void>()
function instrumentPadDisplayRef(id: string) {
  let handler = instrumentPadDisplayRefs.get(id)
  if (!handler) {
    handler = (instance) => setInstrumentPadDisplay(id, instance)
    instrumentPadDisplayRefs.set(id, handler)
  }
  return handler
}
const toneNoteDisplayRefs = new Map<string, (instance: unknown) => void>()
function toneNoteDisplayRef(id: string) {
  let handler = toneNoteDisplayRefs.get(id)
  if (!handler) {
    handler = (instance) => {
      if (typeof instance !== 'object' || instance === null || !('setPlaybackNotes' in instance) ||
        typeof instance.setPlaybackNotes !== 'function') {
        toneNoteDisplays.delete(id)
        return
      }
      toneNoteDisplays.set(id, instance as ToneNoteDisplay)
      instance.setPlaybackNotes(receivedToneNotes(id), noteAudioTimes.get(id)?.time)
    }
    toneNoteDisplayRefs.set(id, handler)
  }
  return handler
}
watch(playbackWidgetStates, (states) => {
  for (const state of states) {
    if (state.type === 'pad') padDisplays.get(state.id)?.setWiredActive(state.active)
    else instrumentPadDisplays.get(state.id)?.setPlaybackNotes(state.notes, state.loopNotes,
      noteAudioTimes.get(state.id)?.time)
  }
}, { deep: true, immediate: true, flush: 'sync' })
watch(() => renderedItems.value.flatMap(({ item }) =>
  item.type === 'instrument-pad' ? [{ id: item.id, settings: item.settings }] : []),
  (items) => {
    for (const item of items) instrumentPadDisplays.get(item.id)?.setDisplaySettings(item.settings)
  }, { immediate: true, flush: 'sync' })
const selectedDisplay = computed(() => displayItems.value.find((item) => item.id === selectedId.value))
const loopPlayheadSource = { positions: loopPlayheads }
const selectedLoopPlayhead = computed(() => {
  const item = selectedControl.value
  if (item?.type !== 'sequenced-loop') return undefined
  const playhead = loopEditorPlayheads.value.get(item.id)
  return playhead?.index === item.settings.clipIndex ? playhead.position : undefined
})
const widgetEditorPlayhead = computed(() => {
  const editor = widgetEditor.value
  const displayed = displayItems.value.find((item) => item.id === editor?.id)
  if (!editor || displayed?.type !== 'sequenced-loop' || displayed.settings.clipIndex !== editor.index) return undefined
  const position = loopPlayheads.value.get(editor.id)
  return position === undefined ? undefined : position / 100
})
const selectedLoopPlayheadSource = { position: selectedLoopPlayhead }
const widgetEditorPlayheadSource = { position: widgetEditorPlayhead }
function mixerChannelLabel(key: string) {
  const source = props.layout.items.find((item) =>
    outputs(item).some((port) => port.kind === 'audio' && audioOutput(item.id, port.id) === key))
  if (source) return source.label
  const boundary = props.parentAudioPorts?.find(({ port }) => audioBoundaryKey(port) === key)
  if (boundary) return boundary.port.name
  const bankLabels: Record<string, string> = {
    'bank-pre': 'Bank input',
    'bank-post': 'Bank output',
    'main-pre': 'Main input',
    'main-post': 'Main output',
  }
  return bankLabels[key] ?? 'Audio input'
}
function mixerChannelControls(item: Extract<GridItem, { type: 'tone-element' }>) {
  if (item.settings.elementType !== 'mixer') return []
  return (audioGraph.value?.getMixerInputs(item.id) ?? []).map((id) => {
    const channel = item.settings.mixerChannels?.[id]
    return { id, label: mixerChannelLabel(id), volume: channel?.volume ?? 0, pan: channel?.pan ?? 0, solo: channel?.solo ?? false }
  })
}
function changeMixerChannel(
  item: Extract<GridItem, { type: 'tone-element' }>,
  id: string,
  parameter: 'volume' | 'pan' | 'solo',
  value: number | boolean,
) {
  if (item.settings.elementType !== 'mixer') return
  item.settings.mixerChannels ??= {}
  const channel = item.settings.mixerChannels[id] ??= { volume: 0, pan: 0, solo: false }
  if (parameter === 'solo') {
    if (typeof value === 'boolean') channel.solo = value
  } else if (typeof value === 'number') {
    channel[parameter] = parameter === 'volume'
      ? Math.max(-60, Math.min(6, value))
      : Math.max(-1, Math.min(1, value))
  }
}
function cloneWidgetClip(item: Extract<GridItem, { type: 'sequenced-loop' }>, index: number) {
  const target = cloneClip(item.settings, index)
  if (target === undefined) { message.value = 'No unused clip index is available.'; return }
  item.settings.clipIndex = target
}
function cycleQuantize(item: Extract<GridItem, { type: 'sequenced-loop' }>) {
  item.settings.quantize = nextLoopQuantize(item.settings.quantize)
}
function volumeValue(item: GridItem) {
  if (item.type === 'instrument-pad') return (item.settings.instrumentParams.volume + 48) / 48
  if (item.type === 'sequenced-loop') return item.settings.volume ?? 1
  if (item.type === 'tone-element' && (item.settings.elementType === 'delay' || item.settings.elementType === 'reverb')) {
    return Math.max(0, Math.min(1, item.settings.gain))
  }
  return 0
}
function setVolume(item: GridItem, value: number) {
  if (item.type === 'instrument-pad') item.settings.instrumentParams.volume = Math.round((-48 + value * 48) * 100) / 100
  else if (item.type === 'sequenced-loop') item.settings.volume = value
  else if (item.type === 'tone-element' && (item.settings.elementType === 'delay' || item.settings.elementType === 'reverb')) {
    item.settings.gain = value
  }
}
function toggleVolumeAction(item: GridItem) {
  if (item.type === 'instrument-pad' || item.type === 'sequenced-loop') item.settings.muted = !item.settings.muted
  else if (item.type === 'tone-element' && (item.settings.elementType === 'delay' || item.settings.elementType === 'reverb')) {
    item.settings.bypassed = !item.settings.bypassed
  }
}
const cells = computed(() => Array.from({ length: props.layout.columns * props.layout.rows }, (_, index) => ({
  x: index % props.layout.columns,
  y: Math.floor(index / props.layout.columns),
})))

watch([() => props.editing, () => props.duplicating], ([editing]) => {
  if (editing) widgetEditor.value = null
  selectedId.value = null
  newControl.value = false
  addPosition.value = null
  interaction.value = null
  dropAction.value = null
  subgridConfig.value = false
  subgridSettingsOpen.value = false
  message.value = ''
})

watch(() => props.configurationMode, (configurationMode) => {
  if (!configurationMode) configuringId.value = null
})

watch(() => props.settingsOpen, (open) => {
  if (open) {
    message.value = ''
  }
})

function resizeGrid() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  message.value = ''
  emit('closeSettings')
}

function nextControlId() {
  let number = 1
  while (props.layout.items.some((item) => item.id === `control-${number}`)) number++
  return `control-${number}`
}

function audioItemsCompatible(items: GridItem[]) {
  try {
    validateAudioRoutes(props.rootLayout ?? props.layout, { layout: props.layout, items })
    return true
  } catch (error) {
    if (!(error instanceof AudioRouteError)) throw error
    message.value = error.message
    return false
  }
}

const {
  wireFirst, wireReplug, wireDrag, wirePair, wireOutput, wireInput, wireDraft,
  sourceItem, targetItem, replugConnection, availableOutputs, availableTargets,
  connectWire, socketPointerDown, wirePointerDown, wirePointerMove,
  wirePointerEnd, keyboardWire, selectSocket, cancelReplug, removeSelectedWire,
  socketPosition, wireStartPosition, wirePath, connectionLabel, isAudioWire, isNoteWire, socketParameterLabel, socketLabelStyle, canSetModulationAmount,
} = useGridWiring({
  layout: () => props.layout,
  rootLayout: () => props.rootLayout ?? props.layout,
  wiring: () => props.wiring,
  grid,
  message,
  removeWire: (connection) => removeWire(connection),
})

const wireHintDismissed = ref(false)
watch([() => props.active, () => props.wiring, wireFirst, wireReplug], ([active, wiring, first, replug], [wasActive, wasWiring, previousFirst, previousReplug]) => {
  if (active && wiring && (!wasActive || !wasWiring || (first && first !== previousFirst) || (replug && replug !== previousReplug))) {
    wireHintDismissed.value = false
  }
})

function dismissWireHint() {
  wireHintDismissed.value = true
  if (wireReplug.value && !wirePair.value) cancelReplug()
}

const {
  presetPickerOpen, factoryPresetsLoading, factoryPresetsError, presetAdding,
  presetSearch, presetCategory, presetSort, presetDirection, visibleSubgridPresets,
  openPresetPicker, addSubgridPreset,
} = useSubgridPresetPicker({
  presetStore,
  sampleStore,
  layout: () => props.layout,
  bankId,
  addPosition,
  selectedId,
  newControl,
  message,
  nextControlId,
  audioItemsCompatible,
})

function addItem(x: number, y: number) {
  selectedId.value = null
  addPosition.value = { x, y }
  presetPickerOpen.value = false
  presetSearch.value = ''
  presetCategory.value = 'all'
  message.value = ''
}

function chooseControlType(type: GridItemType) {
  const position = addPosition.value
  if (!position) return
  const item = createControl(nextControlId(), position.x, position.y, type)
  if (!audioItemsCompatible([...props.layout.items, item])) return
  addPosition.value = null
  props.layout.items.push(item)
  selectedId.value = item.id
  newControl.value = true
}

function pasteSubGrid() {
  const position = addPosition.value
  const clipboard = props.subGridClipboard
  if (!position || !clipboard) return
  const id = nextControlId()
  const item = createControl(id, position.x, position.y, 'sub-grid')
  if (item.type !== 'sub-grid') return
  item.label = clipboard.title
  item.settings.layout = pasteSubGridLayout(clipboard, `${bankId}/${id}`)
  if (!audioItemsCompatible([...props.layout.items, item])) return
  props.layout.items.push(item)
  addPosition.value = null
  selectedId.value = item.id
  newControl.value = true
}

function saveOpenSubgridPreset() {
  const item = openSubgrid.value
  if (!item || item.type !== 'sub-grid' || !presetStore) return
  presetStore.saveSubgrid(item, `${bankId}/${item.id}`)
}

function enterSubgrid(id: string) {
  if (!props.layout.items.some((item) => item.id === id && item.type === 'sub-grid')) return
  selectedId.value = null
  newControl.value = false
  message.value = ''
  openSubgridId.value = id
}

function leaveSubgrid() {
  openSubgridId.value = null
  subgridSettingsOpen.value = false
  subgridConfig.value = false
  if (props.settingsOpen) emit('closeSettings')
}

function isOccupied(x: number, y: number) {
  return props.layout.items.some((item) =>
    x >= item.x && x < item.x + item.width && y >= item.y && y < item.y + item.height,
  )
}

function openSettings(item: GridItem) {
  selectedId.value = item.id
  newControl.value = false
  message.value = ''
}

const { interaction, dropAction, startInteraction, updateInteraction, endInteraction, clickInteraction, completeDrop, itemStyle } =
  useGridInteraction({
    getLayout: () => props.layout,
    isEditing: () => props.editing,
    isDuplicating: () => !!props.duplicating,
    grid,
    message,
    openSettings,
    nextControlId,
    validateCopy: (item) => audioItemsCompatible([...props.layout.items, item]),
  })

function changeType(type: GridItemType) {
  const item = selectedControl.value
  if (!item || type === item.type) return
  const replacement = createControl(item.id, item.x, item.y, type)
  replacement.width = item.width
  replacement.height = item.height
  replacement.orientation = item.orientation
  if (item.label !== 'Pad' && item.label !== 'Knob') replacement.label = item.label
  const index = props.layout.items.findIndex((entry) => entry.id === item.id)
  if (index !== -1) props.layout.items[index] = replacement
}

function saveItem(item: GridItem) {
  finishSettingChanges()
  if (item.type === 'sequenced-loop' && item.settings.armed) setLoopArmed(item, true)
  selectedId.value = null
  newControl.value = false
  message.value = ''
}

function isRoutedOutput(id: string, parameter: string, includeUnconnected = false) {
  return props.layout.connections.some((connection) =>
    connection.sourceId === id && connection.sourceParameter === parameter) ||
    !!props.ownerSettings?.exposedPorts.some((port) =>
      port.direction === 'output' && port.itemId === id && port.parameterId === parameter &&
      (includeUnconnected || props.connectedPorts?.includes(port.id)))
}

function handleOutput(item: GridItem, output: ParameterOutput, user = false) {
  const original = props.layout.items.find((entry) => entry.id === item.id)
  if (!original) return
  const delayedTime = output.time !== undefined && output.time > Tone.immediate() ? output.time : undefined
  const atAudioTime = (action: () => void) => {
    if (delayedTime === undefined) action()
    else Tone.getDraw().schedule(action, delayedTime)
  }
  const inputAttack = user && ((original.type === 'pad' || original.type === 'instrument-pad') &&
    output.parameter === 'gate' && output.value > 0 ||
    (original.type === 'piano-roll' || original.type === 'midi-in') && output.on === true)
  if (inputAttack) {
    if (!props.playing) beginInput()
    else {
      const time = output.time ?? Tone.immediate()
      startArmedLoops(Tone.getTransport().getTicksAtTime(time) / Tone.getTransport().PPQ)
    }
  }
  const wasActive = liveControls.has(item.id)
  if (user && (original.type === 'pad' || original.type === 'instrument-pad') && output.parameter === 'gate') {
    atAudioTime(() => controlActivity(item.id, output.value > 0))
  } else if (user && original.type === 'piano-roll' && output.parameter === 'pressure') {
    atAudioTime(() => controlActivity(item.id, output.active !== false))
  }
  if (original.type === 'knob' && item.type === 'knob' && output.parameter === 'value') {
    const adjusted = original.settings.value + (output.delta ?? output.value - item.settings.value)
    original.settings.value = Math.max(original.settings.min, Math.min(original.settings.max, adjusted))
  }
  if (original.type === 'mod-wheel' && output.parameter === 'value' && output.wheelPosition !== undefined &&
    wheelPositions.get(item.id) !== output.wheelPosition) {
    wheelPositions.set(item.id, output.wheelPosition)
  }
  const sourceParameter = outputs(item).find((parameter) => parameter.id === output.parameter)
  const trackPressure = output.parameter !== 'pressure' || isRoutedOutput(item.id, 'pressure', true)
  const recordVelocity = output.parameter !== 'velocity' || isRoutedOutput(item.id, 'velocity')
  const recordGate = output.parameter !== 'gate' || isRoutedOutput(item.id, 'gate')
  const trackSignal = output.parameter === 'pressure' ? trackPressure
    : output.parameter === 'velocity' ? recordVelocity
      : output.parameter === 'gate' ? recordGate : true
  if (output.on === undefined && output.parameter !== 'note' && trackSignal) {
    atAudioTime(() => {
      if (output.active === false) signals.delete(`${item.id}:${output.parameter}`)
      else signals.set(`${item.id}:${output.parameter}`,
        original.type === 'knob' && output.parameter === 'value' ? original.settings.value : output.value)
    })
  }
  const recordable = (original.type !== 'knob' && original.type !== 'mod-wheel') || original.settings.recordAutomation
  const touched = wasActive || liveControls.has(item.id) ||
    (user && output.parameter === 'velocity' && (original.type === 'pad' || original.type === 'instrument-pad' || original.type === 'piano-roll')) ||
    (user && original.type === 'midi-in' && sourceParameter?.kind === 'number') ||
    (delayedTime !== undefined && user && output.parameter === 'gate')
  const recordPressure = output.parameter !== 'pressure' || isRoutedOutput(item.id, 'pressure')
  if (props.playing && !props.editing && recordable && recordPressure && recordVelocity && recordGate && touched &&
    (user || output.user) && (original.type !== 'knob' || output.pointer === true) && sourceParameter?.kind === 'number') {
    bankEvents.emit({ kind: 'live-automation', bankId, sourceId: item.id, parameter: output.parameter,
      value: original.type === 'knob' && output.parameter === 'value' ? original.settings.value : output.value, active: output.active,
      motion: output.parameter === 'pressure' || original.type === 'midi-in' ||
        ((original.type === 'knob' || original.type === 'mod-wheel') && output.parameter === 'value'),
      time: delayedTime })
    if (original.type === 'midi-in') {
      const key = JSON.stringify([item.id, output.parameter])
      const previous = midiAutomationTimers.get(key)
      if (previous !== undefined) clearTimeout(previous)
      if (output.active === false) endMidiAutomation(item.id, output.parameter)
      else midiAutomationTimers.set(key, setTimeout(() => endMidiAutomation(item.id, output.parameter), 200))
    }
  }
  if (props.playing && trackPressure && (user || output.user) && sourceParameter?.kind === 'number' && !liveControls.has(item.id)) {
    atAudioTime(() => markManualOverride(item.id, output.parameter))
  }
  emit('output', item.id, output)
  if (!sourceParameter || sourceParameter.kind !== 'note') return
  if (output.on) void Tone.start().catch((error: unknown) => console.error('Could not start audio:', error))
  if (user && (original.type === 'piano-roll' || original.type === 'midi-in') && output.on !== undefined) {
    captureNote(original.id, output.value, output.on, output.velocity ?? 100, output.bend, output.time,
      original.type === 'midi-in' ? output.parameter : undefined)
  }
  routeNote(item.id, output)
}

const controlOutputListenerSets = new Map<string, { output: (output: ParameterOutput) => void }>()
function controlOutputListeners(id: string) {
  let listeners = controlOutputListenerSets.get(id)
  if (!listeners) {
    listeners = { output: (output) => {
      const item = displayItems.value.find((entry) => entry.id === id) ??
        props.layout.items.find((entry) => entry.id === id)
      if (item) handleOutput(item, output, true)
    } }
    controlOutputListenerSets.set(id, listeners)
  }
  return listeners
}
const instrumentPadListenerSets = new Map<string, {
  output: (output: ParameterOutput) => void
  liveNote: (note: number, on: boolean, velocity: number, bend?: number, time?: number) => void
  choke: (group: number, time?: number) => void
}>()
function instrumentPadListeners(id: string) {
  let listeners = instrumentPadListenerSets.get(id)
  if (!listeners) {
    listeners = {
      output: controlOutputListeners(id).output,
      liveNote: (note, on, velocity, bend, time) => captureNote(id, note, on, velocity, bend, time),
      choke: (group, time) => {
        for (const item of props.layout.items) {
          if (item.type === 'instrument-pad' && item.id !== id && item.settings.chokeGroup === group) {
            instrumentPadDisplays.get(item.id)?.choke(time)
          }
        }
      },
    }
    instrumentPadListenerSets.set(id, listeners)
  }
  return listeners
}
const padSignalParameters = ['velocity', 'pressure', 'gate'] as const
function routedPadSignalKeys() {
  const keys: string[] = []
  for (const item of props.layout.items) {
    if (item.type !== 'pad' && item.type !== 'instrument-pad') continue
    for (const parameter of padSignalParameters) {
      if (isRoutedOutput(item.id, parameter, parameter === 'pressure')) keys.push(`${item.id}:${parameter}`)
    }
  }
  return keys
}
watch(routedPadSignalKeys, (keys) => {
  const routed = new Set(keys)
  for (const item of props.layout.items) {
    if (item.type !== 'pad' && item.type !== 'instrument-pad') continue
    for (const parameter of padSignalParameters) {
      const key = `${item.id}:${parameter}`
      if (!routed.has(key)) signals.delete(key)
    }
  }
}, { immediate: true, flush: 'sync' })

const midi = useGridMidi(() => props.layout, (item, output) => handleOutput(item, output, true))
noteRouting.start()
selectorRouting.start()

function toggleArpeggiator(id: string) {
  const item = props.layout.items.find((entry) => entry.id === id)
  if (item?.type !== 'arpeggiator') return
  const automated = effectiveSignals.value.get(`${id}:enabled`)
  item.settings.enabled = !(automated === undefined ? item.settings.enabled : automated >= 0.5)
  recordToggle(id, 'enabled', item.settings.enabled)
}

function recordToggle(id: string, parameter: 'enabled', value: boolean) {
  if (props.playing && !props.editing) {
    bankEvents.emit({ kind: 'live-automation', bankId, sourceId: id, parameter, value: Number(value) })
    markManualOverride(id, parameter)
  }
}

function sampleLfo(id: string, settings: Extract<GridItem, { type: 'lfo' }>['settings']) {
  return audioGraph.value?.getLfoSample(id, settings, props.bpm)
}
const knobDisplays = new Map<string, { setDisplayValue: (value?: number) => void }>()
const bypassedKnobs = new Map<string, Set<string>>()
const audioOnlyLfoCache = new Map<string, Set<string> | null>()
const lfoKnobDisplayTimes = new Map<string, number>()
const lfoKnobDisplayIntervalMs = 1000 / 12
function setKnobDisplay(id: string, instance: unknown) {
  if (typeof instance === 'object' && instance !== null && 'setDisplayValue' in instance &&
    typeof instance.setDisplayValue === 'function') {
    const setDisplayValue = instance.setDisplayValue
    knobDisplays.set(id, { setDisplayValue: (value) => setDisplayValue(value) })
  } else knobDisplays.delete(id)
}
function audioOnlyLfo(id: string): Set<string> | undefined {
  const graph = audioGraph.value
  if (!graph || props.editing || props.wiring || props.settingsOpen || props.volumeMode) return undefined
  if (audioOnlyLfoCache.has(id)) return audioOnlyLfoCache.get(id) ?? undefined
  const knobs = new Set<string>()
  const visiting = new Set<string>()
  function visit(sourceId: string): boolean {
    if (visiting.has(sourceId) || props.ownerSettings?.exposedPorts.some((port) =>
      port.direction === 'output' && port.kind === 'numeric' && port.itemId === sourceId && port.parameterId === 'value')) return false
    visiting.add(sourceId)
    const wires = props.layout.connections.filter((wire) => wire.sourceId === sourceId && wire.sourceParameter === 'value')
    if (!wires.length) return false
    const safe = wires.every((wire) => {
      const target = props.layout.items.find((item) => item.id === wire.targetId)
      if (target?.type === 'knob' && wire.targetParameter === 'value' && graph!.hasModulationMonitor(target.id)) {
        knobs.add(target.id)
        return visit(target.id)
      }
      return (target?.type === 'tone-element' || target?.type === 'instrument-pad') &&
        graph!.isModulationDriven(target.id, wire.targetParameter)
    })
    visiting.delete(sourceId)
    return safe
  }
  const result = visit(id) ? knobs : undefined
  audioOnlyLfoCache.set(id, result ?? null)
  return result
}
function resetBypassedKnobs(id: string) {
  for (const knob of bypassedKnobs.get(id) ?? []) knobDisplays.get(knob)?.setDisplayValue()
  bypassedKnobs.delete(id)
  lfoKnobDisplayTimes.delete(id)
}
function publishLfo(item: Extract<GridItem, { type: 'lfo' }>, value: number, audioAvailable: boolean) {
  const knobs = audioAvailable ? audioOnlyLfo(item.id) : undefined
  if (!knobs) {
    resetBypassedKnobs(item.id)
    handleOutput(item, { parameter: 'value', value })
    return
  }
  const key = `${item.id}:value`
  if (signals.has(key)) signals.delete(key)
  bypassedKnobs.set(item.id, knobs)
  const now = performance.now()
  if (now - (lfoKnobDisplayTimes.get(item.id) ?? -Infinity) < lfoKnobDisplayIntervalMs) return
  lfoKnobDisplayTimes.set(item.id, now)
  for (const id of knobs) {
    if (liveControls.has(id)) continue
    const target = props.layout.items.find((candidate) => candidate.id === id)
    const sample = audioGraph.value?.getModulationSample(id)
    if (target?.type !== 'knob' || sample === undefined || !Number.isFinite(sample)) continue
    const { min, max, step } = target.settings
    const value = Number(Math.max(min, Math.min(max, min + Math.round((sample - min) / step) * step)).toPrecision(12))
    knobDisplays.get(id)?.setDisplayValue(value)
  }
}
watch(() => JSON.stringify(props.layout.connections), () => {
  audioOnlyLfoCache.clear()
  for (const id of [...bypassedKnobs.keys()]) resetBypassedKnobs(id)
})
function removeWire(connection: Connection) {
  const prefix = `${connection.id}:`
  for (const [key, note] of activeNotes) if (key.startsWith(prefix)) {
    for (let i = 0; i < note.count; i++) routeNote(connection.sourceId, {
      parameter: connection.sourceParameter, value: Number(key.slice(prefix.length)), on: false, velocity: note.velocity,
    }, connection, connection.id)
  }
  midi.releaseWire(connection.id)
  props.layout.connections.splice(props.layout.connections.indexOf(connection), 1)
  for (const key of activeNotes.keys()) if (key.startsWith(prefix)) activeNotes.delete(key)
}

function removeItem() {
  finishSettingChanges()
  if (props.ownerSettings?.exposedPorts.some((port) => port.itemId === selectedId.value)) {
    message.value = 'Remove the control’s exposed ports before deleting it.'
    return
  }
  for (const connection of [...props.layout.connections]) {
    if (connection.sourceId === selectedId.value || connection.targetId === selectedId.value) removeWire(connection)
  }
  const index = props.layout.items.findIndex((item) => item.id === selectedId.value)
  if (index !== -1) props.layout.items.splice(index, 1)
  if (props.ownerSettings) {
    const surfaceIndex = props.ownerSettings.surfaceItemIds.indexOf(selectedId.value ?? '')
    if (surfaceIndex >= 0) props.ownerSettings.surfaceItemIds.splice(surfaceIndex, 1)
  }
  selectedId.value = null
  newControl.value = false
  message.value = ''
}

function protectedSubGridPorts(id: string): string[] {
  const protectedIds = new Set<string>()
  for (const wire of props.layout.connections) {
    if (wire.sourceId === id) protectedIds.add(wire.sourceParameter)
    if (wire.targetId === id) protectedIds.add(wire.targetParameter)
  }
  for (const port of props.ownerSettings?.exposedPorts ?? []) {
    if (port.itemId === id && port.parameterId) protectedIds.add(port.parameterId)
  }
  return [...protectedIds]
}

function connectedSubGridPorts(id: string): string[] {
  const connected = new Set(props.layout.connections.flatMap((wire) => [
    ...(wire.sourceId === id ? [wire.sourceParameter] : []),
    ...(wire.targetId === id ? [wire.targetParameter] : []),
  ]))
  for (const port of props.ownerSettings?.exposedPorts ?? []) {
    if (port.itemId === id && port.parameterId && props.connectedPorts?.includes(port.id)) connected.add(port.parameterId)
  }
  return [...connected]
}

function audioPortsForSubGrid(item: Extract<GridItem, { type: 'sub-grid' }>): BoundaryAudio[] {
  const connected = connectedSubGridPorts(item.id)
  return item.settings.exposedPorts.flatMap((port) => {
    if (port.kind !== 'audio' || !connected.includes(port.id)) return []
    const node = audioGraph.value?.getPort(item.id, port)
    return node ? [{ port, node }] : []
  })
}

</script>

<template>
  <div class="grid-editor">
    <ToastMessage v-if="active && !openSubgrid && editing && !wiring" kind="hint" dismissible
      :message="duplicating ? 'Drag a control to an empty space to duplicate it. Copies do not include wires.' : 'Tap + to add a control. Tap a control to edit it; drag it to move.'" />
    <ToastMessage v-if="active && !openSubgrid && wiring && !wireHintDismissed" kind="hint" dismissible
      :message="wireReplug ? 'Choose a control for the selected wire end, or remove the wire.' : wireFirst ? 'Choose a destination control.' : 'Drag from a source to a destination, or tap each in order. Drag a socket to reconnect a wire.'"
      @dismiss="dismissWireHint">
      <template v-if="wireReplug && !wirePair">
        <button type="button" class="toast-action" @click.stop="removeSelectedWire">Remove selected wire</button>
        <button type="button" class="toast-action" @click.stop="cancelReplug">Cancel</button>
      </template>
    </ToastMessage>
    <ToastMessage v-if="active && !openSubgrid && message && !selectedControl && !settingsOpen"
      :message="message" kind="error" dismissible @dismiss="message = ''" />
    <ToastMessage v-if="active && !ownerSettings && displayedAudioError" :message="displayedAudioError" kind="error" dismissible />

    <div v-show="!openSubgrid" class="grid-area">
      <div
        ref="grid"
        class="groove-grid"
        :class="{ editing: editing || wiring || volumeMode }"
        :style="{ gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${layout.rows}, minmax(0, 1fr))` }"
      >
        <svg v-if="wiring && (layout.connections.length || wireDrag)" class="wires" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <template v-for="connection in layout.connections.filter((wire) => wire.id !== wireDrag?.replug?.id)" :key="connection.id">
            <path v-if="isNoteWire(connection)"
              :d="wirePath(socketPosition(connection, 'source'), socketPosition(connection, 'target'))" vector-effect="non-scaling-stroke" />
            <path :class="{ audio: isAudioWire(connection), note: isNoteWire(connection), modulation: modulationWires.has(connection.id) }"
              :d="wirePath(socketPosition(connection, 'source'), socketPosition(connection, 'target'))" vector-effect="non-scaling-stroke" />
          </template>
          <path v-if="wireDrag?.replug && replugConnection && isNoteWire(replugConnection)"
            :d="wirePath(wireStartPosition(wireDrag), wireDrag)" vector-effect="non-scaling-stroke" />
          <path v-if="wireDrag" :class="{ audio: wireDrag.replug && replugConnection && isAudioWire(replugConnection),
            note: wireDrag.replug && replugConnection && isNoteWire(replugConnection),
            modulation: wireDrag.replug && replugConnection && modulationWires.has(replugConnection.id) }"
            :d="wirePath(wireStartPosition(wireDrag), wireDrag)" vector-effect="non-scaling-stroke" />
        </svg>
        <template v-if="wiring" v-for="connection in layout.connections" :key="connection.id">
          <button v-for="end in (['source', 'target'] as const)" :key="end" type="button" class="wire-socket"
            :class="{ selected: wireReplug?.id === connection.id && wireReplug.end === end, note: end === 'target' && isNoteWire(connection) }"
            :style="{ left: `${socketPosition(connection, end).x}%`, top: `${socketPosition(connection, end).y}%` }"
            :data-wire-id="end === 'source' ? connection.sourceId : connection.targetId"
            :aria-label="`Reconnect ${end} end of ${connectionLabel(connection)}`"
            :title="`${connectionLabel(connection)} — ${end} end`"
            @pointerdown="socketPointerDown($event, connection, end)" @pointermove="wirePointerMove"
            @pointerup="wirePointerEnd($event)" @pointercancel="wirePointerEnd($event, true)"
            @lostpointercapture="wirePointerEnd($event, true)"
            @click="$event.detail === 0 && selectSocket(connection, end)" />
        </template>
        <button
          v-for="cell in cells"
          :key="`${cell.x}-${cell.y}`"
          type="button"
          class="grid-cell"
          :class="{ editable: editing && !duplicating && !wiring }"
          :style="{ gridColumn: cell.x + 1, gridRow: cell.y + 1 }"
          :disabled="!editing || duplicating || wiring || isOccupied(cell.x, cell.y)"
          :aria-label="`Add control at column ${cell.x + 1}, row ${cell.y + 1}`"
          @click="addItem(cell.x, cell.y)"
        ><span v-if="editing && !duplicating && !wiring" aria-hidden="true">+</span></button>

        <template v-for="{ item, original } in renderedItems" :key="item.id">
        <Teleport :to="surfaceTarget || 'body'" :disabled="!surfaceTarget || !ownerSettings?.surfaceItemIds.includes(item.id)">
        <div class="grid-item" :style="surfaceTarget && ownerSettings?.surfaceItemIds.includes(item.id) ? surfaceStyle(original) : itemStyle(original)">
          <div v-show="!editing && !wiring && !volumeMode" class="grid-item-component" :class="{ rotated: item.orientation === 'vertical' }">
            <MPCPad v-if="item.type === 'pad' && original.type === 'pad'" :ref="padDisplayRef(item.id)" :label="original.label" :settings="original.settings" :rotated="original.orientation === 'vertical'" :repeat-division="repeatDivision" :bpm="bpm" :playing="playing" :transport-clock="clock" v-on="controlOutputListeners(item.id)" />
            <Knob v-else-if="item.type === 'knob'" :ref="(instance) => setKnobDisplay(item.id, instance)" :label="item.label" :settings="item.settings" :control-settings="original.type === 'knob' ? original.settings : item.settings" :rotated="item.orientation === 'vertical'" emit-initial @output="handleOutput(item, $event)" @activity="controlActivity(item.id, $event)" />
            <LFO v-else-if="item.type === 'lfo'" :label="item.label" :settings="item.settings" :bpm="bpm" :playing="playing" :transport-clock="transportClock" :source-id="item.id" :sample-lfo="sampleLfo" :publish-value="(value, available) => publishLfo(item, value, available)" />
            <ModWheel v-else-if="item.type === 'mod-wheel'" :label="item.label" :settings="item.settings" :rotated="item.orientation === 'vertical'" :automation-value="displayedAutomation(item.id, 'value')" @output="handleOutput(item, $event)" @activity="controlActivity(item.id, $event)" />
            <PianoRoll v-else-if="item.type === 'piano-roll' && original.type === 'piano-roll'" :label="original.label" :settings="original.settings" :rotated="original.orientation === 'vertical'" :repeat-division="repeatDivision" :bpm="bpm" :playing="playing" :transport-clock="clock" v-on="controlOutputListeners(item.id)" />
            <MidiControl v-else-if="original.type === 'midi-in' || original.type === 'midi-out'" :item="original" />
            <InstrumentPad v-else-if="item.type === 'instrument-pad' && original.type === 'instrument-pad'" :ref="instrumentPadDisplayRef(item.id)" :key="original.settings.instrumentType" :label="original.label" :settings="original.settings" :audio-output="audioGraph?.getOutput(item.id)" :audio-unavailable="!audioGraph?.getOutput(item.id)" :disabled="!audioGraph?.getOutput(item.id)" :cache-drums="!editing && !settingsOpen && !uncachedDrums.has(item.id)" :filter-frequency-signal="audioGraph?.getInstrumentFilterFrequency(item.id)" :set-filter-frequency="(value) => audioGraph?.setInstrumentFilterFrequency(item.id, value)" :rotated="original.orientation === 'vertical'" :repeat-division="repeatDivision" :bpm="bpm" :playing="playing" :transport-clock="clock" v-on="instrumentPadListeners(item.id)" />
            <OutputSelector v-else-if="item.type === 'output-selector'" :label="item.label"
              :destination="selectorDestination(item)" :value="selectorValue(item)"
              :flash-sequence="selectorFlash?.sourceId === item.id ? selectorFlash.sequence : 0"
              @advance="advanceSelector(item)" />
            <Arpeggiator v-else-if="item.type === 'arpeggiator'" :label="item.label" :settings="item.settings" :bpm="bpm" :notes="receivedNotes(item.id)" :playing="playing" :transport-clock="clock" @output="handleOutput(item, $event)" @toggle="toggleArpeggiator(item.id)" />
            <SubGrid v-else-if="item.type === 'sub-grid' && original.type === 'sub-grid'" :item="item" :original="original" @open="enterSubgrid(item.id)">
              <div :ref="(element) => setSurfaceTarget(item.id, element)" class="subgrid-surface"
                :style="subgridSurfaceStyle(original)" />
            </SubGrid>
            <ToneOscillator v-else-if="item.type === 'tone-element' && original.type === 'tone-element' && item.settings.elementType === 'oscillator' && audioGraph?.getOutput(item.id)"
              :ref="toneNoteDisplayRef(item.id)"
              :label="item.label" :settings="item.settings" :base-frequency="original.settings.frequency"
              :notes="receivedToneNotes(item.id)" :audio-time="noteAudioTimes.get(item.id)?.time"
              :audio-output="audioGraph?.getInput(item.id)" :muted="!!original.settings.muted"
              @toggle-mute="original.settings.muted = !original.settings.muted" />
            <ToneNoise v-else-if="item.type === 'tone-element' && original.type === 'tone-element' && item.settings.elementType === 'noise' && audioGraph?.getOutput(item.id)"
              :ref="toneNoteDisplayRef(item.id)"
              :label="item.label" :settings="item.settings" :notes="receivedToneNotes(item.id)"
              :audio-time="noteAudioTimes.get(item.id)?.time"
              :audio-output="audioGraph?.getInput(item.id)" :muted="!!original.settings.muted"
              @toggle-mute="original.settings.muted = !original.settings.muted" />
            <div v-else-if="item.type === 'tone-element' && original.type === 'tone-element' && (item.settings.elementType === 'envelope' || item.settings.elementType === 'mixer')" class="tone-with-bypass">
              <div class="tone-bypass-content">
                <ADSREnvelopeEditor v-if="item.settings.elementType === 'envelope'"
                  compact :title="item.label" :envelope="item.settings" :color="item.settings.color"
                  :show-visualizer="item.settings.showVisualizer ?? true" :show-knobs="item.settings.showKnobs ?? true"
                  :attack-max="5" :decay-min="0.01" :decay-max="10"
                  @change="(parameter, output) => changeEnvelope(item, parameter, output)" @activity="setSettingGesture"
                  @open-settings="openSettings(original)" />
                <ChannelMixer v-else :label="item.label" :color="item.settings.color" :channels="mixerChannelControls(original)"
                  @change="(id, parameter, value) => changeMixerChannel(original, id, parameter, value)" />
              </div>
              <button v-if="original.settings.showBypass || original.settings.bypassed" type="button" class="tone-bypass-button"
                :aria-label="`${original.settings.bypassed ? 'Enable' : 'Bypass'} ${item.label}`"
                :aria-pressed="!!original.settings.bypassed" :disabled="!audioGraph?.getOutput(item.id)"
                @click="original.settings.bypassed = !original.settings.bypassed">{{ original.settings.bypassed ? 'Bypassed' : 'Bypass' }}</button>
            </div>
            <ToneElement v-else-if="item.type === 'tone-element' && original.type === 'tone-element'" :label="item.label" :settings="original.settings"
              :available="!!audioGraph?.getOutput(item.id) && ['filter', 'gain', 'delay', 'reverb'].includes(item.settings.elementType)"
              @toggle-mute="original.settings.tapMode === 'bypass' ? original.settings.bypassed = !original.settings.bypassed : original.settings.muted = !original.settings.muted" />
            <SequencedLoop v-else-if="item.type === 'sequenced-loop' && original.type === 'sequenced-loop'"
              :item="item" :original="original" :playing="playing" :status="loopStatus.get(item.id)"
              :playhead-source="loopPlayheadSource" :wants-playback="loopWantsPlayback(item)" :gesture="loopGesture(item.id)"
              :get-curves="loopPreviewCurves" :notes="selectedLoopNotes(item)" :preview-x="previewX" :preview-y="previewY" :preview-color="previewColor"
              @keydown="loopKeyDown($event, item.id)" @arm="armLoop(item.id)" @toggle-playback="toggleLoopPlayback(item.id)"
              @clear="clearLoopClip(item.id)" @clone="cloneWidgetClip(original, item.settings.clipIndex)"
              @change-index="changeLoopIndex(item.id, $event)" @open-editor="widgetEditor = { id: item.id, index: item.settings.clipIndex }"
              @quantize="cycleQuantize(original)" />
          </div>
          <VolumeControl v-if="volumeMode && (original.type === 'instrument-pad' || original.type === 'sequenced-loop' ||
            (original.type === 'tone-element' && (original.settings.elementType === 'delay' || original.settings.elementType === 'reverb')))"
            :label="original.label" :color="original.settings.color" :value="volumeValue(original)"
            :active="original.type === 'tone-element' ? !!original.settings.bypassed : !!original.settings.muted"
            :action="original.type === 'tone-element' ? 'bypass' : 'mute'"
            :level-label="original.type === 'tone-element' ? 'wet level' : 'volume'"
            @change="setVolume(original, $event)" @toggle="toggleVolumeAction(original)" />
          <div v-else-if="volumeMode" class="grid-item-main">{{ original.label }}</div>
          <button
            v-if="editing"
            type="button"
            class="grid-item-main editing"
            :class="{ 'has-color': 'color' in original.settings, 'subgrid-edit': original.type === 'sub-grid' }"
            :style="'color' in original.settings ? { '--item-color': original.settings.color } : undefined"
            :aria-label="duplicating ? `Drag to duplicate ${original.label}` : `Edit or move ${original.label}`"
            @pointerdown="startInteraction($event, original, 'move')"
            @pointermove="updateInteraction"
            @pointerup="endInteraction($event)"
            @pointercancel="endInteraction($event, true)"
            @click="clickInteraction($event, original)"
          ><span :class="{ 'vertical-edit-label': original.orientation === 'vertical' }">{{ original.label }}</span></button>
          <button v-if="editing && !wiring && original.type === 'sub-grid'" type="button" class="subgrid-open edit-subgrid-open"
            :aria-label="`Open ${original.label}`" @pointerdown.stop @click.stop="enterSubgrid(original.id)">Open</button>
          <span v-if="!editing && selectorFlash?.targetId === item.id" :key="selectorFlash.sequence"
            class="selector-receiver-flash" aria-hidden="true"></span>
          <button
            v-if="editing && !duplicating && !wiring"
            type="button"
            class="resize-handle"
            :aria-label="`Resize ${item.label}; or use control settings`"
            @pointerdown.stop="startInteraction($event, original, 'resize')"
            @pointermove="updateInteraction"
            @pointerup="endInteraction($event)"
            @pointercancel="endInteraction($event, true)"
            @click="clickInteraction($event, original)"
          ><span aria-hidden="true">◢</span></button>
          <button v-if="wiring" type="button" class="wire-control" :class="{ selected: wireFirst === item.id }"
            :data-wire-id="item.id" :aria-label="`Wire ${item.label}`"
            @pointerdown="wirePointerDown($event, original)" @pointermove="wirePointerMove"
            @pointerup="wirePointerEnd($event)" @pointercancel="wirePointerEnd($event, true)"
            @lostpointercapture="wirePointerEnd($event, true)"
            @click="$event.detail === 0 && keyboardWire(original)">
            <span :class="{ 'vertical-edit-label': item.orientation === 'vertical' }">{{ item.label }}</span>
          </button>
          <div v-if="wiring" class="wire-socket-label-layer" aria-hidden="true">
            <template v-for="end in (['source', 'target'] as const)" :key="end">
              <span v-for="(connection, index) in layout.connections.filter((wire) => (end === 'source' ? wire.sourceId : wire.targetId) === item.id)"
                :key="connection.id" class="wire-socket-label" :class="`wire-socket-label-${end}`"
                :style="socketLabelStyle(end, index)">{{ socketParameterLabel(connection, end) }}</span>
            </template>
          </div>
          <button v-if="configurationMode" type="button" class="wire-control"
            :aria-label="`Configure ${original.label}`" @click="configuringId = item.id">{{ original.label }}</button>
        </div>
        </Teleport>
        </template>
      </div>
    </div>

    <div v-if="openSubgrid" class="subgrid-navigation">
      <button type="button" @click="leaveSubgrid">Back</button>
      <strong>{{ openSubgrid.label }}</strong>
      <button v-if="editing && !duplicating && presetStore" type="button" class="subgrid-icon-button"
        aria-label="Save preset" title="Save preset" @click="saveOpenSubgridPreset">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h13l3 3v15H4zM7 3v6h9V3M7 21v-8h10v8" /></svg>
      </button>
      <button v-if="editing && !duplicating" type="button" class="subgrid-icon-button" aria-label="Configure inputs and outputs"
        title="Configure IO and control surface" :aria-pressed="subgridConfig" @click="subgridConfig = !subgridConfig">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 3h4v4H4zM5 1v2M7 1v2M6 7v2c0 6 12 0 12 6v2M16 17h4v4h-4zM17 21v2M19 21v2" />
        </svg>
      </button>
      <button v-if="editing && !duplicating" type="button" class="subgrid-icon-button" aria-label="Grid settings"
        title="Grid settings" @click="subgridSettingsOpen = true">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v16H4zM4 12h16M12 4v16" /></svg>
      </button>
    </div>
    <template v-for="item in layout.items" :key="item.id">
      <GrooveGrid v-if="item.type === 'sub-grid' && audioGraph?.getInput(item.id) && audioGraph?.getOutput(item.id)"
        v-show="openSubgridId === item.id" :layout="item.settings.layout" :root-layout="rootLayout ?? layout" :bank-id="`${bankId}/${item.id}`"
        :active="active && openSubgridId === item.id"
        :parent-audio-input="audioGraph.getInput(item.id)" :parent-audio-output="audioGraph.getOutput(item.id)"
        :parent-audio-ports="audioPortsForSubGrid(item)"
        :banks="banks" :bank-events="bankEvents" :transport-clock="clock" :bpm="bpm" :playing="playing"
        :start-on-input="startOnInput" :transport-start-immediate="transportStartImmediate" :triggered-by-input="triggeredByInput"
        :sub-grid-clipboard="subGridClipboard" :repeat-division="repeatDivision"
        :owner-settings="item.settings" :configuration-mode="subgridConfig && openSubgridId === item.id"
        :protected-ports="protectedSubGridPorts(item.id)" :boundary-notes="boundaryNotesForSubGrid(item.id)"
        :boundary-note-events="boundaryNoteEvents.get(item.id) ?? []"
        :connected-ports="connectedSubGridPorts(item.id)"
        :boundary-numeric="boundaryNumericForSubGrid(item.id)"
        :surface-target="openSubgridId !== item.id && !editing && !wiring && !volumeMode ? surfaceTargets.get(item.id) : undefined"
        :editing="editing && openSubgridId === item.id && !subgridConfig" :wiring="wiring && openSubgridId === item.id && !subgridConfig"
        :duplicating="duplicating && openSubgridId === item.id && !subgridConfig"
        :volume-mode="volumeMode && openSubgridId === item.id"
        :settings-open="openSubgridId === item.id && (settingsOpen || subgridSettingsOpen)"
        @close-settings="subgridSettingsOpen = false; emit('closeSettings')" @audio-error="setNestedAudioError(item.id, $event)"
        @boundary-output="(port, output) => routeNote(item.id, { ...output, parameter: port })"
        @boundary-numeric="(port, signal) => setBoundaryOutput(item.id, port, signal)" />
    </template>
    <SubGridConfigDialog v-if="configuringItem && ownerSettings" :item="configuringItem" :settings="ownerSettings"
      :protected-ports="protectedPorts" @close="configuringId = null" />

    <SettingsDialog v-if="dropAction" title="Place control" @close="dropAction = null">
      <p>Swap these controls?</p>
      <div class="settings-actions">
        <button type="button" @click="completeDrop()">Swap</button>
      </div>
    </SettingsDialog>

    <SettingsDialog v-if="settingsOpen && !openSubgrid" title="Grid settings" @close="resizeGrid">
      <form class="settings-form" @submit.prevent="resizeGrid">
        <div class="settings-dimensions grid-dimensions">
          <NumericSetting v-model="layout.columns" label="Columns" :min="Math.max(1, ...layout.items.map((item) => item.x + item.width))" :max="MAX_GRID_COLUMNS" integer />
          <NumericSetting v-model="layout.rows" label="Rows" :min="Math.max(1, ...layout.items.map((item) => item.y + item.height))" :max="MAX_GRID_ROWS" integer />
        </div>
        <p v-if="message" class="grid-message" role="alert">{{ message }}</p>
      </form>
    </SettingsDialog>

    <SettingsDialog v-if="addPosition" class="add-control-dialog" :title="presetPickerOpen ? 'Add SubGrid preset' : 'Add control'" @close="addPosition = null">
      <p class="control-picker-hint">{{ presetPickerOpen ? 'Choose a SubGrid preset to add.' : 'Choose a control to add to your grid.' }}</p>
      <p v-if="message" class="grid-message" role="alert">{{ message }}</p>
      <template v-if="presetPickerOpen">
      <PresetFilters v-model:search="presetSearch" v-model:category="presetCategory"
        v-model:sort="presetSort" v-model:direction="presetDirection" />
      <div class="control-picker preset-picker-list">
        <button type="button" class="control-picker-button" @click="presetPickerOpen = false">Back</button>
        <button v-for="entry in visibleSubgridPresets" :key="`${entry.source}:${entry.preset.id}`"
          type="button" class="control-picker-button" :disabled="presetAdding" @click="addSubgridPreset(entry.preset, entry.source)">
          <span><strong>{{ entry.name }}</strong><small>{{ entry.selected ? 'Selected · ' : '' }}{{ entry.source === 'factory' ? 'Factory' : 'User' }}</small></span>
        </button>
        <p v-if="factoryPresetsLoading" role="status">Loading factory presets…</p>
        <p v-if="factoryPresetsError" role="alert">{{ factoryPresetsError }}</p>
        <button v-if="factoryPresetsError" type="button" class="control-picker-button" @click="openPresetPicker">Retry factory presets</button>
        <p v-if="!factoryPresetsLoading && !factoryPresetsError && !visibleSubgridPresets.length">No matching SubGrid presets.</p>
      </div>
      </template>
      <div v-else class="control-picker">
        <button v-if="presetStore" type="button" class="control-picker-button" @click="openPresetPicker">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h11v11H3zM3 9.5h11M8.5 4v11M18 13v8M14 17h8" /></svg>
          <span><strong>Add preset</strong><small>Personal and factory SubGrids</small></span>
        </button>
        <template v-for="control in controlTypes" :key="control.type">
          <button v-if="control.type === 'sub-grid' && subGridClipboard" type="button" class="control-picker-button" @click="pasteSubGrid">
            <span><strong>Paste SubGrid</strong><small>{{ subGridClipboard.title }}</small></span>
          </button>
          <button type="button" class="control-picker-button" @click="chooseControlType(control.type)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="control.icon" /></svg>
            <span><strong>{{ control.label }}</strong><small>{{ control.description }}</small></span>
          </button>
        </template>
      </div>
    </SettingsDialog>

    <GridControlSettingsDialog v-if="selectedControl" :draft="selectedControl" :display-item="selectedDisplay" :selected-id="selectedId" :new-control="newControl" :layout="layout" :root-layout="rootLayout ?? layout" :bpm="bpm" :banks="banks" :bank-id="bankId" :nested="!!parentAudioInput" :owner-settings="ownerSettings" :boundary-audio="parentAudioPorts"
      :loop-playhead-source="selectedLoopPlayheadSource"
      :message="message" @update:message="message = $event"
      @save="saveItem"
      @arm-change="selectedControl?.type === 'sequenced-loop' && setLoopArmed(selectedControl, $event)"
      @setting-change="selectedId && recordSettingChange(selectedId, $event)"
      @setting-activity="setSettingGesture"
      @open-sub-grid="enterSubgrid"
      @remove="removeItem" @remove-wire="removeWire" @change-type="changeType" />
    <SequencedLoopSettingsPanel v-if="widgetEditorLoop && widgetEditor" :draft="widgetEditorLoop" :layout="layout" :banks="banks" :bank-id="bankId"
      editor-only :editor-clip-index="widgetEditor.index" :playhead-source="widgetEditorPlayheadSource"
      @update:editor-clip-index="widgetEditor.index = $event" @close-editor="widgetEditor = null" />
    <SettingsDialog v-if="wirePair && sourceItem && targetItem" :title="wireReplug ? 'Reconnect wire' : 'Connect controls'" @close="cancelReplug">
      <form class="settings-form" @submit.prevent="connectWire">
        <p>{{ sourceItem.label }} → {{ targetItem.label }}</p>
        <label>Source output
          <select v-model="wireOutput" required>
            <option value="">Choose an output</option>
            <option v-for="parameter in availableOutputs" :key="parameter.id" :value="parameter.id">{{ parameter.label }}</option>
          </select>
        </label>
        <label>Destination input
          <select v-model="wireInput" required :disabled="!wireOutput">
            <option value="">Choose an input</option>
            <option v-for="parameter in availableTargets" :key="parameter.id" :value="parameter.id">{{ parameter.label }}</option>
          </select>
        </label>
        <div v-if="wireDraft && canSetModulationAmount(wireDraft)" class="wire-entry">
          <div class="wire-entry-heading">
            <span class="wire-entry-label">Mapping</span>
            <ConnectionMapping :layout="layout" :connection="wireDraft" :label="connectionLabel(wireDraft)"
              draft @error="message = $event" />
          </div>
        </div>
        <p v-if="!availableOutputs.length" class="grid-message">No compatible connection is available between these controls.</p>
        <p v-if="message" class="grid-message" role="alert">{{ message }}</p>
        <div class="settings-actions">
          <button type="submit" :disabled="!wireInput">{{ wireReplug ? 'Reconnect' : 'Connect' }}</button>
        </div>
      </form>
    </SettingsDialog>
  </div>
</template>

