// Copyright (C) 2026 DON:E (Elias Toft Hansen)
// SPDX-License-Identifier: AGPL-3.0-or-later

import { gridScopes, type GridLayout, type SubGridSettings } from '../grid'
import type { Bank } from '../project'

export function uncachedDrumIds(layout: GridLayout, bankId: string, banks?: Bank[], ports?: SubGridSettings['exposedPorts']) {
  const ids = new Set<string>()
  for (const wire of layout.connections) if (wire.targetParameter !== 'note') ids.add(wire.targetId)
  for (const port of ports ?? []) {
    if (port.kind === 'numeric' && port.direction === 'input' && port.itemId) ids.add(port.itemId)
  }
  const scopes = gridScopes(banks ?? [])
  if (!scopes.some((scope) => scope.layout === layout)) scopes.push({ id: bankId, title: '', layout })
  for (const scope of scopes) for (const item of scope.layout.items) {
    if (item.type !== 'sequenced-loop') continue
    for (const events of Object.values(item.settings.automation)) for (const event of events) {
      if ((event.bankId ?? scope.id) === bankId && event.parameter.startsWith('setting:instrument-pad:')) ids.add(event.sourceId)
    }
  }
  return ids
}
