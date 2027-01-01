import { createHmac, timingSafeEqual } from "node:crypto";
import { gunzipSync } from "node:zlib";
import type { InvoicesService } from "./invoices.service";
import type { OpenhumisChange, OpenhumisChanges } from "./openhumis-changes.schema";

type Repository = typeof import("../repositories/openhumis-changes.repository");
type Operation<T extends OpenhumisChange["op"]> = Extract<OpenhumisChange, { op: T }>;

const maximumAgeSeconds = 5 * 60;
const maximumJsonBytes = 30 * 1024 * 1024;

/** HMAC-SHA256 of "<timestamp>.<body>", the same signature OpenMonetis sends to openhumis. */
export function isOpenhumisSignatureValid(
  secret: string,
  timestamp: string | undefined,
  signature: string | undefined,
  body: Uint8Array,
  now = Date.now(),
) {
  if (!timestamp || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > maximumAgeSeconds) return false;
  const hash = createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex");
  const expected = Buffer.from(`sha256=${hash}`);
  const given = Buffer.from(signature ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function openOpenhumisBody(body: Uint8Array): unknown {
  try {
    return JSON.parse(
      gunzipSync(body, { maxOutputLength: maximumJsonBytes }).toString("utf8"),
    ) as unknown;
  } catch {
    return undefined;
  }
}

/** Takes `cents` off what each person still owes, in order. */
export function allocatePayment(
  people: ReadonlyArray<{ personId: string; remainingAmount: number }>,
  amount: number,
) {
  let left = Math.round(amount * 100);
  return people.flatMap((person) => {
    const part = Math.min(left, Math.round(person.remainingAmount * 100));
    if (part <= 0) return [];
    left -= part;
    return [{ personId: person.personId, amount: part / 100 }];
  });
}

/**
 * Applies what was changed in openhumis, in the order given. Each change stands on its own, so one
 * that is refused doesn't hold the others, and sending the same ones again changes nothing.
 */
export function createOpenhumisChangesService(
  repository: Repository,
  invoices: Pick<InvoicesService, "get" | "pay" | "undo" | "reopen">,
) {
  async function pay(
    userId: string,
    change: Operation<"pay"> | Operation<"settle">,
    amount?: number,
  ) {
    const snapshot = await invoices.get(change.period, userId);
    const invoice = snapshot.items.find((item) => item.cardId === change.cardId);
    const remaining = invoice?.remainingAmount ?? 0;
    if (!invoice || (amount === undefined && remaining <= 0)) return;
    if (amount !== undefined && Math.round(amount * 100) > Math.round(remaining * 100))
      throw new repository.OpenhumisRefusal(
        "O valor pago é maior que o que falta nessa fatura no OpenMonetis.",
      );
    await invoices.pay(
      change.cardId,
      change.period,
      {
        accountId: change.accountId ?? (await repository.findCardAccount(userId, change.cardId)),
        paidAt: change.paidAt,
        allocations: allocatePayment(invoice.people, amount ?? remaining),
      },
      userId,
      change.op === "pay" ? { id: change.id, transactionId: change.transactionId } : undefined,
    );
  }

  async function applyOne(userId: string, change: OpenhumisChange) {
    switch (change.op) {
      case "create":
        return repository.createEntries(userId, change);
      case "repeat":
        return repository.createRepetition(userId, change);
      case "update":
        return repository.updateEntry(userId, change);
      case "following":
        return repository.updateFollowing(userId, change);
      case "delete":
        return repository.deleteEntry(userId, change.id);
      case "end":
        return repository.endRepetition(userId, change.id);
      case "pay":
        if (await repository.findInvoicePayment(userId, change.id)) return;
        return pay(userId, change, Number(change.amount));
      case "settle":
        return pay(userId, change);
      case "unpay": {
        const payment = await repository.findInvoicePayment(userId, change.id);
        if (payment) await invoices.undo(payment.cardId, payment.period, payment.id, userId);
        return;
      }
      case "reopen":
        await invoices.reopen(change.cardId, change.period, userId);
    }
  }

  return {
    async apply(userId: string, input: OpenhumisChanges) {
      await repository.createPlaces(userId, input);
      const failed: { index: number; error: string }[] = [];
      for (const [index, change] of input.changes.entries()) {
        try {
          await applyOne(userId, change);
        } catch (error) {
          const known = error instanceof repository.OpenhumisRefusal;
          if (!known) console.error(`[openhumis] não consegui aplicar "${change.op}":`, error);
          failed.push({
            index,
            error: known ? error.message : "O OpenMonetis não conseguiu gravar essa mudança.",
          });
        }
      }
      return failed;
    },
  };
}

export type OpenhumisChangesService = ReturnType<typeof createOpenhumisChangesService>;
