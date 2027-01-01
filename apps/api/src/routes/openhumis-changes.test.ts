import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { allocatePayment } from "../services/openhumis-changes.service";
import { addMonths, derivedId, onDueDay, ruleDates } from "../services/openhumis-dates";
import { createOpenhumisChangesRoute } from "./openhumis-changes";

const secret = "s".repeat(32);
const empty = { format: "openhumis-changes-1", accounts: [], cards: [], changes: [] };

function setup(configured: string | undefined = secret) {
  const applied: string[] = [];
  const route = createOpenhumisChangesRoute({
    secret: configured,
    email: "me@example.com",
    service: {
      apply: async (userId) => {
        applied.push(userId);
        return [];
      },
    },
    findUserId: async () => "me",
    loadExport: async () => ({ value: 1 }),
  });
  const send = (
    data: unknown,
    { key = secret, at = Date.now(), body = gzipSync(JSON.stringify(data)) } = {},
  ) => {
    const timestamp = String(Math.floor(at / 1000));
    const hash = createHmac("sha256", key).update(`${timestamp}.`).update(body).digest("hex");
    return route.request("/changes", {
      method: "POST",
      body: new Uint8Array(body),
      headers: {
        "x-openhumis-timestamp": timestamp,
        "x-openhumis-signature": `sha256=${hash}`,
      },
    });
  };
  return { applied, send };
}

test("applies a signed request and answers with the finances as they ended up", async () => {
  const { applied, send } = setup();
  const response = await send(empty);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { failed: [], export: { value: 1 } });
  assert.deepEqual(applied, ["me"]);
});

test("refuses a wrong or old signature, a bad body, and everything when not configured", async () => {
  const { applied, send } = setup();
  assert.equal((await send(empty, { key: "x".repeat(32) })).status, 401);
  assert.equal((await send(empty, { at: Date.now() - 6 * 60_000 })).status, 401);
  assert.equal((await send(empty, { body: Buffer.from("not gzip") })).status, 400);
  assert.equal((await send({ ...empty, changes: [{ op: "drop" }] })).status, 400);
  assert.equal((await setup("").send(empty)).status, 404);
  assert.deepEqual(applied, []);
});

test("a payment is taken from what each person still owes", () => {
  const people = [
    { personId: "a", remainingAmount: 10.1 },
    { personId: "b", remainingAmount: 5 },
  ];
  assert.deepEqual(allocatePayment(people, 12.3), [
    { personId: "a", amount: 10.1 },
    { personId: "b", amount: 2.2 },
  ]);
});

test("names and dates the months as openhumis does", () => {
  assert.equal(derivedId("s|2027-02-28|entry").length, 36);
  assert.equal(addMonths("2027-01-31", 1), "2027-02-28");
  assert.equal(onDueDay("2027-02-10", "2026-12-31"), "2027-02-28");
  const rule = {
    anchorDate: "2026-12-31",
    startDate: "2027-01-31",
    endDate: "2027-03-31",
    recurrenceEndDate: null,
    dueDate: null,
    frequency: "monthly",
  };
  assert.deepEqual(ruleDates(rule, "2028-01-01"), ["2027-01-31", "2027-02-28", "2027-03-31"]);
});
