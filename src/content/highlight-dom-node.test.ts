// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { parseDomNodeIdPath } from '../shared/dom-indexing'
import { elementFromDomNodeId, highlightDomNode } from './highlight-dom-node'

describe('parseDomNodeIdPath', () => {
  it('parses body-relative paths and rejects CDP ids', () => {
    expect(parseDomNodeIdPath('body')).toEqual([])
    expect(parseDomNodeIdPath('body.0.2')).toEqual([0, 2])
    expect(parseDomNodeIdPath('cdp-12')).toBeNull()
    expect(parseDomNodeIdPath('body.0.$s.1')).toEqual([0, '$s', 1])
    expect(parseDomNodeIdPath('body.2.$f.0')).toEqual([2, '$f', 0])
    expect(parseDomNodeIdPath('body.')).toBeNull()
  })
})

describe('highlightDomNode', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    document.getElementById('vsr-highlight-style')?.remove()
  })

  it('resolves paths and flashes the matching element', () => {
    document.body.innerHTML = '<main><button id="go">Go</button></main>'
    expect(elementFromDomNodeId('body.0.0')?.id).toBe('go')
    expect(highlightDomNode('body.0.0')).toBe(true)
    expect(document.getElementById('go')?.hasAttribute('data-vsr-highlight')).toBe(true)
    expect(document.activeElement?.id).toBe('go')
  })

  it('returns false for missing paths', () => {
    document.body.innerHTML = '<p>Only</p>'
    expect(highlightDomNode('body.9')).toBe(false)
    expect(highlightDomNode('cdp-1')).toBe(false)
    expect(parseDomNodeIdPath('body.0.$s')).toBeNull()
  })

  it('does not focus disabled controls when highlighting', () => {
    document.body.innerHTML = '<div id="wrap"><button id="go" disabled>Go</button><button id="ok">OK</button></div>'
    expect(highlightDomNode('body.0')).toBe(true)
    expect(document.activeElement?.id).toBe('ok')
  })
})
