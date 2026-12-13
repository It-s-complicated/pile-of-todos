import type { APIHandler } from 'filesystem-routing/api'

import { getDatabase } from '../../server/db/client'

// Coolify's health check: answers once the database is open and migrated.
export const GET: APIHandler = () => {
  getDatabase()
  return Response.json({ ok: true })
}
