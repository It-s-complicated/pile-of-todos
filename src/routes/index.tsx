import { useNavigate } from '@solidjs/router'

/** The app opens on the current week. */
export default function Index() {
  useNavigate()('/current', { replace: true })
  return null
}
