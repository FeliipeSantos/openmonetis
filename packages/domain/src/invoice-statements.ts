import type { TransactionCondition } from "./transactions";

export type InvoiceStatementCharge = {
  id: string;
  date: string;
  time: string | null;
  name: string;
  condition: TransactionCondition;
  /** Signed like a transaction: negative for a purchase, positive for a refund or credit. */
  amount: number;
};

export type InvoiceStatementPayment = { id: string; paidAt: string; amount: number };

export type InvoiceStatementEntry<T> =
  | { kind: "charge"; amount: number; charge: T }
  | { kind: "advancePayment"; amount: number; payment: InvoiceStatementPayment };

export type InvoiceStatementDay<T> = {
  date: string;
  entries: InvoiceStatementEntry<T>[];
  /** What the day added to the invoice (negative when it took more off than it added). */
  netAmount: number;
  /** Invoice accumulated from the oldest day up to this one. */
  runningAmount: number;
};

const toCents = (amount: number) => Math.round(amount * 100);
const sumCents = (entries: readonly { amount: number }[]) =>
  entries.reduce((total, entry) => total + toCents(entry.amount), 0);

/**
 * The invoice as a statement, newest day first. Amounts read as a debt: positive for what adds to
 * the invoice. A payment made until the closing date is an advance and takes part of the invoice
 * off; one made afterwards settles what was billed, so it is not part of it.
 */
export function buildInvoiceStatement<T extends InvoiceStatementCharge>(input: {
  charges: readonly T[];
  payments: readonly InvoiceStatementPayment[];
  closingDate: string;
}) {
  const entriesByDate = new Map<string, InvoiceStatementEntry<T>[]>();
  const add = (date: string, entry: InvoiceStatementEntry<T>) => {
    const entries = entriesByDate.get(date);
    if (entries) entries.push(entry);
    else entriesByDate.set(date, [entry]);
  };
  const advances = input.payments.filter((payment) => payment.paidAt <= input.closingDate);
  for (const payment of advances)
    add(payment.paidAt, { kind: "advancePayment", amount: -payment.amount, payment });
  const charges = [...input.charges].sort(
    (left, right) =>
      (right.time ?? "").localeCompare(left.time ?? "") ||
      left.name.localeCompare(right.name, "pt-BR") ||
      left.id.localeCompare(right.id),
  );
  for (const charge of charges)
    add(charge.date, { kind: "charge", amount: -charge.amount, charge });

  let runningCents = 0;
  const days = [...entriesByDate.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, entries]): InvoiceStatementDay<T> => {
      const netCents = sumCents(entries);
      runningCents += netCents;
      return { date, entries, netAmount: netCents / 100, runningAmount: runningCents / 100 };
    })
    .reverse();
  const totalOf = (condition: TransactionCondition) =>
    (0 - sumCents(input.charges.filter((charge) => charge.condition === condition))) / 100;

  return {
    days,
    totalAmount: runningCents / 100,
    recurringAmount: totalOf("recurring"),
    installmentAmount: totalOf("installment"),
    variableAmount: totalOf("single"),
    advancePaymentAmount: sumCents(advances) / 100,
  };
}
