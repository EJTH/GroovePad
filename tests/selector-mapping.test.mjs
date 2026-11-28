import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'
import { compileScript, parse } from '@vue/compiler-sfc'
import { renderToString } from '@vue/server-renderer'
import { createServer } from 'vite'

async function loadGridPlayback(dependencies) {
  const source = await readFile(new URL('../src/components/useGridPlayback.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const module = { exports: {} }
  vm.runInNewContext(code, { module, exports: module.exports,
    require: (path) => path === 'vue' ? { ...vue, onBeforeUnmount() {} } : dependencies[path] ?? { default: {} } })
  return module.exports
}
