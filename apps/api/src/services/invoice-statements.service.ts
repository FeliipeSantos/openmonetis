import { buildInvoiceStatement } from "@openmonetis/domain/invoice-statements";
import type { CardOutput } from "@openmonetis/validators/cards";
import type {
  InvoiceStatementEntryOutput,
  InvoiceStatementOutput,
} from "@openmonetis/validators/invoice-statements";
import {
  type ListTransactionsQuery,
  ListTransactionsQuerySchema,
  type TransactionOutput,
} from "@openmonetis/validators/transactions";
import { notFound } from "../utils/errors";

export type InvoiceStatementsDependencies = {
  listCards(
    userId: string,
    period: string,
  ): Promise<
    Array<
      Pick<CardOutput, "id" | "name" | "logo" | "brand"> & {
        invoiceSummary: Pick<CardOutput["invoiceSummary"], "closingDate" | "dueDate" | "payments">;
      }
    >
  >;
  /** Every transaction matching the query, without pagination. */
  listTransactions(userId: string, query: ListTransactionsQuery): Promise<TransactionOutput[]>;
  listTags(userId: string): Promise<Array<{ id: string; name: string }>>;
  listPeople(userId: string): Promise<Array<{ name: string; role: string }>>;
};

export type InvoiceStatementsService = ReturnType<typeof createInvoiceStatementsService>;

export function createInvoiceStatementsService(dependencies: InvoiceStatementsDependencies) {
  return {
    async get(cardId: string, period: string, userId: string): Promise<InvoiceStatementOutput> {
      const card = (await dependencies.listCards(userId, period)).find(
        (item) => item.id === cardId,
      );
      if (!card) throw notFound("Card not found", "CARD_NOT_FOUND");
      const [items, tags, people] = await Promise.all([
        dependencies.listTransactions(
          userId,
          ListTransactionsQuerySchema.parse({ period, cardIds: cardId }),
        ),
        dependencies.listTags(userId),
        dependencies.listPeople(userId),
      ]);
      const tagNames = new Map(tags.map((tag) => [tag.id, tag.name]));
      const { days, ...totals } = buildInvoiceStatement({
        charges: groupAllocations(items),
        payments: card.invoiceSummary.payments,
        closingDate: card.invoiceSummary.closingDate,
      });

      return {
        period,
        cardName: card.name,
        cardLogo: card.logo,
        cardBrand: card.brand,
        ownerName: people.find((person) => person.role === "admin")?.name ?? null,
        closingDate: card.invoiceSummary.closingDate,
        dueDate: card.invoiceSummary.dueDate,
        ...totals,
        days: days.map((day) => ({
          ...day,
          entries: day.entries.map((entry): InvoiceStatementEntryOutput => {
            if (entry.kind === "advancePayment") {
              return {
                kind: entry.kind,
                time: null,
                name: null,
                currentInstallment: null,
                installmentCount: null,
                categoryName: null,
                tagNames: [],
                amount: entry.amount,
              };
            }
            const { item } = entry.charge;
            return {
              kind: entry.kind,
              time: item.purchaseTime ?? null,
              name: item.name,
              currentInstallment: item.currentInstallment,
              installmentCount: item.installmentCount,
              categoryName: item.categoryName,
              tagNames: (item.tagIds ?? []).flatMap((id) => tagNames.get(id) ?? []),
              amount: entry.amount,
            };
          }),
        })),
      };
    },
  };
}

/** A purchase divided between people is one charge of the invoice, worth all of its shares. */
function groupAllocations(items: readonly TransactionOutput[]) {
  const groups = new Map<string, { item: TransactionOutput; cents: number }>();
  for (const item of items) {
    const key = item.recordId ?? `${item.recurringRuleId}:${item.purchaseDate}`;
    const cents = Math.round((item.allocation?.amount ?? item.amount) * 100);
    const group = groups.get(key);
    if (group) group.cents += cents;
    else groups.set(key, { item, cents });
  }
  return [...groups.entries()].map(([id, { item, cents }]) => ({
    id,
    date: item.invoiceListingDate ?? item.purchaseDate,
    time: item.purchaseTime ?? null,
    name: item.name,
    condition: item.isRecurring ? ("recurring" as const) : item.condition,
    amount: cents / 100,
    item,
  }));
}
