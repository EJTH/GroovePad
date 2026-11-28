import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'
import { compileScript, parse } from '@vue/compiler-sfc'
import { createServer } from 'vite'
import { createRenderer, createSSRApp, h, reactive, ref } from 'vue'
import { renderToString } from '@vue/server-renderer'

function testRenderer() {
  return createRenderer({
    createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
    setText() {}, setElementText() {}, parentNode: () => null, nextSibling: () => null,
    insert() {}, remove() {}, patchProp() {},
  })
}

test('extracted loop widget forwards gestures and button actions', async () => {
  const server = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' })
  try {
    const grid = await server.ssrLoadModule('/src/grid.ts')
    const loopRows = await server.ssrLoadModule('/src/loopRows.ts')
    const source = await readFile(new URL('../src/components/widgets/SequencedLoop.vue', import.meta.url), 'utf8')
    const script = compileScript(parse(source).descriptor, { id: 'loop-widget', inlineTemplate: true }).content
    const code = ts.transpileModule(script, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
    const module = { exports: {} }
    const observers = []
    class ResizeObserver {
      constructor(callback) { this.callback = callback; this.elements = []; observers.push(this) }
      observe(element) { this.elements.push(element) }
      disconnect() {}
      notify() {
        this.callback(this.elements.map((target) => ({
          target, contentRect: target.props.class === 'loop-header' ? { width: 400, height: 30 } : { width: 400, height: 200 },
        })))
      }
    }
    vm.runInNewContext(code, { module, exports: module.exports, ResizeObserver,
      require: (path) => path === 'vue' ? vue : path === '../../grid' ? grid :
        path === './LoopPreview.vue' ? { __esModule: true, default: { render: () => null } } : loopRows })
    const item = grid.createControl('loop', 0, 0, 'sequenced-loop')
    item.settings.widgetButtons = { ...grid.defaultLoopWidgetButtons(), next: true, editor: true }
    const node = (type) => ({ type, children: [], props: {} })
    const renderer = createRenderer({
      createElement: node, createText: node, createComment: node,
      setText() {}, setElementText() {}, parentNode: (el) => el.parent, nextSibling: () => null,
      insert: (el, parent) => { el.parent = parent; parent.children.push(el) },
      remove() {}, patchProp: (el, key, _old, value) => { el.props[key] = value },
    })
    const calls = []
    const gesture = { down: () => calls.push('down'), move() {}, up() {}, cancel() {}, click() {} }
    const root = node('root')
    const app = renderer.createApp(module.exports.default, {
      item, original: item, wantsPlayback: false, gesture, getCurves: () => [], notes: [],
      previewX: () => 0, previewY: () => 0, previewColor: () => '',
      onKeydown: (event) => calls.push(event.key), onArm: () => calls.push('arm'),
      onChangeIndex: (delta) => calls.push(delta), onOpenEditor: () => calls.push('editor'),
    })
    app.mount(root)
    await vue.nextTick()
    observers[0].notify()
    await vue.nextTick()
    const control = root.children[0]
    control.props.onPointerdown({})
    control.props.onKeydown({ key: 'ArrowUp' })
    const actions = control.children.find((child) => child.props.class === 'loop-actions')
    const buttons = actions.children.filter((child) => child.type === 'button')
    const click = (label) => buttons.find((button) => button.props['aria-label'].startsWith(label))
      .props.onClick({ stopPropagation() {} })
    click('Arm ')
    click('Next clip')
    click('Open ')
    assert.deepEqual(calls, ['down', 'ArrowUp', 'arm', 1, 'editor'])
    app.unmount()
  } finally {
    await server.close()
  }
})
