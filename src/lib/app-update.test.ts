import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { createMemoryStorage } from '@/test/memory-storage'

class FakeWorker extends EventTarget {
  state: ServiceWorkerState = 'installing'
  readonly messages: unknown[] = []

  postMessage(message: unknown) {
    this.messages.push(message)
  }

  moveTo(state: ServiceWorkerState) {
    this.state = state
    this.dispatchEvent(new Event('statechange'))
  }
}

/** A browser whose service worker the test drives; reloads are counted. */
function createBrowser() {
  const registration = {
    installing: null as FakeWorker | null,
    waiting: null as FakeWorker | null,
    /** What the next update check finds on the server. */
    next: null as FakeWorker | null,
    update: vi.fn<() => Promise<void>>(async () => {
      registration.installing = registration.next
      registration.next = null
    }),
  }
  const container = Object.assign(new EventTarget(), {
    controller: {} as ServiceWorker | null,
    register: vi.fn<() => Promise<typeof registration>>(async () => registration),
  })
  const reloads = { count: 0 }

  // Taking control of the page, as the browser does when a worker activates.
  function takeOver() {
    container.dispatchEvent(new Event('controllerchange'))
  }

  vi.stubGlobal('navigator', { onLine: true, serviceWorker: container })
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), {
      location: { reload: () => (reloads.count += 1) },
    }),
  )
  vi.stubGlobal('sessionStorage', createMemoryStorage())

  return { registration, reloads, takeOver }
}

async function loadAppUpdate() {
  vi.resetModules()
  const module = await import('./app-update')
  module.registerAppUpdates()
  return module
}

let browser: ReturnType<typeof createBrowser>

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('PROD', true)
  browser = createBrowser()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('updateApp', () => {
  it('installs the new worker and reloads when it takes over', async () => {
    const { updateApp } = await loadAppUpdate()
    const worker = new FakeWorker()
    browser.registration.next = worker

    const updating = updateApp()
    await vi.advanceTimersByTimeAsync(0)
    worker.moveTo('installed')
    worker.moveTo('activating')
    worker.moveTo('activated')
    browser.takeOver()
    await updating

    expect(browser.reloads.count).toBe(1)
  })

  it('tells a worker that waits for the old one to step aside', async () => {
    const { updateApp } = await loadAppUpdate()
    const worker = new FakeWorker()
    worker.state = 'installed'
    browser.registration.update.mockImplementation(async () => {
      browser.registration.waiting = worker
    })

    void updateApp()
    await vi.advanceTimersByTimeAsync(0)

    expect(worker.messages).toEqual([{ type: 'SKIP_WAITING' }])
  })

  it('reloads when the newest worker already controls the page', async () => {
    const { updateApp } = await loadAppUpdate()

    await updateApp()

    expect(browser.reloads.count).toBe(1)

    // A function that was really removed can't make it reload in a loop.
    await updateApp()
    expect(browser.reloads.count).toBe(1)
  })

  it('asks again later when the new worker fails to install', async () => {
    const { updateApp } = await loadAppUpdate()
    const broken = new FakeWorker()
    browser.registration.next = broken

    const updating = updateApp()
    await vi.advanceTimersByTimeAsync(0)
    broken.moveTo('redundant')
    await updating

    expect(browser.registration.update).toHaveBeenCalledTimes(1)
    expect(browser.reloads.count).toBe(0)

    const fixed = new FakeWorker()
    browser.registration.next = fixed
    await vi.advanceTimersByTimeAsync(30 * 1000)
    fixed.moveTo('activated')
    browser.takeOver()

    expect(browser.registration.update).toHaveBeenCalledTimes(2)
    expect(browser.reloads.count).toBe(1)
  })
})
