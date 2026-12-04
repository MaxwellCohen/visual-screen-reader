import type { AxTreeNode } from '../shared/ax-tree'
import {
  DOM_ROOT_NODE_ID,
  IFRAME_PATH_MARKER,
  isAriaHiddenTrue,
  isElementHiddenByAttribute,
  isExcludedBeforeChildren,
  SHADOW_PATH_MARKER,
  shouldIncludeIndexedNode,
  walkIndexedChildren,
} from '../shared/dom-indexing'

const BUTTON_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'image'])

/** Roles whose accessible name comes from their text content (WAI-ARIA "name from content"). */
const NAME_FROM_CONTENT_ROLES = new Set([
  'button',
  'link',
  'heading',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'treeitem',
  'checkbox',
  'radio',
  'switch',
  'columnheader',
  'rowheader',
  'caption',
])

/** `<header>`/`<footer>` are only page landmarks outside sectioning content. */
function isScopedToSection(el: Element): boolean {
  return el.parentElement?.closest('article, aside, main, nav, section') != null
}

function hasAuthorLabel(el: Element): boolean {
  return el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || el.hasAttribute('title')
}

function getImplicitRole(el: Element): string {
  const tag = el.tagName.toLowerCase()

  if (tag === 'a' && el.hasAttribute('href')) return 'link'
  if (tag === 'button' || tag === 'summary') return 'button'
  if (tag === 'select' && el instanceof HTMLSelectElement) {
    return el.multiple || el.size > 1 ? 'listbox' : 'combobox'
  }
  if (tag === 'option') return 'option'
  if (tag === 'textarea') return 'textbox'
  if (tag === 'img') return 'image'
  if (/^h[1-6]$/.test(tag)) return 'heading'
  if (tag === 'p') return 'paragraph'
  if (tag === 'ul' || tag === 'ol') return 'list'
  if (tag === 'li') return 'listitem'
  if (tag === 'nav') return 'navigation'
  if (tag === 'main') return 'main'
  if (tag === 'aside') return 'complementary'
  if (tag === 'article') return 'article'
  if (tag === 'section') return hasAuthorLabel(el) ? 'region' : 'generic'
  if (tag === 'search') return 'search'
  if (tag === 'dialog') return 'dialog'
  if (tag === 'hr') return 'separator'
  if (tag === 'header') return isScopedToSection(el) ? 'generic' : 'banner'
  if (tag === 'footer') return isScopedToSection(el) ? 'generic' : 'contentinfo'
  if (tag === 'form') return 'form'
  if (tag === 'table') return 'table'
  if (tag === 'caption') return 'caption'
  if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') return 'rowgroup'
  if (tag === 'tr') return 'row'
  if (tag === 'th') {
    const scope = el.getAttribute('scope')?.toLowerCase()
    if (scope === 'row' || scope === 'rowgroup') return 'rowheader'
    return 'columnheader'
  }
  if (tag === 'td') return 'cell'

  if (tag === 'input' && el instanceof HTMLInputElement) {
    const type = el.type || 'text'
    if (type === 'checkbox') return 'checkbox'
    if (type === 'radio') return 'radio'
    if (BUTTON_INPUT_TYPES.has(type)) return 'button'
    if (type === 'search') return 'searchbox'
    if (type === 'range') return 'slider'
    if (type === 'number') return 'spinbutton'
    return 'textbox'
  }

  return 'generic'
}

/** Hidden form inputs (e.g. CSRF tokens) are never exposed to assistive technology. */
function isHiddenInput(el: Element): boolean {
  return el instanceof HTMLInputElement && el.type === 'hidden'
}

function collapsedText(el: Element): string | undefined {
  return el.textContent?.replace(/\s+/g, ' ').trim() || undefined
}

function getRole(el: Element): string {
  return el.getAttribute('role')?.trim() || getImplicitRole(el)
}

