import type { AxTreeNode } from '../shared/ax-tree'
import { getAxTreeFocusId } from '../shared/dom-link'
import {
  getControlLabel,
  getControlValue,
  getRoleNotes,
  getSpeakableLabel,
  getStateNotes,
  hasInteractiveDescendants,
  headingLevel,
  genericWrapperTag,
  isControlRole,
  isGenericContainer,
  isLandmarkRole,
  MISSING_NAME_NOTE,
  isPassthroughRole,
  isRedundantTextNode,
  shouldDedupChildren,
} from './ax-tree-speech'

export type ReaderLineKind =
  | 'generic'
  | 'text'
  | 'heading'
  | 'image'
  | 'link'
  | 'button'
  | 'control'
  | 'listitem'
  | 'landmark'
  | 'table'
  | 'row'
  | 'cell'

export interface ReaderLineItem {
  focusId: string
  kind: ReaderLineKind
  label?: string
  notes?: string
  /** Individual state/role annotations, rendered as discrete badges. */
  noteTokens?: string[]
  role?: string
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6
  landmarkRole?: string
  depth: number
  dedup: boolean
  /** Wrapper element for generic lines (`div` for block, `span` for inline). */
  genericTag?: 'div' | 'span'
}

export interface FlattenedReaderTree {
  lines: ReaderLineItem[]
  /** First line whose own focusId matches (exact hit). */
  exactLineIndex: Map<string, number>
  /** Fallback line for focus ids that were folded into another line. */
  focusLineIndex: Map<string, number>
  lineOffsets: number[]
  totalHeight: number
}

export const READER_LINE_HEIGHTS: Record<ReaderLineKind, number> = {
  text: 30,
  generic: 30,
  heading: 38,
  image: 30,
  link: 30,
  button: 38,
  control: 30,
  listitem: 30,
  landmark: 64,
  table: 40,
  row: 28,
  cell: 30,
}

export const VIRTUALIZE_LINE_THRESHOLD = 150

const ESTIMATED_CHARS_PER_LINE = 52
const ESTIMATED_LINE_WRAP_HEIGHT = 22

function lineHeight(line: ReaderLineItem): number {
  const base = READER_LINE_HEIGHTS[line.kind]
  const labelLength = (line.label?.length ?? 0) + (line.notes?.length ?? 0)
  if (labelLength === 0) return base

  const wrappedLines = Math.ceil(labelLength / ESTIMATED_CHARS_PER_LINE)
  return base + Math.max(0, wrappedLines - 1) * ESTIMATED_LINE_WRAP_HEIGHT
}

function buildLineOffsets(lines: ReaderLineItem[]): { lineOffsets: number[]; totalHeight: number } {
  const lineOffsets = [0]
  for (const line of lines) {
    lineOffsets.push(lineOffsets[lineOffsets.length - 1]! + lineHeight(line))
  }
  return { lineOffsets, totalHeight: lineOffsets[lineOffsets.length - 1]! }
}

function noteFieldsFrom(tokens: string[]): Pick<ReaderLineItem, 'notes' | 'noteTokens'> {
  return {
    notes: tokens.length > 0 ? tokens.join(', ') : undefined,
    noteTokens: tokens.length > 0 ? tokens : undefined,
  }
}

