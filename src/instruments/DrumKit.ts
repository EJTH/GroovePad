// Copyright (C) 2026 DON:E (Elias Toft Hansen)
// SPDX-License-Identifier: AGPL-3.0-or-later

import * as Tone from 'tone'
import { defaultEnvelope } from './defaultEnvelope'
import type { ADSREnvelope, DrumKitParams, DrumKitType, DrumType, InstrumentInstance } from './types'

interface NoiseLayer {
  synth: Tone.NoiseSynth
  gain: Tone.Gain
  filter: Tone.Filter
}

type DrumVoice =
  | { kind: 'kick'; membrane: Tone.MembraneSynth; click?: NoiseLayer }
  | { kind: 'snare'; body: Tone.Synth; noise: NoiseLayer }
  | { kind: 'clap'; bursts: { layer: NoiseLayer; offset: number; gain: number; duration: number }[] }
  | { kind: 'hat'; synth: Tone.MetalSynth }
  | { kind: 'rim'; body: Tone.Synth; noise: NoiseLayer }
  | { kind: 'tom'; membrane: Tone.MembraneSynth }

interface CachedDrum {
  state: 'pending' | 'rendering' | 'ready' | 'failed'
  render: () => Promise<AudioBuffer>
  buffer?: AudioBuffer
}

const drumCache = new Map<string, CachedDrum>()
const maxCachedDrums = 16
let renderingDrum = false

function renderNextDrum() {
  if (renderingDrum) return
  const entry = [...drumCache.values()].find((candidate) => candidate.state === 'pending')
  if (!entry) return
  renderingDrum = true
  entry.state = 'rendering'
  void entry.render().then((buffer) => {
    entry.buffer = buffer
    entry.state = 'ready'
  }).catch((error: unknown) => {
    entry.state = 'failed'
    console.error('Drum sound cache render failed:', error)
  }).finally(() => {
    renderingDrum = false
    setTimeout(renderNextDrum, 0)
  })
}

export class DrumKit<T extends DrumKitType> implements InstrumentInstance {
  readonly type: T
  readonly params: DrumKitParams
  private readonly masterGain: Tone.Gain
  private voice: DrumVoice
  private envelopes: Tone.Envelope[] = []
  private pitchBend = 0
  private cacheEnabled = false
  private readonly cachedSources = new Set<Tone.ToneBufferSource>()
  private readonly offlineContext?: Tone.OfflineContext

  constructor(params: Partial<DrumKitParams>, type: T, output?: Tone.InputNode, offlineContext?: Tone.OfflineContext) {
    this.type = type
    this.offlineContext = offlineContext
    this.params = {
      drum: params.drum ?? 'kick',
      pitch: params.pitch ?? 150,
      volume: params.volume ?? -12,
      envelope: { ...(params.envelope ?? defaultEnvelope(type)) },
      tonality: params.tonality ?? 0.5,
      tone: params.tone ?? 0.7,
    }

    this.masterGain = offlineContext
      ? new Tone.Gain({ context: offlineContext, gain: 10 ** (this.params.volume / 20) })
      : new Tone.Gain(10 ** (this.params.volume / 20))
    if (output) this.masterGain.connect(output)
    else this.masterGain.toDestination()
    this.voice = this.createVoice(this.params.drum)
    this.updateTone()
  }

  setCacheEnabled(enabled: boolean): void {
    this.cacheEnabled = enabled
  }

  trigger(velocity: number, _note?: number, now = Tone.immediate()): void {
    if (this.cacheEnabled && this.playCached(velocity, now)) return
    this.triggerLive(velocity, now)
  }

  private triggerLive(velocity: number, now: number): void {
    const level = Math.max(0, Math.min(1, velocity / 127))
    const pitchScale = 2 ** (this.pitchBend / 12) * this.params.pitch / 150
    const hit = (duration: number): number => Math.max(0.02, Math.min(duration, this.params.envelope.decay * 2))

    switch (this.voice.kind) {
      case 'kick':
        this.voice.membrane.triggerAttackRelease(Math.max(30, 50 * pitchScale), hit(0.45), now, level)
        this.voice.click?.synth.triggerAttackRelease(0.025, now, level)
        break
      case 'snare':
        this.voice.body.triggerAttackRelease(Math.max(80, 180 * pitchScale * (this.type === '909' ? 1.1 : 1)), hit(0.16), now, level)
        const noiseLevel = Math.min(1, level * (1 - this.params.tonality) * (this.type === '909' ? 1.25 : 1))
        if (noiseLevel > 0) this.voice.noise.synth.triggerAttackRelease(hit(0.2), now, noiseLevel)
        break
      case 'clap':
        for (const burst of this.voice.bursts) {
          burst.layer.synth.triggerAttackRelease(hit(burst.duration), now + burst.offset, level * burst.gain)
        }
        break
      case 'hat':
        this.voice.synth.triggerAttackRelease(Math.max(100, 250 * pitchScale),
          hit(this.params.drum === 'closed-hat' ? 0.055 : 0.32), now, level)
        break
      case 'rim':
        this.voice.body.triggerAttackRelease(Math.max(200, 900 * pitchScale), hit(0.045), now, level)
        this.voice.noise.synth.triggerAttackRelease(hit(0.035), now, level * 0.35)
        break
      case 'tom':
        this.voice.membrane.triggerAttackRelease(Math.max(50, 125 * pitchScale), hit(0.22), now, level)
        break
    }
  }

