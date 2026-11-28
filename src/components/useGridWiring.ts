import { computed, ref, watch, type Ref } from 'vue'
import type { Connection, GridItem, GridLayout } from '../grid'
import { createsCycle, inputs, outputs, selectorConnectionsCompatible, selectorRoutingCompatible } from '../parameters'
import { setConnectionMappingMode } from '../modulation'
import { AudioRouteError, validateAudioRoutes } from '../audio/audioRoutes'

type WireEnd = 'source' | 'target'
const socketInset = 8 + 9
const socketSpacing = 22
interface WireDrag {
  pointerId: number
  sourceId: string
  x: number
  y: number
  startX: number
  startY: number
  replug?: { id: string; end: WireEnd }
}

export function useGridWiring(options: {
  layout: () => GridLayout
  rootLayout: () => GridLayout
  wiring: () => boolean
  grid: Ref<HTMLElement | null>
  message: Ref<string>
  removeWire: (connection: Connection) => void
}) {
  const wireFirst = ref<string | null>(null)
  const wireReplug = ref<{ id: string; end: WireEnd } | null>(null)
  const wireDrag = ref<WireDrag | null>(null)
  const wirePair = ref<{ sourceId: string; targetId: string } | null>(null)
  const wireOutput = ref('')
  const wireInput = ref('')
  const wireDraft = ref<Connection | null>(null)
  const sourceItem = computed(() => options.layout().items.find((item) => item.id === wirePair.value?.sourceId))
  const targetItem = computed(() => options.layout().items.find((item) => item.id === wirePair.value?.targetId))
  const replugConnection = computed(() => options.layout().connections.find((connection) => connection.id === wireReplug.value?.id))
  const otherConnections = computed(() => options.layout().connections.filter((connection) => connection.id !== wireReplug.value?.id))

  function availableInputs(outputId: string) {
    const source = sourceItem.value
    const target = targetItem.value
    const connections = otherConnections.value
    const layout = options.layout()
    if (!source || !target || createsCycle(connections, source.id, target.id)) return []
    return inputs(target).filter((input) =>
      (!replugConnection.value || wireReplug.value?.end !== 'source' || input.id === replugConnection.value.targetParameter) &&
      selectorConnectionsCompatible(layout.items, connections,
        { id: '', sourceId: source.id, sourceParameter: outputId, targetId: target.id, targetParameter: input.id }) &&
      selectorRoutingCompatible(options.rootLayout(), { layout, connections: [...connections,
        { id: '', sourceId: source.id, sourceParameter: outputId, targetId: target.id, targetParameter: input.id }] }) &&
      !connections.some((connection) => connection.sourceId === source.id &&
        connection.sourceParameter === outputId && connection.targetId === target.id && connection.targetParameter === input.id))
  }

  const availableOutputs = computed(() => sourceItem.value && targetItem.value
    ? outputs(sourceItem.value).filter((output) =>
      (!replugConnection.value || wireReplug.value?.end !== 'target' || output.id === replugConnection.value.sourceParameter) &&
      availableInputs(output.id).length > 0) : [])
  const availableTargets = computed(() => availableInputs(wireOutput.value))

  watch(() => options.wiring(), (wiring) => {
    if (!wiring) {
      wireFirst.value = null
      wireDrag.value = null
      wirePair.value = null
      wireReplug.value = null
      options.message.value = ''
    }
  })

  watch(wireOutput, () => { wireInput.value = '' }, { flush: 'sync' })
  watch([wirePair, wireOutput, wireInput], ([pair, output, input]) => {
    wireDraft.value = pair && output && input
      ? { ...(wireReplug.value?.end === 'source' ? replugConnection.value : undefined),
        id: replugConnection.value?.id ?? '', sourceId: pair.sourceId, sourceParameter: output,
        targetId: pair.targetId, targetParameter: input }
      : null
    options.message.value = ''
  }, { flush: 'sync' })

  function connectWire() {
    const source = sourceItem.value
    const target = targetItem.value
    const pending = wireDraft.value
    const previous = replugConnection.value
    const connections = otherConnections.value
    const layout = options.layout()
    if (!target || !source || !pending || !wireOutput.value || !wireInput.value ||
      (wireReplug.value && !previous) ||
      !selectorConnectionsCompatible(layout.items, connections, pending) ||
      createsCycle(connections, source.id, target.id) ||
      !availableInputs(wireOutput.value).some((option) => option.id === wireInput.value)) {
      options.message.value = 'Choose a compatible source that does not create a cycle or duplicate wire.'
      return
    }
    let number = 1
    while (layout.connections.some((connection) => connection.id === `wire-${number}`)) number++
    const connection = { ...pending, id: previous?.id ?? `wire-${number}` }
    try {
      validateAudioRoutes(options.rootLayout(), { layout, connections: [...connections, connection] })
    } catch (error) {
      if (!(error instanceof AudioRouteError)) throw error
      options.message.value = error.message
      return
    }
    if (connection.mappingMode === 'mod') setConnectionMappingMode(layout, connection, 'mod')
    if (previous) {
      const index = layout.connections.indexOf(previous)
      options.removeWire(previous)
      layout.connections.splice(index, 0, connection)
    } else layout.connections.push(connection)
    wirePair.value = null
    wireReplug.value = null
    options.message.value = ''
  }

  function selectWirePair(sourceId: string, targetId: string) {
    if (sourceId === targetId) {
      if (wireReplug.value) {
        wireReplug.value = null
        options.message.value = 'A wire cannot connect a control to itself.'
        return
      }
      wireFirst.value = sourceId
      return
    }
    wirePair.value = { sourceId, targetId }
    wireFirst.value = null
    wireOutput.value = ''
    wireInput.value = ''
    options.message.value = ''
    const choices = availableOutputs.value
    if (!choices.length) {
      wirePair.value = null
      wireReplug.value = null
      options.message.value = 'No compatible connection is available between these controls.'
    } else if (choices.length === 1) {
      const output = choices[0]!
      const targets = availableInputs(output.id)
      if (targets.length === 1) {
        wireOutput.value = output.id
        wireInput.value = targets[0]!.id
        if (output.kind !== 'number') connectWire()
      }
    }
  }

  function selectReplugTarget(targetId: string) {
    const replug = wireReplug.value
    const connection = replugConnection.value
    if (!replug || !connection) {
      wireReplug.value = null
      options.message.value = 'The selected wire is no longer available.'
      return
    }
    selectWirePair(replug.end === 'source' ? targetId : connection.sourceId,
      replug.end === 'target' ? targetId : connection.targetId)
  }

  function socketPointerDown(event: PointerEvent, connection: Connection, end: WireEnd) {
    if (event.button !== 0 || wireDrag.value || !options.grid.value) return
    const target = event.currentTarget
    if (!(target instanceof HTMLElement)) return
    event.preventDefault()
    event.stopPropagation()
    target.setPointerCapture(event.pointerId)
    const rect = options.grid.value.getBoundingClientRect()
    const replug = { id: connection.id, end }
    wireFirst.value = null
    wireReplug.value = replug
    options.message.value = ''
    wireDrag.value = { pointerId: event.pointerId, sourceId: end === 'source' ? connection.targetId : connection.sourceId,
      x: (event.clientX - rect.left) / rect.width * 100, y: (event.clientY - rect.top) / rect.height * 100,
      startX: event.clientX, startY: event.clientY, replug }
  }

  function wirePointerDown(event: PointerEvent, item: GridItem) {
    if (event.button !== 0 || wireDrag.value) return
    const target = event.currentTarget
    if (!(target instanceof HTMLElement) || !options.grid.value) return
    event.preventDefault()
    target.setPointerCapture(event.pointerId)
    const rect = options.grid.value.getBoundingClientRect()
    wireDrag.value = { pointerId: event.pointerId, sourceId: wireFirst.value ?? item.id,
      x: (event.clientX - rect.left) / rect.width * 100, y: (event.clientY - rect.top) / rect.height * 100,
      startX: event.clientX, startY: event.clientY }
  }

  function wirePointerMove(event: PointerEvent) {
    if (!wireDrag.value || wireDrag.value.pointerId !== event.pointerId || !options.grid.value) return
    const rect = options.grid.value.getBoundingClientRect()
    wireDrag.value.x = (event.clientX - rect.left) / rect.width * 100
    wireDrag.value.y = (event.clientY - rect.top) / rect.height * 100
  }

  function wirePointerEnd(event: PointerEvent, cancelled = false) {
    const drag = wireDrag.value
    if (!drag || drag.pointerId !== event.pointerId) return
    wireDrag.value = null
    if (cancelled) {
      if (drag.replug) wireReplug.value = null
      return
    }
    if (drag.replug && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return
    const element = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-wire-id]')
    const targetId = element instanceof HTMLElement && options.grid.value?.contains(element) ? element.dataset.wireId : undefined
    if (drag.replug || wireReplug.value) {
      if (targetId) selectReplugTarget(targetId)
      else {
        wireReplug.value = null
        options.message.value = 'Drop the wire on a compatible control; the original connection was kept.'
      }
    } else if (targetId) selectWirePair(drag.sourceId, targetId)
  }

  function keyboardWire(item: GridItem) {
    if (wireReplug.value) selectReplugTarget(item.id)
    else if (!wireFirst.value) wireFirst.value = item.id
    else selectWirePair(wireFirst.value, item.id)
  }

  function selectSocket(connection: Connection, end: WireEnd) {
    wireFirst.value = null
    wireReplug.value = { id: connection.id, end }
    options.message.value = ''
  }

  function cancelReplug() {
    wireReplug.value = null
    wirePair.value = null
    options.message.value = ''
  }

  function removeSelectedWire() {
    if (replugConnection.value) options.removeWire(replugConnection.value)
    cancelReplug()
  }

  function socketPosition(connection: Connection, end: WireEnd) {
    const layout = options.layout()
    const itemId = end === 'source' ? connection.sourceId : connection.targetId
    const item = layout.items.find((entry) => entry.id === itemId)!
    const siblings = layout.connections.filter((wire) => (end === 'source' ? wire.sourceId : wire.targetId) === itemId)
    const index = siblings.findIndex((wire) => wire.id === connection.id)
    const rect = options.grid.value?.getBoundingClientRect()
    if (rect) {
      const itemLeft = item.x / layout.columns * rect.width
      const itemTop = item.y / layout.rows * rect.height
      const itemWidth = item.width / layout.columns * rect.width
      const itemHeight = item.height / layout.rows * rect.height
      const x = end === 'source' ? itemLeft + itemWidth - socketInset : itemLeft + socketInset
      const y = end === 'source'
        ? itemTop + itemHeight - socketInset - Math.max(0, index) * socketSpacing
        : itemTop + socketInset + Math.max(0, index) * socketSpacing
      return { x: x / rect.width * 100, y: y / rect.height * 100 }
    }
    const corner = end === 'source'
      ? { x: 0.88, y: 0.88 }
      : { x: 0.12, y: 0.12 }
    return { x: (item.x + item.width * corner.x) / layout.columns * 100,
      y: (item.y + item.height * corner.y) / layout.rows * 100 }
  }

  function wireStartPosition(drag: WireDrag) {
    const layout = options.layout()
    const connection = drag.replug && layout.connections.find((entry) => entry.id === drag.replug?.id)
    if (connection && drag.replug) return socketPosition(connection, drag.replug.end === 'source' ? 'target' : 'source')
    const item = layout.items.find((entry) => entry.id === drag.sourceId)!
    const rect = options.grid.value?.getBoundingClientRect()
    if (rect) {
      const itemLeft = item.x / layout.columns * rect.width
      const itemTop = item.y / layout.rows * rect.height
      const itemWidth = item.width / layout.columns * rect.width
      const itemHeight = item.height / layout.rows * rect.height
      const x = itemLeft + itemWidth - socketInset
      const y = itemTop + itemHeight - socketInset
      return { x: x / rect.width * 100, y: y / rect.height * 100 }
    }
    return { x: (item.x + item.width * 0.88) / layout.columns * 100,
      y: (item.y + item.height * 0.88) / layout.rows * 100 }
  }

  function wirePath(start: { x: number; y: number }, end: { x: number; y: number }) {
    const sag = Math.min(20, 5 + Math.abs(end.x - start.x) * 0.2)
    const bottom = Math.min(99, Math.max(start.y, end.y) + sag)
    return `M ${start.x} ${start.y} C ${start.x} ${bottom}, ${end.x} ${bottom}, ${end.x} ${end.y}`
  }

  function connectionLabel(connection: Connection) {
    const items = options.layout().items
    const source = items.find((item) => item.id === connection.sourceId)
    const target = items.find((item) => item.id === connection.targetId)
    return `${source?.label} / ${source && outputs(source).find((parameter) => parameter.id === connection.sourceParameter)?.label} → ${target?.label} / ${target && inputs(target).find((parameter) => parameter.id === connection.targetParameter)?.label}`
  }

  function isAudioWire(connection: Connection) {
    const items = options.layout().items
    const source = items.find((item) => item.id === connection.sourceId)
    const target = items.find((item) => item.id === connection.targetId)
    return !!source && !!target &&
      outputs(source).some((parameter) => parameter.id === connection.sourceParameter && parameter.kind === 'audio') &&
      inputs(target).some((parameter) => parameter.id === connection.targetParameter && parameter.kind === 'audio')
  }

  function isNoteWire(connection: Connection) {
    const target = options.layout().items.find((item) => item.id === connection.targetId)
    return !!target && inputs(target).some((parameter) => parameter.id === connection.targetParameter && parameter.kind === 'note')
  }

  function socketParameterLabel(connection: Connection, end: WireEnd) {
    const items = options.layout().items
    if (end === 'source') {
      const source = items.find((item) => item.id === connection.sourceId)
      return source ? outputs(source).find((parameter) => parameter.id === connection.sourceParameter)?.label ?? 'Unknown' : 'Unknown'
    }
    const target = items.find((item) => item.id === connection.targetId)
    return target ? inputs(target).find((parameter) => parameter.id === connection.targetParameter)?.label ?? 'Unknown' : 'Unknown'
  }

  function socketLabelStyle(end: WireEnd, index: number) {
    const offset = `${socketInset + index * socketSpacing}px`
    return end === 'source' ? { bottom: offset } : { top: offset }
  }

  function canSetModulationAmount(connection: Connection) {
    const items = options.layout().items
    const source = items.find((item) => item.id === connection.sourceId)
    const target = items.find((item) => item.id === connection.targetId)
    return source && target &&
      outputs(source).some((output) => output.id === connection.sourceParameter && output.kind === 'number') &&
      inputs(target).some((input) => input.id === connection.targetParameter && input.kind === 'number')
  }

  return {
    wireFirst, wireReplug, wireDrag, wirePair, wireOutput, wireInput, wireDraft,
    sourceItem, targetItem, replugConnection, otherConnections, availableOutputs, availableTargets,
    connectWire, selectWirePair, selectReplugTarget, socketPointerDown, wirePointerDown, wirePointerMove,
    wirePointerEnd, keyboardWire, selectSocket, cancelReplug, removeSelectedWire,
    socketPosition, wireStartPosition, wirePath, connectionLabel, isAudioWire, isNoteWire, socketParameterLabel, socketLabelStyle, canSetModulationAmount,
  }
}
