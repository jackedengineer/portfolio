import type { AuthSettings } from "./auth";

/** Settings for tests. Nothing here is a real secret. */
export const testAuthSettings: AuthSettings = {
  secret: "test-only-secret-test-only-secret-00",
  setupToken: "test-only-setup-token-test-only-0000",
  studioUrl: "http://blog.localhost:3000",
  siteName: "jackedengineer",
  clientAddressHeader: "x-forwarded-for",
};
