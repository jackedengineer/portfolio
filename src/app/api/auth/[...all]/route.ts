import { toNextJsHandler } from "better-auth/next-js";

import { refuseBeforeSignIn } from "@/server/auth/gate";
import { getAuth } from "@/server/auth/instance";

// https://www.better-auth.com/docs/integrations/next
export const { GET, POST } = toNextJsHandler(
  async (request) => refuseBeforeSignIn(request) ?? getAuth().handler(request),
);