function getAccessibleName(el: Element, role: string): string | undefined {
  const labelledBy = el.getAttribute('aria-labelledby')
  if (labelledBy) {
    const parts = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim())
      .filter((part): part is string => Boolean(part))
    if (parts.length > 0) return parts.join(' ')
  }

  const ariaLabel = el.getAttribute('aria-label')?.trim()
  if (ariaLabel) return ariaLabel

  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement
  ) {
    const fromLabel = el.labels?.[0] ? collapsedText(el.labels[0]) : undefined
    if (fromLabel) return fromLabel
  }

  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el.placeholder) return el.placeholder
    // A typed-in value is not a label: only button-like inputs are named by it.
    if (el instanceof HTMLInputElement && BUTTON_INPUT_TYPES.has(el.type)) {
      if (el.value) return el.value
      if (el.alt) return el.alt.trim()
    }
  }

  if (el instanceof HTMLImageElement && el.alt) return el.alt.trim()

  if (NAME_FROM_CONTENT_ROLES.has(role)) {
    const text = collapsedText(el)
    if (text) return text
  }

  const title = el.getAttribute('title')?.trim()
  if (title) return title

  return undefined
}

function getAccessibleDescription(el: Element): string | undefined {
  const describedBy = el.getAttribute('aria-describedby')
  if (describedBy) {
    const parts = describedBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim())
      .filter((part): part is string => Boolean(part))
    if (parts.length > 0) return parts.join(' ')
  }

  return el.getAttribute('aria-description')?.trim()
}

const NOTABLE_ATTRIBUTES = new Set([
  'id',
  'class',
  'href',
  'src',
  'alt',
  'type',
  'placeholder',
  'title',
  'for',
  'name',
  'value',
  'lang',
  'dir',
])

function getNodeAttributes(el: Element): Record<string, string> | undefined {
  const attrs: Record<string, string> = {}

  for (const attr of el.attributes) {
    if (attr.name.startsWith('aria-') || attr.name.startsWith('data-') || NOTABLE_ATTRIBUTES.has(attr.name)) {
      attrs[attr.name] = attr.value
    }
  }

  return Object.keys(attrs).length > 0 ? attrs : undefined
}

function getNodeStates(el: Element): Record<string, boolean | string> | undefined {
  const states: Record<string, boolean | string> = {}

  if (el instanceof HTMLInputElement || el instanceof HTMLButtonElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    if (el.disabled) states.disabled = true
    if ('required' in el && el.required) states.required = true
    if ('readOnly' in el && el.readOnly) states.readOnly = true
  }

  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    states.checked = el.checked
    if (el.indeterminate) states.indeterminate = true
  } else {
    const checked = el.getAttribute('aria-checked')
    if (checked === 'true' || checked === 'false') states.checked = checked === 'true'
    else if (checked === 'mixed') states.indeterminate = true
  }

  if (el instanceof HTMLOptionElement) {
    states.selected = el.selected
  }

  if (el instanceof HTMLDetailsElement) {
    states.expanded = el.open
  }

  if (el.getAttribute('aria-disabled') === 'true') states.disabled = true
  if (el.getAttribute('aria-required') === 'true') states.required = true
  if (el.getAttribute('aria-readonly') === 'true') states.readOnly = true

  const expanded = el.getAttribute('aria-expanded')
  if (expanded === 'true' || expanded === 'false') states.expanded = expanded === 'true'

  const selected = el.getAttribute('aria-selected')
  if (selected === 'true' || selected === 'false') states.selected = selected === 'true'

  const pressed = el.getAttribute('aria-pressed')
  if (pressed === 'true' || pressed === 'false') states.pressed = pressed === 'true'
  else if (pressed === 'mixed') states.pressed = 'mixed'

  const current = el.getAttribute('aria-current')
  if (current) states.current = current

  if (el instanceof HTMLElement && el.hidden) states.hidden = true

  return Object.keys(states).length > 0 ? states : undefined
}

function getHeadingLevel(el: Element, role: string): number | undefined {
  const match = el.tagName.match(/^H([1-6])$/i)
  if (match) return Number(match[1])

  if (role === 'heading') {
    const ariaLevel = el.getAttribute('aria-level')
    if (ariaLevel != null) {
      const n = Number(ariaLevel)
      if (Number.isFinite(n) && n >= 1 && n <= 6) return n
    }
  }

  return undefined
}

