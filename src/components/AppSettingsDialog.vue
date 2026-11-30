<script setup lang="ts">
import { appSettings, appSettingsError, audioSettingsError } from '../appSettings'
import { CONTROL_UPDATE_INTERVALS } from '../controlUpdate'
import { RECORDING_FORMATS, supportedRecordingFormats } from '../audio/sessionRecording'
import SettingsDialog from './UI/SettingsDialog.vue'

defineEmits<{ close: [] }>()
const supportedFormats = supportedRecordingFormats()

function updateThickness(event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  if (Number.isFinite(input.valueAsNumber) && input.valueAsNumber >= 0.25 && input.valueAsNumber <= 4) {
    appSettings.previewThickness = input.valueAsNumber
  }
}

function finishThickness(event: Event) {
  const input = event.target
  if (input instanceof HTMLInputElement) input.value = String(appSettings.previewThickness)
}

function updateSampleRate(event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  if (input.value === '') appSettings.sampleRate = null
  else if (Number.isInteger(input.valueAsNumber) && input.valueAsNumber >= 8000 && input.valueAsNumber <= 96000) {
    appSettings.sampleRate = input.valueAsNumber
  }
}

function finishSampleRate(event: Event) {
  const input = event.target
  if (input instanceof HTMLInputElement) input.value = appSettings.sampleRate === null ? '' : String(appSettings.sampleRate)
}
</script>

<template>
  <SettingsDialog title="Settings" @close="$emit('close')">
    <form class="settings-form bank-form" @submit.prevent="$emit('close')">
      <label>Sequencer preview line thickness (scale)
        <input :value="appSettings.previewThickness" type="number" min="0.25" max="4" step="0.25" required
          @input="updateThickness" @blur="finishThickness">
      </label>
      <label>Max control update interval
        <select v-model="appSettings.controlUpdateInterval">
          <option value="auto">Auto (use project setting)</option>
          <option v-for="interval in CONTROL_UPDATE_INTERVALS" :key="interval" :value="interval">{{ interval }} note</option>
        </select>
      </label>
      <label>Audio context latency hint
        <select v-model="appSettings.latencyHint">
          <option value="interactive">Interactive</option>
          <option value="balanced">Balanced</option>
          <option value="playback">Playback</option>
        </select>
      </label>
      <label>Audio context sample rate (Hz, blank for device default)
        <input :value="appSettings.sampleRate ?? ''" type="number" min="8000" max="96000" step="1"
          @input="updateSampleRate" @blur="finishSampleRate">
      </label>
      <p>Audio context changes apply after reloading the app. Supported sample rates depend on your browser and device.</p>
      <label>Session recording format
        <select v-model="appSettings.recordingFormat" :disabled="!supportedFormats.length">
          <option v-if="!supportedFormats.includes(appSettings.recordingFormat)" :value="appSettings.recordingFormat" disabled>{{ appSettings.recordingFormat.toUpperCase() }} (not supported in this browser)</option>
          <option v-for="format in RECORDING_FORMATS.filter((item) => supportedFormats.includes(item.id))" :key="`${format.id}:${format.mimeType}`" :value="format.id">{{ format.label }}</option>
        </select>
      </label>
      <p v-if="!supportedFormats.includes(appSettings.recordingFormat)" class="grid-message" role="status">Choose a supported recording format before recording.</p>
      <p v-if="appSettingsError" class="grid-message" role="alert">{{ appSettingsError }}</p>
      <p v-if="audioSettingsError" class="grid-message" role="alert">{{ audioSettingsError }}</p>
    </form>
  </SettingsDialog>
</template>
