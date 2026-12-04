<script lang="ts">
  import { onMount } from 'svelte'
  import {
    auditAxTree,
    auditIssueSummary,
    auditIssuesToText,
    type AuditIssue,
  } from '../lib/ax-tree-audit'
  import AxTreeJsonView from '../lib/AxTreeJsonView.svelte'
  import { axTreeToJsonString } from '../lib/flatten-ax-tree-json'
  import AxTreeReaderView from '../lib/AxTreeReaderView.svelte'
  import type { AxTreeNode } from '../shared/ax-tree'
  import { getSpeakableLabel, indexAxTreeNodes } from '../lib/ax-tree-speech'
  import {
    PANEL_VIEW_KEY,
    sidePanelPortName,
    USE_CDP_KEY,
    type AxTreeResultMessage,
    type BackgroundResponse,
    type GetAxTreeMessage,
    type HighlightDomNodeMessage,
    type SetPickingMessage,
    type SidePanelPushMessage,
  } from '../shared/messages'

  let loading = $state(false)
  let live = $state(false)
  let error = $state<string | null>(null)
  let tabTitle = $state('')
  let url = $state('')
  let tabId = $state<number | null>(null)
  // Raw (non-proxied) state: trees can have tens of thousands of nodes and are
  // replaced wholesale on each capture, never mutated in place.
  let roots = $state.raw<AxTreeNode[] | null>(null)
  let nodeCount = $state(0)
  let focusedNodeId = $state<string | null>(null)
  let source = $state<'cdp' | 'dom' | null>(null)
  let cdpError = $state<string | null>(null)
  let view: 'tree' | 'raw' = $state('tree')
  let viewReady = $state(false)

  function isPanelView(value: unknown): value is 'tree' | 'raw' {
    return value === 'tree' || value === 'raw'
  }

  function setView(next: 'tree' | 'raw'): void {
    view = next
    copyFeedback = null
    if (next === 'tree') syncReaderSnapshot()
    if (viewReady) void chrome.storage.local.set({ [PANEL_VIEW_KEY]: next })
  }
  let copyFeedback = $state<string | null>(null)
  let readerView: { getHtml: () => string } | undefined = $state()
  // Speech controls live inside AxTreeReaderView (Speak / Speak from here / Stop).
  let copyFeedbackTimeout: ReturnType<typeof setTimeout> | undefined
  let readerRoots = $state.raw<AxTreeNode[] | null>(null)
  let readerFocusedNodeId = $state<string | null>(null)
  let windowId: number | null = null
  const cdpSupported = chrome.runtime.getManifest().permissions?.includes('debugger') ?? false
  let useCdp = $state(false)
  let picking = $state(false)

  async function setUseCdp(value: boolean): Promise<void> {
    useCdp = value
    await chrome.storage.local.set({ [USE_CDP_KEY]: value })
    await captureTree()
  }

  $effect(() => {
    if (view !== 'tree' || !roots) return
    readerFocusedNodeId = focusedNodeId
  })

  function syncReaderSnapshot(): void {
    if (!roots) return
    readerRoots = roots
    readerFocusedNodeId = focusedNodeId
  }

  const sourceLabel = $derived(
    source === 'cdp' ? 'browser AX tree (CDP)' : source === 'dom' ? 'DOM fallback' : '',
  )

  const nodeIndex = $derived(roots ? indexAxTreeNodes(roots) : null)
  const focusedNode = $derived(
    nodeIndex && focusedNodeId ? (nodeIndex.get(focusedNodeId) ?? null) : null,
  )
  const focusedLabel = $derived(
    focusedNode ? getSpeakableLabel(focusedNode) ?? focusedNode.role ?? 'Element' : null,
  )
  // Expensive on huge trees — only walk when the user opens the audit panel.
  let auditOpen = $state(false)
  const audit = $derived(roots && auditOpen ? auditAxTree(roots) : null)
  const auditSummary = $derived(audit ? auditIssueSummary(audit) : '')

  function jumpToIssue(issue: AuditIssue): void {
    setView('tree')
    focusedNodeId = issue.focusId
    readerFocusedNodeId = issue.focusId
    void highlightPageNode(issue.focusId)
  }

  async function highlightPageNode(nodeId: string): Promise<void> {
    if (windowId == null || (nodeId !== 'body' && !nodeId.startsWith('body.'))) return
    const request: HighlightDomNodeMessage = {
      type: 'HIGHLIGHT_DOM_NODE',
      windowId,
      nodeId,
    }
    try {
      await chrome.runtime.sendMessage(request)
    } catch {
      // Content script may be missing on restricted pages or before reload.
    }
  }

  async function setPicking(next: boolean): Promise<void> {
    if (windowId == null) return
    picking = next
    const request: SetPickingMessage = { type: 'SET_PICKING', windowId, picking: next }
    try {
      await chrome.runtime.sendMessage(request)
    } catch {
      picking = false
    }
  }

  function applyPickedNode(nodeId: string): void {
    // Only accept body-relative paths from the content script.
    if (nodeId !== 'body' && !nodeId.startsWith('body.')) {
      picking = false
      return
    }
    picking = false
    setView('tree')
    focusedNodeId = nodeId
    readerFocusedNodeId = nodeId
    if (roots) readerRoots = roots
    void highlightPageNode(nodeId)
  }

  function showCopyFeedback(message: string): void {
    copyFeedback = message
    if (copyFeedbackTimeout) clearTimeout(copyFeedbackTimeout)
    copyFeedbackTimeout = setTimeout(() => {
      copyFeedback = null
    }, 2000)
  }

  async function copyText(text: string): Promise<void> {
    await navigator.clipboard.writeText(text)
    showCopyFeedback('Copied!')
  }

  async function copyHtml(html: string): Promise<void> {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([html], { type: 'text/plain' }),
        }),
      ])
    } catch {
      await navigator.clipboard.writeText(html)
    }
    showCopyFeedback('Copied!')
  }

  async function copyRawJson(): Promise<void> {
    if (!roots) return
    try {
      await copyText(axTreeToJsonString(roots))
    } catch (err) {
      showCopyFeedback(err instanceof Error ? err.message : 'Copy failed')
    }
  }

  async function copyScreenReaderHtml(): Promise<void> {
    const html = readerView?.getHtml()
    if (!html) return
    try {
      await copyHtml(html)
    } catch (err) {
      showCopyFeedback(err instanceof Error ? err.message : 'Copy failed')
    }
  }

  async function copyAuditReport(): Promise<void> {
    if (!audit) return
    try {
      await copyText(auditIssuesToText(audit, url))
    } catch (err) {
      showCopyFeedback(err instanceof Error ? err.message : 'Copy failed')
    }
  }

  function applyAxTreeResult(response: AxTreeResultMessage): void {
    tabId = response.tabId
    tabTitle = response.tabTitle
    url = response.url
    roots = response.roots
    nodeCount = response.nodeCount
    focusedNodeId = response.focusedNodeId
    source = response.source
    cdpError = response.cdpError ?? null
    error = null
    live = true
    if (view === 'tree') syncReaderSnapshot()
  }

  function applyAxTreeError(message: string): void {
    error = message
    tabId = null
    roots = null
    readerRoots = null
    nodeCount = 0
    focusedNodeId = null
    source = null
    cdpError = null
  }

  function handlePush(message: SidePanelPushMessage): void {
    if (message.type === 'AX_TREE_RESULT') {
      applyAxTreeResult(message)
      return
    }

    if (message.type === 'AX_TREE_FOCUS') {
      if (tabId != null && message.tabId !== tabId) return
      focusedNodeId = message.nodeId
      if (view === 'tree') readerFocusedNodeId = message.nodeId
      return
    }

    if (message.type === 'AX_TREE_PICKED') {
      if (tabId != null && message.tabId !== tabId) return
      applyPickedNode(message.nodeId)
      return
    }

    if (message.type === 'AX_TREE_PICK_CANCELLED') {
      if (tabId != null && message.tabId !== tabId) return
      picking = false
      return
    }

    applyAxTreeError(message.error)
  }

  async function captureTree(options: { silent?: boolean } = {}) {
    const { silent = false } = options

    if (windowId == null) return

    // Keep the current tree on screen while refreshing so the view doesn't flash or lose scroll.
    if (!silent) {
      loading = true
      error = null
    }

    try {
      const request: GetAxTreeMessage = { type: 'GET_AX_TREE', windowId }
      const response = (await chrome.runtime.sendMessage(request)) as BackgroundResponse | undefined

      if (!response) {
        if (!silent) error = 'No response from the extension background.'
        return
      }

      if (response.type === 'AX_TREE_ERROR') {
        if (!silent) applyAxTreeError(response.error)
        return
      }

      applyAxTreeResult(response)
    } catch (err) {
      if (!silent) error = err instanceof Error ? err.message : String(err)
    } finally {
      if (!silent) loading = false
    }
  }

  onMount(() => {
    let port: chrome.runtime.Port | undefined
    let disposed = false

    // The port tells the background this window's panel is open and carries its live pushes.
    // It drops when the service worker is stopped; reconnecting wakes it and restores watching.
    function connect(): void {
      if (disposed || windowId == null) return
      try {
        port = chrome.runtime.connect({ name: sidePanelPortName(windowId) })
      } catch {
        error = 'Extension was reloaded. Close and reopen the side panel.'
        live = false
        return
      }
      port.onMessage.addListener((message: SidePanelPushMessage) => handlePush(message))
      port.onDisconnect.addListener(() => {
        port = undefined
        if (disposed) return
        connect()
        void captureTree({ silent: true })
      })
    }

    void (async () => {
      const win = await chrome.windows.getCurrent()
      if (win.id == null || disposed) return
      windowId = win.id
      const stored = await chrome.storage.local.get([USE_CDP_KEY, PANEL_VIEW_KEY])
      if (cdpSupported) useCdp = stored[USE_CDP_KEY] === true
      if (isPanelView(stored[PANEL_VIEW_KEY])) view = stored[PANEL_VIEW_KEY]
      viewReady = true
      connect()
      await captureTree()
    })()

    return () => {
      disposed = true
      if (copyFeedbackTimeout) clearTimeout(copyFeedbackTimeout)
      if (picking && windowId != null) {
        void chrome.runtime.sendMessage({
          type: 'SET_PICKING',
          windowId,
          picking: false,
        } satisfies SetPickingMessage)
      }
      port?.disconnect()
    }
  })
