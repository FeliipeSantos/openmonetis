import {
  cards,
  categories,
  db,
  financialAccounts,
  installmentSeries,
  invoicePayments,
  recurringTransactionOccurrences as occurrences,
  people,
  recurringTransactionSeries,
  recurringTransactionSplits,
  recurringTransactionRules as rules,
  transactionSplits,
  transactions,
} from "@openmonetis/db";
import { and, asc, eq, gte, inArray, isNull, lte, min, sql } from "drizzle-orm";
import type {
  OpenhumisCategory,
  OpenhumisChange,
  OpenhumisChanges,
  OpenhumisEntry,
  OpenhumisSet,
} from "../services/openhumis-changes.schema";
import {
  addDays,
  addMonths,
  derivedId,
  monthsBetween,
  onDueDay,
  ruleDates,
} from "../services/openhumis-dates";
import { readRecurringRuleTagIds, replaceRecurringRuleTags } from "./tags.repository";
import { deleteTransactionForUser, reopenPaidInvoicesForUser } from "./transactions.repository";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Rule = typeof rules.$inferSelect;
type Row = typeof transactions.$inferSelect;
type Operation<T extends OpenhumisChange["op"]> = Extract<OpenhumisChange, { op: T }>;

const transferCategoryName = "Transferência interna";
const maximumInstallments = 60;
const toDate = (value: string) => new Date(`${value}T00:00:00.000Z`);
const day = (value: Date) => value.toISOString().slice(0, 10);
const optionalDay = (value: Date | null) => (value ? day(value) : null);
const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const signed = (entry: Pick<OpenhumisEntry, "kind" | "amount">) =>
  `${entry.kind === "expense" ? "-" : ""}${entry.amount}`;
const dated = (rule: Rule) => ({
  anchorDate: day(rule.anchorDate),
  startDate: day(rule.startDate),
  endDate: optionalDay(rule.endDate),
  recurrenceEndDate: optionalDay(rule.recurrenceEndDate),
  dueDate: optionalDay(rule.dueDate),
  frequency: rule.frequency,
});
/** Months ahead searched for the occurrence openhumis is talking about; it opens up to 12. */
const searchLimit = () => addMonths(day(new Date()), 26);

/** What openhumis asks for can't be done; the message is shown to the user there. */
export class OpenhumisRefusal extends Error {}

async function ownerPerson(tx: Transaction, userId: string) {
  const [person] = await tx
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.userId, userId), eq(people.role, "admin")))
    .orderBy(asc(people.createdAt))
    .limit(1);
  if (!person) throw new OpenhumisRefusal("A conta do OpenMonetis não tem a pessoa principal.");
  return person.id;
}

/** The category with this id or name, created when it doesn't exist yet. */
async function resolveCategory(tx: Transaction, userId: string, wanted: OpenhumisCategory) {
  const list = await tx
    .select({
      id: categories.id,
      name: categories.name,
      parentId: categories.parentId,
      position: categories.position,
    })
    .from(categories)
    .where(and(eq(categories.userId, userId), eq(categories.type, wanted.kind)));
  async function find(name: string, parentId: string | null, id?: string) {
    const siblings = list.filter((item) => item.parentId === parentId);
    const found =
      (id && siblings.find((item) => item.id === id)) ||
      siblings.find((item) => fold(item.name) === fold(name));
    if (found) return found.id;
    const [created] = await tx
      .insert(categories)
      .values({
        userId,
        name,
        type: wanted.kind,
        parentId,
        position: Math.max(-1, ...siblings.map((item) => item.position)) + 1,
      })
      .returning({ id: categories.id });
    return (created as { id: string }).id;
  }
  const root = await find(wanted.name, null, wanted.id);
  return wanted.subcategory ? find(wanted.subcategory, root) : root;
}

