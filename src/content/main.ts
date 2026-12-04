import { countAxTreeNodes } from '../shared/ax-tree'
import type {
  DomAxTreeResultMessage,
  DomElementPickCancelledMessage,
  DomElementPickedMessage,
  DomFocusResultMessage,
  HighlightDomNodeResultMessage,
} from '../shared/messages'
import { buildDomAxTree, getFocusedAxTreeNodeId } from './build-dom-ax-tree'
import { startElementPicker, stopElementPicker } from './element-picker'
import { highlightDomNode } from './highlight-dom-node'
import { setAxTreeWatching, startAxTreeObserver } from './observe-ax-tree'

if (window === window.top) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'SET_WATCHING') {
      setAxTreeWatching(message.watching === true)
      if (message.watching !== true) stopElementPicker()
      return
    }

    if (message?.type === 'SET_PICKING') {
      if (message.picking === true) {
        startElementPicker(
          (nodeId) => {
            const picked: DomElementPickedMessage = { type: 'DOM_ELEMENT_PICKED', nodeId }
            try {
              void chrome.runtime.sendMessage(picked)?.catch(() => {})
            } catch {
              // Extension context invalidated.
            }
          },
          () => {
            const cancelled: DomElementPickCancelledMessage = {
              type: 'DOM_ELEMENT_PICK_CANCELLED',
            }
            try {
              void chrome.runtime.sendMessage(cancelled)?.catch(() => {})
            } catch {
              // Extension context invalidated.
            }
          },
        )
      } else {
        stopElementPicker()
      }
      return
    }

    if (message?.type === 'GET_DOM_FOCUS') {
      const response: DomFocusResultMessage = {
        type: 'DOM_FOCUS_RESULT',
        focusedNodeId: getFocusedAxTreeNodeId(),
      }
      sendResponse(response)
      return
    }

    if (message?.type === 'HIGHLIGHT_DOM_NODE') {
      const response: HighlightDomNodeResultMessage = {
        type: 'HIGHLIGHT_DOM_NODE_RESULT',
        ok: highlightDomNode(message.nodeId),
      }
      sendResponse(response)
      return
    }

    if (message?.type !== 'GET_DOM_AX_TREE') return

    const roots = buildDomAxTree()
    const response: DomAxTreeResultMessage = {
      type: 'DOM_AX_TREE_RESULT',
      roots,
      nodeCount: countAxTreeNodes(roots),
      focusedNodeId: getFocusedAxTreeNodeId(),
    }
    sendResponse(response)
  })

  startAxTreeObserver()
  console.debug('[visual-screen-reader] content script loaded')
}
