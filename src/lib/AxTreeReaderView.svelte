<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte'
  import type { AxTreeNode } from '../shared/ax-tree'
  import { READER_FILTER_KEY } from '../shared/messages'
  import AxTreeReaderLine from './AxTreeReaderLine.svelte'
  import {
    buildReaderOutline,
    countReaderLinesByFilter,
    filterReaderTree,
    findMatchingReaderLineIndexes,
    findNextSearchMatchIndex,
    findReaderJumpIndex,
    findVisibleLineRange,
    flattenAxTreeForReader,
    isReaderFilter,
    READER_FILTERS,
    READER_JUMP_KEYS,
    readerLinesToHtml,
    resolveFocusedReaderLineIndex,
    VIRTUALIZE_LINE_THRESHOLD,
    type ReaderFilter,
    type ReaderOutlineEntry,
  } from './flatten-ax-tree-reader'
  import { createReaderSpeechController } from './reader-speech'

  let {
    roots,
    focusedNodeId = null,
    onSelectNode = undefined,
  }: {
    roots: AxTreeNode[]
    focusedNodeId?: string | null
    /** Fired when the user clicks a reader line (body-relative DOM path). */
    onSelectNode?: (nodeId: string) => void
  } = $props()

  let container: HTMLDivElement | undefined = $state()
  let scrollTop = $state(0)
  let viewportHeight = $state(0)

  let filter = $state<ReaderFilter>('all')
  let filterReady = $state(false)
  let searchQuery = $state('')
  let searchInput: HTMLInputElement | undefined = $state()
  let speaking = $state(false)
  let speechJob = 0
  const speechAvailable =
    typeof globalThis !== 'undefined' && typeof globalThis.speechSynthesis !== 'undefined'
  const speech = speechAvailable ? createReaderSpeechController() : null

  onMount(() => {
    void (async () => {
      try {
        const stored = (await chrome.storage.local.get(READER_FILTER_KEY))[READER_FILTER_KEY]
        if (isReaderFilter(stored)) filter = stored
      } catch {
        // storage may be unavailable in tests / restricted contexts
      } finally {
        filterReady = true
      }
    })()
  })

  onDestroy(() => {
    speech?.stop()
  })

  const fullTree = $derived(flattenAxTreeForReader(roots))
  const filterCounts = $derived(countReaderLinesByFilter(fullTree))
  const outline = $derived(buildReaderOutline(fullTree.lines))
  const flattened = $derived(filterReaderTree(fullTree, filter))
  const activeFilterLabel = $derived(
    READER_FILTERS.find((option) => option.value === filter)?.label.toLowerCase() ?? '',
  )
  const focusedLineIndex = $derived(resolveFocusedReaderLineIndex(flattened, focusedNodeId))
  const matchIndexes = $derived(findMatchingReaderLineIndexes(flattened.lines, searchQuery))
  const matchIndexSet = $derived(new Set(matchIndexes))
  const activeMatchOrdinal = $derived.by(() => {
    if (focusedLineIndex == null || matchIndexes.length === 0) return 0
    const at = matchIndexes.indexOf(focusedLineIndex)
    return at >= 0 ? at + 1 : 0
  })
  const useVirtual = $derived(flattened.lines.length > VIRTUALIZE_LINE_THRESHOLD)

  const visibleRange = $derived.by(() => {
    if (!useVirtual) return { start: 0, end: flattened.lines.length }
    return findVisibleLineRange(flattened.lineOffsets, scrollTop, viewportHeight)
  })

  const visibleLines = $derived(
    flattened.lines.slice(visibleRange.start, visibleRange.end),
  )

  export function getHtml(): string {
    return readerLinesToHtml(flattened.lines)
  }

  function stopSpeaking(): void {
    speechJob += 1
    speech?.stop()
    speaking = false
  }

  async function speakFocused(): Promise<void> {
    if (!speech || flattened.lines.length === 0) return
    const index = focusedLineIndex ?? 0
    const line = flattened.lines[index]
    if (!line) return
    const job = ++speechJob
    speaking = true
    try {
      selectLineIndex(index)
      await speech.speakLine(line)
    } finally {
      if (job === speechJob) speaking = false
    }
  }

  async function speakFromFocused(): Promise<void> {
    if (!speech || flattened.lines.length === 0) return
    const start = focusedLineIndex ?? 0
    const job = ++speechJob
    speaking = true
    try {
      await speech.speakFrom(flattened.lines, start, (index) => {
        if (job === speechJob) selectLineIndex(index)
      })
    } finally {
      if (job === speechJob) speaking = false
    }
  }

  function resetScroll(): void {
    if (container) container.scrollTop = 0
    scrollTop = 0
  }

  function onFilterChange(event: Event): void {
    const value = (event.currentTarget as HTMLSelectElement).value
    if (!isReaderFilter(value)) return
    filter = value
    resetScroll()
    if (filterReady) {
      void chrome.storage.local.set({ [READER_FILTER_KEY]: value })
    }
  }

  function onScroll(): void {
    if (!container) return
    scrollTop = container.scrollTop
  }

  function nodeIdFromEventTarget(target: EventTarget | null): string | null {
    if (!(target instanceof Element)) return null
    return target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId ?? null
  }

  function onLineClick(event: MouseEvent): void {
    if (!onSelectNode) return
    const nodeId = nodeIdFromEventTarget(event.target)
    if (nodeId) onSelectNode(nodeId)
  }

  function selectLineIndex(lineIndex: number): void {
    const focusId = flattened.lines[lineIndex]?.focusId
    if (!focusId || !onSelectNode) return
    onSelectNode(focusId)
  }

  function jumpToOutlineEntry(entry: ReaderOutlineEntry): void {
    if (!onSelectNode) return
    const visible =
      flattened.exactLineIndex.has(entry.focusId) || flattened.focusLineIndex.has(entry.focusId)
    if (!visible) {
      filter = 'all'
      if (filterReady) {
        void chrome.storage.local.set({ [READER_FILTER_KEY]: 'all' })
      }
    }
    onSelectNode(entry.focusId)
    void tick().then(() => container?.focus())
  }

  function clearSearch(): void {
    searchQuery = ''
  }

  function jumpSearch(direction: 1 | -1): void {
    const next = findNextSearchMatchIndex(matchIndexes, focusedLineIndex, direction)
    if (next == null) return
    selectLineIndex(next)
    container?.focus()
  }

  function onSearchKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      clearSearch()
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      jumpSearch(event.shiftKey ? -1 : 1)
      return
    }
    if ((event.key === 'f' || event.key === 'F') && (event.ctrlKey || event.metaKey)) {
      // Keep focus in the search field when the panel handles find.
      event.preventDefault()
    }
  }

  function onLineKeydown(event: KeyboardEvent): void {
    if (event.target instanceof HTMLSelectElement) return
    if (event.target instanceof HTMLInputElement) return

    if ((event.key === 'f' || event.key === 'F') && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      searchInput?.focus()
      searchInput?.select()
      return
    }

    if (!onSelectNode) return

    if (event.key === 'Escape' && searchQuery) {
      event.preventDefault()
      clearSearch()
      searchInput?.focus()
      return
    }

    if (event.key === 'Enter' || event.key === ' ') {
      if (event.key === 'Enter' && matchIndexes.length > 0 && (event.shiftKey || searchQuery.trim())) {
        event.preventDefault()
        jumpSearch(event.shiftKey ? -1 : 1)
        return
      }
      const nodeId = nodeIdFromEventTarget(event.target)
      if (!nodeId) return
      event.preventDefault()
      onSelectNode(nodeId)
      return
    }

    const from = focusedLineIndex ?? (event.shiftKey ? flattened.lines.length : -1)

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (flattened.lines.length === 0) return
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      const next =
        focusedLineIndex == null
          ? direction === 1
            ? 0
            : flattened.lines.length - 1
          : (focusedLineIndex + direction + flattened.lines.length) % flattened.lines.length
      selectLineIndex(next)
      return
    }

    if (event.key.length !== 1 || event.altKey || event.ctrlKey || event.metaKey) return
    const kinds = READER_JUMP_KEYS[event.key.toLowerCase()]
    if (!kinds) return
    const next = findReaderJumpIndex(flattened.lines, from, kinds, event.shiftKey ? -1 : 1)
    if (next == null) return
    event.preventDefault()
    selectLineIndex(next)
  }

  function observeViewport(node: HTMLDivElement): { destroy: () => void } {
    const update = () => {
      viewportHeight = node.clientHeight
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return {
      destroy() {
        observer.disconnect()
      },
    }
  }

  function scrollLineIntoView(lineIndex: number): void {
    const focusId = flattened.lines[lineIndex]?.focusId
    if (!container || !focusId) return
    const el = container.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(focusId)}"]`)
    el?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }

  $effect(() => {
    const lineIndex = focusedLineIndex
    if (lineIndex == null || !container) return

    if (!useVirtual) {
      scrollLineIntoView(lineIndex)
      return
    }

    // Offsets are estimates: jump near the line so it renders, then correct against the real row.
    const top = flattened.lineOffsets[lineIndex]!
    const bottom = flattened.lineOffsets[lineIndex + 1]!
    const viewTop = container.scrollTop
    const viewBottom = viewTop + viewportHeight

    if (top < viewTop) {
      container.scrollTop = top
    } else if (bottom > viewBottom) {
      container.scrollTop = bottom - viewportHeight
    }
    scrollTop = container.scrollTop
    void tick().then(() => scrollLineIntoView(lineIndex))
  })
