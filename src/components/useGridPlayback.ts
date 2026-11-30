// Copyright (C) 2026 DON:E (Elias Toft Hansen)
// SPDX-License-Identifier: AGPL-3.0-or-later

import { computed, inject, onBeforeUnmount, reactive, ref, watch } from 'vue'
import * as Tone from 'tone'
import { gridScopes, sameBankScope, MAX_LOOP_CLIP_INDEX, type GridItem, type GridLayout, type HeldNote, type LoopAutomation, type LoopNote, type ParameterOutput } from '../grid'
import { effectiveControls, type BoundaryNumeric, type NumericSignal } from '../modulation'
import { outputs } from '../parameters'
import { applySettingsAutomation } from '../settingsAutomation'
import { pointerTap } from '../pointerTap'
import type { Bank } from '../project'
import { BankEventBus, SequencedLoopEngine, TransportClock, type BankEvent } from '../sequencedLoop'
import { controlUpdateTimingKey, createControlUpdateQueue } from '../controlUpdate'

type SequencedLoop = Extract<GridItem, { type: 'sequenced-loop' }>

export function useGridPlayback(options: {
  layout: () => GridLayout
  banks: () => Bank[] | undefined
  bankId: string
  bankEvents: BankEventBus
  clock: TransportClock
  playing: () => boolean | undefined
  editing: () => boolean
  transportStartImmediate: () => boolean | undefined
  triggeredByInput: () => boolean | undefined
  startOnInput: () => ((bankId: string) => Promise<boolean>) | undefined
  signals: Map<string, number>
  routeNote: (sourceId: string, output: ParameterOutput) => void
  loopNotesChanged?: (id: string, time: number) => void
  boundaryNumeric?: () => BoundaryNumeric[]
  modulationLayout?: () => GridLayout
  boundaryOutputs?: ReadonlyMap<string, NumericSignal>
}) {
  const loopVoices = new Map<string, { instrumentId: string; note: number; velocity: number; bend?: number }>()
  const loopAutomation = reactive(new Map<string, Map<string, { sourceId: string; value: number; active?: boolean; sequence: number }>>())
  const liveControls = reactive(new Set<string>())
  const manualOverrides = reactive(new Map<string, number>())
  const settingTimers = reactive(new Map<string, ReturnType<typeof setTimeout> | undefined>())
  let settingGesture = false
  let automationSequence = 0
  const automationGenerations = new Map<string, number>()
  const pendingAutomation = new Map<string, { owner: string; key: string; sourceId: string; value: number; active?: boolean; sequence: number }>()
  const automationQueue = createControlUpdateQueue(inject(controlUpdateTimingKey, undefined), () => {
    const pending = [...pendingAutomation.values()]
    pendingAutomation.clear()
    for (const entry of pending) {
      let values = loopAutomation.get(entry.owner)
      if (!values) { loopAutomation.set(entry.owner, new Map()); values = loopAutomation.get(entry.owner)! }
      values.set(entry.key, { sourceId: entry.sourceId, value: entry.value, active: entry.active, sequence: entry.sequence })
    }
  })
  const loopStatus = ref(new Map<string, { enabled: boolean; pending: boolean }>())
  const loopPlayheads = ref(new Map<string, number>())
  const loopEditorPlayheads = ref(new Map<string, { index: number; position: number }>())
  const silentVoices = new Set<number>()
  let playheadFrame: number | undefined
  const loopEngine = new SequencedLoopEngine(
    () => options.layout().items.filter((item): item is SequencedLoop => item.type === 'sequenced-loop'),
    () => options.clock.position(),
    (id, note, on, loopId, time) => {
      const loop = options.layout().items.find((item) => item.id === loopId && item.type === 'sequenced-loop')
      if (on && loop?.type === 'sequenced-loop') {
        note = { ...note, velocity: loop.settings.muted ? 0 : note.velocity * (loop.settings.volume ?? 1) }
        if (note.velocity === 0) { silentVoices.add(id); return }
      }
      if (!on && silentVoices.delete(id)) return
      options.bankEvents.emit({ kind: 'loop-note', bankId: note.bankId ?? options.bankId,
        voiceId: JSON.stringify([options.bankId, id]), note, on, time })
    },
    (id, event, remove, time) => {
      options.bankEvents.emit({ kind: 'loop-automation', owner: JSON.stringify([options.bankId, id]),
        bankId: event ? (event.bankId ?? options.bankId) : undefined, event, remove, time })
    },
    options.bankId,
    (loop) => {
      const effective = displayItems.value.find((item) => item.id === loop.id)
      return effective?.type === 'sequenced-loop' ? effective.settings.clipIndex : loop.settings.clipIndex
    },
    (first, second) => sameBankScope(options.banks() ?? [], first, second),
  )
  watch(() => options.layout().items.filter((item): item is SequencedLoop => item.type === 'sequenced-loop')
    .map((item) => [item.id, item.settings.muted] as const), (loops) => {
    for (const [id, muted] of loops) if (muted) loopEngine.silence(id)
  }, { flush: 'sync' })
  watch(() => options.layout().items.filter((item): item is SequencedLoop => item.type === 'sequenced-loop')
    .map((item) => ({
      id: item.id,
      clips: item.settings.clips,
      automation: item.settings.automation,
      mutedRows: item.settings.mutedRows,
      barLength: item.settings.barLength,
      syncMode: item.settings.syncMode,
    })), () => loopEngine.refresh(), { deep: true, flush: 'sync' })

  function updateLoopStatus() {
    const next = new Map<string, { enabled: boolean; pending: boolean }>()
    const playheads = new Map<string, number>()
    const editorPlayheads = new Map<string, { index: number; position: number }>()
    for (const item of options.layout().items) if (item.type === 'sequenced-loop') {
      const enabled = loopEngine.isEnabled(item.id)
      next.set(item.id, { enabled, pending: loopEngine.isPending(item.id) })
      if (!enabled) continue
      const displayed = displayItems.value.find((entry) => entry.id === item.id)
      const position = loopEngine.playhead(item.id, displayed?.type === 'sequenced-loop' ? displayed.settings.clipIndex : item.settings.clipIndex)
      if (position !== undefined) playheads.set(item.id, position * 100)
      const editorPosition = loopEngine.playhead(item.id, item.settings.clipIndex)
      if (editorPosition !== undefined) editorPlayheads.set(item.id, { index: item.settings.clipIndex, position: editorPosition })
    }
    loopPlayheads.value = playheads
    loopEditorPlayheads.value = editorPlayheads
    if (next.size !== loopStatus.value.size || [...next].some(([id, status]) =>
      status.enabled !== loopStatus.value.get(id)?.enabled || status.pending !== loopStatus.value.get(id)?.pending)) loopStatus.value = next
    if (options.playing() && [...next.values()].some((status) => status.enabled)) {
      if (playheadFrame === undefined) playheadFrame = requestAnimationFrame(refreshPlayheads)
    } else if (playheadFrame !== undefined) {
      cancelAnimationFrame(playheadFrame)
      playheadFrame = undefined
    }
  }

  function startArmedLoops(at = options.clock.position()) {
    for (const loop of options.layout().items) if (loop.type === 'sequenced-loop' &&
      loop.settings.armed && !loopEngine.isEnabled(loop.id)) {
      loop.settings.playing = true
      loopEngine.toggle(loop, at, true)
      updateLoopStatus()
    }
  }

  function setLoopArmed(loop: SequencedLoop, armed: boolean) {
    if (armed) {
      const layouts = gridScopes(options.banks() ?? []).map((bank) => bank.layout)
      const layout = options.layout()
      if (!layouts.includes(layout)) layouts.push(layout)
      for (const bankLayout of layouts) for (const item of bankLayout.items) {
        if (item.type === 'sequenced-loop' && !(bankLayout === layout && item.id === loop.id)) {
          item.settings.armed = false
        }
      }
    }
    loop.settings.armed = armed
  }

  function toggleLoop(id: string) {
    const item = options.layout().items.find((entry) => entry.id === id)
    if (item?.type !== 'sequenced-loop') return
    if (!options.playing()) setLoopArmed(item, !item.settings.armed)
    else if (!item.settings.armed) {
      item.settings.playing = !loopEngine.isEnabled(id)
      loopEngine.toggle(item, options.clock.position())
    }
    updateLoopStatus()
  }

  function changeLoopIndex(id: string, delta: number) {
    const loop = options.layout().items.find((item) => item.id === id)
    if (loop?.type !== 'sequenced-loop') return
    const index = Math.max(0, Math.min(MAX_LOOP_CLIP_INDEX, loop.settings.clipIndex + delta))
    loop.settings.clips[String(index)] ??= []
    loop.settings.automation[String(index)] ??= []
    loop.settings.clipIndex = index
  }

  function loopKeyDown(event: KeyboardEvent, id: string) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    changeLoopIndex(id, event.key === 'ArrowUp' ? 1 : -1)
  }

  function createLoopGesture(id: string) {
    const tap = pointerTap(() => toggleLoop(id))
    const pointers = new Map<number, { x: number; y: number; moved: boolean }>()
    function down(event: PointerEvent) {
      if ((event.pointerType !== 'touch' && event.button !== 0) || pointers.has(event.pointerId) ||
        !(event.currentTarget instanceof HTMLElement)) return
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, moved: false })
      tap.down(event)
    }
    function move(event: PointerEvent) {
      const pointer = pointers.get(event.pointerId)
      if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >= 10) pointer.moved = true
    }
    function up(event: PointerEvent) {
      const pointer = pointers.get(event.pointerId)
      if (!pointer) return
      move(event)
      pointers.delete(event.pointerId)
      const dx = event.clientX - pointer.x
      const dy = event.clientY - pointer.y
      if (Math.abs(dy) >= 24 && Math.abs(dy) > Math.abs(dx)) {
        tap.cancel(event)
        changeLoopIndex(id, dy < 0 ? 1 : -1)
      } else if (pointer.moved) tap.cancel(event)
      else tap.up(event)
    }
    function cancel(event: PointerEvent) {
      pointers.delete(event.pointerId)
      tap.cancel(event)
    }
    return { down, move, up, cancel, click: tap.click }
  }

  const loopGestures = new Map<string, ReturnType<typeof createLoopGesture>>()
  function loopGesture(id: string) {
    let gesture = loopGestures.get(id)
    if (!gesture) { gesture = createLoopGesture(id); loopGestures.set(id, gesture) }
    return gesture
  }

  function recordedNotes(id: string): HeldNote[] {
    const notes = new Map<number, HeldNote>()
    for (const voice of loopVoices.values()) if (voice.instrumentId === id) {
      const previous = notes.get(voice.note)
      notes.set(voice.note, { note: voice.note, velocity: voice.velocity, bend: voice.bend, count: (previous?.count ?? 0) + 1 })
    }
    return [...notes.values()]
  }

  const emptyLoopNotes: LoopNote[] = []
  function selectedLoopNotes(item: SequencedLoop): LoopNote[] {
    return item.settings.clips[String(item.settings.clipIndex)] ?? emptyLoopNotes
  }

  function loopWantsPlayback(item: SequencedLoop) {
    return item.settings.playing ?? (loopEngine.isEnabled(item.id) || item.settings.armed)
  }

  function previewX(position: number, length: number) {
    return Math.max(0, Math.min(100, position / length * 100))
  }

  function previewY(value: number, min: number, max: number) {
    return max === min ? 24 : 44 - (value - min) / (max - min) * 36
  }

  function previewColor(sourceId: string, bankId?: string) {
    const layout = bankId && bankId !== options.bankId
      ? gridScopes(options.banks() ?? []).find((bank) => bank.id === bankId)?.layout
      : options.layout()
    const source = layout?.items.find((item) => item.id === sourceId)
    return source && 'color' in source.settings ? source.settings.color : 'var(--accent)'
  }

  function loopPreviewCurves(item: SequencedLoop) {
    const groups = new Map<string, LoopAutomation[]>()
    for (const event of item.settings.automation[String(item.settings.clipIndex)] ?? []) {
      const key = JSON.stringify([event.sourceId, event.parameter, event.bankId ?? ''])
      const events = groups.get(key) ?? []
      events.push(event)
      groups.set(key, events)
    }
    const length = Math.max(1, item.settings.barLength * 4)
    return [...groups].map(([key, events]) => {
      const sorted = [...events].sort((a, b) => a.position - b.position)
      const min = sorted.reduce((value, event) => Math.min(value, event.value), Infinity)
      const max = sorted.reduce((value, event) => Math.max(value, event.value), -Infinity)
      const points = sorted.map((event) => ({
        x: previewX(event.position, length),
        y: previewY(event.value, min, max),
      }))
      let path = `M${points[0].x},${points[0].y}`
      if (points.length === 1) {
        path = `M${Math.max(0, points[0].x - 1.5)},${points[0].y} Q${points[0].x},${points[0].y - 2} ${Math.min(100, points[0].x + 1.5)},${points[0].y}`
      } else {
        for (let index = 1; index < points.length; index++) {
          const previous = points[index - 1]!
          const point = points[index]!
          path += ` Q${(previous.x + point.x) / 2},${previous.y} ${point.x},${point.y}`
        }
      }
      return { key, path, color: previewColor(events[0]!.sourceId, events[0]!.bankId) }
    })
  }

  function armLoop(id: string) {
    const loop = options.layout().items.find((item) => item.id === id)
    if (loop?.type !== 'sequenced-loop') return
    setLoopArmed(loop, !loop.settings.armed)
    if (loopWantsPlayback(loop) && options.playing() && !options.editing() && !loopEngine.isEnabled(id)) {
      loopEngine.toggle(loop, options.clock.position())
    }
    updateLoopStatus()
  }

  function toggleLoopPlayback(id: string) {
    const loop = options.layout().items.find((item) => item.id === id)
    if (loop?.type !== 'sequenced-loop') return
    const shouldPlay = !loopWantsPlayback(loop)
    loop.settings.playing = shouldPlay
    if (options.playing() && !options.editing() && loopEngine.isEnabled(id) !== shouldPlay) {
      loopEngine.toggle(loop, options.clock.position())
    }
    updateLoopStatus()
  }

  function clearLoopClip(id: string) {
    const item = options.layout().items.find((entry) => entry.id === id)
    const displayItem = displayItems.value.find((entry) => entry.id === id)
    if (item?.type !== 'sequenced-loop' || displayItem?.type !== 'sequenced-loop') return
    const index = String(displayItem.settings.clipIndex)
    item.settings.clips[index] = []
    item.settings.automation[index] = []
    if (item.settings.mutedRows) delete item.settings.mutedRows[index]
  }

  let inputStart: Promise<boolean> | undefined
  function beginInput() {
    const startOnInput = options.startOnInput()
    if (options.playing() || options.editing() || !startOnInput) return
    inputStart ??= startOnInput(options.bankId).finally(() => { inputStart = undefined })
  }

  function captureNote(id: string, note: number, on: boolean, velocity: number, bend?: number, time = Tone.immediate(), sourceParameter?: string) {
    if (options.editing() && on) return
    const event: BankEvent = { kind: 'live-note', bankId: options.bankId, instrumentId: id, sourceParameter, note, on, velocity, bend, time }
    if (options.playing()) options.bankEvents.emit(event)
    else {
      if (on) beginInput()
      if (inputStart) void inputStart.then((started) => { if (started) options.bankEvents.emit(event) })
    }
  }

  function receiveBankEvent(event: BankEvent) {
    if (event.kind === 'live-note') {
      if (options.playing()) {
        if (event.on) for (const loop of options.layout().items) if (loop.type === 'sequenced-loop' &&
          loop.settings.armed && (loop.settings.recordScope === 'all' || sameBankScope(options.banks() ?? [], event.bankId, options.bankId)) && !loopEngine.isEnabled(loop.id)) {
          loop.settings.playing = true
          loopEngine.toggle(loop, options.clock.position(), true)
          updateLoopStatus()
        }
        loopEngine.record(event.instrumentId, event.note, event.velocity, event.bend, event.on, event.bankId, event.time, event.sourceParameter)
      }
    } else if (event.kind === 'live-automation') {
      if (options.playing()) loopEngine.recordAutomation(event.sourceId, event.parameter, event.value, event.active,
        event.bankId, event.motion, false, event.time)
    } else if (event.kind === 'live-automation-start') {
      if (options.playing()) loopEngine.recordAutomation(event.sourceId, event.parameter, event.value, undefined, event.bankId, true, true)
    } else if (event.kind === 'live-automation-end') {
      loopEngine.endAutomation(event.sourceId, event.parameter, event.bankId)
    } else if (event.kind === 'loop-note' && event.bankId === options.bankId) {
      const source = options.layout().items.find((item) => item.id === event.note.instrumentId)
      if (!event.on) loopVoices.delete(event.voiceId)
      if (source?.type === 'piano-roll' || source?.type === 'midi-in') {
        options.routeNote(source.id, { parameter: event.note.sourceParameter ?? 'note', value: event.note.note, on: event.on,
          velocity: event.note.velocity, bend: event.note.bend, time: event.time })
      } else if (source?.type === 'instrument-pad') {
        if (event.on) loopVoices.set(event.voiceId, { instrumentId: source.id, note: event.note.note, velocity: event.note.velocity, bend: event.note.bend })
        options.loopNotesChanged?.(source.id, event.time ?? Tone.immediate())
      }
    } else if (event.kind === 'loop-automation') {
      if (!event.event) {
        automationGenerations.set(event.owner, (automationGenerations.get(event.owner) ?? 0) + 1)
        for (const [key, pending] of pendingAutomation) if (pending.owner === event.owner) pendingAutomation.delete(key)
        if (!pendingAutomation.size) automationQueue.cancel()
        loopAutomation.delete(event.owner)
        return
      }
      if (event.bankId !== options.bankId) return
      const generation = automationGenerations.get(event.owner) ?? 0
      const apply = () => {
        if ((automationGenerations.get(event.owner) ?? 0) !== generation) return
        const key = `${event.event!.sourceId}:${event.event!.parameter}`
        const pendingKey = JSON.stringify([event.owner, key])
        if (event.remove) {
          pendingAutomation.delete(pendingKey)
          if (!pendingAutomation.size) automationQueue.cancel()
          loopAutomation.get(event.owner)?.delete(key)
          return
        }
        const source = options.layout().items.find((item) => item.id === event.event!.sourceId)
        const parameter = event.event!.parameter
        const sequence = ++automationSequence
        if ((source?.type === 'knob' && (parameter === 'value' || parameter === 'setting:knob:value')) ||
          (source?.type === 'mod-wheel' && parameter === 'value')) {
          pendingAutomation.delete(pendingKey)
          pendingAutomation.set(pendingKey, { owner: event.owner, key, sourceId: event.event!.sourceId,
            value: event.event!.value, active: event.event!.active, sequence })
          automationQueue.push(true)
          return
        }
        let values = loopAutomation.get(event.owner)
        if (!values) { loopAutomation.set(event.owner, new Map()); values = loopAutomation.get(event.owner)! }
        values.set(key, {
          sourceId: event.event!.sourceId, value: event.event!.value,
          active: event.event!.active, sequence,
        })
      }
      if (event.time !== undefined && event.time > Tone.immediate()) Tone.getDraw().schedule(apply, event.time)
      else apply()
    }
  }
  const unsubscribeBankEvents = options.bankEvents.subscribe(receiveBankEvent)

  const playbackAutomation = computed(() => {
    const selected = new Map<string, { sourceId: string; value: number; active?: boolean; sequence: number }>()
    for (const values of loopAutomation.values()) for (const [key, event] of values) {
      if (!selected.has(key) || selected.get(key)!.sequence < event.sequence) selected.set(key, event)
    }
    return selected
  })

  const effectiveSignals = computed(() => {
    const result = new Map(options.signals)
    for (const [key, event] of playbackAutomation.value) {
      const source = options.layout().items.find((item) => item.id === event.sourceId)
      if (!source || liveControls.has(source.id) || (manualOverrides.get(key) ?? -1) >= event.sequence) continue
      if (event.active === false) result.delete(key)
      else result.set(key, event.value)
    }
    for (const item of options.layout().items) if (item.type === 'knob') {
      const parameter = 'setting:knob:value'
      const event = playbackAutomation.value.get(`${item.id}:${parameter}`)
      const output = playbackAutomation.value.get(`${item.id}:value`)
      if (event && (!output || event.sequence > output.sequence) && displayedAutomation(item.id, parameter) !== undefined) {
        result.set(`${item.id}:value`, event.value)
      }
    }
    return result
  })

  function controlActivity(id: string, active: boolean) {
    if (active) {
      const item = options.layout().items.find((entry) => entry.id === id)
      const value = playbackAutomation.value.get(`${id}:value`)
      if (item?.type === 'knob' && value && value.active !== false) {
        item.settings.value = Math.max(item.settings.min, Math.min(item.settings.max, value.value))
      }
      liveControls.add(id)
      if (item?.type === 'knob' && item.settings.recordAutomation && options.playing() && !options.editing()) {
        options.bankEvents.emit({ kind: 'live-automation-start', bankId: options.bankId, sourceId: id, parameter: 'value', value: item.settings.value })
      }
    } else {
      liveControls.delete(id)
      const item = options.layout().items.find((entry) => entry.id === id)
      if (item && (item.type === 'knob' || item.type === 'mod-wheel')) {
        options.bankEvents.emit({ kind: 'live-automation-end', bankId: options.bankId, sourceId: id, parameter: 'value' })
      }
      const banks = options.banks()
      const layouts = banks ? gridScopes(banks).map((bank) => ({ bankId: bank.id, layout: bank.layout }))
        : [{ bankId: options.bankId, layout: options.layout() }]
      const recording = layouts.some(({ bankId, layout }) => layout.items.some((entry) => entry.type === 'sequenced-loop' &&
        entry.settings.armed && (sameBankScope(banks ?? [], bankId, options.bankId) || entry.settings.recordScope === 'all')))
      if (item && (item.type === 'knob' || item.type === 'mod-wheel')) {
        for (const output of outputs(item)) {
          if (recording && item.settings.recordAutomation) markManualOverride(id, output.id)
          else manualOverrides.delete(`${id}:${output.id}`)
        }
      }
    }
  }

  function markManualOverride(itemId: string, parameter: string) {
    manualOverrides.set(`${itemId}:${parameter}`, automationSequence)
  }

  function finishSettingChanges() {
    for (const [key, timer] of settingTimers) {
      if (timer !== undefined) clearTimeout(timer)
      const [sourceId, parameter] = JSON.parse(key) as [string, string]
      options.bankEvents.emit({ kind: 'live-automation-end', bankId: options.bankId, sourceId, parameter })
      markManualOverride(sourceId, parameter)
    }
    settingTimers.clear()
  }

  function setSettingGesture(active: boolean) {
    settingGesture = active
    if (!active) finishSettingChanges()
  }

  function recordSettingChange(sourceId: string, change: { id: string; value: number; continuous: boolean }) {
    if (!options.playing()) return
    const parameter = change.id
    const key = JSON.stringify([sourceId, parameter])
    const timer = settingTimers.get(key)
    markManualOverride(sourceId, parameter)
    const source = options.layout().items.find((item) => item.id === sourceId)
    if ((source?.type !== 'knob' && source?.type !== 'mod-wheel') || source.settings.recordAutomation) {
      options.bankEvents.emit({ kind: 'live-automation', bankId: options.bankId, sourceId, parameter,
        value: change.value, motion: change.continuous })
    }
    if (change.continuous) {
      if (timer !== undefined) clearTimeout(timer)
      settingTimers.set(key, settingGesture ? undefined : setTimeout(() => {
        options.bankEvents.emit({ kind: 'live-automation-end', bankId: options.bankId, sourceId, parameter })
        markManualOverride(sourceId, parameter)
        settingTimers.delete(key)
      }, 200))
    }
  }

  function displayedAutomation(id: string, parameter: string) {
    const key = `${id}:${parameter}`
    const event = playbackAutomation.value.get(key)
    return event && event.active !== false && !liveControls.has(id) && !settingTimers.has(JSON.stringify([id, parameter])) &&
      (manualOverrides.get(key) ?? -1) < event.sequence ? event.value : undefined
  }

  const automationItems = computed(() => {
    const layout = options.layout()
    return layout.items.map((item) => {
      const settings = new Map<string, number>()
      for (const [key, event] of playbackAutomation.value) {
        if (event.sourceId !== item.id) continue
        const parameter = key.slice(item.id.length + 1)
        if (!parameter.startsWith('setting:') || displayedAutomation(item.id, parameter) === undefined) continue
        settings.set(parameter, event.value)
      }
      const effective = settings.size ? applySettingsAutomation(item, settings) : item
      const enabled = effective.type === 'arpeggiator' ? effectiveSignals.value.get(`${item.id}:enabled`) : undefined
      return effective.type === 'arpeggiator' && enabled !== undefined
        ? { ...effective, settings: { ...effective.settings, enabled: enabled >= 0.5 } }
        : effective
    })
  })
  const displayItems = computed(() => {
    const modulationLayout = options.modulationLayout?.() ?? options.layout()
    const effectiveItems = effectiveControls({ ...modulationLayout, items: automationItems.value }, effectiveSignals.value,
      options.boundaryNumeric?.() ?? [], options.boundaryOutputs, true)
    return effectiveItems.map((item) => {
      if (item.type !== 'knob' || !liveControls.has(item.id)) return item
      const base = automationItems.value.find((candidate) => candidate.id === item.id)
      return base?.type === 'knob'
        ? { ...item, settings: { ...item.settings, value: base.settings.value } }
        : item
    })
  })
  watch(() => displayItems.value.filter((item) => item.type === 'sequenced-loop').map((item) =>
    ({ id: item.id, index: item.settings.clipIndex })), (selections) => {
    for (const selection of selections) {
      const loop = options.layout().items.find((item) => item.id === selection.id)
      if (loop?.type !== 'sequenced-loop') continue
      loop.settings.clips[String(selection.index)] ??= []
      loop.settings.automation[String(selection.index)] ??= []
    }
  }, { immediate: true, flush: 'sync' })
  watch(() => JSON.stringify(displayItems.value.filter((item): item is SequencedLoop => item.type === 'sequenced-loop')
    .map((item) => [item.id, item.settings.clipIndex])), () => loopEngine.refresh(), { flush: 'sync' })

  function refreshPlayheads() {
    playheadFrame = undefined
    updateLoopStatus()
  }

  watch(options.playing, (playing, previous) => {
    if (!playing) finishSettingChanges()
    if (!playing) loopEngine.stop()
    else {
      loopEngine.setScheduled(true)
      const starting = !previous
      const transportStarting = previous === false && !!options.transportStartImmediate()
      for (const loop of options.layout().items) if (loop.type === 'sequenced-loop' &&
        (loopWantsPlayback(loop) || (starting && options.triggeredByInput() && loop.settings.armed)) && !loopEngine.isEnabled(loop.id)) {
        if (starting && options.triggeredByInput() && loop.settings.armed) loop.settings.playing = true
        loopEngine.toggle(loop, transportStarting ? 0 : options.clock.position(),
          transportStarting || (starting && !!options.transportStartImmediate() && loop.settings.armed))
      }
    }
    updateLoopStatus()
  }, { immediate: true, flush: 'sync' })

  watch([options.playing, options.editing], ([playing, editing]) => {
    if (!playing || editing) { liveControls.clear(); manualOverrides.clear() }
    updateLoopStatus()
  }, { immediate: true, flush: 'sync' })

  onBeforeUnmount(() => {
    finishSettingChanges()
    if (playheadFrame !== undefined) cancelAnimationFrame(playheadFrame)
    automationQueue.cancel()
    pendingAutomation.clear()
    loopEngine.stop()
    unsubscribeBankEvents()
  })

  return {
    loopEngine,
    loopAutomation,
    liveControls,
    loopStatus,
    loopPlayheads,
    loopEditorPlayheads,
    playbackAutomation,
    effectiveSignals,
    automationItems,
    displayItems,
    startArmedLoops,
    updateLoopStatus,
    loopGesture,
    loopKeyDown,
    changeLoopIndex,
    toggleLoop,
    recordedNotes,
    selectedLoopNotes,
    loopWantsPlayback,
    previewX,
    previewY,
    previewColor,
    loopPreviewCurves,
    setLoopArmed,
    recordSettingChange,
    finishSettingChanges,
    setSettingGesture,
    armLoop,
    toggleLoopPlayback,
    clearLoopClip,
    beginInput,
    captureNote,
    controlActivity,
    markManualOverride,
    displayedAutomation,
  }
}
