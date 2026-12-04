// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { buildDomAxTree, getAxTreeNodeIdForElement, getFocusedAxTreeNodeId } from './build-dom-ax-tree'

function findByRole(nodes: ReturnType<typeof buildDomAxTree>, role: string) {
  const found: ReturnType<typeof buildDomAxTree>[number][] = []

  function walk(node: (typeof found)[number]): void {
    if (node.role === role) found.push(node)
    for (const child of node.children) walk(child)
  }

  for (const root of nodes) walk(root)
  return found
}

describe('build-dom-ax-tree heuristics', () => {
  it('maps implicit roles for common interactive elements', () => {
    document.body.innerHTML = `
      <a href="/home">Home</a>
      <button>Save</button>
      <img alt="Logo" src="logo.png" />
      <h2>Title</h2>
      <nav><span>Nav</span></nav>
      <input type="checkbox" />
      <input type="text" />
    `

    const tree = buildDomAxTree()
    expect(findByRole(tree, 'link')[0]?.name).toBe('Home')
    expect(findByRole(tree, 'button')[0]?.name).toBe('Save')
    expect(findByRole(tree, 'image')[0]?.name).toBe('Logo')
    expect(findByRole(tree, 'heading')[0]?.level).toBe(2)
    expect(findByRole(tree, 'navigation')).toHaveLength(1)
    expect(findByRole(tree, 'checkbox')).toHaveLength(1)
    expect(findByRole(tree, 'textbox')).toHaveLength(1)
  })

  it('prefers explicit role and aria-label over implicit naming', () => {
    document.body.innerHTML = `
      <div role="button" aria-label="Close dialog">×</div>
      <span id="lbl">Email</span>
      <input aria-labelledby="lbl" type="email" />
    `

    const tree = buildDomAxTree()
    const button = findByRole(tree, 'button')[0]
    expect(button?.name).toBe('Close dialog')

    const textbox = findByRole(tree, 'textbox')[0]
    expect(textbox?.name).toBe('Email')
  })

  it('captures disabled/checked/expanded states', () => {
    document.body.innerHTML = `
      <button disabled>No</button>
      <input type="checkbox" checked />
      <details open><summary>More</summary><p>Extra</p></details>
      <div role="button" aria-expanded="true">Menu</div>
    `

    const tree = buildDomAxTree()
    expect(findByRole(tree, 'button')[0]?.states?.disabled).toBe(true)
    expect(findByRole(tree, 'checkbox')[0]?.states?.checked).toBe(true)
    expect(findByRole(tree, 'button').some((node) => node.states?.expanded === true)).toBe(true)
  })

  it('resolves focus to the nearest included ancestor path', () => {
    document.body.innerHTML = `
      <main><button id="go">Go</button><div hidden><button id="hidden">Nope</button></div></main>
    `

    const go = document.getElementById('go')!
    go.focus()
    expect(getFocusedAxTreeNodeId()).toBe('body.0.0')
    expect(getAxTreeNodeIdForElement(go)).toBe('body.0.0')
  })

  it('maps sectioning, dialog and typed-input roles', () => {
    document.body.innerHTML = `
      <header>Site</header>
      <article><header>Post header</header><footer>Post footer</footer></article>
      <aside>Related</aside>
      <section aria-label="Pricing">Plans</section>
      <section>Untitled</section>
      <dialog open>Hi</dialog>
      <details><summary>More</summary></details>
      <input type="search" />
      <input type="range" />
      <input type="number" />
      <select multiple><option>A</option></select>
    `

    const tree = buildDomAxTree()
    expect(findByRole(tree, 'banner')).toHaveLength(1)
    expect(findByRole(tree, 'contentinfo')).toHaveLength(0)
    expect(findByRole(tree, 'complementary')).toHaveLength(1)
    expect(findByRole(tree, 'region')).toHaveLength(1)
    expect(findByRole(tree, 'dialog')).toHaveLength(1)
    expect(findByRole(tree, 'button')[0]?.name).toBe('More')
    expect(findByRole(tree, 'searchbox')).toHaveLength(1)
    expect(findByRole(tree, 'slider')).toHaveLength(1)
    expect(findByRole(tree, 'spinbutton')).toHaveLength(1)
    expect(findByRole(tree, 'listbox')).toHaveLength(1)
    expect(findByRole(tree, 'option')[0]?.name).toBe('A')
  })

  it('names controls from content and labels, never from a typed-in value', () => {
    document.body.innerHTML = `
      <div role="tab">  Discover
        now </div>
      <h2><a href="/x">Read more</a></h2>
      <input type="text" value="typed by user" />
      <input type="submit" value="Send" />
      <label for="size">Size</label>
      <select id="size"><option>S</option><option selected>M</option></select>
    `

    const tree = buildDomAxTree()
    expect(findByRole(tree, 'tab')[0]?.name).toBe('Discover now')
    expect(findByRole(tree, 'heading')[0]?.name).toBe('Read more')
    const textbox = findByRole(tree, 'textbox')[0]
    expect(textbox?.name).toBeUndefined()
    expect(textbox?.content).toBe('typed by user')
    expect(findByRole(tree, 'button')[0]?.name).toBe('Send')
    const select = findByRole(tree, 'combobox')[0]
    expect(select?.name).toBe('Size')
    expect(select?.content).toBe('M')
  })

  it('reports unchecked and ARIA states', () => {
    document.body.innerHTML = `
      <input type="checkbox" />
      <div role="switch" aria-checked="true">Wi-Fi</div>
      <div role="button" aria-disabled="true">Pay</div>
      <input type="checkbox" aria-checked="true" />
    `

    const tree = buildDomAxTree()
    const [plain, nativeWins] = findByRole(tree, 'checkbox')
    expect(plain?.states?.checked).toBe(false)
    expect(nativeWins?.states?.checked).toBe(false)
    expect(findByRole(tree, 'switch')[0]?.states?.checked).toBe(true)
    expect(findByRole(tree, 'button')[0]?.states?.disabled).toBe(true)
  })

  it('omits hidden inputs without shifting sibling paths', () => {
    document.body.innerHTML = '<form><input type="hidden" name="csrf" value="secret" /><button>Go</button></form>'
    const tree = buildDomAxTree()
    expect(findByRole(tree, 'textbox')).toHaveLength(0)
    expect(findByRole(tree, 'button')[0]?.nodeId).toBe('body.0.1')
  })

  it('excludes hidden-attribute subtrees from indexing', () => {
    document.body.innerHTML = '<div hidden><button>Nope</button></div><p>Here</p>'
    const tree = buildDomAxTree()
    expect(findByRole(tree, 'button')).toHaveLength(0)
    expect(findByRole(tree, 'paragraph')[0]?.nodeId).toBe('body.1')
  })

  it('maps table header scopes to columnheader and rowheader', () => {
    document.body.innerHTML = `
      <table>
        <caption>Scores</caption>
        <thead><tr><th>Name</th><th>Pts</th></tr></thead>
        <tbody><tr><th scope="row">Ada</th><td>10</td></tr></tbody>
      </table>
    `
    const tree = buildDomAxTree()
    expect(findByRole(tree, 'table')).toHaveLength(1)
    expect(findByRole(tree, 'caption')[0]?.name).toBe('Scores')
    expect(findByRole(tree, 'columnheader').map((node) => node.name)).toEqual(['Name', 'Pts'])
    expect(findByRole(tree, 'rowheader')[0]?.name).toBe('Ada')
    expect(findByRole(tree, 'cell')[0]?.name).toBeUndefined()
    expect(findByRole(tree, 'cell')[0]?.content).toBe('10')
  })

  it('indexes open shadow roots under $s without shifting light-DOM paths', () => {
    document.body.innerHTML = '<div id="host"><span>light</span></div><p>after</p>'
    const host = document.getElementById('host')!
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<button id="shadow-btn">Shadow</button>'

    const tree = buildDomAxTree()
    expect(findByRole(tree, 'button')[0]?.nodeId).toBe('body.0.$s.0')
    expect(findByRole(tree, 'paragraph')[0]?.nodeId).toBe('body.1')
    expect(getAxTreeNodeIdForElement(shadow.getElementById('shadow-btn')!)).toBe('body.0.$s.0')
  })
})
