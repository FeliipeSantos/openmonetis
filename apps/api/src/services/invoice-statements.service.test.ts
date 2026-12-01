import assert from "node:assert/strict";
import test from "node:test";
import { InvoiceStatementOutputSchema } from "@openmonetis/validators/invoice-statements";
import type { TransactionOutput } from "@openmonetis/validators/transactions";
import { createInvoiceStatementsService } from "./invoice-statements.service";

const userId = "10000000-0000-4000-8000-000000000001";
const cardId = "20000000-0000-4000-8000-000000000002";
const tagId = "30000000-0000-4000-8000-000000000003";
const paymentId = "40000000-0000-4000-8000-000000000004";

function item(id: string, overrides: Partial<TransactionOutput>) {
  return {
    id,
    recordId: id,
    recurringRuleId: null,
    name: id,
    purchaseDate: "2026-10-31",
    purchaseTime: null,
    condition: "single",
    isRecurring: false,
    amount: -100,
    allocation: null,
    categoryName: "Alimentação › Supermercado",
    currentInstallment: null,
    installmentCount: null,
    tagIds: [],
    ...overrides,
  } as TransactionOutput;
}

function allocation(personId: string, amount: number) {
  return { personId, personName: personId, personAvatarUrl: null, amount };
}

function service(items: TransactionOutput[]) {
  return createInvoiceStatementsService({
    listCards: async (owner, period) => {
      assert.deepEqual([owner, period], [userId, "2026-11"]);
      return [
        {
          id: cardId,
          name: "Nubank",
          logo: null,
          brand: "mastercard",
          invoiceSummary: {
            closingDate: "2026-11-01",
            dueDate: "2026-11-08",
            payments: [
              { id: paymentId, amount: 50, paidAt: "2026-10-31" },
              { id: paymentId, amount: 200, paidAt: "2026-11-08" },
            ],
          },
        },
      ];
    },
    listTransactions: async (owner, query) => {
      assert.equal(owner, userId);
      assert.deepEqual([query.cardIds, query.period], [[cardId], "2026-11"]);
      assert.equal(query.collapseCardPurchases, undefined);
      return items;
    },
    listTags: async (owner) => {
      assert.equal(owner, userId);
      return [{ id: tagId, name: "Casa" }];
    },
    listPeople: async (owner) => {
      assert.equal(owner, userId);
      return [
        { name: "Vitoria", role: "external" },
        { name: "Felipe", role: "admin" },
      ];
    },
  });
}

test("the statement joins divided purchases, names tags and keeps only advance payments", async () => {
  const statement = await service([
    item("market", { tagIds: [tagId, "removed"], purchaseTime: "17:52" }),
    // One purchase divided between two people is a single line worth both shares.
    item("split-a", { recordId: "split", allocation: allocation("me", -60.01) }),
    item("split-b", { recordId: "split", allocation: allocation("her", -39.99) }),
    item("netflix", {
      recordId: null,
      recurringRuleId: "rule",
      purchaseDate: "2026-10-18",
      isRecurring: true,
      condition: "recurring",
      amount: -12.9,
    }),
    item("tv", {
      purchaseDate: "2025-12-08",
      condition: "installment",
      currentInstallment: 11,
      installmentCount: 12,
      amount: -333.25,
    }),
  ]).get(cardId, "2026-11", userId);

  assert.equal(InvoiceStatementOutputSchema.safeParse(statement).success, true);
  assert.equal(statement.ownerName, "Felipe");
  assert.deepEqual(
    [
      statement.recurringAmount,
      statement.installmentAmount,
      statement.variableAmount,
      statement.advancePaymentAmount,
      statement.totalAmount,
    ],
    [12.9, 333.25, 200, 50, 496.15],
  );
  assert.deepEqual(
    statement.days.map((day) => [day.date, day.entries.map((entry) => entry.amount)]),
    [
      ["2026-10-31", [-50, 100, 100]],
      ["2026-10-18", [12.9]],
      ["2025-12-08", [333.25]],
    ],
  );
  const market = statement.days[0]?.entries.find((entry) => entry.name === "market");
  assert.deepEqual(market?.tagNames, ["Casa"]);
  // Internal identifiers stay out of the response.
  for (const id of [userId, paymentId, tagId]) {
    assert.equal(JSON.stringify(statement).includes(id), false);
  }
});

test("a card that is not the user's has no statement", async () => {
  await assert.rejects(service([]).get("90000000-0000-4000-8000-000000000009", "2026-11", userId), {
    code: "CARD_NOT_FOUND",
  });
});