export function flattenAxTreeForReader(roots: AxTreeNode[]): FlattenedReaderTree {
  const lines: ReaderLineItem[] = []
  const exactLineIndex = new Map<string, number>()
  const focusLineIndex = new Map<string, number>()

  function recordFocus(focusId: string, lineIndex: number): void {
    focusLineIndex.set(focusId, lineIndex)
  }

  function recordDescendantFocus(node: AxTreeNode, lineIndex: number): void {
    for (const child of node.children) {
      recordFocus(getAxTreeFocusId(child), lineIndex)
      recordDescendantFocus(child, lineIndex)
    }
  }

  function pushLine(
    focusId: string,
    depth: number,
    item: Omit<ReaderLineItem, 'focusId' | 'depth'>,
  ): number {
    const lineIndex = lines.length
    lines.push({ focusId, depth, ...item })
    if (!exactLineIndex.has(focusId)) exactLineIndex.set(focusId, lineIndex)
    recordFocus(focusId, lineIndex)
    return lineIndex
  }

  function walkTableRows(nodes: AxTreeNode[], depth: number, rowCounter: { row: number }): void {
    for (const child of nodes) {
      const role = child.role?.toLowerCase() ?? 'generic'
      if (role === 'rowgroup' || role === 'generic') {
        recordFocus(getAxTreeFocusId(child), Math.max(0, lines.length))
        walkTableRows(child.children, depth, rowCounter)
        continue
      }
      walk(child, undefined, depth, rowCounter)
    }
  }

  function walkTableCell(
    node: AxTreeNode,
    depth: number,
    rowNumber: number | undefined,
    columnNumber: number | undefined,
  ): void {
    const focusId = getAxTreeFocusId(node)
    const role = (node.role ?? 'cell').toLowerCase()
    const label = getSpeakableLabel(node)
    const tokens = [
      role === 'columnheader' ? 'column header' : role === 'rowheader' ? 'row header' : 'cell',
      ...(rowNumber != null ? [`row ${rowNumber}`] : []),
      ...(columnNumber != null ? [`column ${columnNumber}`] : []),
      ...getRoleNotes(node).filter((token) => token !== 'link'),
      ...getStateNotes(node),
    ]
    const lineIndex = pushLine(focusId, depth, {
      kind: 'cell',
      label,
      ...noteFieldsFrom(tokens),
      dedup: true,
      role,
    })
    if (hasInteractiveDescendants(node)) {
      for (const child of node.children) walk(child, label, depth + 1)
    } else {
      recordDescendantFocus(node, lineIndex)
    }
  }

  function walk(
    node: AxTreeNode,
    parentLabel: string | undefined,
    depth: number,
    tableRow?: { row: number },
  ): void {
    const label = getSpeakableLabel(node)
    const stateNotes = getStateNotes(node)
    const roleNotes = getRoleNotes(node)
    const noteTokens = [...roleNotes, ...stateNotes]
    const noteFields = noteFieldsFrom(noteTokens)
    const dedup = shouldDedupChildren(node)
    const role = (node.role ?? 'generic').toLowerCase()
    const focusId = getAxTreeFocusId(node)
    const hLevel = headingLevel(node.level)
    const redundantText = isRedundantTextNode(node, parentLabel)

    if (redundantText) {
      const before = lines.length
      for (const child of node.children) walk(child, label, depth, tableRow)
      recordFocus(focusId, lines.length > before ? before : Math.max(0, lines.length - 1))
      return
    }

    if (node.ignored) {
      const before = lines.length
      for (const child of node.children) walk(child, parentLabel, depth, tableRow)
      recordFocus(focusId, lines.length > before ? before : Math.max(0, lines.length - 1))
      return
    }

    if (isGenericContainer(node)) {
      if (label) {
        pushLine(focusId, depth, {
          kind: 'generic',
          label,
          ...noteFields,
          dedup: false,
          genericTag: genericWrapperTag(node),
        })
      }
      else recordFocus(focusId, Math.max(0, lines.length - 1))
      const childDepth = label ? depth + 1 : depth
      for (const child of node.children) walk(child, label, childDepth)
      return
    }

    if (role === 'generic' && label) {
      pushLine(focusId, depth, {
        kind: 'generic',
        label,
        ...noteFields,
        dedup: false,
        genericTag: genericWrapperTag(node),
      })
      return
    }

    if (isPassthroughRole(role)) {
      if (label) pushLine(focusId, depth, { kind: 'text', label, ...noteFields, dedup: false })
      else recordFocus(focusId, Math.max(0, lines.length - 1))
      for (const child of node.children) walk(child, label, depth)
      return
    }

    if (role === 'heading') {
      pushLine(focusId, depth, {
        kind: 'heading',
        label,
        ...noteFields,
        dedup,
        headingLevel: hLevel,
        role,
      })
      if (!dedup) for (const child of node.children) walk(child, label, depth)
      return
    }

    if (role === 'image') {
      pushLine(focusId, depth, { kind: 'image', label, ...noteFields, dedup: true, role })
      return
    }

    if (role === 'link' || role === 'button') {
      const fields = label ? noteFields : noteFieldsFrom([MISSING_NAME_NOTE, ...noteTokens])
      const lineIndex = pushLine(focusId, depth, { kind: role, label, ...fields, dedup, role })
      if (!dedup) for (const child of node.children) walk(child, label, depth)
      else if (hasInteractiveDescendants(node)) {
        for (const child of node.children) walk(child, label, depth + 1)
      } else {
        recordDescendantFocus(node, lineIndex)
      }
      return
    }

    if (isControlRole(role)) {
      const controlLabel = getControlLabel(node)
      const value = getControlValue(node)
      const fields = noteFieldsFrom([
        ...(controlLabel ? [] : [MISSING_NAME_NOTE]),
        ...(value ? [`value: ${value}`] : []),
        ...noteTokens,
      ])
      const lineIndex = pushLine(focusId, depth, {
        kind: 'control',
        label: controlLabel,
        ...fields,
        dedup: true,
        role: role.toLowerCase(),
      })
      // Text fields and options expose their label/value as child text; only nested controls need lines.
      if (hasInteractiveDescendants(node)) {
        for (const child of node.children) walk(child, controlLabel, depth + 1)
      } else {
        recordDescendantFocus(node, lineIndex)
      }
      return
    }

    if (role === 'paragraph') {
      pushLine(focusId, depth, { kind: 'text', label, ...noteFields, dedup, role })
      if (!dedup) for (const child of node.children) walk(child, label, depth)
      return
    }

    if (role === 'list') {
      recordFocus(focusId, Math.max(0, lines.length))
      for (const child of node.children) walk(child, parentLabel, depth)
      return
    }

    if (role === 'listitem') {
      pushLine(focusId, depth, { kind: 'listitem', label, ...noteFields, dedup: false, role })
      for (const child of node.children) walk(child, label, depth + 1)
      return
    }

    if (role === 'table') {
      const caption =
        node.children.find((child) => child.role?.toLowerCase() === 'caption')?.name ?? label
      pushLine(focusId, depth, {
        kind: 'table',
        label: caption,
        ...noteFields,
        dedup: false,
        role: 'table',
      })
      const rowCounter = { row: 0 }
      walkTableRows(node.children, depth + 1, rowCounter)
      return
    }

    if (role === 'caption') {
      // Announced on the table line; keep focus mapping only.
      recordFocus(focusId, Math.max(0, lines.length - 1))
      return
    }

    if (role === 'rowgroup') {
      recordFocus(focusId, Math.max(0, lines.length))
      if (tableRow) walkTableRows(node.children, depth, tableRow)
      else for (const child of node.children) walk(child, parentLabel, depth)
      return
    }

    if (role === 'row') {
      const rowNumber = tableRow ? ++tableRow.row : undefined
      const rowNotes = noteFieldsFrom([
        ...(rowNumber != null ? [`row ${rowNumber}`] : []),
        ...noteTokens,
      ])
      pushLine(focusId, depth, {
        kind: 'row',
        label: label || (rowNumber != null ? `Row ${rowNumber}` : undefined),
        ...rowNotes,
        dedup: false,
        role: 'row',
      })
      let column = 0
      for (const child of node.children) {
        const childRole = child.role?.toLowerCase() ?? ''
        if (childRole === 'cell' || childRole === 'columnheader' || childRole === 'rowheader' || childRole === 'gridcell') {
          column += 1
          walkTableCell(child, depth + 1, rowNumber, column)
        } else {
          walk(child, label, depth + 1, tableRow)
        }
      }
      return
    }

    if (role === 'cell' || role === 'columnheader' || role === 'rowheader' || role === 'gridcell') {
      walkTableCell(node, depth, tableRow?.row, undefined)
      return
    }

    if (isLandmarkRole(role)) {
      pushLine(focusId, depth, {
        kind: 'landmark',
        label: dedup ? undefined : label,
        ...noteFields,
        dedup,
        role,
        landmarkRole: role,
      })
      for (const child of node.children) walk(child, label, 0)
      return
    }

    if (label) pushLine(focusId, depth, { kind: 'text', label, ...noteFields, dedup: false, role })
    else recordFocus(focusId, Math.max(0, lines.length - 1))
    if (!dedup) for (const child of node.children) walk(child, label, depth)
  }

  for (const root of roots) walk(root, undefined, 0)

  const { lineOffsets, totalHeight } = buildLineOffsets(lines)
  return { lines, exactLineIndex, focusLineIndex, lineOffsets, totalHeight }
}

