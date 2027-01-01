import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { openhumisChangesSchema } from "../services/openhumis-changes.schema";
import {
  isOpenhumisSignatureValid,
  type OpenhumisChangesService,
  openOpenhumisBody,
} from "../services/openhumis-changes.service";
import type { ApiVariables } from "../types/context";

const maximumBodyBytes = 5 * 1024 * 1024;
const minimumSecretLength = 32;

/**
 * POST /openhumis/changes: what was changed in openhumis, signed with OPENHUMIS_WEBHOOK_SECRET.
 * Answers with what was refused and the finances as they ended up. Without the secret and e-mail
 * of the webhook the address does not exist.
 */
export function createOpenhumisChangesRoute(input: {
  secret: string | undefined;
  email: string | undefined;
  service: OpenhumisChangesService;
  findUserId(email: string): Promise<string | null>;
  loadExport(userId: string): Promise<unknown>;
}) {
  const route = new Hono<{ Variables: ApiVariables }>();
  route.post("/changes", bodyLimit({ maxSize: maximumBodyBytes }), async (context) => {
    const { secret, email } = input;
    if (!secret || secret.length < minimumSecretLength || !email)
      return context.json({ error: "not_found" }, 404);
    const body = new Uint8Array(await context.req.arrayBuffer());
    const valid = isOpenhumisSignatureValid(
      secret,
      context.req.header("x-openhumis-timestamp"),
      context.req.header("x-openhumis-signature"),
      body,
    );
    if (!valid) return context.json({ error: "unauthorized" }, 401);
    const parsed = openhumisChangesSchema.safeParse(openOpenhumisBody(body));
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      return context.json(
        { error: "invalid", message: `${issue?.path.join(".")}: ${issue?.message}` },
        400,
      );
    }
    const userId = await input.findUserId(email);
    if (!userId) return context.json({ error: "account_not_found" }, 409);
    const failed = await input.service.apply(userId, parsed.data);
    // Also lets the webhook know, which catches up if this answer is lost.
    context.set("userId", userId);
    return context.json({ failed, export: await input.loadExport(userId) });
  });
  return route;
}
