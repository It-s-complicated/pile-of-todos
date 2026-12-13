import { GlobalRegistrator } from '@happy-dom/global-registrator'

/**
 * The DOM for component tests (`.test.tsx`), in place of Vitest's built-in
 * `happy-dom` environment. Vitest imports the built-in one from its own
 * install, so it fails whenever `vp` runs a Vitest other than the project's
 * (for example a `vite-plus` npm package installed globally). This file is
 * imported from the project, so it finds the project's happy-dom.
 */
export default {
  name: 'happy-dom',
  viteEnvironment: 'client',
  setup() {
    // A real origin, so the router handles same-origin link clicks.
    GlobalRegistrator.register({ url: 'http://localhost:3000/' })

    return {
      teardown: () => GlobalRegistrator.unregister(),
    }
  },
}
