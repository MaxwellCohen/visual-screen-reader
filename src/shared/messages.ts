import type { AxTreeNode } from './ax-tree'

/** Side panel → background: capture the active tab of the panel's window. */
export type GetAxTreeMessage = { type: 'GET_AX_TREE'; windowId: number }

/** Background → content: build the DOM-derived fallback tree. */
export type GetDomAxTreeMessage = { type: 'GET_DOM_AX_TREE' }

/** Background → content: report the focused element's DOM path (cheap; no tree build). */
export type GetDomFocusMessage = { type: 'GET_DOM_FOCUS' }

export type DomAxTreeResultMessage = {
  type: 'DOM_AX_TREE_RESULT'
  roots: AxTreeNode[]
  nodeCount: number
  focusedNodeId: string | null
}

export type DomFocusResultMessage = {
  type: 'DOM_FOCUS_RESULT'
  focusedNodeId: string | null
}

/** DOM change trigger — content script reports focus; background fetches CDP tree. */
export type DomAxTreeUpdatedMessage = {
  type: 'DOM_AX_TREE_UPDATED'
  focusedNodeId: string | null
}

export type DomFocusChangedMessage = {
  type: 'DOM_FOCUS_CHANGED'
  nodeId: string | null
}

/** Tells a content script whether the side panel is open for its tab. */
export type SetWatchingMessage = { type: 'SET_WATCHING'; watching: boolean }

/** Side panel → background → content: enter/exit click-to-select inspect mode. */
export type SetPickingMessage = {
  type: 'SET_PICKING'
  windowId: number
  picking: boolean
}

/** Background → content: enter/exit click-to-select inspect mode. */
export type SetPickingContentMessage = {
  type: 'SET_PICKING'
  picking: boolean
}

/** Content → background: user clicked an element while picking. */
export type DomElementPickedMessage = {
  type: 'DOM_ELEMENT_PICKED'
  nodeId: string
}

/** Content → background: user cancelled pick mode (e.g. Escape). */
export type DomElementPickCancelledMessage = {
  type: 'DOM_ELEMENT_PICK_CANCELLED'
}

/** Background → side panel: selected node from the page picker. */
export type AxTreePickedMessage = {
  type: 'AX_TREE_PICKED'
  tabId: number
  nodeId: string
}

/** Background → side panel: pick mode ended without a selection. */
export type AxTreePickCancelledMessage = {
  type: 'AX_TREE_PICK_CANCELLED'
  tabId: number
}

/** Side panel → background: flash/focus the element for a body-relative DOM path. */
export type HighlightDomNodeMessage = {
  type: 'HIGHLIGHT_DOM_NODE'
  windowId: number
  nodeId: string
}

/** Background → content: flash/focus the element for a body-relative DOM path. */
export type HighlightDomNodeContentMessage = {
  type: 'HIGHLIGHT_DOM_NODE'
  nodeId: string
}

export type HighlightDomNodeResultMessage = {
  type: 'HIGHLIGHT_DOM_NODE_RESULT'
  ok: boolean
}

/**
 * Side panels hold a long-lived port named `${SIDE_PANEL_PORT_PREFIX}${windowId}`.
 * The port scopes pushes to one window and its disconnect is the reliable "panel closed" signal.
 */
export const SIDE_PANEL_PORT_PREFIX = 'sidepanel:'

/** chrome.storage.local key: use CDP when true (default off, DOM-only). */
export const USE_CDP_KEY = 'useCdp'

/** chrome.storage.local key: last side-panel view (`tree` | `raw`). */
export const PANEL_VIEW_KEY = 'panelView'

/** chrome.storage.local key: last reader filter (`all` | `headings` | …). */
export const READER_FILTER_KEY = 'readerFilter'

export function sidePanelPortName(windowId: number): string {
  return `${SIDE_PANEL_PORT_PREFIX}${windowId}`
}

export function parseSidePanelPortName(name: string): number | null {
  if (!name.startsWith(SIDE_PANEL_PORT_PREFIX)) return null
  const windowId = Number(name.slice(SIDE_PANEL_PORT_PREFIX.length))
  return Number.isInteger(windowId) ? windowId : null
}

export type AxTreeResultMessage = {
  type: 'AX_TREE_RESULT'
  tabId: number
  tabTitle: string
  url: string
  roots: AxTreeNode[]
  nodeCount: number
  focusedNodeId: string | null
  source: 'cdp' | 'dom'
  /** Set when CDP capture failed and the DOM-derived tree was used instead. */
  cdpError?: string
}

export type AxTreeFocusMessage = {
  type: 'AX_TREE_FOCUS'
  tabId: number
  nodeId: string | null
}

export type AxTreeErrorMessage = {
  type: 'AX_TREE_ERROR'
  error: string
}

export type AxTreePushMessage = AxTreeResultMessage

export type BackgroundResponse = AxTreeResultMessage | AxTreeErrorMessage

/** Messages the background pushes to a side panel over its port. */
export type SidePanelPushMessage =
  | BackgroundResponse
  | AxTreeFocusMessage
  | AxTreePickedMessage
  | AxTreePickCancelledMessage

export type ContentRequest =
  | GetDomAxTreeMessage
  | GetDomFocusMessage
  | SetWatchingMessage
  | SetPickingContentMessage
  | HighlightDomNodeContentMessage

export type ContentResponse = DomAxTreeResultMessage | HighlightDomNodeResultMessage

export type ContentFocusResponse = DomFocusResultMessage

export type ContentToBackgroundMessage =
  | DomAxTreeUpdatedMessage
  | DomFocusChangedMessage
  | DomElementPickedMessage
  | DomElementPickCancelledMessage

export type SidePanelToBackgroundMessage =
  | GetAxTreeMessage
  | HighlightDomNodeMessage
  | SetPickingMessage
