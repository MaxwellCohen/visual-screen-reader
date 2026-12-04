import type {
  ContentRequest,
  DomAxTreeResultMessage,
  DomAxTreeUpdatedMessage,
  DomElementPickedMessage,
  DomFocusChangedMessage,
  DomFocusResultMessage,
  GetAxTreeMessage,
  HighlightDomNodeMessage,
  HighlightDomNodeResultMessage,
  SetPickingMessage,
  SidePanelPushMessage,
} from '../shared/messages'
import { parseSidePanelPortName, USE_CDP_KEY } from '../shared/messages'
import {
  detachAllDebuggers,
  detachDebugger,
  fetchLinkedCdpAxTree,
  hasCdp,
  isDebuggerAttached,
} from './cdp-ax-tree'
import { createTreeCapture } from './tree-capture'
import { createWatchSession, type WatchSession } from './watch-session'

/** Connected side panel ports, keyed by window id. */
const sidePanelPorts = new Map<number, chrome.runtime.Port>()

let watchSession: WatchSession

async function queryActiveTabInWindow(windowId: number): Promise<chrome.tabs.Tab | undefined> {
  const [active] = await chrome.tabs.query({ active: true, windowId })
  return active
}

const treeCapture = createTreeCapture({
  getActiveTabInWindow: queryActiveTabInWindow,
  getTab: (tabId) => chrome.tabs.get(tabId),
  getFocusFromContent,
  getDomTreeFromContent,
  fetchCdpAxTree: hasCdp ? fetchLinkedCdpAxTree : undefined,
  isCdpEnabled: async () => (await chrome.storage.local.get(USE_CDP_KEY))[USE_CDP_KEY] === true,
  isWatchingWindow: (windowId) => watchSession.isWatchingWindow(windowId),
  warnCdpFallback(error) {
    console.warn('[visual-screen-reader] CDP capture failed, using DOM fallback:', error)
  },
})

watchSession = createWatchSession({
  queryTabsInWindow: (windowId) => chrome.tabs.query({ windowId }),
  queryActiveTabInWindow,
  setTabWatching,
  detachDebugger,
  isDebuggerAttached,
  captureTabAxTree: treeCapture.captureTabAxTree,
  pushMessage(windowId, message: SidePanelPushMessage) {
    try {
      sidePanelPorts.get(windowId)?.postMessage(message)
    } catch {
      // Port disconnected between lookup and post; onDisconnect will clean up.
    }
  },
})

/** Firefox's sidebar API (not in `@types/chrome`). */
interface SidebarActionApi {
  toggle(): Promise<void>
}

const sidebarAction = (globalThis as { browser?: { sidebarAction?: SidebarActionApi } }).browser
  ?.sidebarAction

chrome.runtime.onInstalled.addListener(() => {
  console.debug('[visual-screen-reader] extension installed')
  void chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true })
})

// Firefox: the toolbar button toggles the sidebar (must be called synchronously in the click handler).
if (sidebarAction) {
  chrome.action.onClicked.addListener(() => {
    void sidebarAction.toggle()
  })
}

// The side panel holds a port for as long as it is open. Unlike `sidePanel.onOpened/onClosed`
// (Chrome 141+/142+) this works on every Chrome with side panels, disconnects reliably when the
// panel closes, and the panel reconnects after a service worker restart to restore watch state.
chrome.runtime.onConnect.addListener((port) => {
  const windowId = parseSidePanelPortName(port.name)
  if (windowId == null) return

  sidePanelPorts.get(windowId)?.disconnect()
  sidePanelPorts.set(windowId, port)
  void watchSession.startWatchingWindow(windowId)

  port.onDisconnect.addListener(() => {
    if (sidePanelPorts.get(windowId) !== port) return
    sidePanelPorts.delete(windowId)
    void (async () => {
      const tab = await queryActiveTabInWindow(windowId)
      if (tab?.id != null) await sendToContent(tab.id, { type: 'SET_PICKING', picking: false })
      await watchSession.stopWatchingWindow(windowId)
    })()
  })
})

chrome.storage?.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[USE_CDP_KEY] && changes[USE_CDP_KEY].newValue !== true) {
    void detachAllDebuggers()
  }
})

