/** The phone's own speech recognition. Not every iPhone allows it in a Home Screen app. */

export interface Talk {
  state: 'wait' | 'live' | 'heard' | 'quiet' | 'fail'
  text: string
}

interface Recognition extends EventTarget {
  lang: string
  interimResults: boolean
  start(): void
  abort(): void
  onstart: (() => void) | null
  onresult: ((event: { results: ArrayLike<Result> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
}
type Result = ArrayLike<{ transcript: string }> & { isFinal: boolean }
type Speaking = { SpeechRecognition?: new () => Recognition }
type SafariSpeaking = { webkitSpeechRecognition?: new () => Recognition }

const START_LIMIT = 6000

/** Starts listening and reports every change. Returns how to stop. Call it from a tap. */
export function listen(report: (talk: Talk) => void): () => void {
  const scope = window as Speaking & SafariSpeaking
  const Engine = scope.SpeechRecognition ?? scope.webkitSpeechRecognition
  let talk: Talk = { state: 'wait', text: '' }
  let active = true
  const tell = (state: Talk['state'], text = '') => {
    if (!active) return
    talk = { state, text }
    report(talk)
  }
  tell('wait')
  if (!Engine) {
    tell('fail')
    return () => undefined
  }
  const engine = new Engine()
  engine.lang = 'zh-TW'
  engine.interimResults = true
  // Some phones neither start nor complain.
  const stuck = setTimeout(() => {
    if (talk.state !== 'wait') return
    tell('fail')
    engine.abort()
  }, START_LIMIT)
  engine.onstart = () => tell('live')
  engine.onresult = ({ results }) => {
    const all = Array.from(results)
    const text = all
      .map((result) => result[0].transcript)
      .join('')
      .replace(/[。．.！!？?\s]+$/u, '')
    tell(all.at(-1)?.isFinal ? (text ? 'heard' : 'quiet') : 'live', text)
  }
  engine.onerror = ({ error }) => {
    clearTimeout(stuck)
    if (talk.state !== 'fail') tell(error === 'no-speech' ? 'quiet' : 'fail')
  }
  engine.onend = () => {
    clearTimeout(stuck)
    if (talk.state === 'live') tell(talk.text ? 'heard' : 'quiet', talk.text)
  }
  try {
    engine.start()
  } catch {
    clearTimeout(stuck)
    tell('fail')
  }
  return () => {
    active = false
    clearTimeout(stuck)
    engine.abort()
  }
}
