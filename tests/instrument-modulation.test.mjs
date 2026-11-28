import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import ts from 'typescript'
import { createServer } from 'vite'

test('all instruments expose sound settings to numeric sources and resolve without changing saved settings', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { createControl } = await server.ssrLoadModule('/src/grid.ts')
    const { inputs, isCompatible } = await server.ssrLoadModule('/src/parameters.ts')
    const { effectiveControls } = await server.ssrLoadModule('/src/modulation.ts')
    const { isSavedProject } = await server.ssrLoadModule('/src/project.ts')
    const lfo = createControl('lfo', 0, 0, 'lfo')
    const knob = createControl('knob', 1, 0, 'knob')
    const wheel = createControl('wheel', 2, 0, 'mod-wheel')
    const cases = [
      ['sample-hit', ['volume', 'pitch', 'envelope.attack', 'envelope.decay', 'envelope.sustain', 'envelope.release', 'playback', 'loopMode', 'reverse']],
      ['sample-loop', ['volume', 'pitch', 'envelope.attack', 'envelope.decay', 'envelope.sustain', 'envelope.release', 'playback']],
      ['303', ['transpose', 'resonance', 'volume', 'slideTime', 'filterFrequency', 'filterAmount', 'envelope.attack', 'filterEnvelope.release']],
      ['808', ['drum', 'pitch', 'volume', 'tonality', 'tone', 'envelope.attack', 'envelope.release']],
      ['909', ['drum', 'pitch', 'volume', 'tonality', 'tone', 'envelope.attack', 'envelope.release']],
    ]
    for (const [type, expected] of cases) {
      const pad = createControl('pad', 3, 0, 'instrument-pad', type)
      const original = JSON.stringify(pad)
      for (const parameter of expected) {
        assert.ok(inputs(pad).some((input) => input.id === parameter), `${type}: ${parameter}`)
        for (const source of [lfo, knob, wheel]) {
          assert.equal(isCompatible(source, 'value', pad, parameter), true, `${type}: ${parameter}`)
        }
      }
      const wire = { id: 'wire', sourceId: lfo.id, sourceParameter: 'value', targetId: pad.id, targetParameter: 'volume' }
      const layout = { columns: 4, rows: 1, items: [lfo, knob, wheel, pad], connections: [wire] }
      const signals = new Map([['lfo:value', 1]])
      const effective = () => effectiveControls(layout, signals).find((item) => item.id === pad.id)
      assert.equal(effective().settings.instrumentParams.volume, 0)
      wire.sourceId = knob.id
      assert.equal(effective().settings.instrumentParams.volume, 0)
      wire.sourceId = wheel.id
      signals.set('wheel:value', 0)
      assert.equal(effective().settings.instrumentParams.volume, -48)
      wire.sourceId = lfo.id
      wire.targetParameter = 'envelope.attack'
      assert.equal(effective().settings.instrumentParams.envelope.attack, 1)
      if (type === '808' || type === '909') {
        wire.targetParameter = 'drum'
        assert.equal(effective().settings.instrumentParams.drum, 'tom')
      }
      if (type === 'sample-hit') {
        wire.targetParameter = 'playback'
        assert.equal(effective().settings.instrumentParams.playback, 'loop')
        assert.equal(effective().settings.instrumentParams.loopMode, 'loop')
        wire.targetParameter = 'reverse'
        assert.equal(effective().settings.instrumentParams.reverse, true)
        pad.settings.instrumentParams.playback = 'loop'
        pad.settings.instrumentParams.loopMode = 'loop'
        wire.targetParameter = 'loopMode'
        assert.equal(effective().settings.instrumentParams.loopMode, 'back-and-forth')
        pad.settings.instrumentParams.playback = 'order'
        pad.settings.instrumentParams.loopMode = 'once'
      }
      assert.equal(JSON.stringify(pad), original)
      const project = { version: 1, bpm: 120, selectedBankId: 'A', banks: [{ id: 'A', title: 'A', icon: 'A', color: '#ffffff', layout }] }
      assert.equal(isSavedProject(JSON.parse(JSON.stringify(project))), true)
    }
  } finally {
    await server.close()
  }
})

test('new instrument envelopes isolate state and drum-kit defaults stay short', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { InstrumentFactory } = await server.ssrLoadModule('/src/instruments/index.ts')
    for (const type of ['sample-hit', 'sample-loop', '303', '808', '909']) {
      const first = InstrumentFactory.getDefaultParams(type)
      const second = InstrumentFactory.getDefaultParams(type)
      if (type === '808' || type === '909') {
        assert.deepEqual(first.envelope, { attack: 0.001, decay: 0.25, sustain: 0, release: 0.05 })
        assert.deepEqual(second.envelope, { attack: 0.001, decay: 0.25, sustain: 0, release: 0.05 })
      } else {
        assert.equal(first.envelope.sustain, 1)
        assert.equal(first.envelope.release, 0.5)
        first.envelope.sustain = 0.25
        assert.equal(second.envelope.sustain, 1)
      }
      if (type === '303') {
        assert.equal(second.filterEnvelope.sustain, 1)
        assert.equal(second.filterEnvelope.release, 0.5)
        second.envelope.sustain = 0.3
        assert.equal(second.filterEnvelope.sustain, 1)
      }
    }
  } finally {
    await server.close()
  }
})