function getNodeContent(el: Element): string | undefined {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el.type === 'password') return undefined
    const value = el.value?.trim()
    if (value) return value
  }

  if (el instanceof HTMLSelectElement) {
    const selected = Array.from(el.selectedOptions, (option) => option.text.trim()).filter(Boolean)
    return selected.length > 0 ? selected.join(', ') : undefined
  }

  const directText: string[] = []
  for (const child of el.childNodes) {
    if (child.nodeType !== Node.TEXT_NODE) continue
    const text = child.textContent?.trim()
    if (text) directText.push(text)
  }
  if (directText.length > 0) return directText.join(' ')

  if (el.children.length === 0) {
    const text = el.textContent?.trim()
    if (text) return text
  }

  return undefined
}

function walkSameOriginIframeChildren(
  el: Element,
  nodeId: string,
): { results: AxTreeNode[]; hasIncludedChild: boolean } {
  if (!(el instanceof HTMLIFrameElement)) {
    return { results: [], hasIncludedChild: false }
  }
  try {
    const body = el.contentDocument?.body
    if (!body) return { results: [], hasIncludedChild: false }
    return walkIndexedChildren(body.children, `${nodeId}.${IFRAME_PATH_MARKER}`, (child, childNodeId) =>
      walkElement(child, childNodeId),
    )
  } catch {
    // Cross-origin frames throw on contentDocument access.
    return { results: [], hasIncludedChild: false }
  }
}

function walkElement(el: Element, nodeId: string): AxTreeNode | null {
  const tag = el.tagName.toLowerCase()
  const hidden = isElementHiddenByAttribute(el)
  if (isExcludedBeforeChildren(tag, hidden) || isHiddenInput(el)) return null

  const ariaHidden = isAriaHiddenTrue(el.getAttribute('aria-hidden'))
  const light = walkIndexedChildren(el.children, nodeId, (child, childNodeId) =>
    walkElement(child, childNodeId),
  )

  const shadowChildren = el.shadowRoot
    ? walkIndexedChildren(
        el.shadowRoot.children,
        `${nodeId}.${SHADOW_PATH_MARKER}`,
        (child, childNodeId) => walkElement(child, childNodeId),
      )
    : { results: [] as AxTreeNode[], hasIncludedChild: false }

  const iframeChildren = walkSameOriginIframeChildren(el, nodeId)

  const children = [...light.results, ...shadowChildren.results, ...iframeChildren.results]
  const hasIncludedChild =
    light.hasIncludedChild || shadowChildren.hasIncludedChild || iframeChildren.hasIncludedChild

  if (!shouldIncludeIndexedNode({ tag, hidden, ariaHidden, hasIncludedChild })) return null

  const role = getRole(el)
  const name = getAccessibleName(el, role)
  const description = getAccessibleDescription(el)
  const content = getNodeContent(el)
  // Only leaves use textContent (see getSpeakableLabel); reading it on every
  // ancestor re-walks each subtree and is quadratic on large pages.
  const textContent = children.length === 0 ? el.textContent?.trim() || undefined : undefined
  const attributes = getNodeAttributes(el)
  const states = getNodeStates(el)
  const level = role === 'heading' ? getHeadingLevel(el, role) : undefined

  return {
    nodeId,
    ignored: ariaHidden,
    role,
    name,
    description,
    content,
    textContent,
    tagName: tag,
    attributes,
    states,
    level,
    children,
  }
}

function childIndexAmongSiblings(el: Element): number {
  const parent = el.parentElement
  if (!parent) return -1
  for (let i = 0; i < parent.children.length; i++) {
    if (parent.children[i] === el) return i
  }
  return -1
}

function childIndexInParent(el: Element, parent: Element): number {
  for (let i = 0; i < parent.children.length; i++) {
    if (parent.children[i] === el) return i
  }
  return -1
}

function shadowChildIndex(el: Element, root: ShadowRoot): number {
  for (let i = 0; i < root.children.length; i++) {
    if (root.children[i] === el) return i
  }
  return -1
}

/**
 * Build a body-relative path, crossing open shadow roots (`$s`) and same-origin
 * iframe documents (`$f`) without shifting light-DOM child indices.
 */
