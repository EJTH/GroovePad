// Copyright (C) 2026 DON:E (Elias Toft Hansen)
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { InstrumentType } from './instruments/types'
import { InstrumentFactory } from './instruments'
import { PIANO_ROOT_NOTES, scaleNote, scales, type PianoRootNote } from './music'

export type GridItemType =
  | 'pad'
  | 'knob'
  | 'lfo'
  | 'mod-wheel'
  | 'piano-roll'
  | 'arpeggiator'
  | 'instrument-pad'
  | 'output-selector'
  | 'midi-in'
  | 'midi-out'
  | 'sequenced-loop'
  | 'sub-grid'
  | 'tone-element'

interface GridItemBase {
  id: string
  label: string
  x: number
  y: number
  width: number
  height: number
  orientation?: 'horizontal' | 'vertical'
}

export interface PadSettings {
  color: string
}

export interface InstrumentPadSettings {
  color: string
  instrumentType: InstrumentType
  mode: 'trigger' | 'toggle'
  chokeGroup?: number
  muted?: boolean
  instrumentParams: Record<string, any>
}

export interface KnobSettings {
  color: string
  min: number
  max: number
  defaultValue: number
  value: number
  step: number
  unit: string
  recordAutomation: boolean
}

export interface LfoSettings {
  color: string
  waveform: 'sine' | 'saw' | 'square'
  rateMode: 'free' | 'sync'
  rate: number
  depth: number
  offset: number
  smoothness: number
}

export interface ModWheelSettings { depth: number; autoCenter: boolean; recordAutomation: boolean }
export type Scale = 'chromatic' | 'major' | 'minor' | 'dorian' | 'phrygian' | 'lydian' | 'mixolydian' | 'locrian' | 'major-pentatonic' | 'minor-pentatonic' | 'blues'
export type TempoDivision = '1/1' | '3/4' | '1/2' | '1/4' | '1/8' | '1/16' | '1/32'
export type ToolMode = 'edit' | 'duplicate' | 'wire' | 'volume' | 'repeat' | null
export type RepeatDivision = '1/4' | '1/8' | '1/16' | '1/32'
export type PianoRollStyle = 'pads' | 'whites-blacks' | 'glide-strip'
export interface PianoRollSettings { color: string; octaves: number; rootNote: PianoRootNote; octaveTranspose: number; scale: Scale; orientation: 'horizontal' | 'vertical'; numRows: number; style: PianoRollStyle; pressureMode: 'pressure' | 'position' }
export function validPianoRollNoteRange(scale: unknown, rootNote: unknown, octaves: unknown, octaveTranspose: unknown, numRows: unknown, style: unknown) {
  if (typeof scale !== 'string' || !Object.prototype.hasOwnProperty.call(scales, scale) ||
    typeof rootNote !== 'string' || !PIANO_ROOT_NOTES.includes(rootNote as PianoRootNote) ||
    typeof octaves !== 'number' || !Number.isSafeInteger(octaves) ||
    typeof octaveTranspose !== 'number' || !Number.isSafeInteger(octaveTranspose) ||
    typeof numRows !== 'number' || !Number.isSafeInteger(numRows)) return false
  const degreeCount = (style === 'whites-blacks' ? 12 : scales[scale as Scale].length) * octaves * numRows
  if (degreeCount < 1) return false
  const lastNoteOffset = style === 'whites-blacks'
    ? degreeCount - 1
    : scaleNote(scale as Scale, degreeCount - 1, rootNote as PianoRootNote)
  const firstNote = 48 + octaveTranspose * 12 + (style === 'whites-blacks' ? 0 : PIANO_ROOT_NOTES.indexOf(rootNote as PianoRootNote))
  return firstNote >= 0 && firstNote + lastNoteOffset <= 127
}

