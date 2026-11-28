<script setup lang="ts">
import { computed, ref, watch, type Ref } from 'vue'
import { LOOP_WIDGET_BUTTONS, loopWidgetButtonVisible, MAX_LOOP_CLIP_INDEX, type GridItem, type LoopNote, type LoopWidgetButton, type SequencedLoopSettings } from '../../grid'
import { nextUnusedClipIndex } from '../../loopRows'
import type { useGridPlayback } from '../useGridPlayback'
import LoopPreview from './LoopPreview.vue'

type Playback = ReturnType<typeof useGridPlayback>
const props = defineProps<{
  item: Extract<GridItem, { type: 'sequenced-loop' }>
  original: Extract<GridItem, { type: 'sequenced-loop' }>
  playing?: boolean
  status?: { enabled: boolean; pending: boolean }
  playhead?: number
  playheadSource?: { positions: Readonly<Ref<ReadonlyMap<string, number>>> }
  wantsPlayback: boolean
  gesture: ReturnType<Playback['loopGesture']>
  getCurves: Playback['loopPreviewCurves']
  notes: LoopNote[]
  previewX: Playback['previewX']
  previewY: Playback['previewY']
  previewColor: Playback['previewColor']
}>()
const emptyAutomation: SequencedLoopSettings['automation'][string] = []
const automation = computed(() => props.item.settings.automation[String(props.item.settings.clipIndex)] ?? emptyAutomation)
const emit = defineEmits<{
  keydown: [event: KeyboardEvent]
  arm: []
  togglePlayback: []
  clear: []
  clone: []
  changeIndex: [delta: number]
  openEditor: []
  quantize: []
}>()
const buttonSize = 44
const buttonGap = 4
const actionInset = 8
const controlPadding = 5
const control = ref<HTMLElement | null>(null)
const header = ref<HTMLElement | null>(null)
const buttonColumns = ref(0)
const buttonCapacity = ref(0)
watch([control, header], ([element, headerElement], _previous, onCleanup) => {
  if (!element || !headerElement) return
  let controlWidth = 0
  let controlHeight = 0
  let headerHeight = Infinity
  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (entry.target === element) {
        controlWidth = entry.contentRect.width + controlPadding * 2
        controlHeight = entry.contentRect.height + controlPadding * 2
      } else if (entry.target === headerElement) {
        headerHeight = entry.contentRect.height
      }
    }
    const width = Math.max(0, controlWidth - actionInset * 2)
    const height = Math.max(0, Math.min(controlHeight / 2, controlHeight - headerHeight - actionInset - buttonGap))
    buttonColumns.value = Math.min(LOOP_WIDGET_BUTTONS.length, Math.floor((width + buttonGap) / (buttonSize + buttonGap)))
    const rows = Math.floor((height + buttonGap) / (buttonSize + buttonGap))
    buttonCapacity.value = buttonColumns.value * rows
  })
  observer.observe(element)
  observer.observe(headerElement)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })
const priorityButtons: LoopWidgetButton[] = ['arm', 'editor', 'clear', 'next', 'previous']
const buttonPriority: LoopWidgetButton[] = [
  ...priorityButtons, ...LOOP_WIDGET_BUTTONS.map((button) => button.id).filter((id) => !priorityButtons.includes(id)),
]
const visibleButtons = computed(() => new Set(
  buttonPriority.filter((id) => loopWidgetButtonVisible(props.item.settings, id)).slice(0, buttonCapacity.value),
))
</script>

