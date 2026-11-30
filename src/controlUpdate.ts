import type { InjectionKey, Ref } from 'vue'

export const CONTROL_UPDATE_INTERVALS = ['1/4', '1/8', '1/16', '1/32'] as const
export type ControlUpdateInterval = typeof CONTROL_UPDATE_INTERVALS[number]
export const DEFAULT_CONTROL_UPDATE_INTERVAL: ControlUpdateInterval = '1/32'

export function effectiveControlUpdateInterval(project: ControlUpdateInterval, override: 'auto' | ControlUpdateInterval): ControlUpdateInterval {
  return override === 'auto' ? project : override
}

export interface ControlUpdateTiming {
  interval: Readonly<Ref<ControlUpdateInterval>>
  position: (time: number) => number
}

export const controlUpdateTimingKey: InjectionKey<ControlUpdateTiming> = Symbol('control-update-timing')

export function controlUpdateStep(position: number, interval: ControlUpdateInterval): number {
  return Math.floor(position * Number(interval.slice(2)) / 4)
}

export function createControlUpdateQueue<T>(timing: ControlUpdateTiming | undefined, apply: (value: T) => void) {
  let pending: T | undefined
  let step = 0
  let interval: ControlUpdateInterval | undefined
  let frame: number | undefined
  function flush() {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    const value = pending
    pending = undefined
    if (value !== undefined) apply(value)
  }
  function cancel() {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    pending = undefined
  }
  function tick(time: number) {
    frame = undefined
    if (pending === undefined || !timing) return
    const nextInterval = timing.interval.value
    const nextStep = controlUpdateStep(timing.position(time), nextInterval)
    if (nextInterval !== interval) {
      interval = nextInterval
      step = nextStep
    } else if (nextStep !== step) {
      flush()
      return
    }
    frame = requestAnimationFrame(tick)
  }
  function push(value: T) {
    if (!timing) { apply(value); return }
    if (pending === undefined) {
      interval = timing.interval.value
      step = controlUpdateStep(timing.position(performance.now()), interval)
      frame = requestAnimationFrame(tick)
    }
    pending = value
  }
  return { get pending() { return pending }, push, flush, cancel }
}

export function createControlUpdateTiming(options: {
  interval: Readonly<Ref<ControlUpdateInterval>>
  bpm: () => number
  playing: () => boolean
  transportPosition: () => number
  now: () => number
}) {
  let beat = 0
  let time = options.now()
  let tempo = options.bpm()
  let playing = options.playing()
  function position(next: number) {
    const nextTime = Math.max(next, time)
    if (playing || options.playing()) beat = options.transportPosition()
    else beat += (nextTime - time) * tempo / 60000
    time = nextTime
    tempo = options.bpm()
    playing = options.playing()
    return beat
  }
  return { interval: options.interval, position, refresh: () => position(options.now()) }
}