/** Screen-reader "rotor" style views: jump lists of one kind of element. */
export type ReaderFilter = 'all' | 'headings' | 'landmarks' | 'links' | 'controls'

export const READER_FILTERS: { value: ReaderFilter; label: string }[] = [
  { value: 'all', label: 'Everything' },
  { value: 'headings', label: 'Headings' },
  { value: 'landmarks', label: 'Landmarks' },
  { value: 'links', label: 'Links' },
  { value: 'controls', label: 'Buttons & form controls' },
]

export function isReaderFilter(value: unknown): value is ReaderFilter {
  return READER_FILTERS.some((option) => option.value === value)
}

const READER_FILTER_KINDS: Record<Exclude<ReaderFilter, 'all'>, ReadonlySet<ReaderLineKind>> = {
  headings: new Set(['heading']),
  landmarks: new Set(['landmark']),
  links: new Set(['link']),
  controls: new Set(['button', 'control']),
}

export function countReaderLinesByFilter(tree: FlattenedReaderTree): Record<ReaderFilter, number> {
  const counts: Record<ReaderFilter, number> = {
    all: tree.lines.length,
    headings: 0,
    landmarks: 0,
    links: 0,
    controls: 0,
  }
  for (const line of tree.lines) {
    for (const [filter, kinds] of Object.entries(READER_FILTER_KINDS)) {
      if (kinds.has(line.kind)) counts[filter as ReaderFilter] += 1
    }
  }
  return counts
}