  private playCached(velocity: number, time: number): boolean {
    const { drum, pitch, envelope, tonality, tone } = this.params
    const duration = Math.max(0.45, envelope.attack + envelope.decay) + envelope.release + 0.5
    if (!Number.isFinite(duration) || duration > 4) return false
    const sampleRate = Tone.getContext().sampleRate
    const key = JSON.stringify([this.type, drum, pitch, envelope.attack, envelope.decay, envelope.sustain,
      envelope.release, tonality, tone, velocity, this.pitchBend, sampleRate])
    let entry = drumCache.get(key)
    if (entry) {
      drumCache.delete(key)
      drumCache.set(key, entry)
    } else {
      const params = { ...this.params, volume: 0, envelope: { ...envelope } }
      const bend = this.pitchBend
      const type = this.type
      entry = {
        state: 'pending',
        render: async () => {
          const context = new Tone.OfflineContext(2, duration, sampleRate)
          let instrument: DrumKit<T> | undefined
          try {
            instrument = new DrumKit(params, type, context.destination, context)
            instrument.setPitchBend(bend, 0)
            instrument.triggerLive(velocity, 0)
            const rendered = await context.render()
            const buffer = rendered.get()
            if (!buffer) throw new Error('Offline drum render produced no audio buffer')
            return buffer
          } finally {
            instrument?.dispose()
            await context.close()
          }
        },
      }
      drumCache.set(key, entry)
      if (drumCache.size > maxCachedDrums) drumCache.delete(drumCache.keys().next().value!)
      setTimeout(renderNextDrum, 0)
    }
    if (entry.state !== 'ready' || !entry.buffer) return false
    const player = new Tone.ToneBufferSource({
      url: entry.buffer,
      onended: () => {
        this.cachedSources.delete(player)
        player.dispose()
      },
    }).connect(this.masterGain)
    this.cachedSources.add(player)
    try {
      player.start(time)
    } catch (error) {
      this.cachedSources.delete(player)
      player.dispose()
      throw error
    }
    return true
  }

  release(_id?: string, _time = Tone.immediate()): void {}

  setPitchBend(semitones: number, _time = Tone.immediate()): void {
    this.pitchBend = semitones
  }

  updateParameter(param: string, value: number | string): void {
    if (param.startsWith('envelope.')) {
      const envParam = param.slice('envelope.'.length) as keyof ADSREnvelope
      if (envParam in this.params.envelope && typeof value === 'number') {
        this.params.envelope[envParam] = value
        for (const envelope of this.envelopes) envelope[envParam] = value
      }
      return
    }

    switch (param) {
      case 'drum': {
        const drum = value as DrumType
        if (drum === this.params.drum) break
        const bothAreHats = (this.params.drum === 'closed-hat' || this.params.drum === 'open-hat') &&
          (drum === 'closed-hat' || drum === 'open-hat')
        this.params.drum = drum
        if (!bothAreHats) {
          this.disposeVoice(this.voice)
          this.voice = this.createVoice(drum)
          this.updateTone()
        }
        break
      }
      case 'pitch':
        this.params.pitch = Number(value)
        break
      case 'volume':
        this.params.volume = Number(value)
        this.masterGain.gain.rampTo(10 ** (this.params.volume / 20), 0.02)
        break
      case 'tonality':
        this.params.tonality = Number(value)
        break
      case 'tone':
        this.params.tone = Number(value)
        this.updateTone()
        break
    }
  }

