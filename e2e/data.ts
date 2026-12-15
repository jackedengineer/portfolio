/** A note the prepare step creates and never publishes. Its address is the title in hyphenated lowercase. */
export const DRAFT_TITLE = "An unpublished draft";
export const DRAFT_SLUG = "an-unpublished-draft";

/** Test-only sign-in settings. Not secrets: they exist only in the browser-test server. */
export const E2E_SECRET = "e2e-only-secret-e2e-only-secret-e2e0";
export const E2E_SETUP_TOKEN = "e2e-only-setup-token-e2e-only-token0";

/** Where the enrol step saves the owner's signed-in session for the other tests. */
export const OWNER_STATE = "e2e/.auth/owner.json";

/** The test server's port, and the site's addresses on it. Chromium reaches *.localhost by itself; Node does not (e2e/hosts.ts). */
export const PORT = 3210;
export const SITE = `http://localhost:${PORT}`;
export const BLOG = `http://blog.localhost:${PORT}`;
export const WWW = `http://www.localhost:${PORT}`;