async function transferCategory(tx: Transaction, userId: string) {
  const [found] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.userId, userId),
        eq(categories.name, transferCategoryName),
        isNull(categories.parentId),
      ),
    )
    .orderBy(categories.type)
    .limit(1);
  return found?.id ?? null;
}

/** Shares of a divided amount, kept in proportion when it changes. */
function rescale<T extends { amount: string }>(shares: T[], amount: string): T[] {
  const total = shares.reduce((sum, share) => sum + Math.round(Number(share.amount) * 100), 0);
  const wanted = Math.round(Number(amount) * 100);
  let left = wanted;
  return shares.map((share, index) => {
    const cents =
      index === shares.length - 1
        ? left
        : Math.trunc((Math.round(Number(share.amount) * 100) * wanted) / total);
    left -= cents;
    if (!cents) throw new OpenhumisRefusal("O valor é pequeno demais para dividir entre pessoas.");
    return { ...share, amount: (cents / 100).toFixed(2) };
  });
}

export async function createPlaces(
  userId: string,
  input: Pick<OpenhumisChanges, "accounts" | "cards">,
) {
  if (!input.accounts.length && !input.cards.length) return;
  await db.transaction(async (tx) => {
    if (input.accounts.length)
      await tx
        .insert(financialAccounts)
        .values(input.accounts.map((account) => ({ ...account, userId })))
        .onConflictDoNothing();
    for (const card of input.cards) {
      const [fallback] = card.accountId
        ? [{ id: card.accountId }]
        : await tx
            .select({ id: financialAccounts.id })
            .from(financialAccounts)
            .where(
              and(eq(financialAccounts.userId, userId), eq(financialAccounts.isArchived, false)),
            )
            .orderBy(asc(financialAccounts.createdAt))
            .limit(1);
      if (!fallback) continue;
      const brands = ["visa", "mastercard", "elo", "amex", "hipercard"] as const;
      await tx
        .insert(cards)
        .values({
          id: card.id,
          userId,
          accountId: fallback.id,
          name: card.name,
          brand: brands.find((brand) => brand === card.brand) ?? "other",
          closingDay: card.closingDay,
          dueDay: card.dueDay,
          limit: card.limit ?? "0",
        })
        .onConflictDoNothing();
    }
  });
}

export async function createEntries(userId: string, change: Operation<"create">) {
  const { transferId } = change;
  const count = change.entries[0]?.installments ?? null;
  // OpenMonetis keeps plans of up to 60; a longer one goes as separate entries.
  const seriesId = count && count <= maximumInstallments ? change.seriesId : null;
  const purchase = change.entries.reduce((first, entry) =>
    entry.period < first.period ? entry : first,
  );
  const charged = new Map<string, string[]>();
  await db.transaction(async (tx) => {
    const personId = await ownerPerson(tx, userId);
    const legs = {
      source: change.entries.find((entry) => entry.kind === "expense")?.accountId ?? null,
      destination: change.entries.find((entry) => entry.kind === "income")?.accountId ?? null,
    };
    if (seriesId && count) {
      await tx
        .insert(installmentSeries)
        .values({
          id: seriesId,
          userId,
          totalInstallments: count,
          trackedFromInstallment: Math.min(
            ...change.entries.map((entry) => entry.installment ?? 1),
          ),
          originalAmount: change.entries
            .reduce((sum, entry) => sum + Number(entry.amount), 0)
            .toFixed(2),
        })
        .onConflictDoNothing();
    }
    for (const entry of change.entries) {
      // Every installment is kept on the day of the purchase, when its own date agrees with that.
      const months = monthsBetween(`${purchase.period}-01`, `${entry.period}-01`);
      const purchaseDate =
        seriesId && entry.cardId
          ? addMonths(purchase.date, months) === entry.date
            ? purchase.date
            : addMonths(entry.date, -months)
          : entry.date;
      const settledDate = entry.paid && !transferId ? (entry.paidAt ?? entry.date) : null;
      const amount = signed(entry);
      const inserted = await tx
        .insert(transactions)
        .values({
          id: entry.id,
          userId,
          personId,
          type: transferId ? "transfer" : entry.kind,
          condition: seriesId ? "installment" : "single",
          paymentMethod: transferId ? "bank_transfer" : entry.cardId ? "credit_card" : "pix",
          name: entry.name,
          amount,
          settledAmount: settledDate ? amount : null,
          settledDate: settledDate ? toDate(settledDate) : null,
          purchaseDate: toDate(purchaseDate),
          purchaseTime: entry.time,
          period: entry.cardId ? entry.period : entry.date.slice(0, 7),
          accountId: entry.accountId,
          cardId: entry.cardId,
          categoryId: transferId
            ? await transferCategory(tx, userId)
            : await resolveCategory(tx, userId, entry.category),
          sourceAccountId: transferId ? legs.source : null,
          destinationAccountId: transferId ? legs.destination : null,
          installmentCount: seriesId ? entry.installments : null,
          currentInstallment: seriesId ? entry.installment : null,
          seriesId,
          transferId,
          isSettled: entry.cardId ? null : entry.paid,
          note: entry.note,
        })
        .onConflictDoNothing()
        .returning({ id: transactions.id });
      if (inserted.length && entry.cardId)
        charged.set(entry.cardId, [...(charged.get(entry.cardId) ?? []), entry.period]);
    }
  });
  for (const [cardId, periods] of charged) await reopenPaidInvoicesForUser(cardId, periods, userId);
}

