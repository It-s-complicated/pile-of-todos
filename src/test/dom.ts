/** Small DOM helpers for component tests, in place of a testing library. */

/** Retries `assertion` until it stops throwing or `timeout` ms pass. */
export async function waitFor<T>(assertion: () => T, timeout = 2000): Promise<T> {
  const deadline = Date.now() + timeout

  for (;;) {
    try {
      return assertion()
    } catch (error) {
      if (Date.now() > deadline) throw error
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
}

/** The element whose own text is exactly `text` (the innermost match). */
export function getByText(text: string, root: ParentNode = document): HTMLElement {
  const matches = [...root.querySelectorAll<HTMLElement>('body *')].filter(
    (element) =>
      element.textContent?.trim() === text &&
      ![...element.children].some((child) => child.textContent?.trim() === text),
  )

  if (matches.length !== 1) {
    throw new Error(`Expected one element with text "${text}", found ${matches.length}`)
  }

  return matches[0]!
}

export function queryAllByText(text: string, root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('body *')].filter(
    (element) =>
      element.textContent?.trim() === text &&
      ![...element.children].some((child) => child.textContent?.trim() === text),
  )
}

/** The element matching `selector`; throws when there is none. */
export function getBySelector<T extends Element = HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`Nothing matches ${selector}`)
  return element
}

/** A form control by its `<label>` text or its `aria-label`. */
export function getByLabel<T extends HTMLElement = HTMLElement>(label: string): T {
  const byAria = document.querySelector<T>(`[aria-label="${CSS.escape(label)}"]`)
  if (byAria) return byAria

  const labelElement = [...document.querySelectorAll('label')].find(
    (element) => element.textContent?.trim() === label,
  )
  const control = labelElement?.htmlFor ? document.getElementById(labelElement.htmlFor) : null

  if (!control) throw new Error(`No control labelled "${label}"`)
  return control as T
}

/** Lets queued work run: Solid applies signal writes on the next microtask. */
export const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Types into a text field the way a person does: new value, then an input event. */
export async function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
}

export async function select(field: HTMLSelectElement, value: string) {
  field.value = value
  field.dispatchEvent(new Event('change', { bubbles: true }))
  await tick()
}

export function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
  )
}
