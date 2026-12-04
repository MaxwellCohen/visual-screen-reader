import type { ReaderLineItem } from './flatten-ax-tree-reader'

/** Build the phrase a screen reader would roughly announce for a reader line. */
export function readerLineToUtterance(line: ReaderLineItem): string {
  const parts: string[] = []

  switch (line.kind) {
    case 'heading':
      parts.push(`heading level ${line.headingLevel ?? 2}`)
      if (line.label) parts.push(line.label)
      break
    case 'image':
      parts.push(line.label ? `image, ${line.label}` : 'unlabeled image')
      break
    case 'link':
      parts.push('link')
      if (line.label) parts.push(line.label)
      break
    case 'button':
      parts.push('button')
      parts.push(line.label ?? 'unlabeled')
      break
    case 'control':
      if (line.role) parts.push(line.role)
      if (line.label) parts.push(line.label)
      break
    case 'listitem':
      parts.push('list item')
      if (line.label) parts.push(line.label)
      break
    case 'landmark':
      parts.push(line.landmarkRole ?? line.role ?? 'landmark')
      if (line.label) parts.push(line.label)
      break
    case 'table':
      parts.push('table')
      if (line.label) parts.push(line.label)
      break
    case 'row':
      parts.push(line.label ?? 'row')
      break
    case 'cell':
      if (line.role === 'columnheader') parts.push('column header')
      else if (line.role === 'rowheader') parts.push('row header')
      else parts.push('cell')
      if (line.label) parts.push(line.label)
      break
    default:
      if (line.label) parts.push(line.label)
      else if (line.role) parts.push(line.role)
  }

  const notes = (line.noteTokens ?? []).filter(
    (token) => token !== 'link' && !token.startsWith('http') && token !== line.role,
  )
  if (notes.length > 0) parts.push(notes.join(', '))

  return parts.join(', ').replace(/\s+/g, ' ').trim()
}

export interface SpeechEngine {
  speak(text: string): Promise<void>
  cancel(): void
  get speaking(): boolean
}

/** Browser `speechSynthesis` wrapper; injectable for tests. */
export function createBrowserSpeechEngine(
  synth: SpeechSynthesis = globalThis.speechSynthesis,
): SpeechEngine {
  let current: SpeechSynthesisUtterance | null = null

  return {
    get speaking() {
      return synth.speaking || current != null
    },
    cancel() {
      current = null
      synth.cancel()
    },
    speak(text: string) {
      return new Promise<void>((resolve, reject) => {
        synth.cancel()
        if (!text) {
          resolve()
          return
        }
        const utterance = new SpeechSynthesisUtterance(text)
        current = utterance
        utterance.onend = () => {
          if (current === utterance) current = null
          resolve()
        }
        utterance.onerror = (event) => {
          if (current === utterance) current = null
          // Interrupted/canceled is expected when jumping or stopping.
          if (event.error === 'interrupted' || event.error === 'canceled') resolve()
          else reject(new Error(event.error || 'speech failed'))
        }
        synth.speak(utterance)
      })
    },
  }
}

export interface ReaderSpeechController {
  speakLine(line: ReaderLineItem): Promise<void>
  /** Speak from `startIndex` through the end of `lines`, highlighting via `onLine`. */
  speakFrom(
    lines: ReaderLineItem[],
    startIndex: number,
    onLine?: (index: number, line: ReaderLineItem) => void,
  ): Promise<void>
  stop(): void
  get speaking(): boolean
}

export function createReaderSpeechController(
  engine: SpeechEngine = createBrowserSpeechEngine(),
): ReaderSpeechController {
  let generation = 0

  return {
    get speaking() {
      return engine.speaking
    },
    stop() {
      generation += 1
      engine.cancel()
    },
    async speakLine(line) {
      const mine = ++generation
      const text = readerLineToUtterance(line)
      await engine.speak(text)
      if (mine !== generation) return
    },
    async speakFrom(lines, startIndex, onLine) {
      const mine = ++generation
      const from = Math.max(0, Math.min(startIndex, lines.length))
      for (let i = from; i < lines.length; i++) {
        if (mine !== generation) return
        const line = lines[i]!
        onLine?.(i, line)
        const text = readerLineToUtterance(line)
        if (!text) continue
        await engine.speak(text)
      }
    },
  }
}