export async function createRepetition(userId: string, change: Operation<"repeat">) {
  const { entry, seriesId } = change;
  await db.transaction(async (tx) => {
    const created = await tx
      .insert(recurringTransactionSeries)
      .values({ id: seriesId, userId })
      .onConflictDoNothing()
      .returning({ id: recurringTransactionSeries.id });
    if (!created.length) return;
    const personId = await ownerPerson(tx, userId);
    const [ruleRecord] = await tx
      .insert(rules)
      .values({
        userId,
        seriesId,
        personId,
        type: entry.kind,
        paymentMethod: entry.cardId ? "credit_card" : "pix",
        name: entry.name,
        amount: signed(entry),
        anchorDate: toDate(change.anchorDate),
        startDate: toDate(entry.date),
        endDate: change.endDate ? toDate(change.endDate) : null,
        frequency: "monthly",
        accountId: entry.accountId,
        cardId: entry.cardId,
        categoryId: await resolveCategory(tx, userId, entry.category),
        isSettled: entry.cardId ? null : false,
        note: entry.note,
      })
      .returning();
    const rule = ruleRecord as Rule;
    for (const month of change.paid)
      await settleOccurrence(tx, rule, month.date, { at: month.at ?? month.date });
  });
}

async function settleOccurrence(
  tx: Transaction,
  rule: Rule,
  reference: string,
  paid: { at: string } | false,
) {
  const [previous] = await tx
    .select()
    .from(occurrences)
    .where(
      and(
        eq(occurrences.recurringSeriesId, rule.seriesId),
        eq(occurrences.purchaseDate, toDate(reference)),
      ),
    );
  if (!paid && previous)
    await tx
      .delete(transactions)
      .where(
        and(
          eq(transactions.userId, rule.userId),
          eq(transactions.lateChargeSourceOccurrenceId, previous.id),
        ),
      );
  const shares = await tx
    .select({
      personId: recurringTransactionSplits.personId,
      amount: recurringTransactionSplits.amount,
    })
    .from(recurringTransactionSplits)
    .where(eq(recurringTransactionSplits.recurringRuleId, rule.id));
  const values = {
    userId: rule.userId,
    recurringRuleId: rule.id,
    recurringSeriesId: rule.seriesId,
    purchaseDate: toDate(reference),
    isSettled: Boolean(paid),
    settledAmount: paid ? rule.amount : null,
    settledDate: paid ? toDate(paid.at) : null,
    settledAllocations: paid
      ? shares.length
        ? shares
        : [{ personId: rule.personId, amount: rule.amount }]
      : null,
    accountId: paid && rule.type !== "transfer" ? rule.accountId : null,
    boletoPaymentDate: paid && rule.paymentMethod === "boleto" ? toDate(paid.at) : null,
  };
  await tx
    .insert(occurrences)
    .values(values)
    .onConflictDoUpdate({
      target: [occurrences.recurringSeriesId, occurrences.purchaseDate],
      set: { ...values, updatedAt: new Date() },
    });
}

