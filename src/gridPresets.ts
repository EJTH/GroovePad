// Copyright (C) 2026 DON:E (Elias Toft Hansen)
// SPDX-License-Identifier: AGPL-3.0-or-later

import { BlobReader, TextWriter, ZipReader } from '@zip.js/zip.js'
import type { InjectionKey, Ref } from 'vue'
import { gridScopes, type GridItem, type GridLayout } from './grid'
import { isSavedProject, type Bank, type SavedProject } from './project'
import { samplesInBanks } from './sampleAssets'
import { cloneLayout } from './subGridClipboard'
import { loadProjectFromFile, saveProjectToFile } from './saveManager'

export type PresetKind = 'bank' | 'subgrid'
export type PresetCategory = 'all' | 'fx' | 'inst' | 'other'
export type PresetSort = 'name' | 'factory' | 'user'
export type PresetSortDirection = 'asc' | 'desc'
export interface GridPreset {
  id: string
  kind: PresetKind
  name: string
  categoryName?: string
  factoryName?: string
  project: SavedProject
}

export interface GridPresetStore {
  presets: Ref<GridPreset[]>
  pendingFactoryPreset: Ref<GridPreset | null>
  saveSubgrid: (item: Extract<GridItem, { type: 'sub-grid' }>, scope: string) => void
  insertSubgrid: (preset: GridPreset, scope: string, id: string, x: number, y: number) => Extract<GridItem, { type: 'sub-grid' }>
  loadFactorySubgrids: () => Promise<GridPreset[]>
  saveFactoryPreset: (preset: GridPreset) => Promise<void>
}

export const gridPresetKey: InjectionKey<GridPresetStore> = Symbol('grid-presets')

export function matchesPresetFilter(name: string, search: string, category: PresetCategory, categoryName = name): boolean {
  const kind = /^fx-/i.test(categoryName) ? 'fx' : /^inst-/i.test(categoryName) ? 'inst' : 'other'
  return (category === 'all' || category === kind) && name.toLowerCase().includes(search.trim().toLowerCase())
}

export function sortPresetEntries<T extends { name: string; source: 'factory' | 'user' }>(
  entries: T[], sort: PresetSort, direction: PresetSortDirection,
): T[] {
  const sign = direction === 'asc' ? 1 : -1
  return [...entries].sort((a, b) => {
    const sourceOrder = sort === 'name' || a.source === b.source ? 0
      : a.source === sort ? -1 : 1
    return sign * (sourceOrder || a.name.localeCompare(b.name) || a.source.localeCompare(b.source))
  })
}

