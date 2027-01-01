import { createHash, createHmac } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { gzipSync } from "node:zlib";

export type OpenhumisWebhook = { notify(userId: string): void; idle(): Promise<void> };

type OpenhumisFile = { name: string; content: Uint8Array };

const requestTimeoutMs = 30_000;
const fileTimeoutMs = 120_000;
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
  /** An attachment that openhumis asked for; null when it is gone. */
  loadFile(attachmentId: string, userId: string): Promise<OpenhumisFile | null>;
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

  function sign(content: Uint8Array | string) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", secret as string)
      .update(`${timestamp}.`)
      .update(content)
      .digest("hex");
    return {
      "x-openhumis-timestamp": timestamp,
      "x-openhumis-signature": `sha256=${signature}`,
    };
  }

  /** Same answer as deliver. The signature covers the query and the content's hash. */
  async function deliverFile(userId: string, id: string, transactionId: string) {
    const file = await input.loadFile(id, userId);
    if (!file) return true;
    const query = `?${new URLSearchParams({ id, transaction: transactionId, name: file.name })}`;
    const sha256 = createHash("sha256").update(file.content).digest("hex");
    const response = await send(`${url}/attachments${query}`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(fileTimeoutMs),
      headers: {
        "content-type": "application/octet-stream",
        "x-openhumis-content-sha256": sha256,
        ...sign(`${query}\n${sha256}`),
      },
      body: file.content as Uint8Array<ArrayBuffer>,
    });
    if (response.ok) {
      await response.body?.cancel();
      return true;
    }
    const reason = (await response.text()).slice(0, 300);
    console.error(`[openhumis] o anexo foi recusado (${response.status}): ${reason}`);
    return response.status < 500 && response.status !== 429;
  }

  /** True when there is nothing left to do for this state; false asks for another try. */
  async function deliver(userId: string) {
    const exportedAt = Date.now();
    const state = (await input.loadExport(userId)) as object;
    const json = JSON.stringify(state);
    const fingerprint = createHash("sha256").update(json).digest("hex");
    if (fingerprint === lastSent) return true;
    // Lets openhumis ignore a state older than the one it already has.
    const body = gzipSync(JSON.stringify({ ...state, exportedAt }));
    const response = await send(url as string, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(requestTimeoutMs),
      headers: {
        "content-type": "application/gzip",
        ...sign(body),
      },
      body,
    });
    if (response.ok) {
      const answer = (await response.json().catch(() => null)) as { files?: unknown } | null;
      for (const file of Array.isArray(answer?.files) ? answer.files : []) {
        // Something new was written: it goes first, and its answer asks for the files again.
        if (pending) return true;
        if (!(await deliverFile(userId, String(file.id), String(file.transactionId)))) return false;
      }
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
