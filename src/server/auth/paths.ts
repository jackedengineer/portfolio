/** Where a signed-out visitor to the studio is sent. */
export const SIGN_IN_PATH = "/studio/sign-in";

/** The studio pages a signed-out visitor is meant to reach. */
export const OPEN_STUDIO_PATHS: ReadonlySet<string> = new Set([SIGN_IN_PATH, "/studio/setup"]);
