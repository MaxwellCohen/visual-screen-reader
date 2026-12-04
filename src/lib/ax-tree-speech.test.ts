import { describe, expect, it } from 'vitest'
import type { AxTreeNode } from '../shared/ax-tree'
import {
  findAxTreeNode,
  genericWrapperTag,
  getControlLabel,
  getControlValue,
  getRoleNotes,
  getSpeakableLabel,
  getStateNotes,
  hasInteractiveDescendants,
  headingLevel,
  indexAxTreeNodes,
  shouldDedupChildren,
} from './ax-tree-speech'

function node(nodeId: string, domNodeId: string | undefined, children: AxTreeNode[] = []): AxTreeNode {
  return { nodeId, domNodeId, ignored: false, children }
}

describe('speakable notes and control labels', () => {
  it('prefers name, then content, then leaf textContent', () => {
    expect(
      getSpeakableLabel({
        nodeId: 'n',
        ignored: false,
        name: '  Name  ',
        content: 'content',
        children: [],
      }),
    ).toBe('Name')
    expect(
      getSpeakableLabel({
        nodeId: 'n',
        ignored: false,
        content: 'value',
        children: [],
      }),
    ).toBe('value')
    expect(
      getSpeakableLabel({
        nodeId: 'n',
        ignored: false,
        textContent: 'leaf',
        children: [],
      }),
    ).toBe('leaf')
    expect(
      getSpeakableLabel({
        nodeId: 'n',
        ignored: false,
        textContent: 'ignored when nested',
        children: [{ nodeId: 'c', ignored: false, children: [] }],
      }),
    ).toBeUndefined()
  })

  it('picks wrapper tags, heading levels and interactive descendant checks', () => {
    expect(
      genericWrapperTag({
        nodeId: 's',
        ignored: false,
        tagName: 'span',
        children: [{ nodeId: 'c', ignored: false, children: [] }],
      }),
    ).toBe('span')
    expect(
      genericWrapperTag({
        nodeId: 'd',
        ignored: false,
        tagName: 'div',
        children: [{ nodeId: 'c', ignored: false, children: [] }],
      }),
    ).toBe('div')
    expect(headingLevel(undefined)).toBe(2)
    expect(headingLevel(0)).toBe(1)
    expect(headingLevel(9)).toBe(6)
    expect(
      hasInteractiveDescendants({
        nodeId: 'card',
        ignored: false,
        children: [
          {
            nodeId: 'btn',
            ignored: false,
            role: 'button',
            name: 'Reply',
            children: [],
          },
        ],
      }),
    ).toBe(true)
    expect(
      shouldDedupChildren({
        nodeId: 'link',
        ignored: false,
        role: 'link',
        name: 'Home',
        children: [],
      }),
    ).toBe(true)
  })

  it('reads link notes case-insensitively and prefers url attributes from CDP', () => {
    expect(
      getRoleNotes({
        nodeId: 'a',
        ignored: false,
        role: 'Link',
        attributes: { url: 'https://example.com' },
        children: [],
      }),
    ).toEqual(['link', 'https://example.com'])
  })

  it('separates a textbox label from its typed value', () => {
    const field: AxTreeNode = {
      nodeId: 'email',
      ignored: false,
      role: 'textbox',
      name: 'Email',
      content: 'a@b.c',
      states: { required: true, checked: false },
      children: [],
    }
    expect(getControlLabel(field)).toBe('Email')
    expect(getControlValue(field)).toBe('a@b.c')
    expect(getStateNotes(field)).toEqual(['required', 'not checked'])
  })
})

describe('indexAxTreeNodes', () => {
  it('indexes by focus id and node id, matching findAxTreeNode', () => {
    const roots = [
      node('root', 'body', [node('a', 'body.0', [node('a1', 'body.0.0')]), node('b', undefined)]),
    ]
    const index = indexAxTreeNodes(roots)

    for (const id of ['body', 'root', 'body.0', 'a', 'body.0.0', 'a1', 'b']) {
      expect(index.get(id)).toBe(findAxTreeNode(roots, id))
    }
    expect(index.get('missing')).toBeUndefined()
  })

  it('keeps the first pre-order match when focus ids collide', () => {
    const first = node('first', 'body.0', [node('nested', 'body.0')])
    const roots = [node('root', 'body', [first, node('later', 'body.0')])]

    expect(indexAxTreeNodes(roots).get('body.0')).toBe(first)
    expect(findAxTreeNode(roots, 'body.0')).toBe(first)
  })

  it('handles deep trees without recursion', () => {
    let deep = node('leaf', 'leaf')
    for (let i = 0; i < 20_000; i++) deep = node(`n${i}`, undefined, [deep])
    expect(indexAxTreeNodes([deep]).get('leaf')?.nodeId).toBe('leaf')
  })
})
