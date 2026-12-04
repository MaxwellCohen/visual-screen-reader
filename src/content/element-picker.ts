import { getAxTreeNodeIdForElement } from './build-dom-ax-tree'

const OVERLAY_ID = 'vsr-element-picker-overlay'
const STYLE_ID = 'vsr-element-picker-style'

export type ElementPickedHandler = (nodeId: string) => void
export type ElementPickCancelHandler = () => void

let picking = false
let onPicked: ElementPickedHandler | null = null
let onCancel: ElementPickCancelHandler | null = null
let overlay: HTMLDivElement | null = null
let hoverTarget: Element | null = null

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `
    #${OVERLAY_ID} {
      position: fixed;
      inset: 0;
      z-index: 2147483646;
      cursor: crosshair;
      background: transparent;
    }
    [data-vsr-pick-hover] {
      outline: 2px solid #ca8a04 !important;
      outline-offset: 2px !important;
      background: color-mix(in srgb, #ca8a04 14%, transparent) !important;
    }
  `
  document.documentElement.appendChild(style)
}

function clearHover(): void {
  hoverTarget?.removeAttribute('data-vsr-pick-hover')
  hoverTarget = null
}

function setHover(el: Element | null): void {
  if (el === hoverTarget) return
  clearHover()
  if (!el || el === document.documentElement || el === document.body) return
  hoverTarget = el
  el.setAttribute('data-vsr-pick-hover', '')
}

function elementFromPointIgnoringOverlay(x: number, y: number): Element | null {
  const previous = overlay?.style.pointerEvents
  if (overlay) overlay.style.pointerEvents = 'none'
  const el = document.elementFromPoint(x, y)
  if (overlay) overlay.style.pointerEvents = previous || ''
  return el instanceof Element ? el : null
}

function onPointerMove(event: PointerEvent): void {
  if (!picking) return
  setHover(elementFromPointIgnoringOverlay(event.clientX, event.clientY))
}

function onPointerDown(event: PointerEvent): void {
  if (!picking) return
  // Left button only; let the user cancel with Escape instead of right-click menus.
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  event.stopImmediatePropagation()

  const el = elementFromPointIgnoringOverlay(event.clientX, event.clientY)
  const nodeId = el ? getAxTreeNodeIdForElement(el) : null
  // Stay in pick mode when the click does not resolve to a tree path (e.g. <html>).
  if (!nodeId) return
  const handler = onPicked
  stopElementPicker()
  handler?.(nodeId)
}

function onKeyDown(event: KeyboardEvent): void {
  if (!picking) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    const cancel = onCancel
    stopElementPicker()
    cancel?.()
  }
}

/** Whether the page is currently in click-to-select mode. */
export function isElementPickerActive(): boolean {
  return picking
}

/**
 * Enter inspect mode: crosshair overlay, hover outline, click resolves a
 * body-relative DOM path and invokes `handler`, then exits. Escape cancels
 * and invokes `cancelHandler` when provided.
 */
export function startElementPicker(
  handler: ElementPickedHandler,
  cancelHandler?: ElementPickCancelHandler,
): void {
  if (picking) stopElementPicker()
  picking = true
  onPicked = handler
  onCancel = cancelHandler ?? null
  ensureStyle()

  overlay = document.createElement('div')
  overlay.id = OVERLAY_ID
  overlay.setAttribute('aria-hidden', 'true')
  document.documentElement.appendChild(overlay)

  window.addEventListener('pointermove', onPointerMove, true)
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('keydown', onKeyDown, true)
}

/** Exit inspect mode without picking. Safe to call when not picking. */
export function stopElementPicker(): void {
  if (!picking && !overlay) return
  picking = false
  clearHover()
  window.removeEventListener('pointermove', onPointerMove, true)
  window.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('keydown', onKeyDown, true)
  overlay?.remove()
  overlay = null
  document.getElementById(STYLE_ID)?.remove()
  // Handlers are cleared here; callers that need them after stop must
  // snapshot before invoking stop (Escape / click paths do this).
  onPicked = null
  onCancel = null
}
