import { createHash, createHmac } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { gzipSync } from "node:zlib";

export type OpenhumisWebhook = { notify(userId: string): void; idle(): Promise<void> };

const requestTimeoutMs = 30_000;
const minimumSecretLength = 32;

/**
 * Sends one account's finances to openhumis whenever they change. Each delivery carries the whole
 * state and they go one at a time, so a lost one is made up for by the next and an older state
 * never lands after a newer one. Returns null when it is not configured.
 */
export function createOpenhumisWebhook(input: {
  url: string | undefined;
  secret: string | undefined;
  email: string | undefined;
  findUserId(email: string): Promise<string | null>;
  loadExport(userId: string): Promise<unknown>;
  fetch?: typeof fetch;
  retryDelaysMs?: number[];
  /** Writes this close together become one delivery. */
  settleMs?: number;
}): OpenhumisWebhook | null {
  const { url, secret, email } = input;
  if (!url && !secret && !email) return null;
  if (!url || !email || !secret || secret.length < minimumSecretLength) {
    console.error(
      `[openhumis] envio desligado: defina OPENHUMIS_WEBHOOK_URL, _EMAIL e _SECRET (${minimumSecretLength}+ caracteres).`,
    );
    return null;
  }
  const send = input.fetch ?? fetch;
  const retryDelays = input.retryDelaysMs ?? [5_000, 30_000, 120_000];
  let ownerId: string | null = null;
  let pending = false;
  let running: Promise<void> | null = null;
  let lastSent = "";

  /** True when there is nothing left to do for this state; false asks for another try. */
  async function deliver(userId: string) {
    const json = JSON.stringify(await input.loadExport(userId));
    const fingerprint = createHash("sha256").update(json).digest("hex");
    if (fingerprint === lastSent) return true;
    const body = gzipSync(json);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", secret as string)
      .update(`${timestamp}.`)
      .update(body)
      .digest("hex");
    const response = await send(url as string, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(requestTimeoutMs),
      headers: {
        "content-type": "application/gzip",
        "x-openhumis-timestamp": timestamp,
        "x-openhumis-signature": `sha256=${signature}`,
      },
      body,
    });
    if (response.ok) {
      await response.body?.cancel();
      lastSent = fingerprint;
      return true;
    }
    const reason = (await response.text()).slice(0, 300);
    console.error(`[openhumis] o envio foi recusado (${response.status}): ${reason}`);
    // Refused as it is: the same content would be refused again.
    return response.status < 500 && response.status !== 429;
  }

  async function run(userId: string) {
    let attempt = 0;
    while (pending) {
      await sleep(input.settleMs ?? 150);
      pending = false;
      let done = false;
      try {
        done = await deliver(userId);
      } catch (error) {
        console.error(
          `[openhumis] falha no envio: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (done) {
        attempt = 0;
      } else if (attempt < retryDelays.length) {
        // A new write during the wait does not cut it short; its state goes in the next try.
        await sleep(retryDelays[attempt]);
        attempt += 1;
        pending = true;
      } else {
        attempt = 0;
      }
    }
  }

  async function start(userId: string) {
    try {
      ownerId ??= await input.findUserId(email as string);
    } catch (error) {
      console.error("[openhumis] não consegui ler a conta:", error);
    }
    if (userId !== ownerId) return;
    pending = true;
    running ??= run(userId).finally(() => {
      running = null;
      // Written between the last check and here.
      if (pending) void start(userId);
    });
  }

  return {
    notify: (userId) => void start(userId),
    async idle() {
      await sleep(0);
      while (running) await running;
    },
  };
}