<template>
<div ref="control" class="loop-control"
  role="group" :aria-label="`${item.label} controls`" tabindex="0"
  :style="{ '--loop-color': item.settings.color, '--button-size': `${buttonSize}px`, '--button-gap': `${buttonGap}px`, '--action-inset': `${actionInset}px`, '--control-padding': `${controlPadding}px` }"
  aria-keyshortcuts="ArrowUp ArrowDown"
  title="Use the buttons to arm or play; swipe up or down to change clips"
  @pointerdown="gesture.down" @pointermove="gesture.move" @pointerup="gesture.up"
  @pointercancel="gesture.cancel" @lostpointercapture="gesture.cancel"
  @click="gesture.click" @keydown="emit('keydown', $event)">
  <div ref="header" class="loop-header">
    <strong>{{ item.label }}</strong>
    <span class="loop-status">Clip {{ item.settings.clipIndex }} · {{ status?.pending ? 'Waiting' : status?.enabled ? 'On' : wantsPlayback ? 'Ready' : 'Off' }}</span>
  </div>
  <LoopPreview :item="item" :clip-index="item.settings.clipIndex" :automation="automation" :notes="notes"
    :get-curves="getCurves" :length="item.settings.barLength * 4" :playhead="playhead" :playhead-source="playheadSource"
    :preview-x="previewX" :preview-y="previewY" :preview-color="previewColor" />
  <div v-if="visibleButtons.size" class="loop-actions"
    :style="{ '--button-columns': Math.min(buttonColumns, visibleButtons.size) }"
    @pointerdown.stop @pointermove.stop @pointerup.stop @pointercancel.stop @lostpointercapture.stop @click.stop @keydown.stop>
    <button v-if="visibleButtons.has('arm')" type="button" class="loop-action loop-arm" :class="{ armed: item.settings.armed }"
      :aria-label="`${item.settings.armed ? 'Disarm' : 'Arm'} ${item.label} for recording`"
      :aria-pressed="item.settings.armed" :title="item.settings.armed ? 'Disarm recording' : 'Arm for recording'"
      @pointerdown.stop @pointermove.stop @pointerup.stop @pointercancel.stop @lostpointercapture.stop @click.stop="emit('arm')">
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6" /></svg>
    </button>
    <button v-if="visibleButtons.has('play')" type="button" class="loop-action loop-play" :aria-label="`${wantsPlayback ? 'Pause' : 'Play'} ${item.label}${playing ? '' : ' when playback starts'}`"
      :aria-pressed="wantsPlayback"
      :title="playing ? (wantsPlayback ? 'Pause loop' : 'Play loop') : (wantsPlayback ? 'Do not start this loop when playback starts' : 'Start this loop when playback starts')"
      @pointerdown.stop @pointermove.stop @pointerup.stop @pointercancel.stop @lostpointercapture.stop @click.stop="emit('togglePlayback')">
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path v-if="wantsPlayback" d="M5 4h4v12H5z M11 4h4v12h-4z" />
        <path v-else d="M6 3.5 17 10 6 16.5z" />
      </svg>
    </button>
    <button v-if="visibleButtons.has('clear')" type="button" class="loop-action loop-clear"
      :aria-label="`Clear clip ${item.settings.clipIndex} in ${item.label}`"
      :title="`Clear clip ${item.settings.clipIndex}`"
      @pointerdown.stop @pointermove.stop @pointerup.stop @pointercancel.stop @lostpointercapture.stop @click.stop="emit('clear')">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 6h10l-.8 11H5.8L5 6Zm2-3h6l1 2H6l1-2Zm1 5v6m4-6v6" /></svg>
    </button>
    <button v-if="visibleButtons.has('clone')" type="button" class="loop-action loop-outline"
      :disabled="nextUnusedClipIndex(original.settings) === undefined" :aria-label="`Clone clip ${item.settings.clipIndex} in ${item.label}`"
      :title="nextUnusedClipIndex(original.settings) === undefined ? 'All clip indices are in use' : 'Clone clip'"
      @click="emit('clone')">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4h9v10H6zM4 7H3v10h9v-1M10.5 7v4M8.5 9h4" /></svg>
    </button>
    <button v-if="visibleButtons.has('previous')" type="button" class="loop-action loop-outline"
      :disabled="original.settings.clipIndex <= 0" :aria-label="`Previous clip in ${item.label}`" title="Previous clip"
      @click="emit('changeIndex', -1)">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m14 4-7 6 7 6M5 4v12" /></svg>
    </button>
    <button v-if="visibleButtons.has('next')" type="button" class="loop-action loop-outline"
      :disabled="original.settings.clipIndex >= MAX_LOOP_CLIP_INDEX" :aria-label="`Next clip in ${item.label}`" title="Next clip"
      @click="emit('changeIndex', 1)">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m6 4 7 6-7 6M15 4v12" /></svg>
    </button>
    <button v-if="visibleButtons.has('editor')" type="button" class="loop-action loop-outline"
      :aria-label="`Open ${item.label} editor`" title="Open editor"
      @click="emit('openEditor')">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3h14v14H3zM7 3v14M3 8h14M3 13h14" /></svg>
    </button>
    <button v-if="visibleButtons.has('quantize')" type="button" class="loop-action loop-quantize"
      :aria-label="`Record quantization ${item.settings.quantize}; change quantization`"
      title="Change record quantization" @click="emit('quantize')">Q {{ item.settings.quantize }}</button>
  </div>
</div>
</template>
<style>

.loop-header {
  display: flex;
  flex-direction: column;
  position:absolute;
  top: 0;
  width:100%;
}
.loop-control { position: relative; box-sizing: border-box; width: 100%; height: 100%; padding: var(--control-padding); display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); overflow: hidden; border: 1px solid var(--loop-color); border-radius: 4px; background: color-mix(in srgb, var(--loop-color) 7%, #171816); color: #e2edd9; touch-action: none; -webkit-tap-highlight-color: transparent; }
.loop-control:focus-visible { outline: 2px solid var(--loop-color); outline-offset: 2px; }
.loop-control strong, .loop-control .loop-status { max-width: 100%; overflow: hidden; text-align: center; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }
.loop-actions {
  display: grid; grid-template-columns: repeat(var(--button-columns), var(--button-size)); gap: var(--button-gap);
  position: absolute;
  bottom: var(--action-inset);
  left: var(--action-inset);
}
.loop-action { opacity: 0.5; box-sizing: border-box; width: var(--button-size); height: var(--button-size); padding: 2px; display: grid; grid-template-columns: minmax(0, 1fr); place-items: center; overflow: hidden; border: 1px solid color-mix(in srgb, var(--loop-color) 55%, #555); border-radius: 4px; background: #20221f; color: #e2edd9; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent; appearance: none; }
.loop-action:hover { opacity: 1; }
.loop-action:focus-visible { outline: 2px solid var(--loop-color); outline-offset: 2px; }
.loop-action svg { display: block; width: min(20px, 100%); height: auto; aspect-ratio: 1; fill: currentColor; }
.loop-action.loop-arm svg { fill: none; stroke: #ff6262; stroke-width: 2; }
.loop-action.loop-arm.armed svg { fill: #ff6262; }
.loop-action.loop-clear svg { fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.loop-action.loop-outline svg { fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.loop-action.loop-quantize { font-size: 9px; white-space: nowrap; }
.loop-action:disabled { opacity: .4; cursor: not-allowed; }

</style>