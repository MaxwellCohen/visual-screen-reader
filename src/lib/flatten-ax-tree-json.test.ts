import { describe, expect, it } from 'vitest'
import type { AxTreeNode } from '../shared/ax-tree'
import { axTreeToJson, axTreeToJsonString } from './flatten-ax-tree-json'

describe('axTreeToJson', () => {
  it('omits undefined fields and empty children arrays', () => {
    const roots: AxTreeNode[] = [
      {
        nodeId: 'root',
        ignored: false,
        role: 'generic',
        children: [
          {
            nodeId: 'btn',
            domNodeId: 'body.0',
            ignored: false,
            role: 'button',
            name: 'Save',
            children: [],
          },
        ],
      },
    ]

    expect(axTreeToJson(roots)).toEqual([
      {
        nodeId: 'root',
        ignored: false,
        role: 'generic',
        children: [
          {
            nodeId: 'btn',
            domNodeId: 'body.0',
            ignored: false,
            role: 'button',
            name: 'Save',
          },
        ],
      },
    ])
    expect(axTreeToJsonString(roots)).toContain('"name": "Save"')
    expect(axTreeToJsonString(roots)).not.toContain('"children": []')
  })
})