/** Keep only lines matching `filter`, flattened to depth 0, with focus lookups remapped. */
export function filterReaderTree(tree: FlattenedReaderTree, filter: ReaderFilter): FlattenedReaderTree {
  if (filter === 'all') return tree
  const kinds = READER_FILTER_KINDS[filter]

  const lines: ReaderLineItem[] = []
  const remapped = new Map<number, number>()
  tree.lines.forEach((line, index) => {
    if (!kinds.has(line.kind)) return
    remapped.set(index, lines.length)
    lines.push({ ...line, depth: 0 })
  })

  function remapIndex(source: Map<string, number>): Map<string, number> {
    const result = new Map<string, number>()
    for (const [focusId, index] of source) {
      const next = remapped.get(index)
      if (next != null) result.set(focusId, next)
    }
    return result
  }

  const { lineOffsets, totalHeight } = buildLineOffsets(lines)
  return {
    lines,
    exactLineIndex: remapIndex(tree.exactLineIndex),
    focusLineIndex: remapIndex(tree.focusLineIndex),
    lineOffsets,
    totalHeight,
  }
}

export function resolveFocusedReaderLineIndex(
  flattened: FlattenedReaderTree,
  focusedNodeId: string | null,
): number | undefined {
  if (!focusedNodeId) return undefined

  return flattened.exactLineIndex.get(focusedNodeId) ?? flattened.focusLineIndex.get(focusedNodeId)
}

export interface ReaderOutlineEntry {
  focusId: string
  kind: 'heading' | 'landmark'
  label: string
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6
  landmarkRole?: string
}

/**
 * Document outline from the unfiltered reader: headings and landmarks in
 * document order, for jump navigation that mirrors a screen-reader rotor.
 */
