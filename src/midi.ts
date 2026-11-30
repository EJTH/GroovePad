// Copyright (C) 2026 DON:E (Elias Toft Hansen)
// SPDX-License-Identifier: AGPL-3.0-or-later

import { ref, shallowRef } from 'vue'
import type { MidiLearnedOutput, ParameterOutput } from './grid'

export const midiAccess = shallowRef<MIDIAccess>()
export const midiRevision = ref(0)
export const midiError = ref('')
export const midiRequesting = ref(false)

export async function enableMidi() {
  if (midiAccess.value || midiRequesting.value) return
  if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
    midiError.value = 'Web MIDI is unavailable. Use a supported browser in a secure context (HTTPS or localhost).'
    return
  }
  midiRequesting.value = true
  midiError.value = ''
  try {
    const access = await navigator.requestMIDIAccess()
    access.addEventListener('statechange', () => { midiRevision.value++ })
    midiAccess.value = access
  } catch (error) {
    midiError.value = `Could not enable MIDI: ${error instanceof Error ? error.message : String(error)}`
  } finally {
    midiRequesting.value = false
  }
}

export function reportMidiError(error: unknown) {
  midiError.value = `MIDI error: ${error instanceof Error ? error.message : String(error)}`
  console.error(midiError.value, error)
}

export class MidiInputNotes {
  private held = new Map<string, { note: number; velocity: number; main: boolean; learned: { id: string; note: number }[] }[]>()
  private activeControls = new Set<string>()
  private input: MIDIInput
  private channel: number
  private emit: (output: ParameterOutput) => void
  private learned: () => readonly MidiLearnedOutput[]

  constructor(input: MIDIInput, channel: number, emit: (output: ParameterOutput) => void, onError: (error: unknown) => void,
    learned: () => readonly MidiLearnedOutput[] = () => []) {
    this.input = input
    this.channel = channel
    this.emit = emit
    this.learned = learned
    input.addEventListener('midimessage', this.receive)
    void input.open().catch(onError)
  }

  private receive = (event: MIDIMessageEvent) => {
    const data = event.data
    if (!data || data.length < 3) return
    const status = data[0]!
    const channel = (status & 15) + 1
    const kind = status & 0xf0
    const note = data[1]!
    const velocity = data[2]!
    if ((this.channel && this.channel !== channel) || note > 127 || velocity > 127) return
    if (kind === 0xb0) {
      for (const output of this.learned()) if (output.kind === 'cc' && output.channel === channel && output.number === note) {
        this.activeControls.add(output.id)
        this.emit({ parameter: output.id, value: velocity })
      }
      return
    }
    if (kind !== 0x80 && kind !== 0x90) return
    const key = `${channel}:${note}`
    const held = this.held.get(key) ?? []
    const on = kind === 0x90 && velocity > 0
    let learned: { id: string; note: number }[]
    let main: boolean
    if (on) {
      learned = this.learned().filter((output) => output.kind === 'note' && output.channel === channel && output.number === note)
        .map((output) => ({ id: output.id, note: output.outputNote ?? output.number }))
      main = learned.length === 0
      held.push({ note, velocity, main, learned })
      this.held.set(key, held)
    } else {
      const attack = held.shift()
      if (!attack) return
      learned = attack.learned
      main = attack.main
      if (!held.length) this.held.delete(key)
    }
    if (main) this.emit({ parameter: 'note', value: note, on, velocity })
    for (const output of learned) this.emit({ parameter: output.id, value: output.note, on, velocity })
  }

  reconcile() {
    const ids = new Set(this.learned().filter((output) => output.kind === 'cc').map((output) => output.id))
    for (const id of this.activeControls) if (!ids.has(id)) {
      this.activeControls.delete(id)
      this.emit({ parameter: id, value: 0, active: false })
    }
  }

