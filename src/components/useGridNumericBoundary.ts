// Copyright (C) 2026 DON:E (Elias Toft Hansen)
// SPDX-License-Identifier: AGPL-3.0-or-later

import { reactive, watch } from 'vue'
import type { Connection, GridItem, GridLayout, SubGridSettings } from '../grid'
import { inputs } from '../parameters'
import { numericSignal, type BoundaryNumeric, type NumericSignal } from '../modulation'

export function useGridNumericBoundary(options: {
  layout: () => GridLayout
  ownerSettings: () => SubGridSettings | undefined
  boundaryNumeric: () => BoundaryNumeric[] | undefined
  modulationLayout: () => GridLayout
  selectorPortWires: () => Connection[]
  effectiveSignals: () => ReadonlyMap<string, number>
  displayItems: () => GridItem[]
  signals: Map<string, number>
  emit: (portId: string, signal: NumericSignal | undefined) => void
}) {
  const boundaryOutputSignals = reactive(new Map<string, NumericSignal>())

  function resolvedBoundaryNumeric(): BoundaryNumeric[] {
    return (options.boundaryNumeric() ?? []).flatMap((entry) => {
      const port = options.ownerSettings()?.exposedPorts.find((candidate) =>
        candidate.id === entry.portId && candidate.kind === 'numeric' && candidate.direction === 'input')
      return port?.itemId && port.parameterId
        ? [{ ...entry, wire: { ...entry.wire, targetId: port.itemId, targetParameter: port.parameterId } }] : []
    })
  }

  function modulationBoundaryInputs() {
    return new Set(resolvedBoundaryNumeric().map(({ wire }) => `${wire.targetId}:${wire.targetParameter}`))
  }

  function setBoundaryOutput(id: string, port: string, signal?: NumericSignal) {
    const key = `${id}:${port}`
    if (!signal) {
      boundaryOutputSignals.delete(key)
      options.signals.delete(key)
    } else {
      boundaryOutputSignals.set(key, signal)
      options.signals.set(key, signal.value)
    }
  }

  function signalForWire(wire: Connection) {
    return numericSignal(options.modulationLayout(), wire, options.effectiveSignals(),
      (id) => options.displayItems().find((item) => item.id === id), resolvedBoundaryNumeric(), boundaryOutputSignals)
  }

  function boundaryNumericForSubGrid(id: string): BoundaryNumeric[] {
    const result = resolvedBoundaryNumeric().filter((entry) => entry.wire.targetId === id)
      .map((entry) => ({ ...entry, portId: entry.wire.targetParameter }))
    const target = options.layout().items.find((item) => item.id === id)
    if (!target) return result
    for (const wire of options.layout().connections) {
      if (wire.targetId !== id || !inputs(target).some((port) => port.id === wire.targetParameter && port.kind === 'number')) continue
      const signal = signalForWire(wire)
      if (signal) result.push({ portId: wire.targetParameter, wire, signal })
    }
    return result
  }

  function start() {
    watch(() => (options.ownerSettings()?.exposedPorts ?? []).filter((port) => port.kind === 'numeric' &&
      port.direction === 'output' && port.itemId && port.parameterId).map((port) => {
      const item = options.layout().items.find((entry) => entry.id === port.itemId)
      const wire: Connection | undefined = item?.type === 'output-selector'
        ? options.selectorPortWires().find((entry) => entry.targetParameter === port.id)
        : { id: '', sourceId: port.itemId!, sourceParameter: port.parameterId!, targetId: '', targetParameter: '' }
      return { id: port.id, signal: wire && signalForWire(wire) }
    }), (current, previous) => {
      for (const entry of previous ?? []) if (!current.some((port) => port.id === entry.id)) options.emit(entry.id, undefined)
      for (const entry of current) {
        if (!previous || !previous.some((port) => port.id === entry.id && port.signal?.value === entry.signal?.value &&
          port.signal?.min === entry.signal?.min && port.signal?.max === entry.signal?.max)) {
          options.emit(entry.id, entry.signal)
        }
      }
    }, { immediate: true })
  }

  return {
    boundaryOutputSignals, resolvedBoundaryNumeric, modulationBoundaryInputs, setBoundaryOutput, boundaryNumericForSubGrid, start,
  }
}
