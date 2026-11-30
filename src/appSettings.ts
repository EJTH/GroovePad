// Copyright (C) 2026 DON:E (Elias Toft Hansen)
// SPDX-License-Identifier: AGPL-3.0-or-later

import { reactive, ref, watch } from 'vue'
import { isBeta } from './appChannel'
import { CONTROL_UPDATE_INTERVALS, type ControlUpdateInterval } from './controlUpdate'
import { RECORDING_FORMATS, type RecordingFormat } from './audio/sessionRecording'

export interface AppSettings {
  previewThickness: number
  controlUpdateInterval: 'auto' | ControlUpdateInterval
  latencyHint: 'interactive' | 'balanced' | 'playback'
  sampleRate: number | null
  recordingFormat: RecordingFormat
}

const storageKey = isBeta ? 'groovepad.beta.settings.v1' : 'groovepad.settings.v1'
const defaults: AppSettings = {
  previewThickness: 1,
  controlUpdateInterval: 'auto',
  latencyHint: 'balanced',
  sampleRate: null,
  recordingFormat: 'wav',
}

export const appSettings = reactive<AppSettings>({ ...defaults })
export const appSettingsError = ref('')
export const audioSettingsError = ref('')

function isAppSettings(value: unknown): value is AppSettings {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    'previewThickness' in value && typeof value.previewThickness === 'number' &&
    Number.isFinite(value.previewThickness) && value.previewThickness >= 0.25 && value.previewThickness <= 4 &&
    'controlUpdateInterval' in value &&
    (value.controlUpdateInterval === 'auto' || CONTROL_UPDATE_INTERVALS.some((interval) => interval === value.controlUpdateInterval)) &&
    'latencyHint' in value &&
    (value.latencyHint === 'interactive' || value.latencyHint === 'balanced' || value.latencyHint === 'playback') &&
    'sampleRate' in value && (value.sampleRate === null ||
      (typeof value.sampleRate === 'number' && Number.isInteger(value.sampleRate) && value.sampleRate >= 8000 && value.sampleRate <= 96000)) &&
    'recordingFormat' in value && RECORDING_FORMATS.some((format) => format.id === value.recordingFormat)
}

try {
  const saved = localStorage.getItem(storageKey)
  if (saved !== null) {
    const value: unknown = JSON.parse(saved)
    if (!isAppSettings(value)) throw new Error('Saved settings are invalid or unsupported.')
    appSettings.previewThickness = value.previewThickness
    appSettings.controlUpdateInterval = value.controlUpdateInterval
    appSettings.latencyHint = value.latencyHint
    appSettings.sampleRate = value.sampleRate
    appSettings.recordingFormat = value.recordingFormat
  }
} catch (error) {
  appSettingsError.value = `App settings could not be loaded: ${error instanceof Error ? error.message : String(error)} Changes will replace the saved settings.`
}

watch(appSettings, () => {
  try {
    localStorage.setItem(storageKey, JSON.stringify(appSettings))
    appSettingsError.value = ''
  } catch (error) {
    appSettingsError.value = `App settings could not be saved: ${error instanceof Error ? error.message : String(error)}`
  }
}, { flush: 'sync' })