/** The month of a repetition that openhumis knows by this id. */
async function findOccurrence(tx: Transaction, userId: string, id: string) {
  const list = await tx
    .select()
    .from(rules)
    .where(and(eq(rules.userId, userId), eq(rules.status, "active")));
  const until = searchLimit();
  for (const rule of list) {
    const legs = rule.type === "transfer" ? (["out", "in"] as const) : (["entry"] as const);
    for (const reference of ruleDates(dated(rule), until))
      for (const leg of legs)
        if (derivedId(`${rule.seriesId}|${reference}|${leg}`) === id)
          return { rule, reference, leg };
  }
  return null;
}
type Occurrence = NonNullable<Awaited<ReturnType<typeof findOccurrence>>>;

/** The columns of a repetition that `set` changes; what belongs to a single month is left out. */
async function ruleValues(
  tx: Transaction,
  rule: Rule,
  set: OpenhumisSet,
  leg: Occurrence["leg"],
): Promise<Partial<Rule>> {
  const values: Partial<Rule> = {};
  if (set.name !== undefined) values.name = set.name;
  if (set.note !== undefined) values.note = set.note;
  if (set.category) values.categoryId = await resolveCategory(tx, rule.userId, set.category);
  if (rule.type === "transfer") {
    if (set.amount) values.amount = `${rule.amount.startsWith("-") ? "-" : ""}${unsigned(set)}`;
    if (set.place && "accountId" in set.place)
      values[leg === "out" ? "sourceAccountId" : "destinationAccountId"] = set.place.accountId;
    return values;
  }
  if (set.amount) {
    values.amount = set.amount;
    values.type = set.amount.startsWith("-") ? "expense" : "income";
  }
  if (set.place && "cardId" in set.place)
    Object.assign(values, {
      cardId: set.place.cardId,
      accountId: null,
      paymentMethod: "credit_card",
      dueDate: null,
      isSettled: null,
    });
  else if (set.place)
    Object.assign(values, {
      accountId: set.place.accountId,
      cardId: null,
      ...(rule.cardId ? { paymentMethod: "pix", isSettled: false } : {}),
    });
  return values;
}
const unsigned = (set: OpenhumisSet) => (set.amount ?? "").replace("-", "");

/**
 * Splits a repetition at one of its months. The months before keep as they are; that month (or it
 * and the next ones) gets `values`, or is dropped when they are null. Returns the rule that month
 * is in afterwards.
 */
