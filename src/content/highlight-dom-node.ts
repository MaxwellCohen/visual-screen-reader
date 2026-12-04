import { DOM_ROOT_NODE_ID, parseDomNodeIdPath } from '../shared/dom-indexing'

const HIGHLIGHT_ATTRIBUTE = 'data-vsr-highlight'
const HIGHLIGHT_STYLE_ID = 'vsr-highlight-style'
const HIGHLIGHT_MS = 1600

let clearTimer: ReturnType<typeof setTimeout> | undefined
let highlighted: Element | null = null

function ensureHighlightStyle(): void {
  if (document.getElementById(HIGHLIGHT_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = HIGHLIGHT_STYLE_ID
  style.textContent = `
    [${HIGHLIGHT_ATTRIBUTE}] {
      outline: 3px solid #3b82f6 !important;
      outline-offset: 2px !important;
      box-shadow: 0 0 0 6px color-mix(in srgb, #3b82f6 28%, transparent) !important;
    }
  `
  document.documentElement.appendChild(style)
}

function clearHighlight(): void {
  if (clearTimer != null) {
    clearTimeout(clearTimer)
    clearTimer = undefined
  }
  highlighted?.removeAttribute(HIGHLIGHT_ATTRIBUTE)
  highlighted = null
}

/** Resolve a body-relative DOM path to a live element (light DOM only). */
export function elementFromDomNodeId(nodeId: string): Element | null {
  if (!document.body) return null
  const path = parseDomNodeIdPath(nodeId)
  if (path == null) return null
  if (path.length === 0) return document.body

  let current: Element = document.body
  for (const index of path) {
    const child = current.children[index]
    if (!child) return null
    current = child
  }
  return current
}

/**
 * Scroll the matching element into view, flash an outline, and focus it when
 * it (or a nested control) can take keyboard focus.
 */
export function highlightDomNode(nodeId: string): boolean {
  clearHighlight()
  if (nodeId === DOM_ROOT_NODE_ID) {
    window.scrollTo({ top: 0, behavior: 'smooth' })
    return true
  }

  const el = elementFromDomNodeId(nodeId)
  if (!el) return false

  ensureHighlightStyle()
  el.setAttribute(HIGHLIGHT_ATTRIBUTE, '')
  highlighted = el
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' })

  const focusTarget =
    el instanceof HTMLElement && typeof el.focus === 'function' && el.tabIndex >= 0
      ? el
      : el.querySelector<HTMLElement>(
          'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
        )
  focusTarget?.focus({ preventScroll: true })

  clearTimer = setTimeout(clearHighlight, HIGHLIGHT_MS)
  return true
}
