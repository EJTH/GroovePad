import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { Connection, GridItem, GridLayout, HeldNote, ParameterOutput, SubGridSettings } from '../grid'
import { inputs, selectedSelectorWire } from '../parameters'
import {
  modulationOffset,
  normalizeSignal,
  numericSignal,
  selectorNumericValue,
  signalSource,
  type BoundaryNumeric,
  type NumericSignal,
} from '../modulation'
import { noteName } from '../music'

interface SelectorFlash {
  sourceId: string
  targetId: string
  sequence: number
}

export function useGridSelectorRouting(options: {
  layout: () => GridLayout
  ownerSettings: () => SubGridSettings | undefined
  connectedPorts: () => string[] | undefined
  resolvedBoundaryNumeric: () => BoundaryNumeric[]
  effectiveSignals: () => ReadonlyMap<string, number>
  displayItems: () => GridItem[]
  boundaryOutputs: Map<string, NumericSignal>
  boundaryNotes: () => ReadonlyMap<string, { targetId: string; targetParameter: string }>
  receivedNotes: (id: string) => HeldNote[]
  selectorNotes: Map<string, number>
  routeNote: (sourceId: string, output: ParameterOutput, selectedOverride?: Connection | null) => void
}) {
  const selectorPortWires = computed(() => {
    const layout = options.layout()
    const used = new Set(layout.connections.map((wire) => wire.id))
    return (options.ownerSettings()?.exposedPorts ?? []).flatMap((port) => {
      const item = layout.items.find((entry) => entry.id === port.itemId)
      if (item?.type !== 'output-selector' || port.direction !== 'output' || !port.parameterId ||
        !options.connectedPorts()?.includes(port.id)) return []
      let id = `exposed:${port.id}`
      while (used.has(id)) id += ':'
      used.add(id)
      return [{ id, sourceId: item.id, sourceParameter: port.parameterId, targetId: '', targetParameter: port.id }]
    })
  })
  const modulationLayout = computed(() => {
    const layout = options.layout()
    return { ...layout, connections: [...layout.connections, ...selectorPortWires.value] }
  })
  const selectorFlash = ref<SelectorFlash | null>(null)
  let selectorFlashSequence = 0
  let selectorFlashTimer: ReturnType<typeof setTimeout> | undefined
  let started = false
  onBeforeUnmount(() => clearTimeout(selectorFlashTimer))

  function selectorDestination(item: GridItem) {
    const wire = selectedSelectorWire(modulationLayout.value.connections, item)
    const port = wire && selectorPortWires.value.some((entry) => entry.id === wire.id)
      ? options.ownerSettings()?.exposedPorts.find((entry) => entry.id === wire.targetParameter) : undefined
    if (port) return `Parent / ${port.name}`
    const target = wire && options.layout().items.find((entry) => entry.id === wire.targetId)
    const input = target && inputs(target).find((parameter) => parameter.id === wire?.targetParameter)
    return target && input ? `${target.label} / ${input.label}` : 'No destination'
  }

  function numericWireValue(wire: Connection) {
    const boundary = options.resolvedBoundaryNumeric()
    const external = boundary.find((entry) => entry.wire === wire ||
      (entry.wire.id === wire.id && entry.wire.targetId === wire.targetId && entry.wire.targetParameter === wire.targetParameter))
    const signal = external?.signal ?? numericSignal(modulationLayout.value, wire, options.effectiveSignals(),
      (id) => options.displayItems().find((entry) => entry.id === id), boundary, options.boundaryOutputs)
    if (!signal) return undefined
    const offset = modulationOffset(wire, signal)
    return offset === undefined ? signal.value : selectorNumericValue(wire, signal, normalizeSignal(signal.value, signal.min, signal.max) * 127)
  }

  function selectorInputValue(wire: Connection, externalSignal?: BoundaryNumeric['signal']) {
    const signal = externalSignal ?? numericSignal(modulationLayout.value, wire, options.effectiveSignals(),
      (id) => options.displayItems().find((entry) => entry.id === id),
      options.resolvedBoundaryNumeric(), options.boundaryOutputs)
    if (!signal) return undefined
    const target = options.layout().items.find((item) => item.id === wire.targetId)
    const count = modulationLayout.value.connections.filter((connection) => connection.sourceId === wire.targetId).length
    const base = target?.type === 'output-selector' && count
      ? ((target.settings.baseIndex ?? target.settings.index) % count + 0.5) * 128 / count : 0
    return selectorNumericValue(wire, signal, base)
  }

  function selectorValue(item: GridItem) {
    const boundary = options.resolvedBoundaryNumeric()
    const incoming = options.layout().connections.find((wire) => wire.targetId === item.id && wire.targetParameter !== 'selection') ??
      boundary.find((entry) => entry.wire.targetId === item.id && entry.wire.targetParameter === 'value')?.wire
    if (!incoming && [...options.boundaryNotes().values()].some((note) => note.targetId === item.id)) {
      const note = options.receivedNotes(item.id).at(-1)?.note
      return note === undefined ? 'No signal' : noteName(note)
    }
    if (!incoming) return 'No signal'
    if (incoming.targetParameter === 'note') {
      const note = options.selectorNotes.get(item.id)
      return note === undefined ? 'No signal' : noteName(note)
    }
    const value = numericWireValue(incoming)
    return value === undefined ? 'No signal' : Number(value.toPrecision(10)).toString()
  }

  function setSelectorIndex(item: GridItem, index: number, userInitiated = false) {
    if (item.type !== 'output-selector') return
    const count = modulationLayout.value.connections.filter((wire) => wire.sourceId === item.id).length
    if (userInitiated && count) item.settings.baseIndex = index
    if (!count || item.settings.index % count === index) return
    const notes = options.receivedNotes(item.id)
    for (const note of notes) for (let i = 0; i < note.count; i++) {
      options.routeNote(item.id, { parameter: 'note', value: note.note, on: false, velocity: note.velocity })
    }
    item.settings.index = index
    const selected = selectedSelectorWire(modulationLayout.value.connections, item)
    if (selected && selected.targetId && userInitiated) {
      selectorFlash.value = { sourceId: item.id, targetId: selected.targetId, sequence: ++selectorFlashSequence }
      clearTimeout(selectorFlashTimer)
      selectorFlashTimer = setTimeout(() => { selectorFlash.value = null }, 900)
    } else if (!userInitiated && selectorFlash.value?.sourceId === item.id) {
      clearTimeout(selectorFlashTimer)
      selectorFlash.value = null
    }
    for (const note of notes) for (let i = 0; i < note.count; i++) {
      options.routeNote(item.id, { parameter: 'note', value: note.note, on: true, velocity: note.velocity, bend: note.bend })
    }
  }

  function advanceSelector(item: GridItem) {
    const original = options.layout().items.find((entry) => entry.id === item.id)
    if (!original || original.type !== 'output-selector') return
    const count = modulationLayout.value.connections.filter((wire) => wire.sourceId === item.id).length
    if (count < 2) return
    setSelectorIndex(original, (original.settings.index + 1) % count, true)
  }

  function start() {
    if (started) return
    started = true
    watch(() => options.layout().items.filter((item) => item.type === 'output-selector').map((item) => {
      const wires = modulationLayout.value.connections.filter((wire) => wire.sourceId === item.id)
      return { id: item.id, wires, selected: wires[item.settings.index % wires.length] }
    }), (current, previous) => {
      for (const entry of current) {
        const old = previous?.find((item) => item.id === entry.id)
        if (!old || JSON.stringify(old.wires.map((wire) => wire.id)) === JSON.stringify(entry.wires.map((wire) => wire.id)) ||
          old.selected?.id === entry.selected?.id) continue
        for (const note of options.receivedNotes(entry.id)) for (let i = 0; i < note.count; i++) {
          if (old.selected) options.routeNote(entry.id,
            { parameter: 'note', value: note.note, on: false, velocity: note.velocity }, old.selected)
          if (entry.selected) options.routeNote(entry.id,
            { parameter: 'note', value: note.note, on: true, velocity: note.velocity, bend: note.bend }, entry.selected)
        }
      }
    }, { flush: 'sync' })

    watch(() => options.layout().items.filter((item) => item.type === 'output-selector').map((item) => {
      const external = options.resolvedBoundaryNumeric().find((entry) =>
        entry.wire.targetId === item.id && entry.wire.targetParameter === 'selection')
      const wire = options.layout().connections.find((entry) =>
        entry.targetId === item.id && entry.targetParameter === 'selection') ?? external?.wire
      const origin = wire && !external ? signalSource(modulationLayout.value, wire) : undefined
      return { id: item.id, wireId: wire?.id, originId: origin?.id, wire,
        value: wire && selectorInputValue(wire, external?.signal) }
    }), (current, previous) => {
      for (const selection of current) {
        const old = previous?.find((entry) => entry.id === selection.id)
        if (old && old.wireId === selection.wireId && old.originId === selection.originId && old.value === selection.value) continue
        const item = options.layout().items.find((entry) => entry.id === selection.id)
        const count = modulationLayout.value.connections.filter((wire) => wire.sourceId === selection.id).length
        if (!item || item.type !== 'output-selector' || !count) continue
        const wire = selection.wire
        if (selection.value === undefined || !Number.isFinite(selection.value)) {
          if (wire?.mappingMode === 'mod' && item.settings.baseIndex !== undefined) {
            setSelectorIndex(item, item.settings.baseIndex % count)
          }
          continue
        }
        if (wire?.mappingMode === 'mod' && item.settings.baseIndex === undefined) item.settings.baseIndex = item.settings.index
        const value = Math.max(0, Math.min(127, selection.value))
        setSelectorIndex(item, Math.min(count - 1, Math.floor(value * count / 128)))
      }
    }, { immediate: true })
  }

  return {
    selectorPortWires, modulationLayout, selectorFlash,
    selectorDestination, selectorValue, advanceSelector, start,
  }
}
