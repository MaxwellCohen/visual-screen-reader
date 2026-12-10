import type { AxTreeNode } from '../shared/ax-tree'
import { getAxTreeFocusId } from '../shared/dom-link'
import {
  getControlLabel,
  getSpeakableLabel,
  isControlRole,
  isPassthroughRole,
} from './ax-tree-speech'

export type AuditIssueKind = 'unnamed-control' | 'unlabeled-image' | 'skipped-heading'

export interface AuditIssue {
  kind: AuditIssueKind
  focusId: string
  /** Short line shown in the panel (e.g. "button", "image", "h1 → h3"). */
  label: string
}

export interface AxTreeAudit {
  issues: AuditIssue[]
  unnamedControls: number
  unlabeledImages: number
  skippedHeadings: number
}

const INTERACTIVE_ROLES = new Set([
  'link',
  'button',
  'checkbox',
  'radio',
  'switch',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'slider',
  'spinbutton',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'treeitem',
])

function isInteractiveRole(role: string | undefined): boolean {
  if (!role) return false
  const normalized = role.toLowerCase()
  return INTERACTIVE_ROLES.has(normalized) || isControlRole(normalized)
}

function interactiveLabel(node: AxTreeNode): string | undefined {
  if (isControlRole(node.role)) return getControlLabel(node)
  return getSpeakableLabel(node)
}

/**
 * Walk the tree once and collect the common accessibility problems this tool
 * exists to surface: controls/links with no name, images with no alt/name,
 * and heading levels that skip (e.g. h1 then h3).
 */
export function auditAxTree(roots: AxTreeNode[]): AxTreeAudit {
  const issues: AuditIssue[] = []
  let lastHeadingLevel: number | null = null

  function visit(node: AxTreeNode): void {
    // aria-hidden (and similar) nodes are kept for path indexing but are invisible to AT.
    if (node.ignored) return

    const role = node.role?.toLowerCase()
    const focusId = getAxTreeFocusId(node)

    if (role === 'heading') {
      const level = Math.min(6, Math.max(1, node.level ?? 2))
      if (lastHeadingLevel != null && level > lastHeadingLevel + 1) {
        issues.push({
          kind: 'skipped-heading',
          focusId,
          label: `h${lastHeadingLevel} → h${level}`,
        })
      }
      lastHeadingLevel = level
    }

    if (role === 'image') {
      if (!getSpeakableLabel(node)) {
        issues.push({ kind: 'unlabeled-image', focusId, label: 'image' })
      }
    } else if (isInteractiveRole(role) && !isPassthroughRole(role)) {
      if (!interactiveLabel(node)) {
        issues.push({
          kind: 'unnamed-control',
          focusId,
          label: role ?? 'control',
        })
      }
    }

    for (const child of node.children) visit(child)
  }

  for (const root of roots) visit(root)

  let unnamedControls = 0
  let unlabeledImages = 0
  let skippedHeadings = 0
  for (const issue of issues) {
    if (issue.kind === 'unnamed-control') unnamedControls += 1
    else if (issue.kind === 'unlabeled-image') unlabeledImages += 1
    else skippedHeadings += 1
  }

  return { issues, unnamedControls, unlabeledImages, skippedHeadings }
}

export function auditIssueSummary(audit: AxTreeAudit): string {
  const parts: string[] = []
  if (audit.unnamedControls > 0) {
    parts.push(
      `${audit.unnamedControls} unnamed ${audit.unnamedControls === 1 ? 'control' : 'controls'}`,
    )
  }
  if (audit.unlabeledImages > 0) {
    parts.push(
      `${audit.unlabeledImages} unlabeled ${audit.unlabeledImages === 1 ? 'image' : 'images'}`,
    )
  }
  if (audit.skippedHeadings > 0) {
    parts.push(
      `${audit.skippedHeadings} skipped ${audit.skippedHeadings === 1 ? 'heading' : 'headings'}`,
    )
  }
  return parts.join(' · ')
}

/** Plain-text audit report suitable for copy/paste into bugs or reviews. */
export function auditIssuesToText(audit: AxTreeAudit, pageUrl = ''): string {
  const header = audit.issues.length === 0 ? 'No common accessibility issues found.' : auditIssueSummary(audit)
  const lines = [
    'Visual Screen Reader — accessibility audit',
    pageUrl ? `URL: ${pageUrl}` : null,
    header,
    '',
    ...audit.issues.map(
      (issue, index) =>
        `${index + 1}. ${issue.kind.replaceAll('-', ' ')} — ${issue.label} [${issue.focusId}]`,
    ),
  ]
  return `${lines.filter((line) => line != null).join('\n').trim()}\n`
}
