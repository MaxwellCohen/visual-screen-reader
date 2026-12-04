// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { isElementPickerActive, startElementPicker, stopElementPicker } from './element-picker'

describe('element picker', () => {
  afterEach(() => {
    stopElementPicker()
    document.body.innerHTML = ''
    document.getElementById('vsr-element-picker-style')?.remove()
  })

  it('starts and stops inspect mode with an overlay', () => {
    expect(isElementPickerActive()).toBe(false)
    startElementPicker(() => {})
    expect(isElementPickerActive()).toBe(true)
    expect(document.getElementById('vsr-element-picker-overlay')).toBeTruthy()
    stopElementPicker()
    expect(isElementPickerActive()).toBe(false)
    expect(document.getElementById('vsr-element-picker-overlay')).toBeNull()
  })

  it('resolves a clicked element to a body-relative path', () => {
    document.body.innerHTML = '<main><button id="go">Go</button></main>'
    const button = document.getElementById('go')!
    const onPicked = vi.fn()
    startElementPicker(onPicked)

    const overlay = document.getElementById('vsr-element-picker-overlay')!
    // Simulate elementFromPoint by temporarily stubbing it.
    const original = document.elementFromPoint.bind(document)
    document.elementFromPoint = () => button
    overlay.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }),
    )
    // The listener is on window in capture phase.
    window.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }),
    )
    document.elementFromPoint = original

    expect(onPicked).toHaveBeenCalledWith('body.0.0')
    expect(isElementPickerActive()).toBe(false)
  })

  it('cancels on Escape without picking', () => {
    const onPicked = vi.fn()
    const onCancel = vi.fn()
    startElementPicker(onPicked, onCancel)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(onPicked).not.toHaveBeenCalled()
    expect(onCancel).toHaveBeenCalledOnce()
    expect(isElementPickerActive()).toBe(false)
  })

  it('keeps picking when the click does not resolve to a path', () => {
    const onPicked = vi.fn()
    startElementPicker(onPicked)
    const original = document.elementFromPoint.bind(document)
    document.elementFromPoint = () => document.documentElement
    window.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 1, clientY: 1 }),
    )
    document.elementFromPoint = original
    expect(onPicked).not.toHaveBeenCalled()
    expect(isElementPickerActive()).toBe(true)
  })
})