async function carve(
  tx: Transaction,
  { rule, reference }: Pick<Occurrence, "rule" | "reference">,
  reach: "one" | "following",
  values: Partial<Rule> | null,
): Promise<Rule | null> {
  const dates = ruleDates(dated(rule), addMonths(reference, 13));
  const position = dates.indexOf(reference);
  const next = dates[position + 1];
  const shares = await tx
    .select({
      personId: recurringTransactionSplits.personId,
      amount: recurringTransactionSplits.amount,
    })
    .from(recurringTransactionSplits)
    .where(eq(recurringTransactionSplits.recurringRuleId, rule.id));
  const tagIds = await readRecurringRuleTagIds(tx, rule.id, rule.userId);

  type Part = { start: Date; end: Date | null; values: Partial<Rule>; here: boolean };
  const parts: Part[] = [];
  if (position > 0)
    parts.push({
      start: rule.startDate,
      end: toDate(addDays(reference, -1)),
      values: {},
      here: false,
    });
  if (values)
    parts.push({
      start: position > 0 ? toDate(reference) : rule.startDate,
      end: reach === "one" ? toDate(reference) : rule.endDate,
      values,
      here: true,
    });
  if (reach === "one" && next)
    parts.push({ start: toDate(next), end: rule.endDate, values: {}, here: false });

  // Months dropped take their payment with them.
  if (!values)
    await tx
      .delete(occurrences)
      .where(
        and(
          eq(occurrences.recurringSeriesId, rule.seriesId),
          reach === "one"
            ? eq(occurrences.purchaseDate, toDate(reference))
            : gte(occurrences.purchaseDate, toDate(reference)),
        ),
      );
  let found: Rule | null = null;
  // The last part first: the occurrences of the months it takes must leave the original rule.
  for (const [index, part] of [...parts.entries()].reverse()) {
    const columns = {
      ...part.values,
      startDate: part.start,
      endDate: part.end,
      updatedAt: new Date(),
    };
    let saved: Rule;
    if (index === 0) {
      const [updated] = await tx
        .update(rules)
        .set(columns)
        .where(eq(rules.id, rule.id))
        .returning();
      saved = updated as Rule;
    } else {
      const { id: _id, createdAt: _createdAt, ...copied } = rule;
      const [created] = await tx
        .insert(rules)
        .values({ ...copied, ...columns })
        .returning();
      saved = created as Rule;
      await replaceRecurringRuleTags(tx, saved.id, rule.userId, tagIds);
      if (shares.length)
        await tx
          .insert(recurringTransactionSplits)
          .values(
            shares.map((share) => ({ ...share, userId: rule.userId, recurringRuleId: saved.id })),
          );
      await tx
        .update(occurrences)
        .set({ recurringRuleId: saved.id })
        .where(
          and(
            eq(occurrences.recurringSeriesId, rule.seriesId),
            eq(occurrences.recurringRuleId, rule.id),
            gte(occurrences.purchaseDate, part.start),
            part.end ? lte(occurrences.purchaseDate, part.end) : undefined,
          ),
        );
    }
    if (part.values.amount && shares.length) await rescaleRule(tx, saved);
    if (part.here) found = saved;
  }
  if (!parts.length) {
    await tx.delete(rules).where(eq(rules.id, rule.id));
    await dropEmptySeries(tx, rule.seriesId);
  }
  return found;
}

async function rescaleRule(tx: Transaction, rule: Rule) {
  const shares = await tx
    .select({ id: recurringTransactionSplits.id, amount: recurringTransactionSplits.amount })
    .from(recurringTransactionSplits)
    .where(eq(recurringTransactionSplits.recurringRuleId, rule.id));
  if (!shares.length) return;
  for (const share of rescale(shares, rule.amount))
    await tx
      .update(recurringTransactionSplits)
      .set({ amount: share.amount })
      .where(eq(recurringTransactionSplits.id, share.id));
}

async function dropEmptySeries(tx: Transaction, seriesId: string) {
  await tx
    .delete(recurringTransactionSeries)
    .where(
      and(
        eq(recurringTransactionSeries.id, seriesId),
        sql`not exists (select 1 from ${rules} where ${rules.seriesId} = ${seriesId})`,
      ),
    );
}

