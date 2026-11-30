<script setup lang="ts">
import { computed } from 'vue'
import type { GridItem } from '../../grid'
import { enableMidi, midiAccess, midiError, midiRequesting, midiRevision } from '../../midi'

const props = defineProps<{ item: Extract<GridItem, { type: 'midi-in' | 'midi-out' }> }>()
const device = computed(() => {
  midiRevision.value
  const ports = props.item.type === 'midi-in' ? midiAccess.value?.inputs : midiAccess.value?.outputs
  const port = ports?.get(props.item.settings.deviceId)
  return port?.state === 'connected' ? (port.name || port.id) : props.item.settings.deviceId ? 'Device unavailable' : 'No device selected'
})
</script>

<template>
  <div class="midi-control">
    <span>{{ item.label }}</span>
    <button v-if="!midiAccess" type="button" :disabled="midiRequesting" @click="enableMidi">Enable MIDI</button>
    <template v-else>
      <strong>{{ device }}</strong>
      <small>{{ item.settings.channel ? `Channel ${item.settings.channel}` : 'All channels' }}</small>
    </template>
    <small v-if="midiError" role="alert">{{ midiError }}</small>
  </div>
</template>

<style scoped>
.midi-control { width: 100%; height: 100%; min-width: 0; padding: 6px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; border: 2px solid var(--accent); border-radius: 6px; background: #30392b; color: #e2edd9; }
.midi-control span, .midi-control strong, .midi-control small { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.midi-control span, .midi-control small { font-size: 11px; }
.midi-control strong { font-size: 12px; }
</style>
