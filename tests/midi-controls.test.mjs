import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'

async function modules() {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  return {
    server,
    midi: await server.ssrLoadModule('/src/midi.ts'),
    grid: await server.ssrLoadModule('/src/grid.ts'),
    project: await server.ssrLoadModule('/src/project.ts'),
    routing: await server.ssrLoadModule('/src/components/useGridNoteRouting.ts'),
  }
}

class Input extends EventTarget {
  open() { return Promise.resolve(this) }
  message(...data) {
    const event = new Event('midimessage')
    event.data = Uint8Array.from(data)
    this.dispatchEvent(event)
  }
}

test('MIDI input filters channels, treats zero velocity as note-off and releases held notes', async () => {
  const { server, midi } = await modules()
  try {
    const port = new Input()
    const events = []
    const input = new midi.MidiInputNotes(port, 2, (event) => events.push(event), (error) => { throw error })
    port.message(0x90, 60, 100)
    port.message(0x91, 61, 110)
    port.message(0x91, 61, 0)
    port.message(0x91, 62, 80)
    input.dispose()
    assert.deepEqual(events.map(({ value, on, velocity }) => [value, on, velocity]), [
      [61, true, 110], [61, false, 0], [62, true, 80], [62, false, 80],
    ])
    port.message(0x91, 63, 90)
    assert.equal(events.length, 4)

    const all = []
    const allChannels = new midi.MidiInputNotes(port, 0, (event) => all.push(event), (error) => { throw error })
    port.message(0x90, 60, 100)
    port.message(0x9f, 60, 90)
    allChannels.dispose()
    assert.deepEqual(all.map((event) => event.on), [true, true, false, false])
  } finally { await server.close() }
})

test('MIDI output routes selected channel and releases notes and scheduled events', async () => {
  const { server, midi, grid, routing } = await modules()
  try {
    const messages = []
    const port = { send: (bytes) => messages.push(bytes) }
    const output = new midi.MidiOutputNotes(port, 3, () => 10, (error) => { throw error })
    const source = grid.createControl('in', 0, 0, 'midi-in')
    const target = grid.createControl('out', 1, 0, 'midi-out')
    const wire = { id: 'wire', sourceId: 'in', sourceParameter: 'note', targetId: 'out', targetParameter: 'note' }
    const layout = { columns: 2, rows: 1, items: [source, target], connections: [wire] }
    const noteRouting = routing.useGridNoteRouting({
      layout: () => layout, ownerSettings: () => undefined, boundaryNotes: () => undefined,
      boundaryNoteEvents: () => undefined, modulationConnections: () => layout.connections,
      emitBoundaryOutput: () => {}, emitOutput: () => {}, handleOutput: () => {},
      recordedNotes: () => [], setInstrumentNotes: () => {},
      midiNote: (_target, sourceId, event) => output.note(sourceId, event),
    })
    noteRouting.routeNote('in', { parameter: 'note', value: 60, on: true, velocity: 100, time: 10 })
    noteRouting.routeNote('in', { parameter: 'note', value: 60, on: false, velocity: 0, time: 10 })
    noteRouting.routeNote('in', { parameter: 'note', value: 61, on: true, velocity: 90, time: 10 })
    output.note('wire:wire', { parameter: 'note', value: 62, on: true, time: 10.02 })
    output.releaseSource('wire:wire')
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.deepEqual(messages, [[0x92, 60, 100], [0x82, 60, 0], [0x92, 61, 90], [0x82, 61, 0]])
    output.note('another', { parameter: 'note', value: 64, on: true, velocity: 70 })
    output.dispose()
    assert.deepEqual(messages.slice(-2), [[0x92, 64, 70], [0x82, 64, 0]])
    const first = midi.acquireMidiOutput(port, 1, () => 10)
    const second = midi.acquireMidiOutput(port, 1, () => 10)
    first.note('wire', { parameter: 'note', value: 65, on: true, velocity: 80 })
    second.note('wire', { parameter: 'note', value: 65, on: true, velocity: 90 })
    first.dispose()
    assert.deepEqual(messages.slice(-2), [[0x90, 65, 80], [0x90, 65, 90]])
    second.dispose()
    assert.deepEqual(messages.at(-1), [0x80, 65, 0])
  } finally { await server.close() }
})

test('MIDI control settings and note wires survive project validation', async () => {
  const { server, grid, project } = await modules()
  try {
    const input = grid.createControl('in', 0, 0, 'midi-in')
    const output = grid.createControl('out', 1, 0, 'midi-out')
    input.settings.deviceId = 'input-device'
    output.settings.deviceId = 'output-device'
    output.settings.channel = 16
    const saved = {
      version: 1, bpm: 120, selectedBankId: 'A',
      banks: [{ id: 'A', title: 'A', icon: 'A', color: '#ffffff',
        layout: { columns: 2, rows: 1, items: [input, output], connections: [
          { id: 'wire', sourceId: 'in', sourceParameter: 'note', targetId: 'out', targetParameter: 'note' },
        ] } }],
    }
    assert.equal(project.isSavedProject(JSON.parse(JSON.stringify(saved))), true)
    output.settings.channel = 0
    assert.equal(project.isSavedProject(saved), false)
  } finally { await server.close() }
})