export function validPianoRollSettings(settings: PianoRollSettings) {
  return Number.isSafeInteger(settings.numRows) && settings.numRows >= 1 && settings.numRows <= 8 &&
    Number.isSafeInteger(settings.octaves) && settings.octaves >= 1 && settings.octaves <= 3 &&
    Number.isSafeInteger(settings.octaveTranspose) && settings.octaveTranspose >= -3 && settings.octaveTranspose <= 3 &&
    ['pads', 'whites-blacks', 'glide-strip'].includes(settings.style) &&
    validPianoRollNoteRange(settings.scale, settings.rootNote, settings.octaves, settings.octaveTranspose, settings.numRows, settings.style)
}
export interface ArpeggiatorSettings { color: string; enabled: boolean; style: 'up' | 'down' | 'up-down' | 'random'; rate: TempoDivision; distance: number; steps: number; gate: number; scale: Scale }
export interface HeldNote { note: number; velocity: number; count: number; bend?: number }
export interface OutputSelectorSettings { index: number; baseIndex?: number }
export interface MidiLearnedOutput {
  id: string
  kind: 'cc' | 'note'
  channel: number
  number: number
  label: string
  outputNote?: number
}
export interface MidiSettings { deviceId: string; channel: number }
export interface MidiInputSettings extends MidiSettings { learned?: MidiLearnedOutput[] }
export function midiLearnedId(kind: MidiLearnedOutput['kind'], channel: number, number: number) {
  return `midi-${kind}-${channel}-${number}`
}
export interface LoopNote { bankId?: string; instrumentId: string; sourceParameter?: string; note: number; velocity: number; bend?: number; position: number; duration: number }
export interface LoopAutomation { bankId?: string; sourceId: string; parameter: string; value: number; active?: boolean; position: number }
export type LoopRow = { kind: 'note'; bankId?: string; instrumentId: string; sourceParameter?: string; note: number } |
  { kind: 'automation'; bankId?: string; sourceId: string; parameter: string }
export type LoopQuantize = '1/4' | '1/8' | '1/16' | '1/32'
export const LOOP_QUANTIZE_VALUES: LoopQuantize[] = ['1/4', '1/8', '1/16', '1/32']
export const DEFAULT_LOOP_QUANTIZE: LoopQuantize = '1/32'
export function nextLoopQuantize(value: LoopQuantize): LoopQuantize {
  return LOOP_QUANTIZE_VALUES[(LOOP_QUANTIZE_VALUES.indexOf(value) + 1) % LOOP_QUANTIZE_VALUES.length]!
}
export function migrateLoopQuantization(layout: unknown): void {
  if (!layout || typeof layout !== 'object' || !('items' in layout) || !Array.isArray(layout.items)) return
  for (const item of layout.items) {
    if (!item || typeof item !== 'object' || !('type' in item) || !('settings' in item) ||
      !item.settings || typeof item.settings !== 'object') continue
    const settings = item.settings
    if (item.type === 'sequenced-loop' && (!('quantize' in settings) || settings.quantize === undefined || settings.quantize === 'off')) {
      Object.assign(settings, { quantize: DEFAULT_LOOP_QUANTIZE })
    }
    if (item.type === 'sub-grid' && 'layout' in settings) migrateLoopQuantization(settings.layout)
  }
}
export const LOOP_WIDGET_BUTTONS = [
  { id: 'play', label: 'Play/Pause', defaultVisible: true },
  { id: 'arm', label: 'Arm Recording', defaultVisible: true },
  { id: 'clear', label: 'Clear clip', defaultVisible: true },
  { id: 'clone', label: 'Clone clip', defaultVisible: false },
  { id: 'next', label: 'Next clip', defaultVisible: false },
  { id: 'previous', label: 'Previous clip', defaultVisible: false },
  { id: 'editor', label: 'Open Editor', defaultVisible: false },
  { id: 'quantize', label: 'Quantization', defaultVisible: false },
] as const
export type LoopWidgetButton = typeof LOOP_WIDGET_BUTTONS[number]['id']
export type LoopWidgetButtons = Record<LoopWidgetButton, boolean>
export function defaultLoopWidgetButtons(): LoopWidgetButtons {
  return Object.fromEntries(LOOP_WIDGET_BUTTONS.map((button) => [button.id, button.defaultVisible])) as LoopWidgetButtons
}
export function loopWidgetButtonVisible(settings: SequencedLoopSettings, id: LoopWidgetButton) {
  return settings.widgetButtons?.[id] ?? LOOP_WIDGET_BUTTONS.find((button) => button.id === id)!.defaultVisible
}
export const MAX_LOOP_CLIP_INDEX = 15
export interface SequencedLoopSettings {
  color: string
  volume?: number
  muted?: boolean
  barLength: number
  clipIndex: number
  armed: boolean
  playing?: boolean
  countIn: boolean // Retained for compatibility with saved projects; ignored during playback.
  metronome: boolean
  syncMode: 'immediate' | 'sync'
  quantize: LoopQuantize
  recordScope: 'bank' | 'all'
  clips: Record<string, LoopNote[]>
  automation: Record<string, LoopAutomation[]>
  mutedRows?: Record<string, LoopRow[]>
  widgetButtons?: LoopWidgetButtons
}