async function updateOccurrence(
  tx: Transaction,
  occurrence: Occurrence,
  change: Operation<"update">,
) {
  const { rule, reference, leg } = occurrence;
  const { set } = change;
  const [state] = await tx
    .select()
    .from(occurrences)
    .where(
      and(
        eq(occurrences.recurringSeriesId, rule.seriesId),
        eq(occurrences.purchaseDate, toDate(reference)),
      ),
    );
  const values = await ruleValues(tx, rule, set, leg);
  const onCard = (values.cardId !== undefined ? values.cardId : rule.cardId) !== null;
  const currentDate = rule.cardId ? reference : onDueDay(reference, dated(rule).dueDate);
  const date = set.date ?? currentDate;
  const moved = Boolean(set.place && "moved" in set.place && set.place.moved);
  // A month on a day or invoice the repetition can't express leaves it, as an entry of its own
  // that keeps the id openhumis knows.
  const leaves = moved || (set.date && (onCard || date.slice(0, 7) !== reference.slice(0, 7)));
  if (leaves && rule.type === "transfer")
    throw new OpenhumisRefusal("Uma transferência que se repete só pode mudar de dia no mês dela.");
  const wasPaid = state?.isSettled ?? false;
  const paid = onCard
    ? false
    : set.paid === undefined
      ? wasPaid && { at: optionalDay(state?.settledDate ?? state?.boletoPaymentDate ?? null) }
      : set.paid;
  const paidAt = paid ? { at: paid.at ?? date } : false;
  if (leaves) {
    const merged = { ...rule, ...values };
    const settledAmount = wasPaid && !set.amount ? (state?.settledAmount ?? null) : null;
    const amount = settledAmount ?? merged.amount;
    await carve(tx, occurrence, "one", null);
    await tx.insert(transactions).values({
      id: change.id,
      userId: rule.userId,
      personId: rule.personId,
      type: merged.type,
      paymentMethod: merged.paymentMethod,
      name: merged.name,
      amount,
      settledAmount: paidAt ? amount : null,
      settledDate: paidAt ? toDate(paidAt.at) : null,
      purchaseDate: toDate(date),
      purchaseTime: set.time ?? null,
      period: onCard ? (change.period ?? date.slice(0, 7)) : date.slice(0, 7),
      accountId: merged.accountId,
      cardId: merged.cardId,
      categoryId: merged.categoryId,
      budgetBucket: merged.budgetBucket,
      excludeFromBudget: merged.excludeFromBudget,
      isSettled: onCard ? null : Boolean(paidAt),
      boletoPaymentDate: paidAt && merged.paymentMethod === "boleto" ? toDate(paidAt.at) : null,
      note: merged.note,
    });
    return;
  }
  if (set.date) values.dueDate = toDate(date);
  // Paid for another amount, or from another account, is a detail of the payment alone.
  const details = Object.keys(values).length > 0;
  const target = details ? await carve(tx, occurrence, "one", values) : rule;
  if (!target) return;
  if (set.paid !== undefined || (wasPaid && (set.amount || set.place)) || (wasPaid && onCard))
    await settleOccurrence(
      tx,
      wasPaid && !set.amount && state?.settledAmount && paidAt
        ? { ...target, amount: state.settledAmount }
        : target,
      reference,
      paidAt,
    );
}

/** The day openhumis shows a transaction on. */
function shownDate(row: Row, firstPeriod: string) {
  if (row.cardId)
    return row.seriesId
      ? addMonths(day(row.purchaseDate), monthsBetween(`${firstPeriod}-01`, `${row.period}-01`))
      : day(row.purchaseDate);
  const base = day(row.dueDate ?? row.purchaseDate);
  return addMonths(base, monthsBetween(base, `${row.period}-01`));
}

