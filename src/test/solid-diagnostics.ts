import { captureArtifact, expectNoDiagnostics } from '@solidjs/diagnostics'
import { aroundEach } from 'vite-plus/test'

aroundEach(async (runTest) => {
  const { artifact } = await captureArtifact(runTest, { attribution: false })
  expectNoDiagnostics(artifact)
})