</script>

<div class="ax-reader">
  <div class="reader-toolbar">
    <label class="reader-filter">
      Show
      <select value={filter} onchange={onFilterChange}>
        {#each READER_FILTERS as option (option.value)}
          <option value={option.value}>{option.label} ({filterCounts[option.value]})</option>
        {/each}
      </select>
    </label>
    <p class="reader-keys" title="Focus the list, then use these keys (Shift reverses). ⌘/Ctrl+F searches.">
      H headings · K links · B buttons · F forms · D landmarks
    </p>
  </div>

  {#if speechAvailable}
    <div class="reader-speech" role="group" aria-label="Speech">
      <button
        type="button"
        class="reader-search-btn"
        onclick={() => void speakFocused()}
        disabled={flattened.lines.length === 0 || speaking}
        title="Speak the focused reader line"
      >
        Speak
      </button>
      <button
        type="button"
        class="reader-search-btn"
        onclick={() => void speakFromFocused()}
        disabled={flattened.lines.length === 0 || speaking}
        title="Speak from the focused line to the end"
      >
        Speak from here
      </button>
      <button
        type="button"
        class="reader-search-btn"
        onclick={stopSpeaking}
        disabled={!speaking}
        title="Stop speaking"
      >
        Stop
      </button>
      {#if speaking}
        <span class="reader-search-count" aria-live="polite">Speaking…</span>
      {/if}
    </div>
  {/if}

  <div class="reader-search">
    <label class="reader-search-label" for="reader-search-input">Find</label>
    <input
      id="reader-search-input"
      bind:this={searchInput}
      class="reader-search-input"
      type="search"
      placeholder="Name, role, or note"
      autocomplete="off"
      spellcheck="false"
      value={searchQuery}
      oninput={(event) => {
        searchQuery = event.currentTarget.value
      }}
      onkeydown={onSearchKeydown}
    />
    {#if searchQuery.trim()}
      <span class="reader-search-count" aria-live="polite">
        {#if matchIndexes.length === 0}
          No matches
        {:else if activeMatchOrdinal > 0}
          {activeMatchOrdinal} / {matchIndexes.length}
        {:else}
          {matchIndexes.length} matches
        {/if}
      </span>
      <button
        type="button"
        class="reader-search-btn"
        onclick={() => jumpSearch(-1)}
        disabled={matchIndexes.length === 0}
        aria-label="Previous match"
      >
        ↑
      </button>
      <button
        type="button"
        class="reader-search-btn"
        onclick={() => jumpSearch(1)}
        disabled={matchIndexes.length === 0}
        aria-label="Next match"
      >
        ↓
      </button>
      <button type="button" class="reader-search-btn" onclick={clearSearch} aria-label="Clear search">
        ×
      </button>
    {/if}
  </div>

  {#if outline.length > 0}
    <details class="reader-outline">
      <summary>
        Outline ({outline.length})
      </summary>
      <nav class="reader-outline-nav" aria-label="Document outline">
        <ul class="reader-outline-list">
          {#each outline as entry (entry.focusId)}
            <li
              class="reader-outline-item"
              class:heading={entry.kind === 'heading'}
              class:landmark={entry.kind === 'landmark'}
              style:--outline-level={entry.headingLevel ?? 1}
            >
              <button
                type="button"
                class="reader-outline-btn"
                class:current={focusedNodeId === entry.focusId}
                onclick={() => jumpToOutlineEntry(entry)}
                title={entry.kind === 'heading' ? `Heading level ${entry.headingLevel}` : entry.landmarkRole}
              >
                <span class="reader-outline-kind">
                  {#if entry.kind === 'heading'}
                    H{entry.headingLevel}
                  {:else}
                    {entry.landmarkRole}
                  {/if}
                </span>
                <span class="reader-outline-label">{entry.label}</span>
              </button>
            </li>
          {/each}
        </ul>
      </nav>
    </details>
  {/if}

  <!-- Interactive region: click/keyboard select lines and jump keys (not a native listbox). -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="ax-speech-output"
    class:selectable={onSelectNode != null}
    class:searching={searchQuery.trim().length > 0}
    role="region"
    tabindex="-1"
    aria-label="Screen reader view. Use Find or H K B F D to jump."
    bind:this={container}
    onscroll={onScroll}
    onclick={onLineClick}
    onkeydown={onLineKeydown}
    use:observeViewport
  >
    {#if flattened.lines.length === 0}
      <p class="reader-empty">No {activeFilterLabel} on this page.</p>
    {:else if searchQuery.trim() && matchIndexes.length === 0}
      <p class="reader-empty">No lines match “{searchQuery.trim()}”.</p>
    {/if}
    <div class:virtual-track={useVirtual} style:height={useVirtual ? `${flattened.totalHeight}px` : undefined}>
      <div
        class:virtual-window={useVirtual}
        style:transform={useVirtual ? `translateY(${flattened.lineOffsets[visibleRange.start]}px)` : undefined}
      >
        {#each visibleLines as line, index (`${visibleRange.start + index}`)}
          {@const lineIndex = visibleRange.start + index}
          <AxTreeReaderLine
            {line}
            focused={focusedLineIndex != null && focusedLineIndex === lineIndex}
            searchMatch={matchIndexSet.has(lineIndex)}
            searchCurrent={focusedLineIndex === lineIndex && matchIndexSet.has(lineIndex)}
          />
        {/each}
      </div>
    </div>
  </div>
</div>

<style>
  .ax-reader {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .reader-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.35rem 0.75rem;
  }

  .reader-filter {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.6875rem;
    color: var(--text);
  }

  .reader-keys {
    margin: 0;
    font-size: 0.625rem;
    color: var(--text);
    opacity: 0.85;
  }

  .reader-speech {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
  }

  .reader-outline {
    flex-shrink: 0;
    max-height: 9rem;
    overflow: auto;
    font-size: 0.6875rem;
    color: var(--text);
    border: 1px solid color-mix(in srgb, var(--text) 18%, transparent);
    border-radius: 3px;
    background: color-mix(in srgb, var(--bg) 94%, var(--text-h));
  }

  .reader-outline summary {
    cursor: pointer;
    padding: 0.2rem 0.4rem;
    font-weight: 600;
    color: var(--text-h);
  }

  .reader-outline summary:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--accent) 75%, transparent);
    outline-offset: 1px;
  }

  .reader-outline-nav {
    padding: 0 0.25rem 0.35rem;
  }

  .reader-outline-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
  }

  .reader-outline-item.heading {
    padding-left: calc((var(--outline-level, 1) - 1) * 0.65rem);
  }

  .reader-outline-btn {
    display: flex;
    align-items: baseline;
    gap: 0.35rem;
    width: 100%;
    margin: 0;
    padding: 0.15rem 0.3rem;
    border: 0;
    border-radius: 2px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .reader-outline-btn:hover {
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .reader-outline-btn.current {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    color: var(--text-h);
  }

  .reader-outline-btn:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--accent) 75%, transparent);
    outline-offset: 1px;
  }

  .reader-outline-kind {
    flex-shrink: 0;
    min-width: 2.4rem;
    font-size: 0.625rem;
    text-transform: uppercase;
    letter-spacing: 0.02em;
    opacity: 0.8;
  }

  .reader-outline-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .reader-search {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;
  }

  .reader-search-label {
    flex-shrink: 0;
    font-size: 0.6875rem;
    color: var(--text);
  }

  .reader-search-input {
    flex: 1 1 8rem;
    min-width: 0;
    font: inherit;
    font-size: 0.75rem;
    color: var(--text-h);
    background: color-mix(in srgb, var(--bg) 92%, var(--text-h));
    border: 1px solid color-mix(in srgb, var(--text) 25%, transparent);
    border-radius: 3px;
    padding: 0.15rem 0.35rem;
  }

  .reader-search-input:focus {
    outline: 2px solid color-mix(in srgb, var(--accent) 65%, transparent);
    outline-offset: 1px;
  }

  .reader-search-count {
    flex-shrink: 0;
    font-size: 0.625rem;
    color: var(--text);
    min-width: 4.5rem;
    text-align: right;
  }

  .reader-search-btn {
    flex-shrink: 0;
    font: inherit;
    font-size: 0.75rem;
    line-height: 1;
    min-width: 1.4rem;
    padding: 0.15rem 0.3rem;
    cursor: pointer;
    color: var(--text-h);
    background: color-mix(in srgb, var(--bg) 88%, var(--text-h));
    border: 1px solid color-mix(in srgb, var(--text) 25%, transparent);
    border-radius: 3px;
  }

  .reader-search-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .reader-search-btn:focus-visible,
  .reader-search-input:focus-visible,
  .reader-filter select:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--accent) 75%, transparent);
    outline-offset: 1px;
  }

  @media (max-width: 360px) {
    .reader-keys {
      display: none;
    }

    .reader-search-count {
      min-width: 0;
    }
  }

  .reader-filter select {
    font: inherit;
    color: var(--text-h);
    background: color-mix(in srgb, var(--bg) 92%, var(--text-h));
    border: 1px solid color-mix(in srgb, var(--text) 25%, transparent);
    border-radius: 3px;
    padding: 0.1rem 0.25rem;
  }

  .reader-empty {
    margin: 0;
    padding: 0.4rem;
    font-style: italic;
    color: var(--text);
  }

  .ax-speech-output {
    font-family: system-ui, sans-serif;
    font-size: 0.8125rem;
    line-height: 1.5;
    color: var(--text-h);
    background: color-mix(in srgb, var(--bg) 94%, var(--text-h));
    border: 1px solid color-mix(in srgb, var(--text) 22%, transparent);
    border-radius: 8px;
    padding: 0.4rem;
    overflow: auto;
    flex: 1;
    min-height: 0;
    max-height: none;
    scrollbar-width: thin;
    scrollbar-color: color-mix(in srgb, var(--text) 40%, transparent) transparent;
  }

  .ax-speech-output.selectable :global(.sr-line) {
    cursor: pointer;
  }

  .ax-speech-output.searching :global(.sr-line:not(.sr-search-match)) {
    opacity: 0.38;
  }

  .virtual-track {
    position: relative;
    width: 100%;
  }

  .virtual-window {
    will-change: transform;
  }

  /* Shared row treatment ---------------------------------------------------- */
  .ax-speech-output :global(.sr-line) {
    position: relative;
    margin: 0;
    padding-top: 0.18rem;
    padding-bottom: 0.18rem;
    padding-right: 0.4rem;
    border-radius: 6px;
    transition: background-color 0.1s ease;
  }

  .ax-speech-output :global(.sr-line.sr-div:hover),
  .ax-speech-output :global(.sr-line.sr-text:hover),
  .ax-speech-output :global(.sr-line.sr-heading:hover),
  .ax-speech-output :global(.sr-line.sr-image:hover),
  .ax-speech-output :global(.sr-line.sr-link:hover),
  .ax-speech-output :global(.sr-line.sr-button:hover),
  .ax-speech-output :global(.sr-line.sr-control:hover),
  .ax-speech-output :global(.sr-line.sr-listitem:hover),
  .ax-speech-output :global(.sr-line.sr-landmark:hover),
  .ax-speech-output :global(.sr-line.sr-table:hover),
  .ax-speech-output :global(.sr-line.sr-row:hover),
  .ax-speech-output :global(.sr-line.sr-cell:hover) {
    background: color-mix(in srgb, var(--text-h) 7%, transparent);
  }

  /* Role chips -------------------------------------------------------------- */
  .ax-speech-output :global(.sr-tag) {
    display: inline-block;
    font-size: 0.625rem;
    font-weight: 700;
    line-height: 1.45;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    padding: 0 0.32rem;
    border-radius: 4px;
    vertical-align: middle;
    margin-right: 0.4rem;
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    color: var(--accent);
  }

  .ax-speech-output :global(.sr-tag-control) {
    text-transform: capitalize;
  }

  /* State / metadata pills -------------------------------------------------- */
  .ax-speech-output :global(.sr-pills) {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem;
    margin-left: 0.4rem;
    vertical-align: middle;
  }

  .ax-speech-output :global(.sr-pill) {
    display: inline-block;
    font-size: 0.625rem;
    line-height: 1.5;
    padding: 0 0.4rem;
    border-radius: 999px;
    white-space: nowrap;
  }

  .ax-speech-output :global(.sr-pill-state) {
    background: color-mix(in srgb, var(--text) 16%, transparent);
    color: var(--text);
  }

  .ax-speech-output :global(.sr-pill-warn) {
    font-weight: 600;
    background: color-mix(in srgb, #d97706 18%, transparent);
    color: color-mix(in srgb, #b45309 85%, var(--text-h));
  }

  .ax-speech-output :global(.sr-pill-desc) {
    font-style: italic;
    background: color-mix(in srgb, var(--text) 12%, transparent);
    color: var(--text);
  }

  .ax-speech-output :global(.sr-pill-url) {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    max-width: 16rem;
    overflow: hidden;
    text-overflow: ellipsis;
    vertical-align: bottom;
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--accent);
  }

  /* Headings ---------------------------------------------------------------- */
  .ax-speech-output :global(.sr-heading) {
    margin: 0.5rem 0 0.1rem;
    font-weight: 700;
    color: var(--text-h);
  }

  .ax-speech-output :global(.sr-heading:first-child) {
    margin-top: 0;
  }

  .ax-speech-output :global(h1.sr-heading) {
    font-size: 1.15rem;
  }
  .ax-speech-output :global(h2.sr-heading) {
    font-size: 1.05rem;
  }
  .ax-speech-output :global(h3.sr-heading) {
    font-size: 0.95rem;
  }
  .ax-speech-output :global(h4.sr-heading),
  .ax-speech-output :global(h5.sr-heading),
  .ax-speech-output :global(h6.sr-heading) {
    font-size: 0.875rem;
  }

  /* Images ------------------------------------------------------------------ */
  .ax-speech-output :global(.sr-image) {
    color: var(--text-h);
  }

  .ax-speech-output :global(.sr-image-empty) {
    color: var(--text);
    font-style: italic;
  }

  /* Links ------------------------------------------------------------------- */
  .ax-speech-output :global(.sr-link) {
    color: var(--text-h);
  }

  .ax-speech-output :global(.sr-link-icon) {
    color: var(--accent);
    margin-right: 0.2rem;
    font-size: 0.75rem;
  }

  .ax-speech-output :global(.sr-link-label) {
    color: var(--accent);
    text-decoration: underline;
    text-decoration-thickness: 0.07em;
    text-underline-offset: 0.14em;
  }

  .ax-speech-output :global(.sr-line.sr-link:hover .sr-link-label) {
    text-decoration-thickness: 0.12em;
  }

  /* Buttons ----------------------------------------------------------------- */
  .ax-speech-output :global(.sr-button) {
    display: block;
  }

  .ax-speech-output :global(.sr-button button) {
    font: inherit;
    font-size: 0.8125rem;
    color: var(--text-h);
    background: color-mix(in srgb, var(--bg) 55%, var(--text-h));
    border: 1px solid color-mix(in srgb, var(--text) 35%, transparent);
    border-radius: 5px;
    padding: 0.1rem 0.55rem;
    cursor: default;
  }

  /* Controls / generic text ------------------------------------------------- */
  .ax-speech-output :global(.sr-control),
  .ax-speech-output :global(.sr-text) {
    color: var(--text-h);
  }

  .ax-speech-output :global(.sr-div) {
    display: block;
  }

  .ax-speech-output :global(.sr-span) {
    display: inline;
  }

  .ax-speech-output :global(.sr-text) {
    margin: 0;
  }

  /* List items -------------------------------------------------------------- */
  .ax-speech-output :global(.sr-listitem) {
    color: var(--text-h);
  }

  /* Landmarks --------------------------------------------------------------- */
  .ax-speech-output :global(.sr-landmark) {
    margin-top: 0.6rem;
    margin-bottom: 0.2rem;
    padding-left: 0.55rem;
    border-left: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
  }

  .ax-speech-output :global(.sr-landmark-label) {
    display: inline-block;
    font-size: 0.625rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--accent);
    margin-bottom: 0.1rem;
  }

  .ax-speech-output :global(.sr-landmark-name) {
    margin: 0.05rem 0;
    font-weight: 600;
    color: var(--text-h);
  }

  .ax-speech-output :global(p) {
    margin: 0;
  }

  /* Focus ------------------------------------------------------------------- */
  .ax-speech-output :global(.sr-focused) {
    outline: 2px solid #3b82f6;
    outline-offset: 1px;
    border-radius: 5px;
    background: color-mix(in srgb, #3b82f6 14%, transparent);
  }

  .ax-speech-output :global(.sr-search-match) {
    box-shadow: inset 3px 0 0 color-mix(in srgb, #ca8a04 80%, transparent);
    background: color-mix(in srgb, #ca8a04 12%, transparent);
  }

  .ax-speech-output :global(.sr-search-current) {
    box-shadow: inset 3px 0 0 #ca8a04;
    background: color-mix(in srgb, #ca8a04 22%, transparent);
  }
</style>
