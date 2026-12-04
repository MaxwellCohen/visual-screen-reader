import { describe, expect, it } from 'vitest'
import type { AxTreeNode } from '../shared/ax-tree'
import {
  buildReaderOutline,
  countReaderLinesByFilter,
  filterReaderTree,
  findMatchingReaderLineIndexes,
  findNextSearchMatchIndex,
  findReaderJumpIndex,
  findVisibleLineRange,
  flattenAxTreeForReader,
  isReaderFilter,
  READER_JUMP_KEYS,
  readerLineSearchText,
  readerLinesToHtml,
  resolveFocusedReaderLineIndex,
} from './flatten-ax-tree-reader'

describe('reader presentation', () => {
  it('builds one reader document for role rendering and focus lookup', () => {
    const roots: AxTreeNode[] = [
      {
        nodeId: 'root',
        domNodeId: 'body',
        ignored: false,
        role: 'generic',
        children: [
          {
            nodeId: 'heading-cdp',
            domNodeId: 'body.0',
            ignored: false,
            role: 'heading',
            name: 'Welcome',
            level: 1,
            children: [],
          },
          {
            nodeId: 'link-cdp',
            domNodeId: 'body.1',
            ignored: false,
            role: 'link',
            name: 'Docs',
            attributes: { href: 'https://example.com/docs' },
            children: [
              {
                nodeId: 'text-cdp',
                domNodeId: 'body.1.0',
                ignored: false,
                role: 'statictext',
                name: 'Docs',
                children: [],
              },
            ],
          },
        ],
      },
    ]

    const document = flattenAxTreeForReader(roots)

    expect(document.lines).toMatchObject([
      { kind: 'heading', label: 'Welcome', headingLevel: 1, focusId: 'body.0' },
      { kind: 'link', label: 'Docs', notes: 'link, https://example.com/docs', focusId: 'body.1' },
    ])
    expect(document.focusLineIndex.get('body.1')).toBe(1)
    expect(document.lines).toHaveLength(2)
  })

  it('does not indent through unlabeled layout generics', () => {
    const roots: AxTreeNode[] = [
      {
        nodeId: 'main',
        ignored: false,
        role: 'main',
        children: [
          {
            nodeId: 'wrap-1',
            ignored: false,
            role: 'generic',
            children: [
              {
                nodeId: 'wrap-2',
                ignored: false,
                role: 'generic',
                children: [
                  {
                    nodeId: 'tab',
                    ignored: false,
                    role: 'tab',
                    name: 'Discover',
                    states: { selected: false },
                    children: [],
                  },
                ],
              },
            ],
          },
        ],
      },
    ]

    const document = flattenAxTreeForReader(roots)

    expect(document.lines).toMatchObject([
      { kind: 'landmark', landmarkRole: 'main', depth: 0 },
      { kind: 'control', role: 'tab', label: 'Discover', depth: 0, notes: 'not selected' },
    ])
  })

  it('announces form controls with their role, value and missing names', () => {
    const roots: AxTreeNode[] = [
      {
        nodeId: 'email',
        domNodeId: 'body.0',
        ignored: false,
        role: 'textbox',
        name: 'Email',
        content: 'me@example.com',
        states: { required: true },
        children: [
          {
            nodeId: 'email-text',
            domNodeId: 'body.0.0',
            ignored: false,
            role: 'statictext',
            name: 'me@example.com',
            children: [],
          },
        ],
      },
      {
        nodeId: 'search',
        domNodeId: 'body.1',
        ignored: false,
        role: 'searchbox',
        content: 'typed query',
        children: [],
      },
      { nodeId: 'icon-btn', domNodeId: 'body.2', ignored: false, role: 'button', children: [] },
      {
        nodeId: 'toggle',
        domNodeId: 'body.3',
        ignored: false,
        role: 'switch',
        name: 'Dark mode',
        states: { checked: true },
        children: [],
      },
    ]

    const document = flattenAxTreeForReader(roots)

    expect(document.lines).toMatchObject([
      {
        kind: 'control',
        role: 'textbox',
        label: 'Email',
        noteTokens: ['value: me@example.com', 'required'],
      },
      {
        kind: 'control',
        role: 'searchbox',
        label: undefined,
        noteTokens: ['no accessible name', 'value: typed query'],
      },
      { kind: 'button', label: undefined, noteTokens: ['no accessible name'] },
      { kind: 'control', role: 'switch', label: 'Dark mode', noteTokens: ['checked'] },
    ])
    expect(resolveFocusedReaderLineIndex(document, 'body.0.0')).toBe(0)
  })

  it('gives options inside a listbox their own lines', () => {
    const document = flattenAxTreeForReader([
      {
        nodeId: 'fruit',
        ignored: false,
        role: 'listbox',
        name: 'Fruit',
        children: [
          { nodeId: 'apple', ignored: false, role: 'option', name: 'Apple', states: { selected: true }, children: [] },
          { nodeId: 'pear', ignored: false, role: 'option', name: 'Pear', children: [] },
        ],
      },
    ])

    expect(document.lines).toMatchObject([
      { kind: 'control', role: 'listbox', label: 'Fruit', depth: 0 },
      { kind: 'control', role: 'option', label: 'Apple', depth: 1, notes: 'selected' },
      { kind: 'control', role: 'option', label: 'Pear', depth: 1 },
    ])
  })

  it('gives nested focusable controls their own reader lines', () => {
    const roots: AxTreeNode[] = [
      {
        nodeId: 'post',
        domNodeId: 'body.0',
        ignored: false,
        role: 'generic',
        children: [
          {
            nodeId: 'card-link',
            domNodeId: 'body.0.0',
            ignored: false,
            role: 'link',
            name: 'Connie · June 8',
            attributes: { focusable: 'true', url: 'https://example.com/post' },
            children: [
              {
                nodeId: 'reply',
                domNodeId: 'body.0.0.0',
                ignored: false,
                role: 'button',
                name: 'Reply (1 reply)',
                attributes: { focusable: 'true' },
                children: [],
              },
            ],
          },
        ],
      },
    ]

    const document = flattenAxTreeForReader(roots)

    expect(document.lines).toMatchObject([
      { kind: 'link', label: 'Connie · June 8', focusId: 'body.0.0', depth: 0 },
      { kind: 'button', label: 'Reply (1 reply)', focusId: 'body.0.0.0', depth: 1 },
    ])
    expect(document.focusLineIndex.get('body.0.0.0')).toBe(1)
    expect(resolveFocusedReaderLineIndex(document, 'body.0.0.0')).toBe(1)
  })

  it('resolves focus to a parent reader line for deduped text children', () => {
    const roots: AxTreeNode[] = [
      {
        nodeId: 'link-cdp',
        domNodeId: 'body.1',
        ignored: false,
        role: 'link',
        name: 'Docs',
        children: [
          {
            nodeId: 'text-cdp',
            domNodeId: 'body.1.0',
            ignored: false,
            role: 'statictext',
            name: 'Docs',
            children: [],
          },
        ],
      },
    ]

    const document = flattenAxTreeForReader(roots)

    expect(resolveFocusedReaderLineIndex(document, 'body.1')).toBe(0)
    expect(resolveFocusedReaderLineIndex(document, 'body.1.0')).toBe(0)
  })

  it('exports escaped HTML from reader lines', () => {
    const document = flattenAxTreeForReader([
      {
        nodeId: 'button',
        ignored: false,
        role: 'button',
        name: 'Save <draft>',
        children: [],
      },
    ])

    expect(readerLinesToHtml(document.lines)).toContain(
      '<button type="button" disabled>Save &lt;draft&gt;</button>',
    )
  })

  it('renders tables with row and column positions', () => {
    const document = flattenAxTreeForReader([
      {
        nodeId: 'table',
        ignored: false,
        role: 'table',
        children: [
          { nodeId: 'caption', ignored: false, role: 'caption', name: 'Scores', children: [] },
          {
            nodeId: 'thead',
            ignored: false,
            role: 'rowgroup',
            children: [
              {
                nodeId: 'hrow',
                ignored: false,
                role: 'row',
                children: [
                  { nodeId: 'c1', ignored: false, role: 'columnheader', name: 'Name', children: [] },
                  { nodeId: 'c2', ignored: false, role: 'columnheader', name: 'Pts', children: [] },
                ],
              },
            ],
          },
          {
            nodeId: 'tbody',
            ignored: false,
            role: 'rowgroup',
            children: [
              {
                nodeId: 'drow',
                ignored: false,
                role: 'row',
                children: [
                  { nodeId: 'r1', ignored: false, role: 'rowheader', name: 'Ada', children: [] },
                  { nodeId: 'd1', ignored: false, role: 'cell', name: '10', children: [] },
                ],
              },
            ],
          },
        ],
      },
    ])

    expect(document.lines).toMatchObject([
      { kind: 'table', label: 'Scores' },
      { kind: 'row', label: 'Row 1', notes: 'row 1' },
      { kind: 'cell', role: 'columnheader', label: 'Name', noteTokens: expect.arrayContaining(['column header', 'row 1', 'column 1']) },
      { kind: 'cell', role: 'columnheader', label: 'Pts', noteTokens: expect.arrayContaining(['column 2']) },
      { kind: 'row', label: 'Row 2', notes: 'row 2' },
      { kind: 'cell', role: 'rowheader', label: 'Ada' },
      { kind: 'cell', role: 'cell', label: '10', noteTokens: expect.arrayContaining(['row 2', 'column 2']) },
    ])
  })

  it('virtualizes visible line ranges with overscan', () => {
    const offsets = [0, 30, 60, 90, 120, 150]
    expect(findVisibleLineRange(offsets, 0, 50, 1)).toEqual({ start: 0, end: 3 })
    expect(findVisibleLineRange(offsets, 65, 40, 0)).toEqual({ start: 2, end: 4 })
    expect(findVisibleLineRange([0], 0, 100)).toEqual({ start: 0, end: 0 })
  })

  it('searches reader lines by label, role and notes', () => {
    const lines = flattenAxTreeForReader([
      {
        nodeId: 'root',
        ignored: false,
        role: 'generic',
        children: [
          { nodeId: 'h', ignored: false, role: 'heading', name: 'Pricing plans', level: 2, children: [] },
          {
            nodeId: 'a',
            ignored: false,
            role: 'link',
            name: 'Docs',
            attributes: { href: 'https://example.com/docs' },
            children: [],
          },
          { nodeId: 'btn', ignored: false, role: 'button', name: 'Buy plan', children: [] },
        ],
      },
    ]).lines

    expect(readerLineSearchText(lines[0]!)).toContain('pricing plans')
    expect(findMatchingReaderLineIndexes(lines, 'plan')).toEqual([0, 2])
    expect(findMatchingReaderLineIndexes(lines, 'LINK')).toEqual([1])
    expect(findMatchingReaderLineIndexes(lines, 'example.com')).toEqual([1])
    expect(findMatchingReaderLineIndexes(lines, '   ')).toEqual([])
    expect(findNextSearchMatchIndex([0, 2], 0, 1)).toBe(2)
    expect(findNextSearchMatchIndex([0, 2], 2, 1)).toBe(0)
    expect(findNextSearchMatchIndex([0, 2], 2, -1)).toBe(0)
    expect(findNextSearchMatchIndex([0, 2], undefined, -1)).toBe(2)
  })

  it('jumps to the next and previous matching reader line', () => {
    const lines = flattenAxTreeForReader([
      {
        nodeId: 'root',
        ignored: false,
        role: 'generic',
        children: [
          { nodeId: 'h1', ignored: false, role: 'heading', name: 'One', level: 1, children: [] },
          { nodeId: 'p', ignored: false, role: 'paragraph', name: 'Text', children: [] },
          { nodeId: 'h2', ignored: false, role: 'heading', name: 'Two', level: 2, children: [] },
          { nodeId: 'a', ignored: false, role: 'link', name: 'Go', children: [] },
        ],
      },
    ]).lines

    expect(findReaderJumpIndex(lines, -1, READER_JUMP_KEYS.h!, 1)).toBe(0)
    expect(findReaderJumpIndex(lines, 0, READER_JUMP_KEYS.h!, 1)).toBe(2)
    expect(findReaderJumpIndex(lines, 2, READER_JUMP_KEYS.h!, 1)).toBe(0)
    expect(findReaderJumpIndex(lines, 2, READER_JUMP_KEYS.h!, -1)).toBe(0)
    expect(findReaderJumpIndex(lines, 0, READER_JUMP_KEYS.k!, 1)).toBe(3)
    expect(findReaderJumpIndex(lines, 0, READER_JUMP_KEYS.b!, 1)).toBeUndefined()
  })

  it('validates stored reader filter values', () => {
    expect(isReaderFilter('headings')).toBe(true)
    expect(isReaderFilter('controls')).toBe(true)
    expect(isReaderFilter('nope')).toBe(false)
    expect(isReaderFilter(null)).toBe(false)
  })

  describe('reader filters', () => {
    const roots: AxTreeNode[] = [
      {
        nodeId: 'nav',
        domNodeId: 'body.0',
        ignored: false,
        role: 'navigation',
        children: [
          {
            nodeId: 'home',
            domNodeId: 'body.0.0',
            ignored: false,
            role: 'link',
            name: 'Home',
            children: [
              { nodeId: 'home-text', domNodeId: 'body.0.0.0', ignored: false, role: 'statictext', name: 'Home', children: [] },
            ],
          },
        ],
      },
      { nodeId: 'title', domNodeId: 'body.1', ignored: false, role: 'heading', name: 'Title', level: 1, children: [] },
      { nodeId: 'intro', domNodeId: 'body.2', ignored: false, role: 'paragraph', name: 'Intro', children: [] },
      { nodeId: 'q', domNodeId: 'body.3', ignored: false, role: 'textbox', name: 'Query', children: [] },
      { nodeId: 'go', domNodeId: 'body.4', ignored: false, role: 'button', name: 'Go', children: [] },
    ]

    it('counts lines per filter', () => {
      expect(countReaderLinesByFilter(flattenAxTreeForReader(roots))).toEqual({
        all: 6,
        headings: 1,
        landmarks: 1,
        links: 1,
        controls: 2,
      })
    })

    it('keeps only matching lines at depth 0 and remaps focus', () => {
      const full = flattenAxTreeForReader(roots)
      const links = filterReaderTree(full, 'links')

      expect(links.lines).toMatchObject([{ kind: 'link', label: 'Home', depth: 0 }])
      expect(links.lineOffsets).toHaveLength(2)
      expect(resolveFocusedReaderLineIndex(links, 'body.0.0.0')).toBe(0)
      expect(resolveFocusedReaderLineIndex(links, 'body.2')).toBeUndefined()

      const controls = filterReaderTree(full, 'controls')
      expect(controls.lines.map((line) => line.label)).toEqual(['Query', 'Go'])
      expect(resolveFocusedReaderLineIndex(controls, 'body.4')).toBe(1)
      expect(filterReaderTree(full, 'all')).toBe(full)
    })

    it('builds a document outline of landmarks and headings', () => {
      const outline = buildReaderOutline(flattenAxTreeForReader(roots).lines)
      expect(outline).toEqual([
        {
          focusId: 'body.0',
          kind: 'landmark',
          label: '(unnamed)',
          landmarkRole: 'navigation',
        },
        {
          focusId: 'body.1',
          kind: 'heading',
          label: 'Title',
          headingLevel: 1,
        },
      ])
      expect(buildReaderOutline([])).toEqual([])
    })
  })

  it('prefers the first exact line over a folded-in focus record', () => {
    const roots: AxTreeNode[] = [
      {
        nodeId: 'root',
        domNodeId: 'body',
        ignored: false,
        role: 'generic',
        children: [
          { nodeId: 'p1', domNodeId: 'body.0', ignored: false, role: 'paragraph', name: 'One', children: [] },
          { nodeId: 'p2', domNodeId: 'body.1', ignored: false, role: 'paragraph', name: 'Two', children: [] },
        ],
      },
    ]
    const flattened = flattenAxTreeForReader(roots)

    expect(flattened.exactLineIndex.get('body.1')).toBe(1)
    expect(resolveFocusedReaderLineIndex(flattened, 'body.1')).toBe(1)
    expect(resolveFocusedReaderLineIndex(flattened, 'missing')).toBeUndefined()
  })
})
