// Copyright (C) 2026 DON:E (Elias Toft Hansen)
// SPDX-License-Identifier: AGPL-3.0-or-later

import { onBeforeUnmount, watch } from 'vue'
import * as Tone from 'tone'
import type { GridItem, GridLayout, ParameterOutput } from '../grid'
import { acquireMidiOutput, midiAccess, midiRevision, MidiInputNotes, reportMidiError } from '../midi'

export function useGridMidi(layout: () => GridLayout, emit: (item: GridItem, output: ParameterOutput) => void) {
  const inputs = new Map<string, { port: MIDIInput; channel: number; notes: MidiInputNotes }>()
  const outputs = new Map<string, { port: MIDIOutput; channel: number; notes: ReturnType<typeof acquireMidiOutput> }>()

  const stop = watch(() => [
    midiAccess.value, midiRevision.value,
    ...layout().items.filter((item) => item.type === 'midi-in' || item.type === 'midi-out')
      .map((item) => `${item.id}\0${item.type}\0${item.settings.deviceId}\0${item.settings.channel}\0${
        item.type === 'midi-in' ? JSON.stringify(item.settings.learned ?? []) : ''}`),
  ], () => {
    const access = midiAccess.value
    const inputIds = new Set<string>()
    const outputIds = new Set<string>()
    for (const item of layout().items) {
      if (item.type === 'midi-in') {
        inputIds.add(item.id)
        const port = access?.inputs.get(item.settings.deviceId)
        const current = inputs.get(item.id)
        if (current && (current.port !== port || port?.state !== 'connected' || current.channel !== item.settings.channel)) {
          current.notes.dispose()
          inputs.delete(item.id)
        }
        if (!inputs.has(item.id) && port?.state === 'connected') {
          const id = item.id
          inputs.set(id, { port, channel: item.settings.channel, notes: new MidiInputNotes(port, item.settings.channel, (output) => {
            const source = layout().items.find((entry) => entry.id === id)
            if (source?.type === 'midi-in') emit(source, output)
          }, reportMidiError, () => {
            const source = layout().items.find((entry) => entry.id === id)
            return source?.type === 'midi-in' ? source.settings.learned ?? [] : []
          }) })
        }
        inputs.get(item.id)?.notes.reconcile()
      } else if (item.type === 'midi-out') {
        outputIds.add(item.id)
        const port = access?.outputs.get(item.settings.deviceId)
        const current = outputs.get(item.id)
        if (current && (current.port !== port || port?.state !== 'connected' || current.channel !== item.settings.channel)) {
          current.notes.dispose()
          outputs.delete(item.id)
        }
        if (!outputs.has(item.id) && port?.state === 'connected') {
          outputs.set(item.id, { port, channel: item.settings.channel,
            notes: acquireMidiOutput(port, item.settings.channel, () => Tone.immediate()) })
        }
      }
    }
    for (const [id, input] of inputs) if (!inputIds.has(id)) { input.notes.dispose(); inputs.delete(id) }
    for (const [id, output] of outputs) if (!outputIds.has(id)) { output.notes.dispose(); outputs.delete(id) }
  }, { flush: 'sync', immediate: true })

  onBeforeUnmount(() => {
    stop()
    for (const input of inputs.values()) input.notes.dispose()
    for (const output of outputs.values()) output.notes.dispose()
  })

  return {
    note: (targetId: string, sourceId: string, output: ParameterOutput) => outputs.get(targetId)?.notes.note(sourceId, output),
    releaseWire: (id: string) => { for (const output of outputs.values()) output.notes.releaseSource(`wire:${id}`) },
  }
}