export function buildReaderOutline(lines: ReaderLineItem[]): ReaderOutlineEntry[] {
  const outline: ReaderOutlineEntry[] = []
  for (const line of lines) {
    if (line.kind === 'heading') {
      const label = line.label?.trim() || '(unnamed heading)'
      outline.push({
        focusId: line.focusId,
        kind: 'heading',
        label,
        headingLevel: line.headingLevel ?? 2,
      })
      continue
    }
    if (line.kind === 'landmark') {
      const role = line.landmarkRole ?? line.role ?? 'landmark'
      const name = line.label?.trim()
      outline.push({
        focusId: line.focusId,
        kind: 'landmark',
        label: name || '(unnamed)',
        landmarkRole: role,
      })
    }
  }
  return outline
}

/** Single-letter jumps modeled on common screen-reader quick-nav keys. */
export const READER_JUMP_KEYS: Record<string, ReadonlySet<ReaderLineKind>> = {
  h: new Set(['heading']),
  k: new Set(['link']),
  b: new Set(['button']),
  f: new Set(['button', 'control']),
  d: new Set(['landmark']),
}

/**
 * Next/previous line matching `kinds`, wrapping around the list.
 * `fromIndex` is the current line (or -1 / length when nothing is focused).
 */
export function findReaderJumpIndex(
  lines: ReaderLineItem[],
  fromIndex: number,
  kinds: ReadonlySet<ReaderLineKind>,
  direction: 1 | -1,
): number | undefined {
  if (lines.length === 0) return undefined
  const start =
    direction === 1
      ? Math.max(-1, Math.min(fromIndex, lines.length - 1))
      : Math.max(0, Math.min(fromIndex, lines.length))

  for (let step = 1; step <= lines.length; step++) {
    const index =
      direction === 1
        ? (start + step) % lines.length
        : (start - step + lines.length * Math.ceil(step / lines.length)) % lines.length
    const line = lines[index]
    if (line && kinds.has(line.kind)) return index
  }
  return undefined
}