</script>

<main>
  <header class="panel-header">
    <div class="header-row">
      <h1 title="DOM events drive live updates; screen reader view uses the browser AX tree via CDP">
        Visual Screen Reader
      </h1>
      <div class="header-actions">
        {#if live}
          <span class="live-badge" title="Listening for DOM, navigation, and tab changes">Live</span>
        {/if}
        <button
          type="button"
          class="refresh-btn"
          class:active={picking}
          onclick={() => void setPicking(!picking)}
          disabled={!live && !roots}
          aria-pressed={picking}
          title="Click an element on the page to select it in the reader (Esc cancels)"
          aria-label={picking ? 'Cancel element picker' : 'Pick element on page'}
        >
          {picking ? 'Picking…' : 'Pick'}
        </button>
        <button
          type="button"
          class="refresh-btn"
          onclick={() => captureTree()}
          disabled={loading}
          aria-busy={loading}
          aria-label={loading ? 'Refreshing accessibility tree' : 'Refresh accessibility tree'}
        >
          {loading ? '…' : 'Refresh'}
        </button>
      </div>
    </div>

    {#if picking}
      <p class="status" aria-live="polite">Click an element on the page — Esc cancels.</p>
    {/if}

    {#if cdpSupported}
      <label class="cdp-toggle" title="CDP is more accurate but makes Chrome show a 'started debugging this browser' bar">
        <input type="checkbox" checked={useCdp} onchange={(e) => setUseCdp(e.currentTarget.checked)} />
        Use browser AX tree (CDP)
      </label>
    {/if}

    {#if error}
      <p class="error" role="alert">{error}</p>
    {:else if loading && !roots}
      <p class="status" aria-live="polite">Capturing accessibility tree…</p>
    {:else if !roots}
      <p class="status">Open a normal web page (`http`/`https`), then click Refresh.</p>
    {/if}

    {#if cdpError}
      <p class="warn" role="status" title={cdpError}>
        CDP failed — showing DOM fallback. {cdpError}
      </p>
    {/if}

    {#if roots}
      <div class="tab-meta">
        <span class="tab-title" title={tabTitle}>{tabTitle || 'Active tab'}</span>
        <span class="meta-sep" aria-hidden="true">·</span>
        <span class="stats">{nodeCount} nodes{#if sourceLabel} ({sourceLabel}){/if}</span>
      </div>
      {#if url}
        <p class="url" title={url}>{url}</p>
      {/if}

      <div class="view-controls">
        <div class="tabs">
          <button
            type="button"
            class:active={view === 'tree'}
            aria-pressed={view === 'tree'}
            onclick={() => setView('tree')}
          >
            Reader
          </button>
          <button
            type="button"
            class:active={view === 'raw'}
            aria-pressed={view === 'raw'}
            onclick={() => setView('raw')}
          >
            JSON
          </button>
        </div>
        {#if view === 'tree'}
          <button
            type="button"
            class="copy-btn"
            onclick={() => void copyScreenReaderHtml()}
            aria-live="polite"
          >
            {copyFeedback ?? 'Copy HTML'}
          </button>
        {:else}
          <button
            type="button"
            class="copy-btn"
            onclick={() => void copyRawJson()}
            aria-live="polite"
          >
            {copyFeedback ?? 'Copy JSON'}
          </button>
        {/if}
      </div>

      <details
        class="audit"
        ontoggle={(event) => {
          auditOpen = event.currentTarget.open
        }}
      >
        <summary class="audit-summary">
          {#if !auditOpen}
            Check for common issues
          {:else if audit && audit.issues.length > 0}
            {auditSummary}
          {:else}
            No common issues found
          {/if}
        </summary>
        {#if audit}
          <div class="audit-actions">
            <button type="button" class="copy-btn" onclick={() => void copyAuditReport()}>
              {copyFeedback === 'Copied!' ? 'Copied!' : 'Copy report'}
            </button>
          </div>
          {#if audit.issues.length > 0}
            <ul class="audit-list">
              {#each audit.issues as issue, index (`${issue.kind}:${issue.focusId}:${index}`)}
                <li>
                  <button type="button" class="audit-item" onclick={() => jumpToIssue(issue)}>
                    <span class="audit-kind">{issue.kind.replaceAll('-', ' ')}</span>
                    <span class="audit-label">{issue.label}</span>
                  </button>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="status">No unnamed controls, unlabeled images, or skipped headings.</p>
          {/if}
        {/if}
      </details>
    {/if}
  </header>

  {#if roots}
    <section class="results">
      <div class="view-panel" class:hidden={view !== 'tree'} aria-hidden={view !== 'tree'}>
        {#if focusedLabel}
          <p class="focus-indicator" aria-live="polite">
            <span class="focus-label">In focus:</span>
            {#if focusedNode?.role}
              <span class="focus-role">{focusedNode.role}</span>
            {/if}
            <span class="focus-name">{focusedLabel}</span>
          </p>
        {/if}
        {#if readerRoots}
          <AxTreeReaderView
            bind:this={readerView}
            roots={readerRoots}
            focusedNodeId={readerFocusedNodeId}
            onSelectNode={(nodeId) => {
              focusedNodeId = nodeId
              readerFocusedNodeId = nodeId
              void highlightPageNode(nodeId)
            }}
          />
        {/if}
      </div>
      <div class="view-panel" class:hidden={view !== 'raw'} aria-hidden={view !== 'raw'}>
        {#if view === 'raw'}
          <AxTreeJsonView roots={roots} />
        {/if}
      </div>
    </section>
  {/if}
</main>

<style>
  main {
    font-family: system-ui, sans-serif;
    max-width: 100%;
  }

  .panel-header {
    flex-shrink: 0;
    background: var(--bg);
    border-bottom: 1px solid color-mix(in srgb, var(--text) 18%, transparent);
    padding-bottom: 0.4rem;
    margin-bottom: 0.5rem;
  }

  .header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-height: 1.75rem;
  }

  h1 {
    font-size: 0.9375rem;
    font-weight: 600;
    margin: 0;
    color: var(--text-h);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-shrink: 0;
  }

  .live-badge {
    font-size: 0.625rem;
    font-weight: 600;
    color: #0a7a2f;
    background: #e6f6ec;
    border: 1px solid #9ed4b0;
    border-radius: 999px;
    padding: 0.1rem 0.4rem;
    line-height: 1.3;
  }

  .refresh-btn {
    padding: 0.15rem 0.5rem;
    font-size: 0.6875rem;
    cursor: pointer;
    border: 1px solid color-mix(in srgb, var(--text) 30%, transparent);
    background: color-mix(in srgb, var(--bg) 88%, var(--text-h));
    border-radius: 4px;
    color: var(--text-h);
  }

  .refresh-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--bg) 75%, var(--text-h));
  }

  .refresh-btn.active {
    background: color-mix(in srgb, #ca8a04 22%, var(--bg));
    border-color: color-mix(in srgb, #ca8a04 55%, transparent);
    color: color-mix(in srgb, #9a3412 85%, var(--text-h));
  }

  .refresh-btn:focus-visible,
  .copy-btn:focus-visible,
  .tabs button:focus-visible,
  .audit-item:focus-visible,
  .cdp-toggle:focus-within {
    outline: 2px solid color-mix(in srgb, var(--accent, #aa3bff) 80%, transparent);
    outline-offset: 2px;
  }

  button[type='button']:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .error {
    color: var(--danger, #b00020);
    font-size: 0.75rem;
    margin: 0.25rem 0 0;
  }

  .warn {
    color: var(--warn, #9a3412);
    font-size: 0.75rem;
    margin: 0.25rem 0 0;
    overflow: hidden;
    text-overflow: ellipsis;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    white-space: normal;
  }

  .status {
    color: var(--text);
    font-size: 0.75rem;
    margin: 0.25rem 0 0;
  }

  .cdp-toggle {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    font-size: 0.8rem;
  }


  .tab-meta {
    display: flex;
    align-items: baseline;
    gap: 0.3rem;
    margin-top: 0.35rem;
    font-size: 0.6875rem;
    line-height: 1.3;
    min-width: 0;
  }

  .tab-title {
    font-weight: 600;
    color: var(--text-h);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
    flex: 1 1 auto;
  }

  .meta-sep {
    color: var(--text);
    flex-shrink: 0;
  }

  .stats {
    color: var(--text);
    flex-shrink: 0;
    white-space: nowrap;
  }

  .url {
    font-size: 0.625rem;
    color: var(--text);
    margin: 0.15rem 0 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .view-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.35rem;
    margin-top: 0.35rem;
  }

  .audit {
    margin-top: 0.35rem;
    font-size: 0.6875rem;
  }

  .audit-summary {
    cursor: pointer;
    color: color-mix(in srgb, #b45309 85%, var(--text-h));
    font-weight: 600;
  }

  .audit-actions {
    margin: 0.25rem 0;
  }

  .audit-list {
    list-style: none;
    margin: 0.25rem 0 0;
    padding: 0;
    max-height: 6.5rem;
    overflow: auto;
  }

  .audit-item {
    display: flex;
    gap: 0.4rem;
    align-items: baseline;
    width: 100%;
    text-align: left;
    font: inherit;
    color: var(--text-h);
    background: transparent;
    border: 0;
    border-radius: 3px;
    padding: 0.15rem 0.25rem;
    cursor: pointer;
  }

  .audit-item:hover {
    background: color-mix(in srgb, var(--text-h) 8%, transparent);
  }

  .audit-kind {
    flex-shrink: 0;
    text-transform: capitalize;
    color: color-mix(in srgb, #b45309 85%, var(--text-h));
  }

  .audit-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text);
  }

  .results {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    margin-top: 0;
  }

  .view-panel {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .view-panel.hidden {
    display: none;
  }

  .view-panel :global(.ax-speech-output) {
    flex: 1;
    min-height: 0;
    max-height: none;
  }

  .focus-indicator {
    font-size: 0.75rem;
    margin: 0 0 0.4rem;
    padding: 0.3rem 0.45rem;
    border-radius: 3px;
    background: color-mix(in srgb, #3b82f6 12%, var(--bg));
    border: 1px solid color-mix(in srgb, #3b82f6 35%, transparent);
    color: var(--text-h);
  }

  .focus-label {
    font-weight: 600;
    margin-right: 0.3rem;
  }

  .focus-role {
    font-size: 0.6875rem;
    text-transform: capitalize;
    color: var(--text);
    margin-right: 0.3rem;
  }

  .focus-name {
    font-weight: 500;
  }

  .tabs {
    display: flex;
    gap: 0.25rem;
  }

  .copy-btn {
    padding: 0.15rem 0.45rem;
    font-size: 0.625rem;
    cursor: pointer;
    border: 1px solid color-mix(in srgb, var(--text) 30%, transparent);
    background: color-mix(in srgb, var(--bg) 88%, var(--text-h));
    border-radius: 3px;
    color: var(--text-h);
    flex-shrink: 0;
  }

  .copy-btn:hover {
    background: color-mix(in srgb, var(--bg) 75%, var(--text-h));
  }

  .tabs button {
    padding: 0.15rem 0.45rem;
    font-size: 0.6875rem;
    cursor: pointer;
    border: 1px solid color-mix(in srgb, var(--text) 25%, transparent);
    background: color-mix(in srgb, var(--bg) 92%, var(--text-h));
    border-radius: 3px;
    color: var(--text-h);
  }

  .tabs button.active {
    background: color-mix(in srgb, var(--text-h) 88%, var(--bg));
    color: var(--bg);
    border-color: transparent;
  }

</style>
