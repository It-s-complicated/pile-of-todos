/**
 * Whether a server function failed because this browser isn't signed in:
 * the server throws a 401 `Response`, and the browser receives it as is.
 */
export function isUnauthorized(error: unknown): boolean {
  return error instanceof Response && error.status === 401
}
