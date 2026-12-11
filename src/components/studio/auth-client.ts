import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/react";

/*
  The browser's side of sign-in. It talks to /api/auth on the same origin.
  https://www.better-auth.com/docs/plugins/passkey#add-the-client-plugin
*/
export const authClient = createAuthClient({ plugins: [passkeyClient()] });
