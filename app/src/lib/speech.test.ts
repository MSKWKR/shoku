import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { listen, type Talk } from './speech'

class Engine {
  static last: Engine
  lang = ''
  onstart?: () => void
  onresult?: (event: unknown) => void
  onerror?: (event: { error: string }) => void
  onend?: () => void
  start = vi.fn()
  abort = vi.fn()
  constructor() {
    Engine.last = this
  }
  say(transcript: string, isFinal: boolean) {
    this.onresult?.({ results: [Object.assign([{ transcript }], { isFinal })] })
  }
}

let talk: Talk
const report = (next: Talk) => (talk = next)

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { webkitSpeechRecognition: Engine })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('hears Chinese and drops the full stop', () => {
  listen(report)
  expect(Engine.last.lang).toBe('zh-TW')
  Engine.last.onstart?.()
  Engine.last.say('雞', false)
  expect(talk).toEqual({ state: 'live', text: '雞' })
  Engine.last.say('雞蛋。', true)
  Engine.last.onend?.()
  expect(talk).toEqual({ state: 'heard', text: '雞蛋' })
})

test('silence, refusal and a phone without speech', () => {
  listen(report)
  Engine.last.onstart?.()
  Engine.last.onend?.()
  expect(talk.state).toBe('quiet')
  listen(report)
  Engine.last.onerror?.({ error: 'not-allowed' })
  expect(talk.state).toBe('fail')
  vi.stubGlobal('window', {})
  listen(report)
  expect(talk.state).toBe('fail')
})

test('gives up when it never starts, and stays quiet once stopped', () => {
  listen(report)
  vi.advanceTimersByTime(6000)
  expect(talk.state).toBe('fail')
  Engine.last.onerror?.({ error: 'aborted' })
  expect(talk.state).toBe('fail')
  const stop = listen(report)
  stop()
  Engine.last.say('雞蛋', true)
  expect(talk.state).toBe('wait')
})