export interface ExposedPort {
  id: string
  name: string
  kind: 'audio' | 'note' | 'numeric'
  direction: 'input' | 'output'
  sourceParameter?: string
  targetParameter?: string
  itemId?: string
  parameterId?: string
}

export interface SubGridSettings {
  presetId?: string
  layout: GridLayout
  exposedPorts: ExposedPort[]
  surfaceItemIds: string[]
}

export type ToneElementKind = 'oscillator' | 'noise' | 'filter' | 'gain' | 'delay' | 'reverb' | 'envelope' | 'mixer'
export type ToneNotePriority = 'last' | 'highest' | 'lowest'

export interface ToneElementSettings {
  elementType: ToneElementKind
  color: string
  muted?: boolean
  bypassed?: boolean
  tapMode?: 'mute' | 'bypass'
  showBypass?: boolean
  frequency: number
  detune: number
  cutoff: number
  gain: number
  delayTime: number
  delaySync?: boolean
  delayDivision?: TempoDivision
  feedback: number
  decay: number
  attack: number
  sustain: number
  release: number
  oscillatorType: 'sine' | 'triangle' | 'square' | 'sawtooth'
  noiseType: 'white' | 'pink' | 'brown'
  noteMode: 'gated' | 'continuous' | 'always-on'
  notePriority: ToneNotePriority
  polyphony: number
  audioFrom: 'auto' | 'wires' | 'bank-pre-fx' | 'bank-post-fx' | 'main-pre-fx' | 'main-post-fx'
  audioTo: 'auto' | 'wires' | 'bank-out' | 'main-out'
  routeMode: 'insert' | 'parallel'
  mixerChannels?: Record<string, MixerChannelSettings>
  showVisualizer?: boolean
  showKnobs?: boolean
}

export interface MixerChannelSettings {
  volume: number
  pan: number
  solo: boolean
}

export type GridItem = GridItemBase & (
  | { type: 'pad'; settings: PadSettings }
  | { type: 'knob'; settings: KnobSettings }
  | { type: 'lfo'; settings: LfoSettings }
  | { type: 'mod-wheel'; settings: ModWheelSettings }
  | { type: 'piano-roll'; settings: PianoRollSettings }
  | { type: 'arpeggiator'; settings: ArpeggiatorSettings }
  | { type: 'instrument-pad'; settings: InstrumentPadSettings }
  | { type: 'output-selector'; settings: OutputSelectorSettings }
  | { type: 'midi-in'; settings: MidiInputSettings }
  | { type: 'midi-out'; settings: MidiSettings }
  | { type: 'sequenced-loop'; settings: SequencedLoopSettings }
  | { type: 'sub-grid'; settings: SubGridSettings }
  | { type: 'tone-element'; settings: ToneElementSettings }
)

export interface ParameterOutput {
  parameter: string
  value: number
  time?: number
  delta?: number
  active?: boolean
  on?: boolean
  velocity?: number
  bend?: number
  user?: boolean
  pointer?: boolean
  wheelPosition?: number
}

