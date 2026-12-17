import assert from "node:assert/strict";
import test from "node:test";
import { invoicePaymentCategoryName } from "@openmonetis/domain/categories";
import type { TransactionSuggestion } from "@openmonetis/validators/transactions";
import {
  canSettleBySwipe,
  describeBulkTransactionAction,
  describeImportResult,
  findTransactionSuggestions,
  formatBulkTransactionResult,
  formatCardInvoiceTotalDetail,
  formatDate,
  formatInstallmentOption,
  formatPaidInvoicePeriod,
  formatPaymentMethod,
  formatPaymentMethodTable,
  formatTransactionConditionSummary,
  formatTransactionDayLabel,
  formatTransactionSettlementSummary,
  getSwipeSettleLabel,
  getTransactionDateLabel,
  getTransactionDaySummaryLines,
  getTransactionListingDate,
  getTransactionMutationErrorMessage,
  getTransactionOccurrenceDateLabel,
  getTransactionSettlementAction,
  getTransactionSettlementLabel,
  getTransactionSettlementShortLabel,
  getTransactionSuggestionDetail,
  getTransactionTypeTab,
  groupTransactionRows,
  groupTransactionsByDay,
  isTransactionListGroupedByDay,
  labelTransactionExportFileName,
  selectBulkTransactionIds,
  validateTransactionsSearch,
} from "./transactions.presentation";

const suggestion = (
  name: string,
  overrides: Partial<TransactionSuggestion> = {},
): TransactionSuggestion => ({
  name,
  type: "expense",
  amount: 10,
  categoryId: null,
  paymentMethod: "pix",
  accountId: null,
  cardId: null,
  personId: "10000000-0000-4000-8000-000000000001",
  sourceAccountId: null,
  destinationAccountId: null,
  usageCount: 1,
  lastUsedAt: "2026-11-01",
  ...overrides,
});

test("suggestions match typed text ignoring case and accents, prefixes and frequent ones first", () => {
  const suggestions = [
    suggestion("Padaria São José", { usageCount: 2 }),
    suggestion("Pão de Açúcar", { usageCount: 1 }),
    suggestion("Supermercado Pão", { usageCount: 9 }),
    suggestion("Pão de Queijo", { type: "income", usageCount: 30 }),
  ];
  assert.deepEqual(
    findTransactionSuggestions(suggestions, "pao", "expense").map((item) => item.name),
    ["Pão de Açúcar", "Supermercado Pão"],
  );
  assert.deepEqual(
    findTransactionSuggestions(suggestions, "", "expense").map((item) => item.name),
    ["Supermercado Pão", "Padaria São José", "Pão de Açúcar"],
  );
  assert.deepEqual(findTransactionSuggestions(suggestions, "", "transfer"), []);
  assert.equal(findTransactionSuggestions(suggestions, "", "expense", 1).length, 1);
});

test("a suggestion describes the category, how it was paid and the amount", () => {
  assert.equal(
    getTransactionSuggestionDetail(suggestion("Mercado", { amount: 50 }), {
      category: "Alimentação › Supermercado",
      card: "Nubank",
    }),
    "Alimentação › Supermercado · Nubank · R$ 50,00",
  );
  assert.equal(getTransactionSuggestionDetail(suggestion("Ajuste", { amount: 0 }), {}), "Pix");
  assert.equal(
    getTransactionSuggestionDetail(suggestion("Reserva", { type: "transfer", amount: 100 }), {
      sourceAccount: "Nubank",
      destinationAccount: "Reserva",
    }),
    "Nubank → Reserva · R$ 100,00",
  );
  assert.deepEqual(
    findTransactionSuggestions(
      [suggestion("Reserva", { type: "transfer" })],
      "res",
      "transfer",
    ).map((item) => item.name),
    ["Reserva"],
  );
});

test("balance adjustments identify their internal balance correction", () => {
  assert.equal(formatPaymentMethod(null, "accountBalanceAdjustment"), "Ajuste de saldo");
  assert.equal(formatPaymentMethodTable(null, "accountBalanceAdjustment"), "Ajuste de saldo");
  assert.equal(formatPaymentMethod(null), "Não se aplica");
});

test("installment labels do not hide cent redistribution", () => {
  assert.equal(
    formatInstallmentOption(2, {
      count: 2,
      minimumAmount: 1.5,
      maximumAmount: 1.5,
      totalAmount: 3,
    }),
    "2x de R$\u00a01,50",
  );
  assert.equal(
    formatInstallmentOption(7, {
      count: 7,
      minimumAmount: 0.42,
      maximumAmount: 0.43,
      totalAmount: 3,
    }),
    "7 parcelas · de R$\u00a00,42 a R$\u00a00,43",
  );
  assert.equal(formatInstallmentOption(7), "7x");
});

