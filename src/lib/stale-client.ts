/**
 * Whether a server function call failed because this tab runs an older build
 * than the server: the server doesn't know the function's ID (a deploy
 * happened while the app was open). Solid marks that error `unknownFunction`.
 */
export function isStaleClient(error: unknown): boolean {
  return error instanceof Error && (error as { unknownFunction?: unknown }).unknownFunction === true
}
