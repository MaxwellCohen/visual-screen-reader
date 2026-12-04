import {
  DOM_ROOT_NODE_ID,
  IFRAME_PATH_MARKER,
  parseDomNodeIdPath,
  SHADOW_PATH_MARKER,
  type DomPathSegment,
} from '../shared/dom-indexing'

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

function stepPath(current: Element, segment: DomPathSegment, next?: DomPathSegment): Element | null {
  if (segment === SHADOW_PATH_MARKER) {
    if (typeof next !== 'number' || !current.shadowRoot) return null
    return current.shadowRoot.children[next] ?? null
  }
  if (segment === IFRAME_PATH_MARKER) {
    if (typeof next !== 'number' || !(current instanceof HTMLIFrameElement)) return null
    try {
      return current.contentDocument?.body?.children[next] ?? null
    } catch {
      return null
    }
  }
  return current.children[segment] ?? null
}

/** Resolve a body-relative DOM path (light DOM, `$s` shadow, `$f` iframe) to a live element. */
export function elementFromDomNodeId(nodeId: string): Element | null {
  if (!document.body) return null
  const path = parseDomNodeIdPath(nodeId)
  if (path == null) return null
  if (path.length === 0) return document.body

  let current: Element = document.body
  for (let i = 0; i < path.length; i++) {
    const segment = path[i]!
    if (segment === SHADOW_PATH_MARKER || segment === IFRAME_PATH_MARKER) {
      const next = path[i + 1]
      const child = stepPath(current, segment, next)
      if (!child) return null
      current = child
      i += 1
      continue
    }
    const child = stepPath(current, segment)
    if (!child) return null
    current = child
  }
  return current
}

function isDisabledControl(el: Element): boolean {
  return (
    (el instanceof HTMLButtonElement ||
      el instanceof HTMLInputElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLOptionElement) &&
    el.disabled
  )
}

function findHighlightFocusTarget(el: Element): HTMLElement | null {
  if (el instanceof HTMLElement && el.tabIndex >= 0 && !isDisabledControl(el)) return el
  const nested = el.querySelector<HTMLElement>(
    'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
  )
  return nested && !isDisabledControl(nested) ? nested : null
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
  const reduceMotion =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({
    block: 'center',
    inline: 'nearest',
    behavior: reduceMotion ? 'instant' : 'smooth',
  })

  const focusTarget = findHighlightFocusTarget(el)
  focusTarget?.focus({ preventScroll: true })

  clearTimer = setTimeout(clearHighlight, HIGHLIGHT_MS)
  return true
}
