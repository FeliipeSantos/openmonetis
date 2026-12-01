import assert from "node:assert/strict";
import test from "node:test";
import { buildInvoiceStatement, type InvoiceStatementCharge } from "./invoice-statements";

function charge(
  id: string,
  date: string,
  amount: number,
  overrides: Partial<InvoiceStatementCharge> = {},
): InvoiceStatementCharge {
  return { id, date, time: null, name: id, condition: "single", amount, ...overrides };
}

test("the statement lists the newest day first with its net and the accumulated invoice", () => {
  const statement = buildInvoiceStatement({
    charges: [
      charge("old", "2026-10-13", -91.89),
      charge("morning", "2026-10-31", -362.74, { time: "09:10" }),
      charge("night", "2026-10-31", -3017.56, { time: "22:16" }),
    ],
    payments: [{ id: "advance", paidAt: "2026-10-31", amount: 3199.43 }],
    closingDate: "2026-11-01",
  });
  assert.deepEqual(
    statement.days.map((day) => [day.date, day.netAmount, day.runningAmount]),
    [
      ["2026-10-31", 180.87, 272.76],
      ["2026-10-13", 91.89, 91.89],
    ],
  );
  // The advance payment opens its day; purchases follow from the latest to the earliest.
  assert.deepEqual(
    statement.days[0]?.entries.map((entry) =>
      entry.kind === "charge" ? entry.charge.id : entry.kind,
    ),
    ["advancePayment", "night", "morning"],
  );
  assert.equal(statement.totalAmount, 272.76);
});

test("only payments made until the closing date reduce the statement", () => {
  const total = (paidAt: string) =>
    buildInvoiceStatement({
      charges: [charge("purchase", "2026-10-13", -500)],
      payments: [{ id: "payment", paidAt, amount: 500 }],
      closingDate: "2026-11-01",
    }).totalAmount;
  assert.equal(total("2026-11-01"), 0);
  assert.equal(total("2026-11-02"), 500, "paying the bill does not erase what was billed");
});

test("recurring, installment and variable charges minus advances add up to the invoice", () => {
  const statement = buildInvoiceStatement({
    charges: [
      charge("rent", "2026-10-01", -0.1, { condition: "recurring" }),
      charge("tv", "2025-12-08", -333.25, { condition: "installment" }),
      charge("market", "2026-10-02", -0.2),
      charge("refund", "2026-10-03", 0.05),
    ],
    payments: [{ id: "advance", paidAt: "2026-10-04", amount: 100.01 }],
    closingDate: "2026-11-01",
  });
  assert.deepEqual(
    [
      statement.recurringAmount,
      statement.installmentAmount,
      statement.variableAmount,
      statement.advancePaymentAmount,
      statement.totalAmount,
    ],
    [0.1, 333.25, 0.15, 100.01, 233.49],
  );
  // The old installment keeps its purchase date, at the end of the statement.
  assert.equal(statement.days.at(-1)?.date, "2025-12-08");
  assert.equal(statement.days[0]?.runningAmount, statement.totalAmount);
});

test("an invoice without movements has an empty statement", () => {
  const statement = buildInvoiceStatement({ charges: [], payments: [], closingDate: "2026-11-01" });
  assert.deepEqual(statement.days, []);
  assert.deepEqual([statement.totalAmount, statement.variableAmount], [0, 0]);
});