chrome.runtime.onSuspend.addListener(() => {
  void detachAllDebuggers()
})

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'DOM_AX_TREE_UPDATED') {
    const update = message as DomAxTreeUpdatedMessage
    watchSession.handleDomUpdate(sender.tab?.id, sender.tab?.windowId, update.focusedNodeId)
    return
  }

  if (message?.type === 'DOM_FOCUS_CHANGED') {
    const update = message as DomFocusChangedMessage
    watchSession.handleFocusChange(sender.tab?.id, sender.tab?.windowId, update.nodeId)
    return
  }

  if (message?.type === 'DOM_ELEMENT_PICKED') {
    const picked = message as DomElementPickedMessage
    const tabId = sender.tab?.id
    const windowId = sender.tab?.windowId
    if (tabId == null || windowId == null) return
    try {
      sidePanelPorts.get(windowId)?.postMessage({
        type: 'AX_TREE_PICKED',
        tabId,
        nodeId: picked.nodeId,
      } satisfies SidePanelPushMessage)
    } catch {
      // Port disconnected.
    }
    return
  }

  if (message?.type === 'DOM_ELEMENT_PICK_CANCELLED') {
    const tabId = sender.tab?.id
    const windowId = sender.tab?.windowId
    if (tabId == null || windowId == null) return
    try {
      sidePanelPorts.get(windowId)?.postMessage({
        type: 'AX_TREE_PICK_CANCELLED',
        tabId,
      } satisfies SidePanelPushMessage)
    } catch {
      // Port disconnected.
    }
    return
  }

  if (message?.type === 'SET_PICKING') {
    const { windowId, picking } = message as SetPickingMessage
    void (async () => {
      const tab = await queryActiveTabInWindow(windowId)
      if (tab?.id == null) {
        sendResponse({ ok: false })
        return
      }
      await sendToContent(tab.id, { type: 'SET_PICKING', picking })
      sendResponse({ ok: true })
    })()
    return true
  }

  if (message?.type === 'HIGHLIGHT_DOM_NODE') {
    const { windowId, nodeId } = message as HighlightDomNodeMessage
    void (async () => {
      const tab = await queryActiveTabInWindow(windowId)
      if (tab?.id == null) {
        sendResponse({ type: 'HIGHLIGHT_DOM_NODE_RESULT', ok: false } satisfies HighlightDomNodeResultMessage)
        return
      }
      const response = await sendToContent<HighlightDomNodeResultMessage>(tab.id, {
        type: 'HIGHLIGHT_DOM_NODE',
        nodeId,
      })
      sendResponse(response ?? { type: 'HIGHLIGHT_DOM_NODE_RESULT', ok: false })
    })()
    return true
  }

  if (message?.type !== 'GET_AX_TREE') return

  const { windowId } = message as GetAxTreeMessage
  void (async () => {
    // The request comes from an open panel; its port may not have been processed yet.
    await watchSession.startWatchingWindow(windowId)
    sendResponse(await treeCapture.captureActiveTabAxTree(windowId))
  })()

  return true
})

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  watchSession.handleTabActivated(tabId, windowId)
})

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  watchSession.handleTabUpdated(tabId, tab.windowId, changeInfo)
})

async function sendToContent<T>(tabId: number, request: ContentRequest): Promise<T | undefined> {
  try {
    return (await chrome.tabs.sendMessage(tabId, request)) as T | undefined
  } catch {
    // No content script on this page (restricted, still loading, or opened before install).
    return undefined
  }
}

async function setTabWatching(tabId: number, watching: boolean): Promise<void> {
  await sendToContent(tabId, { type: 'SET_WATCHING', watching })
}

async function getFocusFromContent(tabId: number): Promise<string | null | undefined> {
  const response = await sendToContent<DomFocusResultMessage>(tabId, { type: 'GET_DOM_FOCUS' })
  return response?.type === 'DOM_FOCUS_RESULT' ? response.focusedNodeId : undefined
}

async function getDomTreeFromContent(tabId: number): Promise<DomAxTreeResultMessage | null> {
  const response = await sendToContent<DomAxTreeResultMessage>(tabId, { type: 'GET_DOM_AX_TREE' })
  return response?.type === 'DOM_AX_TREE_RESULT' ? response : null
}