  private createVoice(drum: DrumType): DrumVoice {
    const envelope = { ...this.params.envelope }
    const context = this.offlineContext ? { context: this.offlineContext } : {}
    switch (drum) {
      case 'kick': {
        const membrane = new Tone.MembraneSynth({
          ...context,
          pitchDecay: this.type === '909' ? 0.025 : 0.04,
          octaves: this.type === '909' ? 5 : 6,
          oscillator: { type: 'sine' },
          envelope,
        }).connect(this.masterGain)
        const click = this.type === '909'
          ? this.createNoiseLayer(0.25, 'highpass', 2500, { attack: 0.001, decay: 0.015, sustain: 0, release: 0.01 })
          : undefined
        this.envelopes = [membrane.envelope]
        return { kind: 'kick', membrane, click }
      }
      case 'snare': {
        const body = new Tone.Synth({
          ...context,
          oscillator: { type: 'sine' },
          envelope,
        }).connect(this.masterGain)
        const noise = this.createNoiseLayer(1, 'bandpass', 5000, envelope)
        this.envelopes = [body.envelope, noise.synth.envelope]
        return { kind: 'snare', body, noise }
      }
      case 'clap': {
        const bursts = [
          { offset: 0, gain: 1, duration: 0.035 },
          { offset: 0.012, gain: 0.8, duration: 0.035 },
          { offset: 0.026, gain: 0.65, duration: 0.04 },
          { offset: 0.045, gain: 0.5, duration: 0.12 },
        ].map((burst) => ({
          ...burst,
          layer: this.createNoiseLayer(0.35, 'bandpass', 3500, envelope),
        }))
        this.envelopes = bursts.map(({ layer }) => layer.synth.envelope)
        return { kind: 'clap', bursts }
      }
      case 'closed-hat':
      case 'open-hat': {
        const synth = new Tone.MetalSynth({
          ...context,
          harmonicity: this.type === '909' ? 5.5 : 5.1,
          modulationIndex: this.type === '909' ? 45 : 32,
          resonance: this.type === '909' ? 7000 : 6000,
          octaves: 1.5,
          envelope,
        }).connect(this.masterGain)
        this.envelopes = [synth.envelope]
        return { kind: 'hat', synth }
      }
      case 'rim': {
        const body = new Tone.Synth({
          ...context,
          oscillator: { type: 'sine' },
          envelope,
        }).connect(this.masterGain)
        const noise = this.createNoiseLayer(0.35, 'highpass', 5000, envelope)
        this.envelopes = [body.envelope, noise.synth.envelope]
        return { kind: 'rim', body, noise }
      }
      case 'tom': {
        const membrane = new Tone.MembraneSynth({
          ...context,
          pitchDecay: 0.08,
          octaves: 3,
          oscillator: { type: 'sine' },
          envelope,
        }).connect(this.masterGain)
        this.envelopes = [membrane.envelope]
        return { kind: 'tom', membrane }
      }
    }
  }

  private createNoiseLayer(
    gainLevel: number,
    filterType: 'bandpass' | 'highpass',
    frequency: number,
    envelope: ADSREnvelope,
  ): NoiseLayer {
    const synth = new Tone.NoiseSynth({
      ...(this.offlineContext ? { context: this.offlineContext } : {}),
      noise: { type: 'white' },
      envelope: { ...envelope },
    })
    const gain = this.offlineContext ? new Tone.Gain({ context: this.offlineContext, gain: gainLevel }) : new Tone.Gain(gainLevel)
    const filter = new Tone.Filter({ ...(this.offlineContext ? { context: this.offlineContext } : {}), type: filterType, frequency, Q: 0.7 })
    synth.connect(gain)
    gain.connect(filter)
    filter.connect(this.masterGain)
    return { synth, gain, filter }
  }

  private disposeNoiseLayer(layer: NoiseLayer): void {
    layer.synth.dispose()
    layer.gain.dispose()
    layer.filter.dispose()
  }

  private disposeVoice(voice: DrumVoice): void {
    switch (voice.kind) {
      case 'kick':
        voice.membrane.dispose()
        if (voice.click) this.disposeNoiseLayer(voice.click)
        break
      case 'snare':
        voice.body.dispose()
        this.disposeNoiseLayer(voice.noise)
        break
      case 'clap':
        for (const burst of voice.bursts) this.disposeNoiseLayer(burst.layer)
        break
      case 'hat':
        voice.synth.dispose()
        break
      case 'rim':
        voice.body.dispose()
        this.disposeNoiseLayer(voice.noise)
        break
      case 'tom':
        voice.membrane.dispose()
        break
    }
  }

  private updateTone(): void {
    const now = this.offlineContext?.immediate() ?? Tone.immediate()
    if (this.voice.kind === 'snare') {
      this.voice.noise.filter.frequency.setValueAtTime(2500 + this.params.tone * 6500, now)
    } else if (this.voice.kind === 'clap') {
      for (const burst of this.voice.bursts) {
        burst.layer.filter.frequency.setValueAtTime(1500 + this.params.tone * 6000, now)
      }
    } else if (this.voice.kind === 'rim') {
      this.voice.noise.filter.frequency.setValueAtTime(2000 + this.params.tone * 6000, now)
    } else if (this.voice.kind === 'hat') {
      this.voice.synth.resonance = 3000 + this.params.tone * 4000
    }
  }

  dispose(): void {
    for (const source of this.cachedSources) source.dispose()
    this.cachedSources.clear()
    this.disposeVoice(this.voice)
    this.masterGain.dispose()
  }
}
