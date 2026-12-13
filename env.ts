import * as v from 'valibot'

const optionalText = v.optional(v.pipe(v.string(), v.trim(), v.nonEmpty()))

// Typed environment variables, validated when the server boots
// (`virtual:solid-env/server`). All optional: locally the app runs without
// any. The production server refuses to start without the GitHub ones
// (src/server/auth-config.ts).
export default {
  server: {
    DATABASE_PATH: optionalText,
    /** GitHub OAuth app. Unset outside production: "Sign in" signs in at once. */
    GITHUB_CLIENT_ID: optionalText,
    GITHUB_CLIENT_SECRET: optionalText,
    /** The numeric ID of the one GitHub account allowed in (not the login). */
    ALLOWED_GITHUB_USER_ID: v.optional(
      v.pipe(v.string(), v.trim(), v.regex(/^\d+$/, 'must be a numeric GitHub user ID')),
    ),
    /**
     * `true` lets the production build sign in without GitHub, like `vp dev`:
     * for running the build locally. Never set it on a reachable server.
     */
    DEV_SIGN_IN: v.optional(
      v.pipe(
        v.picklist(['true', 'false']),
        v.transform((value) => value === 'true'),
      ),
    ),
  },
  client: {},
}
