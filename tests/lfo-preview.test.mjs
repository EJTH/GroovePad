import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'
import { compileScript, parse } from '@vue/compiler-sfc'
import { renderToString } from '@vue/server-renderer'
import { createServer } from 'vite'

test('shared waveform reflects the LFO settings and phase', async () => {
  const server = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const { default: Waveform } = await server.ssrLoadModule('/src/components/widgets/LFOWaveform.vue')
    const settings = { waveform: 'square', rateMode: 'free', rate: 1, depth: 0.5, offset: 0.25, smoothness: 0 }
    const render = (phase) => renderToString(vue.createSSRApp({
      render: () => vue.h(Waveform, { settings, phase }),
    }))
    let html = await render(0.25)
    assert.match(html, /d="M 0 12\.5 L 1\.5625 12\.5/)
    assert.match(html, /L 50 62\.5/)
    assert.match(html, /transform="translate\(-25 0\)"/)
    settings.waveform = 'saw'
    settings.offset = 1
    html = await render(0)
    assert.match(html, /d="M 0 25 L 1\.5625 24\.21875/)
    assert.match(html, /L 50 0/)
  } finally {
    await server.close()
  }
})

