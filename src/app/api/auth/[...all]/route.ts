import { toNextJsHandler } from "better-auth/next-js";

import { getAuth } from "@/server/auth/instance";

// https://www.better-auth.com/docs/integrations/next
export const { GET, POST } = toNextJsHandler((request) => getAuth().handler(request));
