import { useNavigate } from '@solidjs/router'

/** Unknown paths land on the current week. */
export default function NotFound() {
  useNavigate()('/current', { replace: true })
  return null
}
