import { describe, expect, it } from 'vitest'
import {
  childPath,
  collapseAllJsonNodes,
  createJsonCollapseState,
  expandAllJsonNodes,
  formatPrimitive,
  getCollectionPreview,
  getJsonType,
  getObjectPreview,
  isJsonNodeExpanded,
  toggleJsonNode,
} from './json-viewer'

describe('json-viewer helpers', () => {
  it('classifies and formats values', () => {
    expect(getJsonType(null)).toBe('null')
    expect(getJsonType([1])).toBe('array')
    expect(getJsonType({ a: 1 })).toBe('object')
    expect(formatPrimitive('hi')).toBe('"hi"')
    expect(formatPrimitive(null)).toBe('null')
    expect(getCollectionPreview([])).toBe('[]')
    expect(getCollectionPreview([1, 2])).toBe('[2 items]')
    expect(getObjectPreview({})).toBe('{}')
    expect(getObjectPreview({ a: 1 })).toBe('{1 key}')
    expect(childPath('', 'a')).toBe('a')
    expect(childPath('a', 0)).toBe('a.0')
  })

  it('tracks manual expand/collapse against the default depth', () => {
    let state = createJsonCollapseState(1)
    expect(isJsonNodeExpanded(state, 'root', 0)).toBe(true)
    expect(isJsonNodeExpanded(state, 'root.child', 1)).toBe(false)

    state = toggleJsonNode(state, 'root.child', 1)
    expect(isJsonNodeExpanded(state, 'root.child', 1)).toBe(true)
    state = toggleJsonNode(state, 'root.child', 1)
    expect(isJsonNodeExpanded(state, 'root.child', 1)).toBe(false)

    state = expandAllJsonNodes(state)
    expect(isJsonNodeExpanded(state, 'deep', 99)).toBe(true)
    state = collapseAllJsonNodes(state)
    expect(isJsonNodeExpanded(state, 'root', 0)).toBe(false)
  })
})