test("transaction dates describe their financial meaning", () => {
  assert.equal(getTransactionDateLabel("expense", "single"), "Data da despesa");
  assert.equal(getTransactionDateLabel("income", "single"), "Data do recebimento");
  assert.equal(getTransactionDateLabel("transfer", "single"), "Data da transferência");
  assert.equal(getTransactionDateLabel("expense", "recurring"), "Início da recorrência");
});

test("split rows connect by record identity, preserving every visible share", () => {
  const share = (id: string, recordId: string | null, date = "2026-09-05") => ({
    id,
    recordId,
    purchaseDate: date,
    recurringRuleId: null as string | null,
    isDivided: true,
    allocation: { personId: id, personName: id, personAvatarUrl: null, amount: -10 },
  });
  const first = share("first", "purchase");
  const unrelated = share("other", "different-purchase");
  const second = share("second", "purchase");
  const third = share("third", "purchase");
  const input = [first, unrelated, second, third];
  assert.deepEqual(
    groupTransactionRows(input).map(({ transaction, splitConnector }) => [
      transaction.id,
      splitConnector,
    ]),
    [
      ["first", "start"],
      ["second", "middle"],
      ["third", "end"],
      ["other", null],
    ],
  );
  assert.deepEqual(input, [first, unrelated, second, third]);
  assert.equal(groupTransactionRows([second])[0].splitConnector, null);
  assert.deepEqual(
    groupTransactionRows([
      { ...share("a", null), recurringRuleId: "rule" },
      { ...share("b", null, "2026-09-12"), recurringRuleId: "rule" },
      { ...share("c", null), recurringRuleId: "rule" },
    ]).map(({ transaction, splitConnector }) => [transaction.id, splitConnector]),
    [
      ["a", "start"],
      ["c", "end"],
      ["b", null],
    ],
  );
  assert.deepEqual(groupTransactionRows([]), []);
});

test("short settlement labels fit the transactions status column", () => {
  assert.equal(
    getTransactionSettlementShortLabel({
      type: "expense",
      isSettled: null,
      paymentMethod: "credit_card",
    }),
    "Na fatura",
  );
  assert.equal(
    getTransactionSettlementShortLabel({ type: "expense", isSettled: true, paymentMethod: "pix" }),
    "Pago",
  );
  assert.equal(
    getTransactionSettlementShortLabel({ type: "income", isSettled: false, paymentMethod: "pix" }),
    "Em aberto",
  );
});

test("settlement copy distinguishes receipts, payments and invoice-controlled amounts", () => {
  assert.equal(
    getTransactionSettlementLabel({ type: "income", isSettled: true, paymentMethod: "pix" }),
    "Recebido",
  );
  assert.equal(
    getTransactionSettlementAction({ type: "income", isSettled: false }),
    "Registrar recebimento",
  );
  assert.equal(
    getTransactionSettlementLabel({
      type: "expense",
      isSettled: null,
      paymentMethod: "credit_card",
    }),
    "Pagamento pela fatura",
  );
  assert.equal(
    getTransactionSettlementLabel({ type: "expense", isSettled: false, paymentMethod: "pix" }),
    "Em aberto",
  );
  assert.equal(
    getTransactionSettlementAction({ type: "transfer", isSettled: false }),
    "Confirmar transferência",
  );
  assert.equal(
    validateTransactionsSearch({ settlement: "invoice", sort: "dueDate" }).settlement,
    "invoice",
  );
  assert.equal(validateTransactionsSearch({ sort: "invalid" }).sort, undefined);
});

test("tag filters keep stable identifiers when labels are renamed or deleted", () => {
  const id = "a0000000-0000-4000-8000-000000000001";
  assert.equal(validateTransactionsSearch({ tags: `${id},${id.toUpperCase()}` }).tags, id);
  assert.equal(validateTransactionsSearch({ tags: "viagem" }).tags, undefined);
  assert.equal(validateTransactionsSearch({ tags: "" }).tags, undefined);
});
test("untagged URL filters normalize booleans and clear conflicting tag selections", () => {
  const id = "a0000000-0000-4000-8000-000000000001";
  assert.equal(validateTransactionsSearch({ withoutTags: "true", tags: id }).tags, undefined);
  assert.equal(validateTransactionsSearch({ withoutTags: "true" }).withoutTags, true);
  assert.equal(validateTransactionsSearch({ withoutTags: true }).withoutTags, true);
  assert.equal(validateTransactionsSearch({ withoutTags: "false", tags: id }).tags, id);
  assert.equal(validateTransactionsSearch({ withoutTags: "false" }).withoutTags, undefined);
});

