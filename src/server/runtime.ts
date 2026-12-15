import { getCloudflareContext } from "@opennextjs/cloudflare";

/** True on the Workers runtime, where the site runs; false under Node (dev, build, tests, scripts). */
export function onWorkers(): boolean {
  // The documented way to detect the runtime: https://developers.cloudflare.com/workers/runtime-apis/web-standards/#navigatoruseragent
  return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}

/**
  Makes one value per request, from that request's bindings. On Workers a connection or anything holding one
  may only be used by the request that opened it, so such values are kept on the request's execution
  context and dropped with it. Works in pages, server actions and route handlers alike.
*/
export function perRequest<T>(make: (env: CloudflareEnv) => T): () => T {
  const made = new WeakMap<object, T>();
  return () => {
    const { env, ctx } = getCloudflareContext();
    const existing = made.get(ctx);
    if (existing !== undefined) return existing;
    const value = make(env);
    made.set(ctx, value);
    return value;
  };
}
