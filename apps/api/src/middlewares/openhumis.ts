import { createMiddleware } from "hono/factory";
import type { OpenhumisWebhook } from "../services/openhumis-webhook.service";
import type { ApiVariables } from "../types/context";

const mutationMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Tells openhumis after every write that worked, without holding the response. */
export function createOpenhumisNotifier(webhook: OpenhumisWebhook | null) {
  return createMiddleware<{ Variables: ApiVariables }>(async (context, next) => {
    await next();
    if (!webhook || !mutationMethods.has(context.req.method) || context.res.status >= 400) return;
    const userId = context.get("userId");
    if (userId) webhook.notify(userId);
  });
}