function presetId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `preset-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function isSelfContained(bank: Bank): boolean {
  const scopes = gridScopes([bank])
  const ids = new Set(scopes.map((scope) => scope.id))
  for (const scope of scopes) for (const item of scope.layout.items) {
    if (item.type !== 'sequenced-loop') continue
    const entries = [...Object.values(item.settings.clips).flat(), ...Object.values(item.settings.automation).flat(),
      ...Object.values(item.settings.mutedRows ?? {}).flat()]
    if (entries.some((entry) => entry.bankId && !ids.has(entry.bankId))) {
      return false
    }
  }
  return true
}

function makeProject(bank: Bank): SavedProject {
  if (!isSelfContained(bank)) {
    throw new Error('This preset contains loop references outside the grid. Remove those references before saving it.')
  }
  const project: SavedProject = { version: 1, bpm: 120, banks: [bank], selectedBankId: bank.id, assets: samplesInBanks([bank]) }
  if (!isSavedProject(project)) throw new Error('The grid cannot be saved as a preset.')
  return project
}

export function createBankPreset(bank: Bank): GridPreset {
  const copy = { ...bank, layout: cloneLayout(bank.layout, bank.id, bank.id) }
  return { id: presetId(), kind: 'bank', name: bank.title, project: makeProject(copy) }
}

export function createSubgridPreset(item: Extract<GridItem, { type: 'sub-grid' }>, scope: string): GridPreset {
  const copy = { ...item, id: 'subgrid', x: 0, y: 0, settings: { ...item.settings,
    exposedPorts: item.settings.exposedPorts.map((port) => ({ ...port })),
    surfaceItemIds: [...item.settings.surfaceItemIds],
    layout: cloneLayout(item.settings.layout, scope, 'preset/subgrid') } }
  const bank: Bank = { id: 'preset', title: item.label, icon: '▦', color: '#b8d986',
    layout: { columns: copy.width, rows: copy.height, items: [copy], connections: [] } }
  return { id: presetId(), kind: 'subgrid', name: item.label, project: makeProject(bank) }
}

export function isGridPreset(value: unknown): value is GridPreset {
  if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string' || !value.id ||
    !('name' in value) || typeof value.name !== 'string' || !value.name.trim() ||
    ('categoryName' in value && (typeof value.categoryName !== 'string' || !value.categoryName)) ||
    ('factoryName' in value && (typeof value.factoryName !== 'string' || !value.factoryName)) ||
    !('kind' in value) || (value.kind !== 'bank' && value.kind !== 'subgrid') ||
    !('project' in value) || !isSavedProject(value.project) || value.project.banks.length !== 1) return false
  const bank = value.project.banks[0]!
  if (value.kind === 'subgrid' && (bank.layout.items.length !== 1 || bank.layout.items[0]?.type !== 'sub-grid' ||
    bank.layout.connections.length !== 0)) return false
  return isSelfContained(bank)
}

export function saveNamedGridPreset(existing: GridPreset[], preset: GridPreset, name: string): GridPreset[] {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Enter a preset name.')
  const key = trimmed.toLowerCase()
  const index = existing.findIndex((entry) => entry.name.trim().toLowerCase() === key)
  const named = { ...preset, name: trimmed, ...(index >= 0 ? { id: existing[index]!.id } : {}) }
  if (!isGridPreset(named)) throw new Error('Invalid preset.')
  if (index < 0) return [...existing, named]
  return existing.flatMap((entry, entryIndex) =>
    entryIndex === index ? [named] : entry.name.trim().toLowerCase() === key ? [] : [entry])
}

export function insertSubgridPreset(preset: GridPreset, scope: string, id: string, x: number, y: number): Extract<GridItem, { type: 'sub-grid' }> {
  if (!isGridPreset(preset) || preset.kind !== 'subgrid') throw new Error('Invalid subgrid preset.')
  const bank = preset.project.banks[0]!
  const source = bank.layout.items[0]!
  if (source.type !== 'sub-grid') throw new Error('Invalid subgrid preset.')
  return { ...source, id, x, y, settings: { ...source.settings,
    exposedPorts: source.settings.exposedPorts.map((port) => ({ ...port })),
    surfaceItemIds: [...source.settings.surfaceItemIds],
    layout: cloneLayout(source.settings.layout, `${bank.id}/${source.id}`, `${scope}/${id}`) } }
}

export async function exportGridPreset(preset: GridPreset): Promise<Blob> {
  if (!isGridPreset(preset)) throw new Error('Invalid preset.')
  return saveProjectToFile(preset.project, preset.kind, preset.name)
}

export async function importGridPreset(blob: Blob): Promise<GridPreset> {
  const reader = new ZipReader(new BlobReader(blob))
  let kind: unknown
  let name: unknown
  try {
    const entries = await reader.getEntries()
    const manifests = entries.filter((entry) => entry.filename === 'manifest.json')
    const entry = manifests[0]
    if (manifests.length !== 1 || !entry || entry.directory) throw new Error('Invalid preset manifest.')
    const manifest: unknown = JSON.parse(await entry.getData(new TextWriter(), { checkSignature: true }))
    if (!manifest || typeof manifest !== 'object' || !('presetKind' in manifest)) throw new Error('This is not a preset ZIP.')
    kind = manifest.presetKind
    name = 'presetName' in manifest ? manifest.presetName : undefined
  } finally {
    await reader.close()
  }
  if (kind !== 'bank' && kind !== 'subgrid') throw new Error('Unsupported preset type.')
  if (name !== undefined && (typeof name !== 'string' || !name.trim())) throw new Error('Invalid preset name.')
  const project = await loadProjectFromFile(blob)
  const preset = { id: presetId(), kind, name: typeof name === 'string' ? name.trim() : project.banks[0]?.title ?? '', project }
  if (!isGridPreset(preset)) throw new Error('Invalid or unsupported preset.')
  return preset
}

function omitRecordedLoopSequences(layout: GridLayout): void {
  for (const item of layout.items) {
    if (item.type === 'sequenced-loop') {
      for (const notes of Object.values(item.settings.clips)) notes.length = 0
      for (const events of Object.values(item.settings.automation)) events.length = 0
    } else if (item.type === 'sub-grid') {
      omitRecordedLoopSequences(item.settings.layout)
    }
  }
}

export async function loadFactoryGridPreset(load: () => Promise<string>): Promise<GridPreset> {
  const response = await fetch(await load())
  if (!response.ok) throw new Error(`Download failed (${response.status}).`)
  const preset = await importGridPreset(await response.blob())
  for (const bank of preset.project.banks) omitRecordedLoopSequences(bank.layout)
  return preset
}
