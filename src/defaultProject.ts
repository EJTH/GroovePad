// Copyright (C) 2026 DON:E (Elias Toft Hansen)
// SPDX-License-Identifier: AGPL-3.0-or-later

import { loadProjectFromFile } from './saveManager'
import type { SavedProject } from './project'

const defaultProjectUrl = new URL('../templates/default.zip', import.meta.url)
const welcomeProjectUrl = new URL('../templates/welcome.zip', import.meta.url)

export class TemplateFetchError extends Error {}

async function loadTemplate(url: URL, name: string): Promise<SavedProject> {
  let blob: Blob
  try {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    blob = await response.blob()
  } catch (error) {
    throw new TemplateFetchError(`Could not fetch ${name} project template: ${error instanceof Error ? error.message : String(error)}`)
  }
  return loadProjectFromFile(blob)
}

export const loadDefaultProject = () => loadTemplate(defaultProjectUrl, 'default')
export const loadWelcomeProject = () => loadTemplate(welcomeProjectUrl, 'welcome')
