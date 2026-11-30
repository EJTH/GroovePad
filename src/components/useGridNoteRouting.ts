import { reactive, watch } from 'vue'
import * as Tone from 'tone'
import type { Connection, GridItem, GridLayout, HeldNote, ParameterOutput, SubGridSettings } from '../grid'
import { inputs, selectedSelectorWire } from '../parameters'

export interface BoundaryNote {
  id: string
  portId: string
  note: number
  count: number
  velocity: number
  bend?: number
}

export interface BoundaryNoteEvent {
  sequence: number
  portId: string
  id: string
  note: number
  velocity: number
  bend?: number
  on?: boolean
  time: number
}

type ActiveNote = { count: number; velocity: number; bend?: number; sequence: number }
type ActiveBoundaryNote = BoundaryNote & { targetId: string; targetParameter: string; sequence: number }

export function useGridNoteRouting(options: {
  layout: () => GridLayout
  ownerSettings: () => SubGridSettings | undefined
  boundaryNotes: () => BoundaryNote[] | undefined
  boundaryNoteEvents: () => BoundaryNoteEvent[] | undefined
  modulationConnections: () => Connection[]
  emitBoundaryOutput: (portId: string, output: ParameterOutput) => void
  emitOutput: (itemId: string, output: ParameterOutput) => void
  handleOutput: (item: GridItem, output: ParameterOutput) => void
  midiNote: (targetId: string, sourceId: string, output: ParameterOutput) => void
  recordedNotes: (id: string) => HeldNote[]
  setInstrumentNotes: (id: string, time: number) => void
}) {
  const activeNotes = reactive(new Map<string, ActiveNote>())
  const boundaryActiveNotes = reactive(new Map<string, ActiveBoundaryNote>())
  const noteAudioTimes = reactive(new Map<string, { time: number; sequence: number }>())
  const boundaryNoteEvents = reactive(new Map<string, BoundaryNoteEvent[]>())
  const selectorNotes = reactive(new Map<string, number>())
  let noteSequence = 0
  let boundaryNoteSequence = 0
  let lastBoundaryNoteEvent = 0
  let started = false

  function routeNote(sourceId: string, output: ParameterOutput, selectedOverride?: Connection | null, onlyConnectionId?: string) {
    output = { ...output, time: output.time ?? Tone.immediate() }
    const layout = options.layout()
    const source = layout.items.find((entry) => entry.id === sourceId)
    if (!source) return
    const selected = source.type === 'output-selector'
      ? selectedOverride === undefined ? selectedSelectorWire(options.modulationConnections(), source) : selectedOverride
      : undefined
    for (const port of options.ownerSettings()?.exposedPorts ?? []) {
      if (onlyConnectionId) continue
      if (port.kind === 'note' && port.direction === 'output' && port.itemId === sourceId && port.parameterId === output.parameter) {
        if (source.type === 'output-selector' && !(selected?.targetId === '' && selected.targetParameter === port.id)) continue
        options.emitBoundaryOutput(port.id, output)
      }
    }
    for (const connection of layout.connections) {
      if ((onlyConnectionId && connection.id !== onlyConnectionId) ||
        connection.sourceId !== sourceId || connection.sourceParameter !== output.parameter ||
        (source.type === 'output-selector' && connection.id !== selected?.id)) continue
      const target = layout.items.find((entry) => entry.id === connection.targetId)
      const targetParameter = target && inputs(target).find((parameter) => parameter.id === connection.targetParameter)
      if (!target || !targetParameter) continue
      if (targetParameter.kind !== 'note' ||
        !['pad', 'instrument-pad', 'arpeggiator', 'output-selector', 'tone-element', 'sub-grid', 'midi-out'].includes(target.type)) continue
      const key = `${connection.id}:${output.value}`
      const previous = activeNotes.get(key)
      const count = previous?.count ?? 0
      if (output.on === undefined && (!previous || output.bend === undefined)) continue
      const time = output.time!
      noteAudioTimes.set(target.id, { time, sequence: ++noteSequence })
      if (output.on === undefined) {
        activeNotes.set(key, { ...previous!, bend: output.bend })
      } else if (output.on) {
        activeNotes.set(key, { count: count + 1, velocity: output.velocity ?? 100, bend: output.bend, sequence: ++noteSequence })
      } else if (count > 1) {
        activeNotes.set(key, { ...previous!, count: count - 1 })
      } else {
        activeNotes.delete(key)
      }
      if (target.type === 'midi-out' && (output.on === true || (output.on === false && count > 0))) {
        options.midiNote(target.id, `wire:${connection.id}`, output)
      }
      if (output.on && (target.type === 'pad' || target.type === 'instrument-pad')) {
        options.handleOutput(target, { parameter: 'velocity', value: output.velocity ?? 100, time: output.time })
      }
      if (target.type === 'instrument-pad') options.setInstrumentNotes(target.id, time)
      if (target.type === 'sub-grid') {
        const port = target.settings.exposedPorts.find((entry) => entry.id === connection.targetParameter &&
          entry.kind === 'note' && entry.direction === 'input')
        if (port) {
          const events = boundaryNoteEvents.get(target.id) ?? []
          events.push({
            sequence: ++boundaryNoteSequence,
            portId: port.id,
            id: JSON.stringify(['wire', connection.id, String(output.value)]),
            note: output.value,
            velocity: output.velocity ?? previous?.velocity ?? 100,
            bend: output.bend ?? (output.on === false ? previous?.bend : undefined),
            on: output.on,
            time,
          })
          if (events.length > 32) events.splice(0, events.length - 32)
          boundaryNoteEvents.set(target.id, events)
        }
      }
      if (target.type === 'pad') {
        options.emitOutput(target.id, { parameter: 'note', value: output.value, on: output.on, velocity: output.velocity })
      }
      if (target.type === 'output-selector') {
        if (output.on) selectorNotes.set(target.id, output.value)
        options.emitOutput(target.id, output)
        routeNote(target.id, output)
      }
    }
  }

  function padActive(id: string) {
    const connections = options.layout().connections
    return connections.some((connection) => connection.targetId === id &&
      [...activeNotes.keys()].some((key) => key.startsWith(`${connection.id}:`))) ||
      [...boundaryActiveNotes.values()].some((note) => note.targetId === id && note.targetParameter === 'note')
  }

  function receivedNotes(id: string): HeldNote[] {
    const notes = new Map<number, HeldNote>()
    for (const connection of options.layout().connections) {
      if (connection.targetId !== id || connection.targetParameter !== 'note') continue
      const prefix = `${connection.id}:`
      for (const [key, active] of activeNotes) {
        if (!key.startsWith(prefix)) continue
        const note = Number(key.slice(prefix.length))
        const previous = notes.get(note)
        notes.set(note, { note, count: (previous?.count ?? 0) + active.count, velocity: active.velocity, bend: active.bend })
      }
    }
    for (const active of boundaryActiveNotes.values()) {
      if (active.targetId !== id || active.targetParameter !== 'note') continue
      const previous = notes.get(active.note)
      notes.set(active.note, { note: active.note, count: (previous?.count ?? 0) + active.count, velocity: active.velocity, bend: active.bend })
    }
    return [...notes.values()].sort((a, b) => a.note - b.note)
  }

  function receivedToneNotes(id: string): HeldNote[] {
    const notes: { note: HeldNote; sequence: number }[] = []
    for (const connection of options.layout().connections) {
      if (connection.targetId !== id || connection.targetParameter !== 'note') continue
      const prefix = `${connection.id}:`
      for (const [key, active] of activeNotes) {
        if (!key.startsWith(prefix)) continue
        notes.push({ note: { note: Number(key.slice(prefix.length)), count: active.count,
          velocity: active.velocity, bend: active.bend }, sequence: active.sequence })
      }
    }
    for (const active of boundaryActiveNotes.values()) {
      if (active.targetId === id && active.targetParameter === 'note') notes.push({
        note: { note: active.note, count: active.count, velocity: active.velocity, bend: active.bend },
        sequence: active.sequence,
      })
    }
    return notes.sort((a, b) => a.sequence - b.sequence).map((entry) => entry.note)
  }

  function boundaryNotesForSubGrid(id: string): BoundaryNote[] {
    const notes: BoundaryNote[] = []
    for (const connection of options.layout().connections) {
      if (connection.targetId !== id) continue
      const prefix = `${connection.id}:`
      for (const [key, active] of activeNotes) {
        if (!key.startsWith(prefix)) continue
        notes.push({ id: JSON.stringify(['wire', connection.id, key.slice(prefix.length)]),
          portId: connection.targetParameter, note: Number(key.slice(prefix.length)), count: active.count,
          velocity: active.velocity, bend: active.bend })
      }
    }
    for (const [key, active] of boundaryActiveNotes) {
      if (active.targetId === id) notes.push({ id: JSON.stringify(['boundary', key]), portId: active.targetParameter,
        note: active.note, count: active.count, velocity: active.velocity, bend: active.bend })
    }
    return notes
  }

  function start() {
    if (started) return
    started = true
    watch(() => options.boundaryNotes() ?? [], (incoming) => {
      const next = new Map<string, Omit<ActiveBoundaryNote, 'sequence'>>()
      for (const note of incoming) {
        const port = options.ownerSettings()?.exposedPorts.find((entry) => entry.id === note.portId &&
          entry.kind === 'note' && entry.direction === 'input')
        if (!port?.itemId || !port.parameterId) continue
        next.set(JSON.stringify([note.portId, note.id]), { ...note, targetId: port.itemId, targetParameter: port.parameterId })
      }
      for (const key of new Set([...boundaryActiveNotes.keys(), ...next.keys()])) {
        const before = boundaryActiveNotes.get(key)
        const after = next.get(key)
        const target = options.layout().items.find((item) => item.id === (after ?? before)?.targetId)
        const sameTarget = before && after && before.targetId === after.targetId &&
          before.targetParameter === after.targetParameter && before.note === after.note
        const oldCount = sameTarget ? before.count : 0
        const newCount = sameTarget ? after.count : 0
        if (before && (!sameTarget || before.count > newCount)) {
          const oldTarget = options.layout().items.find((item) => item.id === before.targetId)
          if (oldTarget?.type === 'output-selector') {
            for (let i = sameTarget ? newCount : 0; i < before.count; i++) {
              routeNote(oldTarget.id, { parameter: 'note', value: before.note, on: false, velocity: before.velocity })
            }
          }
        }
        if (!after) {
          boundaryActiveNotes.delete(key)
          continue
        }
        boundaryActiveNotes.set(key, { ...after,
          sequence: !sameTarget || after.count > oldCount ? ++noteSequence : before.sequence })
        if (target?.type === 'output-selector') {
          for (let i = sameTarget ? oldCount : 0; i < after.count; i++) {
            routeNote(target.id, { parameter: 'note', value: after.note, on: true, velocity: after.velocity, bend: after.bend })
          }
          if (sameTarget && after.count && before.bend !== after.bend && after.bend !== undefined) {
            routeNote(target.id, { parameter: 'note', value: after.note, bend: after.bend })
          }
        }
        if (target && (target.type === 'pad' || target.type === 'instrument-pad') && after.count > oldCount) {
          options.handleOutput(target, { parameter: 'velocity', value: after.velocity })
        }
      }
    }, { deep: true, immediate: true, flush: 'sync' })

    watch(() => options.boundaryNoteEvents() ?? [], (events) => {
      for (const event of events) {
        if (event.sequence <= lastBoundaryNoteEvent) continue
        lastBoundaryNoteEvent = event.sequence
        const port = options.ownerSettings()?.exposedPorts.find((entry) => entry.id === event.portId &&
          entry.kind === 'note' && entry.direction === 'input')
        if (!port?.itemId || !port.parameterId) continue
        const key = JSON.stringify([event.portId, event.id])
        const previous = boundaryActiveNotes.get(key)
        const target = options.layout().items.find((item) => item.id === port.itemId)
        noteAudioTimes.set(port.itemId, { time: event.time, sequence: ++noteSequence })
        if (event.on === true) {
          boundaryActiveNotes.set(key, {
            id: event.id, portId: event.portId, note: event.note,
            count: (previous?.count ?? 0) + 1, velocity: event.velocity, bend: event.bend,
            targetId: port.itemId, targetParameter: port.parameterId, sequence: ++noteSequence,
          })
        } else if (event.on === false) {
          if (previous && previous.count > 1) boundaryActiveNotes.set(key, { ...previous, count: previous.count - 1 })
          else boundaryActiveNotes.delete(key)
        } else if (previous && event.bend !== undefined) {
          boundaryActiveNotes.set(key, { ...previous, bend: event.bend })
        }
        if (target?.type === 'instrument-pad') {
          options.setInstrumentNotes(target.id, event.time)
        } else if (target?.type === 'midi-out') {
          options.midiNote(target.id, `boundary:${key}`, {
            parameter: 'note', value: event.note, on: event.on, velocity: event.velocity, time: event.time,
          })
        } else if (target?.type === 'output-selector') {
          routeNote(target.id, {
            parameter: 'note', value: event.note, on: event.on, velocity: event.velocity,
            bend: event.bend, time: event.time,
          })
        } else if (target?.type === 'sub-grid') {
          const nestedPort = target.settings.exposedPorts.find((entry) => entry.id === port.parameterId &&
            entry.kind === 'note' && entry.direction === 'input')
          if (nestedPort) {
            const nestedEvents = boundaryNoteEvents.get(target.id) ?? []
            nestedEvents.push({
              ...event, sequence: ++boundaryNoteSequence, portId: nestedPort.id,
              id: JSON.stringify(['boundary', key]),
            })
            if (nestedEvents.length > 32) nestedEvents.splice(0, nestedEvents.length - 32)
            boundaryNoteEvents.set(target.id, nestedEvents)
          }
        }
      }
    }, { deep: true, immediate: true, flush: 'sync' })
  }

  return {
    activeNotes, boundaryActiveNotes, noteAudioTimes, boundaryNoteEvents, selectorNotes,
    routeNote, padActive, receivedNotes, receivedToneNotes, boundaryNotesForSubGrid, start,
  }
}