test("budget rule URL filters accept pillars and unclassified values only", () => {
  assert.equal(validateTransactionsSearch({ budgetBucket: "needs" }).budgetBucket, "needs");
  assert.equal(validateTransactionsSearch({ budgetBucket: "wants" }).budgetBucket, "wants");
  assert.equal(validateTransactionsSearch({ budgetBucket: "savings" }).budgetBucket, "savings");
  assert.equal(
    validateTransactionsSearch({ budgetBucket: "unclassified" }).budgetBucket,
    "unclassified",
  );
  assert.equal(validateTransactionsSearch({ budgetBucket: "other" }).budgetBucket, undefined);
  assert.equal(validateTransactionsSearch({ budgetBucket: "" }).budgetBucket, undefined);
});

test("details summary describes settlement date and condition progress", () => {
  assert.equal(
    formatTransactionSettlementSummary({
      type: "income",
      isSettled: true,
      paymentMethod: "pix",
      settledDate: "2026-10-12",
      dueDate: null,
    }),
    `Recebido em ${formatDate("2026-10-12")}`,
  );
  assert.equal(
    formatTransactionSettlementSummary({
      type: "expense",
      isSettled: false,
      paymentMethod: "boleto",
      settledDate: null,
      dueDate: "2026-11-05",
    }),
    `Em aberto · vence em ${formatDate("2026-11-05")}`,
  );
  assert.equal(
    formatTransactionSettlementSummary({
      type: "expense",
      isSettled: true,
      paymentMethod: "credit_card",
      settledDate: "2026-10-12",
      dueDate: null,
    }),
    "Pagamento pela fatura",
  );
  assert.equal(
    formatTransactionConditionSummary({
      condition: "installment",
      currentInstallment: 3,
      installmentCount: 10,
      recurrenceFrequency: null,
    }),
    "Parcela 3 de 10",
  );
  assert.equal(
    formatTransactionConditionSummary({
      condition: "recurring",
      currentInstallment: null,
      installmentCount: null,
      recurrenceFrequency: "monthly",
    }),
    "Recorrente · Mensal",
  );
  assert.equal(
    formatTransactionConditionSummary({
      condition: "single",
      currentInstallment: null,
      installmentCount: null,
      recurrenceFrequency: null,
    }),
    "Única",
  );
});

test("bulk selection collapses split shares and skips recurring occurrences", () => {
  const row = (id: string, recordId: string | null, patch: Record<string, unknown> = {}) =>
    ({
      id,
      recordId,
      origin: "regular",
      type: "expense",
      paymentMethod: "pix",
      cardId: null,
      isSettled: false,
      refundedAmount: 0,
      ...patch,
    }) as unknown as Parameters<typeof selectBulkTransactionIds>[0][number];
  const selection = selectBulkTransactionIds(
    [
      row("a:1", "a"),
      row("a:2", "a"),
      row("rule:2026-10-01", null),
      row("b", "b", { origin: "personSettlement" }),
    ],
    (target) => target.origin === "regular",
  );

  assert.deepEqual(selection.ids, ["a"]);
  assert.equal(selection.skippedCount, 2);
  assert.deepEqual(formatBulkTransactionResult("deleted", selection), {
    title: "1 lançamento removido",
    description: "2 ignorados: recorrentes, gerados pelo sistema ou incompatíveis com a ação.",
  });
});

test("bulk action hints show partial reach and why an action is unavailable", () => {
  assert.equal(
    describeBulkTransactionAction("settle", { count: 5, total: 5 }).hint,
    "Marcar como pago",
  );
  assert.equal(
    describeBulkTransactionAction("settle", { count: 3, total: 5 }).hint,
    "Marcar como pago · 3 de 5",
  );
  const unavailable = describeBulkTransactionAction("unsettle", { count: 0, total: 2 });
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.hint, "Marcar em aberto · nenhum selecionado está pago");
});

test("transaction export file names include the scoped label as a slug", () => {
  assert.equal(
    labelTransactionExportFileName("lancamentos-2026-11.xlsx", "João da Silva"),
    "lancamentos-joao-da-silva-2026-11.xlsx",
  );
  assert.equal(
    labelTransactionExportFileName("lancamentos-2026-11.csv"),
    "lancamentos-2026-11.csv",
  );
  assert.equal(
    labelTransactionExportFileName("lancamentos-2026-11.csv", "!!!"),
    "lancamentos-2026-11.csv",
  );
});

