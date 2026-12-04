import { describe, expect, it } from 'vitest'
import type { AxTreeNode } from '../shared/ax-tree'
import { auditAxTree, auditIssueSummary, auditIssuesToText } from './ax-tree-audit'

function node(
  partial: Partial<AxTreeNode> & Pick<AxTreeNode, 'nodeId'>,
): AxTreeNode {
  return {
    ignored: false,
    children: [],
    ...partial,
  }
}

describe('auditAxTree', () => {
  it('flags unnamed controls, unlabeled images and skipped heading levels', () => {
    const roots = [
      node({
        nodeId: 'root',
        domNodeId: 'body',
        role: 'generic',
        children: [
          node({ nodeId: 'h1', domNodeId: 'body.0', role: 'heading', name: 'Title', level: 1 }),
          node({ nodeId: 'h3', domNodeId: 'body.1', role: 'heading', name: 'Skip', level: 3 }),
          node({ nodeId: 'img', domNodeId: 'body.2', role: 'image' }),
          node({ nodeId: 'btn', domNodeId: 'body.3', role: 'button' }),
          node({ nodeId: 'ok', domNodeId: 'body.4', role: 'button', name: 'Save' }),
          node({
            nodeId: 'field',
            domNodeId: 'body.5',
            role: 'textbox',
            content: 'typed',
          }),
        ],
      }),
    ]

    const audit = auditAxTree(roots)

    expect(audit.unnamedControls).toBe(2)
    expect(audit.unlabeledImages).toBe(1)
    expect(audit.skippedHeadings).toBe(1)
    expect(audit.issues).toMatchObject([
      { kind: 'skipped-heading', focusId: 'body.1', label: 'h1 → h3' },
      { kind: 'unlabeled-image', focusId: 'body.2' },
      { kind: 'unnamed-control', focusId: 'body.3', label: 'button' },
      { kind: 'unnamed-control', focusId: 'body.5', label: 'textbox' },
    ])
    expect(auditIssueSummary(audit)).toBe(
      '2 unnamed controls · 1 unlabeled image · 1 skipped heading',
    )
  })

  it('formats a plain-text audit report', () => {
    const audit = auditAxTree([
      {
        nodeId: 'root',
        ignored: false,
        role: 'generic',
        children: [
          { nodeId: 'img', domNodeId: 'body.0', ignored: false, role: 'image', children: [] },
        ],
      },
    ])
    const text = auditIssuesToText(audit, 'https://example.com')
    expect(text).toContain('URL: https://example.com')
    expect(text).toContain('unlabeled image')
    expect(text).toContain('[body.0]')
  })

  it('ignores aria-hidden subtrees and named images', () => {
    const roots = [
      node({
        nodeId: 'root',
        role: 'generic',
        children: [
          node({
            nodeId: 'hidden',
            ignored: true,
            role: 'generic',
            children: [node({ nodeId: 'btn', role: 'button' })],
          }),
          node({ nodeId: 'logo', role: 'image', name: 'Logo' }),
          node({ nodeId: 'h2', role: 'heading', name: 'Next', level: 2 }),
        ],
      }),
    ]

    const audit = auditAxTree(roots)
    expect(audit.issues).toEqual([])
    expect(auditIssueSummary(audit)).toBe('')
  })
})