  dispose() {
    this.input.removeEventListener('midimessage', this.receive)
    for (const attacks of this.held.values()) for (const { note, velocity, main, learned } of attacks) {
      if (main) this.emit({ parameter: 'note', value: note, on: false, velocity })
      for (const output of learned) this.emit({ parameter: output.id, value: output.note, on: false, velocity })
    }
    this.held.clear()
    for (const id of this.activeControls) this.emit({ parameter: id, value: 0, active: false })
    this.activeControls.clear()
  }
}

export class MidiOutputNotes {
  private held = new Map<string, Map<number, number>>()
  private pending = new Map<ReturnType<typeof setTimeout>, string>()
  private output: MIDIOutput
  private channel: number
  private audioNow: () => number
  private onError: (error: unknown) => void

  constructor(
    output: MIDIOutput,
    channel: number,
    audioNow: () => number,
    onError: (error: unknown) => void,
  ) {
    this.output = output
    this.channel = channel
    this.audioNow = audioNow
    this.onError = onError
  }

  private send(data: number[]) {
    try { this.output.send(data) } catch (error) { this.onError(error) }
  }

  private count(note: number) {
    let count = 0
    for (const notes of this.held.values()) count += notes.get(note) ?? 0
    return count
  }

  note(source: string, event: ParameterOutput) {
    if (event.on === undefined || !Number.isInteger(event.value) || event.value < 0 || event.value > 127) return
    const delay = event.time === undefined ? 0 : Math.max(0, (event.time - this.audioNow()) * 1000)
    if (delay > 0) {
      const timer = setTimeout(() => {
        this.pending.delete(timer)
        this.deliver(source, event)
      }, delay)
      this.pending.set(timer, source)
    } else this.deliver(source, event)
  }

  private deliver(source: string, event: ParameterOutput) {
    const note = event.value
    const notes = this.held.get(source) ?? new Map<number, number>()
    const count = notes.get(note) ?? 0
    if (event.on) {
      notes.set(note, count + 1)
      this.held.set(source, notes)
      const velocity = Math.max(1, Math.min(127, Math.round(event.velocity ?? 100)))
      this.send([0x90 + this.channel - 1, note, velocity])
    } else if (count) {
      if (count > 1) notes.set(note, count - 1)
      else notes.delete(note)
      if (!notes.size) this.held.delete(source)
      if (!this.count(note)) this.send([0x80 + this.channel - 1, note, 0])
    }
  }

  releaseSource(source: string) {
    for (const [timer, owner] of this.pending) if (owner === source) {
      clearTimeout(timer)
      this.pending.delete(timer)
    }
    const notes = this.held.get(source)
    this.held.delete(source)
    if (notes) for (const note of notes.keys()) {
      if (!this.count(note)) this.send([0x80 + this.channel - 1, note, 0])
    }
  }

  dispose() {
    for (const timer of this.pending.keys()) clearTimeout(timer)
    this.pending.clear()
    for (const source of [...this.held.keys()]) this.releaseSource(source)
  }
}

const outputPorts = new WeakMap<MIDIOutput, Map<number, { notes: MidiOutputNotes; users: number }>>()
let outputLeaseId = 0

export function acquireMidiOutput(output: MIDIOutput, channel: number, audioNow: () => number) {
  let channels = outputPorts.get(output)
  if (!channels) { channels = new Map(); outputPorts.set(output, channels) }
  let entry = channels.get(channel)
  if (!entry) {
    entry = { notes: new MidiOutputNotes(output, channel, audioNow, reportMidiError), users: 0 }
    channels.set(channel, entry)
  }
  entry.users++
  const shared = entry
  const portChannels = channels
  const prefix = `${++outputLeaseId}:`
  const sources = new Set<string>()
  return {
    note(source: string, event: ParameterOutput) {
      sources.add(source)
      shared.notes.note(prefix + source, event)
    },
    releaseSource(source: string) {
      sources.delete(source)
      shared.notes.releaseSource(prefix + source)
    },
    dispose() {
      for (const source of sources) shared.notes.releaseSource(prefix + source)
      sources.clear()
      if (--shared.users === 0) {
        shared.notes.dispose()
        portChannels.delete(channel)
      }
    },
  }
}
