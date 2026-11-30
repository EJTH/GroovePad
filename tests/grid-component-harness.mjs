import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import ts from 'typescript'

export async function loadGridComposables(modules, vueMock) {
  for (const name of [
    'useGridNoteRouting', 'useGridNumericBoundary', 'useGridSelectorRouting',
    'useGridAudioGraph', 'useGridWiring', 'useSubgridPresetPicker',
  ]) {
    const source = await readFile(new URL(`../src/components/${name}.ts`, import.meta.url), 'utf8')
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
    const module = { exports: {} }
    vm.runInNewContext(code, {
      module, exports: module.exports, console, clearTimeout, setTimeout,
      require: (path) => {
        if (path === 'vue') return vueMock
        if (!(path in modules)) throw new Error(`Missing grid harness module: ${path}`)
        return modules[path]
      },
    })
    modules[`./${name}`] = module.exports
  }
  modules['./useGridMidi'] = { useGridMidi: () => ({ note() {}, releaseWire() {} }) }
}