async function updateTransaction(
  tx: Transaction,
  row: Row,
  { set, period }: Operation<"update">,
): Promise<{ cardId: string; period: string } | null> {
  if (row.origin === "invoicePayment")
    throw new OpenhumisRefusal("Um pagamento de fatura não pode ser alterado.");
  const first = async (without = "") => {
    if (!row.seriesId) return row.period;
    const [result] = await tx
      .select({ period: min(transactions.period) })
      .from(transactions)
      .where(
        and(
          eq(transactions.seriesId, row.seriesId),
          without ? sql`${transactions.id} <> ${without}` : undefined,
        ),
      );
    return result?.period ?? row.period;
  };
  const date = set.date ?? shownDate(row, await first());
  const values: Partial<Row> = { updatedAt: new Date() };
  if (set.name !== undefined) values.name = set.name;
  if (set.note !== undefined) values.note = set.note;
  if (set.time !== undefined) values.purchaseTime = set.time;
  if (set.category) values.categoryId = await resolveCategory(tx, row.userId, set.category);
  if (set.amount) {
    values.amount = set.amount;
    if (row.settledAmount !== null) values.settledAmount = set.amount;
    if (row.type !== "transfer") values.type = set.amount.startsWith("-") ? "expense" : "income";
  }
  let cardId = row.cardId;
  if (set.place && "cardId" in set.place) {
    cardId = set.place.cardId;
    Object.assign(values, {
      cardId,
      accountId: null,
      paymentMethod: "credit_card",
      dueDate: null,
      boletoPaymentDate: null,
      isSettled: null,
      settledAmount: null,
      settledDate: null,
    });
  } else if (set.place) {
    cardId = null;
    Object.assign(values, {
      accountId: set.place.accountId,
      cardId: null,
      ...(row.cardId ? { paymentMethod: "pix", isSettled: false } : {}),
    });
  }
  if (cardId && (set.place || set.date)) {
    const month = period ?? row.period;
    values.period = month;
    const others = row.seriesId ? await first(row.id) : month;
    const start = others < month ? others : month;
    values.purchaseDate = toDate(
      row.seriesId ? addMonths(date, -monthsBetween(`${start}-01`, `${month}-01`)) : date,
    );
  } else if (!cardId && (set.date || (set.place && row.cardId))) {
    values[row.dueDate ? "dueDate" : "purchaseDate"] = toDate(date);
    values.period = date.slice(0, 7);
  }
  if (!cardId && set.paid !== undefined) {
    values.isSettled = Boolean(set.paid);
    const at = set.paid && row.type !== "transfer" ? toDate(set.paid.at ?? date) : null;
    values.settledDate = at;
    values.settledAmount = at ? (values.amount ?? row.settledAmount ?? row.amount) : null;
    values.boletoPaymentDate = at && row.paymentMethod === "boleto" ? at : null;
    if (!set.paid)
      await tx
        .delete(transactions)
        .where(
          and(
            eq(transactions.userId, row.userId),
            eq(transactions.lateChargeSourceTransactionId, row.id),
          ),
        );
  }
  await tx
    .update(transactions)
    .set(values)
    .where(and(eq(transactions.id, row.id), eq(transactions.userId, row.userId)));
  if (row.type === "transfer" && row.transferId && set.place && "accountId" in set.place)
    await tx
      .update(transactions)
      .set({
        [row.amount.startsWith("-") ? "sourceAccountId" : "destinationAccountId"]:
          set.place.accountId,
      })
      .where(and(eq(transactions.transferId, row.transferId), eq(transactions.userId, row.userId)));
  if (set.amount) {
    const shares = await tx
      .select({ id: transactionSplits.id, amount: transactionSplits.amount })
      .from(transactionSplits)
      .where(eq(transactionSplits.transactionId, row.id));
    if (shares.length)
      for (const share of rescale(shares, set.amount))
        await tx
          .update(transactionSplits)
          .set({
            amount: share.amount,
            settledAmount: sql`case when ${transactionSplits.settledAmount} is null then null else ${share.amount}::numeric end`,
          })
          .where(eq(transactionSplits.id, share.id));
  }
  // More to pay on an invoice already paid in full opens it again.
  const grew =
    set.amount && Number(set.amount) < Number(row.amount)
      ? true
      : Boolean(set.place || (values.period && values.period !== row.period));
  return cardId && grew ? { cardId, period: values.period ?? row.period } : null;
}

async function findTransaction(tx: Transaction, userId: string, id: string) {
  const [row] = await tx
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
    .for("update");
  return row;
}
const missing = () => new OpenhumisRefusal("Esse lançamento não existe mais no OpenMonetis.");

