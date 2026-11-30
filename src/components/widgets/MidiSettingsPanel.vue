<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { midiLearnedId, type GridItem, type GridLayout, type MidiLearnedOutput, type SubGridSettings } from '../../grid'
import { enableMidi, midiAccess, midiError, midiRequesting, midiRevision, reportMidiError } from '../../midi'
import NumericSetting from '../UI/NumericSetting.vue'

const props = defineProps<{
  draft: Extract<GridItem, { type: 'midi-in' | 'midi-out' }>
  layout: GridLayout
  ownerSettings?: SubGridSettings
}>()
const learning = ref(false)
const notice = ref('')
const ports = computed(() => {
  midiRevision.value
  const devices = props.draft.type === 'midi-in' ? midiAccess.value?.inputs : midiAccess.value?.outputs
  return [...(devices?.values() ?? [])].filter((port) => port.state === 'connected')
})

watch(() => [learning.value, props.draft.type, props.draft.settings.deviceId, props.draft.settings.channel,
  midiAccess.value, midiRevision.value] as const, (_values, _previous, onCleanup) => {
  const item = props.draft
  if (!learning.value || item.type !== 'midi-in') return
  const settings = item.settings
  const port = midiAccess.value?.inputs.get(settings.deviceId)
  if (!port || port.state !== 'connected') return
  function learn(event: MIDIMessageEvent) {
    const data = event.data
    if (!data || data.length < 3) return
    const status = data[0]!
    const channel = (status & 15) + 1
    const kind = status & 0xf0
    const number = data[1]!
    const value = data[2]!
    if ((settings.channel && settings.channel !== channel) || number > 127 || value > 127) return
    if (kind !== 0xb0 && (kind !== 0x90 || value === 0)) return
    const type = kind === 0xb0 ? 'cc' : 'note'
    const id = midiLearnedId(type, channel, number)
    const learned = settings.learned ?? (settings.learned = [])
    if (learned.some((output) => output.id === id)) return
    learned.push({
      id, kind: type, channel, number, label: `${type === 'cc' ? 'CC' : 'Pad'} ${number} (Ch ${channel})`,
      ...(type === 'note' ? { outputNote: number } : {}),
    })
    notice.value = ''
  }
  port.addEventListener('midimessage', learn)
  void port.open().catch(reportMidiError)
  onCleanup(() => port.removeEventListener('midimessage', learn))
}, { immediate: true, flush: 'sync' })

function rename(output: MidiLearnedOutput, event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  output.label = input.value.trim() || output.label
  input.value = output.label
}

function removeOutput(output: MidiLearnedOutput) {
  const item = props.draft
  if (item.type !== 'midi-in') return
  if (props.layout.connections.some((wire) => wire.sourceId === item.id && wire.sourceParameter === output.id) ||
    props.ownerSettings?.exposedPorts.some((port) => port.itemId === item.id && port.parameterId === output.id)) {
    notice.value = 'Remove this output’s wires and exposed ports before deleting it.'
    return
  }
  const index = item.settings.learned?.findIndex((entry) => entry.id === output.id) ?? -1
  if (index >= 0) item.settings.learned?.splice(index, 1)
  notice.value = ''
}
</script>

<template>
  <div class="settings-section">
    <h3>{{ draft.type === 'midi-in' ? 'MIDI IN' : 'MIDI OUT' }} settings</h3>
    <button v-if="!midiAccess" type="button" :disabled="midiRequesting" @click="enableMidi">Enable MIDI</button>
    <p v-if="midiError" role="alert">{{ midiError }}</p>
    <label>Device
      <select v-model="draft.settings.deviceId">
        <option value="">No device selected</option>
        <option v-if="draft.settings.deviceId && !ports.some((port) => port.id === draft.settings.deviceId)"
          :value="draft.settings.deviceId">Saved device unavailable</option>
        <option v-for="port in ports" :key="port.id" :value="port.id">{{ port.name || port.id }}</option>
      </select>
    </label>
    <label>Channel
      <select v-model.number="draft.settings.channel">
        <option v-if="draft.type === 'midi-in'" :value="0">All channels</option>
        <option v-for="channel in 16" :key="channel" :value="channel">{{ channel }}</option>
      </select>
    </label>
    <template v-if="draft.type === 'midi-in'">
      <button type="button" :aria-pressed="learning" @click="learning = !learning">
        {{ learning ? 'Stop learning' : 'Learn outputs' }}
      </button>
      <p v-if="learning" role="status">{{ ports.some((port) => port.id === draft.settings.deviceId)
        ? 'Move knobs or press pads to add outputs.' : 'Select an available MIDI input to learn outputs.' }}</p>
      <div v-for="output in draft.settings.learned ?? []" :key="output.id" class="learned-output">
        <label>Output name <input :value="output.label" @change="rename(output, $event)" /></label>
        <small>{{ output.kind === 'cc' ? 'CC' : 'Pad note' }} {{ output.number }} · Channel {{ output.channel }}</small>
        <NumericSetting v-if="output.kind === 'note'" :model-value="output.outputNote ?? output.number"
          label="Output note" :min="0" :max="127" integer @update:model-value="output.outputNote = $event" />
        <button type="button" @click="removeOutput(output)">Remove output</button>
      </div>
      <p v-if="notice" role="alert">{{ notice }}</p>
    </template>
  </div>
</template>

<style scoped>
.learned-output { display: flex; flex-direction: column; gap: 6px; border-top: 1px solid var(--border); padding-top: 8px; }
</style>