function nodeIdPathFromBody(el: Element): string | null {
  if (el === document.body) return DOM_ROOT_NODE_ID

  const segments: string[] = []
  let current: Element | null = el

  while (current && current !== document.body) {
    const root: Node = current.getRootNode()
    if (root instanceof ShadowRoot) {
      const parentEl: Element | null = current.parentElement
      if (parentEl) {
        const index = childIndexInParent(current, parentEl)
        if (index < 0) return null
        segments.unshift(String(index))
        current = parentEl
        continue
      }
      const shadowIndex = shadowChildIndex(current, root)
      if (shadowIndex < 0) return null
      // Path is `….$s.N` — unshift the index first, then the marker.
      segments.unshift(String(shadowIndex))
      segments.unshift(SHADOW_PATH_MARKER)
      current = root.host
      continue
    }

    const ownerDoc: Document = current.ownerDocument
    if (ownerDoc !== document) {
      const frameEl: Element | null | undefined = ownerDoc.defaultView?.frameElement
      if (!(frameEl instanceof Element)) return null
      if (current === ownerDoc.body) {
        segments.unshift(IFRAME_PATH_MARKER)
        current = frameEl
        continue
      }
      const parentEl: Element | null = current.parentElement
      if (!parentEl) return null
      if (parentEl === ownerDoc.body) {
        const index = childIndexInParent(current, parentEl)
        if (index < 0) return null
        segments.unshift(String(index))
        segments.unshift(IFRAME_PATH_MARKER)
        current = frameEl
        continue
      }
      const index = childIndexInParent(current, parentEl)
      if (index < 0) return null
      segments.unshift(String(index))
      current = parentEl
      continue
    }

    const index = childIndexAmongSiblings(current)
    if (index < 0) return null
    segments.unshift(String(index))
    current = current.parentElement
  }

  if (current !== document.body) return null
  return segments.length === 0 ? DOM_ROOT_NODE_ID : `${DOM_ROOT_NODE_ID}.${segments.join('.')}`
}

/** Whether an element would appear in the DOM-derived AX tree (without building it). */
function elementIncludedInAxTree(el: Element): boolean {
  const tag = el.tagName.toLowerCase()
  if (isExcludedBeforeChildren(tag, isElementHiddenByAttribute(el)) || isHiddenInput(el)) return false
  // Only aria-hidden elements depend on their descendants; skip the subtree walk otherwise.
  if (!isAriaHiddenTrue(el.getAttribute('aria-hidden'))) return true

  for (const child of el.children) {
    if (elementIncludedInAxTree(child)) return true
  }
  if (el.shadowRoot) {
    for (const child of el.shadowRoot.children) {
      if (elementIncludedInAxTree(child)) return true
    }
  }
  if (el instanceof HTMLIFrameElement) {
    try {
      for (const child of el.contentDocument?.body?.children ?? []) {
        if (elementIncludedInAxTree(child)) return true
      }
    } catch {
      // Cross-origin.
    }
  }
  return false
}

/** Nearest ancestor (or self) that appears in the DOM-derived AX tree. */
export function getAxTreeNodeIdForElement(el: Element): string | null {
  let current: Element | null = el
  while (current) {
    if (current === document.body) return DOM_ROOT_NODE_ID
    if (current === document.documentElement) return null
    if (elementIncludedInAxTree(current)) return nodeIdPathFromBody(current)

    const root = current.getRootNode()
    if (root instanceof ShadowRoot && current.parentElement == null) {
      current = root.host
      continue
    }

    const ownerDoc: Document = current.ownerDocument
    if (ownerDoc !== document && current.parentElement == null) {
      const frameEl: Element | null | undefined = ownerDoc.defaultView?.frameElement
      current = frameEl instanceof Element ? frameEl : null
      continue
    }

    current = current.parentElement
  }
  return null
}

export function getFocusedAxTreeNodeId(): string | null {
  const active = document.activeElement
  if (!(active instanceof Element)) return null
  if (active === document.body || active === document.documentElement) return null
  return getAxTreeNodeIdForElement(active)
}

export function buildDomAxTree(): AxTreeNode[] {
  const roots: AxTreeNode[] = []

  if (document.body) {
    const bodyTree = walkElement(document.body, DOM_ROOT_NODE_ID)
    if (bodyTree) roots.push(bodyTree)
  }

  return roots
}
