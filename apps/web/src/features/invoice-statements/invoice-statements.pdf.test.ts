import assert from "node:assert/strict";
import test from "node:test";
import type { InvoiceStatementOutput } from "@openmonetis/validators/invoice-statements";
import { PDFDocument } from "pdf-lib";
import { createInvoiceStatementPdf } from "./invoice-statements.pdf";
import {
  buildStatementRows,
  formatStatementDayMonth,
  formatStatementGeneratedAt,
  formatStatementMoney,
  getStatementFileName,
} from "./invoice-statements.presentation";

function entry(overrides: Partial<InvoiceStatementOutput["days"][number]["entries"][number]> = {}) {
  return {
    kind: "charge" as const,
    time: "17:52",
    name: "Mercado",
    currentInstallment: null,
    installmentCount: null,
    categoryName: "Alimentação › Supermercado",
    tagNames: [],
    amount: 28.8,
    ...overrides,
  };
}

function statement(days: InvoiceStatementOutput["days"]): InvoiceStatementOutput {
  return {
    period: "2026-11",
    cardName: "Nubank Croma",
    cardLogo: null,
    cardBrand: "mastercard",
    ownerName: "Felipe",
    closingDate: "2026-11-01",
    dueDate: "2026-11-08",
    totalAmount: 4748.19,
    recurringAmount: 4782.64,
    installmentAmount: 2027.28,
    variableAmount: 5897.19,
    advancePaymentAmount: 0,
    days,
  };
}

const assets = {
  cardBrandLabel: "Mastercard",
  accent: { red: 70, green: 40, blue: 156 },
  accentText: "light" as const,
};

test("statement values read like the printed report", () => {
  assert.equal(formatStatementMoney(1234567.8), "R$ 1.234.567,80");
  assert.equal(formatStatementMoney(-3199.43), "R$ 3.199,43");
  assert.equal(formatStatementDayMonth("2026-11-08"), "08 de novembro");
  assert.equal(formatStatementGeneratedAt(new Date("2026-11-30T17:43:00Z")), "30/11/26 14:43");
  assert.equal(
    getStatementFileName({ cardName: "Cartão Ção / C6", period: "2026-11" }),
    "fatura-cartao-cao-c6-2026-11.pdf",
  );
});

test("each day lists its entries and closes with its net and the running invoice", () => {
  const rows = buildStatementRows(
    statement([
      {
        date: "2026-10-31",
        entries: [
          entry({
            kind: "advancePayment",
            time: null,
            name: null,
            categoryName: null,
            amount: -50,
          }),
          entry({ name: "Tv", currentInstallment: 11, installmentCount: 12, tagNames: ["Casa"] }),
        ],
        netAmount: -21.2,
        runningAmount: 100,
      },
      {
        date: "2026-10-30",
        entries: [entry({ categoryName: "Pagamentos", time: null })],
        netAmount: 28.8,
        runningAmount: 121.2,
      },
    ]),
  );
  assert.deepEqual(
    rows.map((block) => block.map((row) => (row.kind === "entry" ? row.name : row.label))),
    [["Pagamento antecipado"], ["Tv 11/12", "Entradas", "Fatura"], ["Mercado", "Saídas", "Fatura"]],
  );
  const [payment, tv, market] = rows.map((block) => block[0]);
  assert.ok(payment?.kind === "entry" && payment.credit && payment.date === "31/10/26");
  assert.deepEqual(
    [payment.category, payment.subcategory],
    ["Cartões de crédito", "Adiantamento fatura"],
  );
  assert.ok(tv?.kind === "entry" && !tv.credit);
  assert.deepEqual(
    [tv.date, tv.category, tv.subcategory, tv.card, tv.tags],
    ["31/10/26 17:52", "Alimentação", "Supermercado", "Nubank Croma", "Casa"],
  );
  assert.ok(market?.kind === "entry" && market.subcategory === "");
});

test("long invoices flow over A4 pages", async () => {
  const days = Array.from({ length: 40 }, (_, index) => ({
    date: `2026-10-${String((index % 28) + 1).padStart(2, "0")}`,
    entries: [entry(), entry()],
    netAmount: 57.6,
    runningAmount: 57.6,
  }));
  const pdf = await PDFDocument.load(
    await createInvoiceStatementPdf(statement(days), assets, new Date()),
  );
  // 160 rows of 24pt, 26 per page.
  assert.ok(pdf.getPageCount() >= 6 && pdf.getPageCount() <= 7);
  const { width, height } = pdf.getPage(0).getSize();
  assert.deepEqual([Math.round(width), Math.round(height)], [595, 842]);
});

test("emoji, accents, huge words and an empty invoice never break the document", async () => {
  for (const days of [
    [],
    [
      {
        date: "2026-10-31",
        entries: [
          entry({ name: "🍕 Pizza — “Ação” ñ日本", tagNames: ["🏖️", "Praia"] }),
          entry({ name: "x".repeat(160), categoryName: "y".repeat(90) }),
        ],
        netAmount: 1,
        runningAmount: 1,
      },
    ],
  ]) {
    const content = await createInvoiceStatementPdf(
      { ...statement(days), cardName: "💳 Cartão ".repeat(12), ownerName: "José 🙂" },
      assets,
      new Date(),
    );
    assert.equal((await PDFDocument.load(content)).getPageCount(), 1);
  }
});
