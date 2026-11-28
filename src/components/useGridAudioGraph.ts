import { onBeforeMount, onUnmounted, shallowRef, triggerRef, watch } from 'vue'
import type { InputNode, ToneAudioNode } from 'tone'
import type { GridLayout, HeldNote } from '../grid'
import { BankAudio, type BoundaryAudio, type ModulationOptions } from '../audio/bankAudio'

export function useGridAudioGraph(options: {
  layout: () => GridLayout
  parentInput?: ToneAudioNode
  parentOutput?: InputNode
  audioPorts: () => BoundaryAudio[] | undefined
  modulation: () => ModulationOptions
  watchSources: Array<() => unknown>
  receivedNotes: (id: string) => HeldNote[]
  noteTime: (id: string) => number | undefined
  beforeUpdate?: () => void
  onAudioError: (message: string) => void
  onProcessorError: (message: string) => void
}) {
  const graph = shallowRef<BankAudio>()
  const modulationWires = shallowRef<ReadonlySet<string>>(new Set())

  function update(layout = options.layout()) {
    if (!graph.value) return
    options.beforeUpdate?.()
    try {
      const rerouted = graph.value.update(layout, options.audioPorts() ?? [], options.modulation())
      for (const item of layout.items) if (item.type === 'tone-element' && item.settings.elementType === 'envelope') {
        graph.value.setNotes(item.id, options.receivedNotes(item.id), options.noteTime(item.id))
      }
      const wires = graph.value.getModulationWires()
      if (wires.size !== modulationWires.value.size || [...wires].some((id) => !modulationWires.value.has(id))) {
        modulationWires.value = new Set(wires)
      }
      if (rerouted) triggerRef(graph)
      options.onAudioError('')
    } catch (error) {
      if (modulationWires.value.size) modulationWires.value = new Set()
      const message = `Audio routing error: ${error instanceof Error ? error.message : String(error)}`
      options.onAudioError(message)
      console.error(message, error)
    }
  }

  onBeforeMount(() => {
    try {
      graph.value = new BankAudio(options.onProcessorError, options.parentInput, options.parentOutput)
      update()
    } catch (error) {
      const message = `Audio routing error: ${error instanceof Error ? error.message : String(error)}`
      options.onAudioError(message)
      console.error(message, error)
    }
  })

  onUnmounted(() => graph.value?.dispose())

  watch(() => ({ ...options.layout(), items: options.layout().items }), update, { deep: true })
  watch(options.watchSources.map((source) => () => graph.value ? source() : undefined),
    () => update(), { flush: 'post' })
  watch(() => options.audioPorts()?.map(({ port, node }) =>
    [node, port.id, port.direction, port.itemId, port.parameterId] as const),
  (current, previous) => {
    if (current?.length === previous?.length && current?.every((entry, index) =>
      entry.every((value, part) => value === previous?.[index]?.[part]))) return
    update()
  }, { flush: 'post' })

  return { graph, modulationWires }
}