export const DEFAULT_GRID_COLOR = '#b8d986'
export const DEFAULT_PIANO_COLOR = DEFAULT_GRID_COLOR

export function createControl(id: string, x: number, y: number, type: GridItemType, instrumentType?: InstrumentType): GridItem {
  const base = { id, x, y, width: 1, height: 1, orientation: 'horizontal' as const }
  switch (type) {
    case 'pad': return { ...base, type, label: 'Pad', settings: { color: '#b8d986' } }
    case 'knob': return { ...base, type, label: 'Knob', settings: { color: '#83c9bb', min: 0, max: 127, defaultValue: 64, value: 64, step: 1, unit: '', recordAutomation: true } }
    case 'lfo': return { ...base, type, label: 'LFO', settings: { color: DEFAULT_GRID_COLOR, waveform: 'sine', rateMode: 'free', rate: 1, depth: 1, offset: 0, smoothness: 0 } }
    case 'mod-wheel': return { ...base, type, label: 'Mod Wheel', settings: { depth: 1, autoCenter: false, recordAutomation: true } }
    case 'piano-roll': return { ...base, type, label: 'Piano', settings: { color: DEFAULT_PIANO_COLOR, octaves: 1, rootNote: 'C', octaveTranspose: 0, scale: 'chromatic', orientation: 'horizontal', numRows: 1, style: 'pads', pressureMode: 'position' } }
    case 'arpeggiator': return { ...base, type, label: 'Arpeggiator', settings: { color: DEFAULT_GRID_COLOR, enabled: true, style: 'up', rate: '1/8', distance: 12, steps: 0, gate: 0.5, scale: 'chromatic' } }
    case 'output-selector': return { ...base, type, label: 'Output Selector', settings: { index: 0 } }
    case 'midi-in': return { ...base, type, label: 'MIDI IN', settings: { deviceId: '', channel: 0 } }
    case 'midi-out': return { ...base, type, label: 'MIDI OUT', settings: { deviceId: '', channel: 1 } }
    case 'sequenced-loop': return { ...base, type, label: 'Loop sequencer', settings: { color: DEFAULT_GRID_COLOR, barLength: 1, clipIndex: 0, armed: false, countIn: false, metronome: false, syncMode: 'sync', quantize: DEFAULT_LOOP_QUANTIZE, recordScope: 'bank', clips: { 0: [] }, automation: { 0: [] } } }
    case 'sub-grid': return {
      ...base,
      type,
      label: 'SubGrid',
      settings: {
        layout: { columns: 4, rows: 4, items: [], connections: [] },
        exposedPorts: [],
        surfaceItemIds: [],
      },
    }
    case 'tone-element': return {
      ...base,
      type,
      label: 'Oscillator',
      settings: {
        elementType: 'oscillator',
        color: '#83c9bb',
        frequency: 440,
        detune: 0,
        cutoff: 1000,
        gain: 0.8,
        delayTime: 0.25,
        delaySync: false,
        delayDivision: '1/8',
        feedback: 0.25,
        decay: 0.5,
        attack: 0.01,
        sustain: 1,
        release: 0.25,
        oscillatorType: 'sine',
        noiseType: 'white',
        noteMode: 'gated',
        notePriority: 'last',
        polyphony: 1,
        audioFrom: 'auto',
        audioTo: 'auto',
        routeMode: 'insert',
        showVisualizer: true,
        showKnobs: true,
      },
    }
    case 'instrument-pad':
      const iType = instrumentType || 'sample-hit'
      return {
        ...base,
        type,
        label: `${iType} Pad`,
        settings: {
          color: '#ff6b9d',
          instrumentType: iType,
          mode: 'trigger',
          instrumentParams: InstrumentFactory.getDefaultParams(iType),
        },
      }
  }
}

export interface Connection {
  id: string
  sourceId: string
  sourceParameter: string
  targetId: string
  targetParameter: string
  modulationAmount?: number
  modulationMin?: number
  modulationMax?: number
  mappingMode?: 'mod' | 'abs'
  absoluteMin?: number
  absoluteMax?: number
}