/** Flattened searchable text for a reader line (label, role, notes, kind). */
export function readerLineSearchText(line: ReaderLineItem): string {
  return [
    line.kind,
    line.role,
    line.landmarkRole,
    line.label,
    line.notes,
    ...(line.noteTokens ?? []),
    line.headingLevel != null ? `h${line.headingLevel}` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

/**
 * Indexes of reader lines whose searchable text contains `query` (case-insensitive
 * substring). Empty/whitespace queries match nothing so the UI can clear highlights.
 */
export function findMatchingReaderLineIndexes(lines: ReaderLineItem[], query: string): number[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []

  const indexes: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (readerLineSearchText(lines[i]!).includes(needle)) indexes.push(i)
  }
  return indexes
}

/** Next/previous match index within `matchIndexes`, wrapping. */
export function findNextSearchMatchIndex(
  matchIndexes: readonly number[],
  currentLineIndex: number | undefined,
  direction: 1 | -1,
): number | undefined {
  if (matchIndexes.length === 0) return undefined
  if (currentLineIndex == null) {
    return direction === 1 ? matchIndexes[0] : matchIndexes[matchIndexes.length - 1]
  }

  if (direction === 1) {
    for (const index of matchIndexes) {
      if (index > currentLineIndex) return index
    }
    return matchIndexes[0]
  }

  for (let i = matchIndexes.length - 1; i >= 0; i--) {
    const index = matchIndexes[i]!
    if (index < currentLineIndex) return index
  }
  return matchIndexes[matchIndexes.length - 1]
}

export function findVisibleLineRange(
  lineOffsets: number[],
  scrollTop: number,
  viewportHeight: number,
  overscan = 8,
): { start: number; end: number } {
  const lineCount = lineOffsets.length - 1
  if (lineCount <= 0) return { start: 0, end: 0 }

  const viewBottom = scrollTop + viewportHeight

  let start = 0
  let low = 0
  let high = lineCount - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    const bottom = lineOffsets[mid + 1]!
    if (bottom <= scrollTop) {
      start = mid + 1
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  let end = lineCount
  low = start
  high = lineCount - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    const top = lineOffsets[mid]!
    if (top < viewBottom) {
      end = mid + 1
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return {
    start: Math.max(0, start - overscan),
    end: Math.min(lineCount, end + overscan),
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function notesHtml(notes?: string): string {
  return notes ? `<span class="sr-note"> (${escapeHtml(notes)})</span>` : ''
}

export function readerLinesToHtml(lines: ReaderLineItem[]): string {
  const parts: string[] = []

  for (const line of lines) {
    const notes = notesHtml(line.notes)

    switch (line.kind) {
      case 'heading': {
        const level = line.headingLevel ?? 2
        const label = line.label ? escapeHtml(line.label) : ''
        parts.push(
          `<h${level} class="sr-heading" data-node-id="${line.focusId}">${label}${notes}</h${level}>`,
        )
        break
      }
      case 'image': {
        const label = line.label
          ? `<em>[Image: ${escapeHtml(line.label)}]</em>`
          : '<em>[Image]</em>'
        parts.push(`<p class="sr-image" data-node-id="${line.focusId}">${label}${notes}</p>`)
        break
      }
      case 'link': {
        const label = line.label ? escapeHtml(line.label) : ''
        parts.push(
          `<div class="sr-link" data-node-id="${line.focusId}"><span class="sr-link-label">${label}</span>${notes}</div>`,
        )
        break
      }
      case 'button': {
        const label = line.label ? escapeHtml(line.label) : 'Button'
        parts.push(
          `<span class="sr-button" data-node-id="${line.focusId}"><button type="button" disabled>${label}</button>${notes}</span>`,
        )
        break
      }
      case 'control': {
        const role = escapeHtml(line.role ?? 'control')
        const label = line.label ? escapeHtml(line.label) : ''
        parts.push(
          `<p class="sr-control" data-node-id="${line.focusId}"><span class="sr-role">${role}</span> ${label}${notes}</p>`,
        )
        break
      }
      case 'listitem': {
        const label = line.label ? escapeHtml(line.label) : ''
        parts.push(`<li class="sr-listitem" data-node-id="${line.focusId}">${label}${notes}</li>`)
        break
      }
      case 'landmark': {
        const role = escapeHtml(line.landmarkRole ?? line.role ?? 'landmark')
        const name = line.label
          ? `<p class="sr-landmark-name">${escapeHtml(line.label)}</p>`
          : ''
        parts.push(
          `<section class="sr-landmark" data-role="${role}" data-node-id="${line.focusId}"><span class="sr-landmark-label">${role}</span>${name}${notes}</section>`,
        )
        break
      }
      case 'table': {
        const label = line.label ? escapeHtml(line.label) : 'Table'
        parts.push(
          `<div class="sr-table" data-node-id="${line.focusId}"><span class="sr-tag">table</span> ${label}${notes}</div>`,
        )
        break
      }
      case 'row': {
        const label = line.label ? escapeHtml(line.label) : 'Row'
        parts.push(`<div class="sr-row" data-node-id="${line.focusId}">${label}${notes}</div>`)
        break
      }
      case 'cell': {
        const role = escapeHtml(line.role ?? 'cell')
        const label = line.label ? escapeHtml(line.label) : ''
        parts.push(
          `<div class="sr-cell" data-node-id="${line.focusId}"><span class="sr-tag">${role}</span> ${label}${notes}</div>`,
        )
        break
      }
      case 'generic': {
        const tag = line.genericTag ?? 'div'
        const wrapperClass = tag === 'span' ? 'sr-span' : 'sr-div'
        const labelTag = tag === 'span' ? 'span' : 'p'
        parts.push(
          `<${tag} class="${wrapperClass}" data-node-id="${line.focusId}"><${labelTag} class="sr-text">${escapeHtml(line.label ?? '')}${notes}</${labelTag}></${tag}>`,
        )
        break
      }
      default:
        parts.push(
          `<p class="sr-text" data-node-id="${line.focusId}">${escapeHtml(line.label ?? '')}${notes}</p>`,
        )
    }
  }

  return parts.join('')
}