export async function updateEntry(userId: string, change: Operation<"update">) {
  const charged = await db.transaction(async (tx) => {
    const row = await findTransaction(tx, userId, change.id);
    if (row) return updateTransaction(tx, row, change);
    const occurrence = await findOccurrence(tx, userId, change.id);
    if (!occurrence) throw missing();
    await updateOccurrence(tx, occurrence, change);
    return null;
  });
  if (charged) await reopenPaidInvoicesForUser(charged.cardId, [charged.period], userId);
}

/** Changes a repetition from one of its months on. */
export async function updateFollowing(userId: string, change: Operation<"following">) {
  await db.transaction(async (tx) => {
    const occurrence = await findOccurrence(tx, userId, change.id);
    if (!occurrence) throw missing();
    const { rule, reference, leg } = occurrence;
    const from = toDate(reference);
    const later = (await rulesAfter(tx, rule, reference)).filter((item) => item.id !== rule.id);
    await carve(tx, occurrence, "following", await ruleValues(tx, rule, change.set, leg));
    for (const item of later) {
      const values = await ruleValues(tx, item, change.set, leg);
      const [saved] = await tx.update(rules).set(values).where(eq(rules.id, item.id)).returning();
      if (values.amount) await rescaleRule(tx, saved as Rule);
    }
    const paidLater = and(
      eq(occurrences.recurringSeriesId, rule.seriesId),
      gte(occurrences.purchaseDate, from),
      eq(occurrences.isSettled, true),
    );
    const { amount, place } = change.set;
    if (amount)
      await tx
        .update(occurrences)
        .set({ settledAmount: amount, settledAllocations: null })
        .where(paidLater);
    if (place && "accountId" in place)
      await tx.update(occurrences).set({ accountId: place.accountId }).where(paidLater);
  });
}

function rulesAfter(tx: Transaction, rule: Rule, reference: string) {
  return tx
    .select()
    .from(rules)
    .where(and(eq(rules.seriesId, rule.seriesId), gte(rules.startDate, toDate(reference))));
}

export async function deleteEntry(userId: string, id: string) {
  const found = await db.transaction(async (tx) => {
    const row = await findTransaction(tx, userId, id);
    if (row?.origin === "invoicePayment")
      throw new OpenhumisRefusal("Um pagamento de fatura só pode ser desfeito pela fatura.");
    if (row) return true;
    const occurrence = await findOccurrence(tx, userId, id);
    if (occurrence) await carve(tx, occurrence, "one", null);
    return false;
  });
  if (found) await deleteTransactionForUser(id, userId);
}

/** Ends a repetition: one of its months and every later one are gone. */
export async function endRepetition(userId: string, id: string) {
  await db.transaction(async (tx) => {
    const occurrence = await findOccurrence(tx, userId, id);
    if (!occurrence) return;
    const { rule, reference } = occurrence;
    const later = (await rulesAfter(tx, rule, reference)).filter((item) => item.id !== rule.id);
    if (later.length)
      await tx.delete(rules).where(
        inArray(
          rules.id,
          later.map((item) => item.id),
        ),
      );
    await carve(tx, occurrence, "following", null);
  });
}

export async function findInvoicePayment(userId: string, id: string) {
  const [payment] = await db
    .select({
      id: invoicePayments.id,
      cardId: invoicePayments.cardId,
      period: invoicePayments.period,
    })
    .from(invoicePayments)
    .where(and(eq(invoicePayments.id, id), eq(invoicePayments.userId, userId)));
  return payment ?? null;
}

export async function findCardAccount(userId: string, cardId: string) {
  const [card] = await db
    .select({ accountId: cards.accountId })
    .from(cards)
    .where(and(eq(cards.id, cardId), eq(cards.userId, userId)));
  return card?.accountId ?? null;
}
