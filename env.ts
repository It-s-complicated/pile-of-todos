import * as v from 'valibot'

const optionalText = v.optional(v.pipe(v.string(), v.trim(), v.nonEmpty()))

// Typed environment variables, validated when the server boots
// (`virtual:solid-env/server`). All optional: locally the app runs without
// any. The production server refuses to start without the OIDC ones
// (getSignInMode in src/server/auth.ts).
export default {
  server: {
    DATABASE_PATH: optionalText,
    /**
     * The OpenID Connect provider (Pocket ID), exactly as its discovery
     * document names itself, e.g. `https://auth.homelab.einzelmensch.de`.
     * Unset outside production: "Sign in" signs in at once.
     */
    OIDC_ISSUER: v.optional(
      v.pipe(
        v.string(),
        v.trim(),
        v.url(),
        v.check((value) => !value.endsWith('/'), 'must not end with a slash'),
      ),
    ),
    /** The app's client at the provider (confidential, PKCE). */
    OIDC_CLIENT_ID: optionalText,
    OIDC_CLIENT_SECRET: optionalText,
    /** The `sub` of the one account allowed in (Pocket ID: the user's ID). */
    ALLOWED_OIDC_SUB: optionalText,
    /**
     * `true` lets the production build sign in without the provider, like
     * `vp dev`: for running the build locally. Never set it on a reachable
     * server.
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