export interface GridLayout {
  columns: number
  rows: number
  items: GridItem[]
  connections: Connection[]
}

export function gridScopes(banks: { id: string; title: string; layout: GridLayout }[]) {
  const scopes: { id: string; title: string; layout: GridLayout }[] = []
  function collect(id: string, title: string, layout: GridLayout) {
    scopes.push({ id, title, layout })
    for (const item of layout.items) if (item.type === 'sub-grid') {
      collect(`${id}/${item.id}`, `${title} / ${item.label}`, item.settings.layout)
    }
  }
  for (const bank of banks) collect(bank.id, bank.title, bank.layout)
  return scopes
}

export function sameBankScope(banks: { id: string; title: string; layout: GridLayout }[], first: string, second: string) {
  if (first === second) return true
  return banks.some((bank) => {
    const scopes = gridScopes([bank])
    return scopes.some((scope) => scope.id === first) && scopes.some((scope) => scope.id === second)
  })
}

export function copyGridLayout(layout: GridLayout): GridLayout {
  const idMap = new Map<string, string>()
  const items = layout.items.map((item) => {
    let number = 1
    let nextId = `${item.id}-copy`
    while (idMap.has(nextId) || layout.items.some((candidate) => candidate.id === nextId)) {
      nextId = `${item.id}-copy-${number++}`
    }
    idMap.set(item.id, nextId)
    return copyControl(item, nextId)
  })
  for (const item of items) if (item.type === 'sequenced-loop') {
    for (const notes of Object.values(item.settings.clips)) for (const note of notes) {
      if (!note.bankId) note.instrumentId = idMap.get(note.instrumentId) ?? note.instrumentId
    }
    for (const events of Object.values(item.settings.automation)) for (const event of events) {
      if (!event.bankId) event.sourceId = idMap.get(event.sourceId) ?? event.sourceId
    }
    for (const rows of Object.values(item.settings.mutedRows ?? {})) for (const row of rows) {
      if (row.bankId) continue
      if (row.kind === 'note') row.instrumentId = idMap.get(row.instrumentId) ?? row.instrumentId
      else row.sourceId = idMap.get(row.sourceId) ?? row.sourceId
    }
  }
  for (const item of items) if (item.type === 'tone-element' && item.settings.mixerChannels) {
    item.settings.mixerChannels = Object.fromEntries(Object.entries(item.settings.mixerChannels).map(([key, settings]) => {
      for (const [sourceId, copyId] of idMap) {
        if (key === `item:${sourceId}:out`) return [`item:${copyId}:out`, settings]
        try {
          const parsed: unknown = JSON.parse(key)
          if (Array.isArray(parsed) && parsed[0] === 'port' && parsed[1] === sourceId && parsed[3] === 'out') {
            parsed[1] = copyId
            return [JSON.stringify(parsed), settings]
          }
        } catch {
          continue
        }
      }
      return [key, settings]
    }))
  }
  return {
    columns: layout.columns,
    rows: layout.rows,
    items,
    connections: layout.connections.map((connection) => ({
      ...connection,
      id: `${connection.id}-copy`,
      sourceId: idMap.get(connection.sourceId) ?? connection.sourceId,
      targetId: idMap.get(connection.targetId) ?? connection.targetId,
    })),
  }
}

export const MAX_GRID_COLUMNS = 8
export const MAX_GRID_ROWS = 10

export function isValidPlacement(layout: GridLayout, candidate: GridItem): boolean {
  const { x, y, width, height } = candidate
  if (
    ![x, y, width, height].every(Number.isSafeInteger) ||
    x < 0 || y < 0 || width < 1 || height < 1 ||
    x + width > layout.columns || y + height > layout.rows
  ) return false

  return layout.items.every((item) =>
    item.id === candidate.id ||
    x + width <= item.x || item.x + item.width <= x ||
    y + height <= item.y || item.y + item.height <= y,
  )
}

