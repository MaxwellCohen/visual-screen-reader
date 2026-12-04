import { describe, expect, it, vi } from 'vitest'
import type { ReaderLineItem } from './flatten-ax-tree-reader'
import {
  createReaderSpeechController,
  readerLineToUtterance,
  type SpeechEngine,
} from './reader-speech'

function line(partial: Partial<ReaderLineItem> & Pick<ReaderLineItem, 'kind' | 'focusId'>): ReaderLineItem {
  return { depth: 0, dedup: false, ...partial }
}

describe('readerLineToUtterance', () => {
  it('announces role and label for common line kinds', () => {
    expect(
      readerLineToUtterance(line({ kind: 'heading', focusId: 'h', headingLevel: 2, label: 'Title' })),
    ).toBe('heading level 2, Title')
    expect(readerLineToUtterance(line({ kind: 'link', focusId: 'a', label: 'Docs', noteTokens: ['link', 'https://x'] }))).toBe(
      'link, Docs',
    )
    expect(readerLineToUtterance(line({ kind: 'button', focusId: 'b' }))).toBe('button, unlabeled')
    expect(
      readerLineToUtterance(
        line({ kind: 'control', focusId: 'c', role: 'textbox', label: 'Email', noteTokens: ['required'] }),
      ),
    ).toBe('textbox, Email, required')
    expect(readerLineToUtterance(line({ kind: 'image', focusId: 'i' }))).toBe('unlabeled image')
  })
})

describe('createReaderSpeechController', () => {
  it('speaks one line and can stop a sequence', async () => {
    const spoken: string[] = []
    let cancelCount = 0
    const engine: SpeechEngine = {
      speaking: false,
      cancel() {
        cancelCount += 1
      },
      async speak(text) {
        spoken.push(text)
      },
    }
    const speech = createReaderSpeechController(engine)
    const lines = [
      line({ kind: 'heading', focusId: 'h1', headingLevel: 1, label: 'One' }),
      line({ kind: 'text', focusId: 'p', label: 'Two' }),
      line({ kind: 'button', focusId: 'b', label: 'Three' }),
    ]

    await speech.speakLine(lines[0]!)
    expect(spoken).toEqual(['heading level 1, One'])

    const visited: number[] = []
    const done = speech.speakFrom(lines, 1, (index) => visited.push(index))
    speech.stop()
    await done
    expect(cancelCount).toBeGreaterThan(0)
    // Stop may interrupt after the first queued line starts; at most the remaining lines.
    expect(visited.length).toBeLessThanOrEqual(2)
  })

  it('speaks from an index through the end', async () => {
    const spoken: string[] = []
    const engine: SpeechEngine = {
      speaking: false,
      cancel() {},
      async speak(text) {
        spoken.push(text)
      },
    }
    const speech = createReaderSpeechController(engine)
    await speech.speakFrom(
      [
        line({ kind: 'text', focusId: 'a', label: 'A' }),
        line({ kind: 'text', focusId: 'b', label: 'B' }),
        line({ kind: 'text', focusId: 'c', label: 'C' }),
      ],
      1,
    )
    expect(spoken).toEqual(['B', 'C'])
  })
})