test("day groups follow the listing order and close with the day's consolidation", () => {
  assert.deepEqual(
    groupTransactionsByDay(["2026-10-23", "2026-10-23", "2026-10-22"], (date) => date),
    [
      { date: "2026-10-23", items: ["2026-10-23", "2026-10-23"] },
      { date: "2026-10-22", items: ["2026-10-22"] },
    ],
  );
  assert.equal(formatTransactionDayLabel("2026-10-23"), "23/10/2026 • sexta-feira");
  assert.equal(isTransactionListGroupedByDay(undefined), true);
  assert.equal(isTransactionListGroupedByDay("oldest"), true);
  assert.equal(isTransactionListGroupedByDay("amount"), false);
  const summary = {
    date: "2026-10-23",
    inflow: 0,
    outflow: 124.19,
    balance: -124.19,
    runningBalance: -4567.32,
  };
  assert.deepEqual(
    getTransactionDaySummaryLines(summary, { runningLabel: "Fatura", runningAsDebt: true }).map(
      ({ label, amount }) => [label, amount],
    ),
    [
      ["Saídas", -124.19],
      ["Fatura", 4567.32],
    ],
  );
  assert.deepEqual(
    getTransactionDaySummaryLines({ ...summary, inflow: 10 }, { runningLabel: "Saldo" }).map(
      ({ label }) => label,
    ),
    ["Saídas", "Entradas", "Saldo"],
  );
});

test("card invoice totals describe how many purchases they stand for", () => {
  assert.equal(formatCardInvoiceTotalDetail({ transactionCount: 1 }), "1 lançamento");
  assert.equal(formatCardInvoiceTotalDetail({ transactionCount: 4 }), "4 lançamentos");
});

test("the main listing opens on expenses and each tab keeps its type", () => {
  assert.equal(getTransactionTypeTab(undefined), "expense");
  assert.equal(getTransactionTypeTab("income"), "income");
  assert.equal(getTransactionTypeTab("transfer"), "transfer");
});

test("paid invoice warning names the month and year", () => {
  assert.equal(formatPaidInvoicePeriod("2026-12"), "dezembro/2026");
});

test("details name the date after the entry type, also for recurring occurrences", () => {
  assert.equal(getTransactionOccurrenceDateLabel("income"), "Data do recebimento");
  assert.equal(getTransactionOccurrenceDateLabel("expense"), "Data da despesa");
  assert.equal(getTransactionOccurrenceDateLabel("transfer"), "Data da transferência");
});

test("import results list what was created, recognised and left out", () => {
  assert.equal(
    describeImportResult({ imported: 3, reconciled: 0, settled: 0, skipped: 0 }),
    "3 lançamentos importados",
  );
  assert.equal(
    describeImportResult({ imported: 1, reconciled: 2, settled: 1, skipped: 1 }),
    "1 lançamento importado, 2 conciliados com lançamentos existentes, 1 efetivado e 1 já importado ignorado",
  );
});

test("a source item turned into a recurrence gets a clear Portuguese message", () => {
  assert.equal(
    getTransactionMutationErrorMessage({ code: "SOURCE_RECURRING_TRANSACTION_UNSUPPORTED" }),
    "Capturas e lançamentos compartilhados não podem virar recorrências. Escolha única ou parcelada.",
  );
});

test("a transfer blocked by the balance points to the account option that allows it", () => {
  assert.match(
    getTransactionMutationErrorMessage({ code: "INSUFFICIENT_TRANSFER_BALANCE" }),
    /Permitir saldo negativo/,
  );
});

test("an installment on a card invoice is listed on the cycle's first day", () => {
  const item = { purchaseDate: "2026-12-21", postingDate: null, invoiceListingDate: "2026-12-01" };
  assert.equal(getTransactionListingDate(item, false), "2026-12-01");
  assert.equal(
    getTransactionListingDate({ ...item, invoiceListingDate: null }, false),
    "2026-12-21",
  );
});

test("only open, regular transactions the person pays themselves can be swiped to settle", () => {
  const open = {
    categoryName: "Mercado",
    isSettled: false,
    origin: "regular",
    paymentMethod: "pix",
    recordId: "record",
    recurringRuleId: null,
  } as const;

  assert.equal(canSettleBySwipe(open), true);
  assert.equal(canSettleBySwipe({ ...open, recordId: null, recurringRuleId: "rule" }), true);
  assert.equal(canSettleBySwipe({ ...open, isSettled: true }), false);
  assert.equal(canSettleBySwipe({ ...open, isSettled: null }), false);
  assert.equal(canSettleBySwipe({ ...open, paymentMethod: "credit_card" }), false);
  assert.equal(canSettleBySwipe({ ...open, origin: "debtPayment" }), false);
  assert.equal(canSettleBySwipe({ ...open, categoryName: invoicePaymentCategoryName }), false);
  assert.equal(canSettleBySwipe({ ...open, recordId: null }), false);
});

test("the swipe strip names the settlement in one short verb", () => {
  assert.equal(getSwipeSettleLabel({ type: "expense" }), "Pagar");
  assert.equal(getSwipeSettleLabel({ type: "income" }), "Receber");
  assert.equal(getSwipeSettleLabel({ type: "transfer" }), "Confirmar");
});