function deepCopyInstrumentParams(params: Record<string, any>): Record<string, any> {
  const copy: Record<string, any> = {}
  for (const key in params) {
    const value = params[key]
    if (Array.isArray(value)) {
      copy[key] = [...value]
    } else if (value && typeof value === 'object') {
      copy[key] = { ...value }
    } else {
      copy[key] = value
    }
  }
  return copy
}

export function copyControl(item: GridItem, id: string): GridItem {
  switch (item.type) {
    case 'pad': return { ...item, id, settings: { ...item.settings } }
    case 'knob': return { ...item, id, settings: { ...item.settings } }
    case 'lfo': return { ...item, id, settings: { ...item.settings } }
    case 'mod-wheel': return { ...item, id, settings: { ...item.settings } }
    case 'piano-roll': return { ...item, id, settings: { ...item.settings } }
    case 'arpeggiator': return { ...item, id, settings: { ...item.settings } }
    case 'output-selector': return { ...item, id, settings: { ...item.settings } }
    case 'midi-in': return { ...item, id, settings: { ...item.settings,
      ...(item.settings.learned ? { learned: item.settings.learned.map((output) => ({ ...output })) } : {}) } }
    case 'midi-out': return { ...item, id, settings: { ...item.settings } }
    case 'sequenced-loop': return { ...item, id, settings: { ...item.settings,
      clips: Object.fromEntries(Object.entries(item.settings.clips).map(([index, notes]) => [index, notes.map((note) => ({ ...note }))])),
      automation: Object.fromEntries(Object.entries(item.settings.automation).map(([index, events]) => [index, events.map((event) => ({ ...event }))])),
      ...(item.settings.widgetButtons ? { widgetButtons: { ...item.settings.widgetButtons } } : {}),
      ...(item.settings.mutedRows ? { mutedRows: Object.fromEntries(Object.entries(item.settings.mutedRows).map(([index, rows]) => [index, rows.map((row) => ({ ...row }))])) } : {}) } }
    case 'instrument-pad': return { ...item, id, settings: { ...item.settings, instrumentParams: deepCopyInstrumentParams(item.settings.instrumentParams) } }
    case 'sub-grid': {
      const layout = copyGridLayout(item.settings.layout)
      const ids = new Map(item.settings.layout.items.map((child, index) => [child.id, layout.items[index]!.id]))
      return {
        ...item, id,
        settings: {
          ...item.settings, layout,
          exposedPorts: item.settings.exposedPorts.map((port) => ({
            ...port, ...(port.itemId ? { itemId: ids.get(port.itemId) ?? port.itemId } : {}),
          })),
          surfaceItemIds: item.settings.surfaceItemIds.map((childId) => ids.get(childId) ?? childId),
        },
      }
    }
    case 'tone-element': return { ...item, id, settings: { ...item.settings,
      ...(item.settings.mixerChannels ? { mixerChannels: Object.fromEntries(Object.entries(item.settings.mixerChannels)
        .map(([key, settings]) => [key, { ...settings }])) } : {}) } }
  }
}

export function canSwapItems(layout: GridLayout, first: GridItem, second: GridItem): boolean {
  if (first.id === second.id) return false
  const remaining = layout.items.filter((item) => item.id !== first.id && item.id !== second.id)
  const movedFirst = { ...first, x: second.x, y: second.y }
  const movedSecond = { ...second, x: first.x, y: first.y }
  const temporary = { ...layout, items: remaining }
  return isValidPlacement(temporary, movedFirst) &&
    isValidPlacement({ ...temporary, items: [...remaining, movedFirst] }, movedSecond)
}

export function canResizeGrid(layout: GridLayout, columns: number, rows: number): boolean {
  return Number.isSafeInteger(columns) && columns > 0 && columns <= MAX_GRID_COLUMNS &&
    Number.isSafeInteger(rows) && rows > 0 && rows <= MAX_GRID_ROWS &&
    layout.items.every((item) => item.x + item.width <= columns && item.y + item.height <= rows)
}
