import type {
  InvoiceStatementEntryOutput,
  InvoiceStatementOutput,
} from "@openmonetis/validators/invoice-statements";

const monthNames = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
] as const;

export type StatementRow =
  | {
      kind: "entry";
      date: string;
      name: string;
      category: string;
      subcategory: string;
      card: string;
      tags: string;
      amount: number;
      /** Takes part of the invoice off: refunds, credits and advance payments. */
      credit: boolean;
    }
  | { kind: "day"; label: string; amount: number; credit: boolean }
  | { kind: "total"; label: string; amount: number };

/** "R$ 1.234,56"; a credit is told apart by its colour, so it carries no sign. */
export function formatStatementMoney(amount: number) {
  const [whole, cents] = Math.abs(amount).toFixed(2).split(".");
  return `R$ ${whole.replace(/\B(?=(\d{3})+$)/g, ".")},${cents}`;
}

/** "08 de novembro" from "2026-11-08". */
export function formatStatementDayMonth(date: string) {
  const [, month, day] = date.split("-");
  return `${day} de ${monthNames[Number(month) - 1]}`;
}

/** "30/11/26 14:43", in Brazil's time. */
export function formatStatementGeneratedAt(date: Date) {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
    .format(date)
    .replace(",", "");
}

/** Where the default category list files an advance payment, which has no category of its own. */
const advancePaymentCategory = "Cartões de crédito › Adiantamento fatura";

function formatEntryDate(date: string, time: string | null) {
  const [year, month, day] = date.split("-");
  return [`${day}/${month}/${year.slice(2)}`, time].filter(Boolean).join(" ");
}

function formatEntryName(entry: InvoiceStatementEntryOutput) {
  if (entry.kind === "advancePayment") return "Pagamento antecipado";
  const installment =
    entry.currentInstallment && entry.installmentCount
      ? `${entry.currentInstallment}/${entry.installmentCount}`
      : null;
  return [entry.name, installment].filter(Boolean).join(" ");
}

/**
 * The table in blocks that stay on the same page: each entry alone, except the day's last one,
 * which the two closing lines of the day never leave.
 */
export function buildStatementRows(statement: InvoiceStatementOutput): StatementRow[][] {
  return statement.days.flatMap((day) => {
    const entries = day.entries.map((entry): StatementRow => {
      const [category = "", subcategory = ""] = (
        entry.kind === "advancePayment" ? advancePaymentCategory : (entry.categoryName ?? "")
      ).split(" › ");
      return {
        kind: "entry",
        date: formatEntryDate(day.date, entry.time),
        name: formatEntryName(entry),
        category,
        subcategory,
        card: statement.cardName,
        tags: entry.tagNames.join(", "),
        amount: entry.amount,
        credit: entry.amount < 0,
      };
    });
    const closing: StatementRow[] = [
      {
        kind: "day",
        label: day.netAmount < 0 ? "Entradas" : "Saídas",
        amount: day.netAmount,
        credit: day.netAmount < 0,
      },
      { kind: "total", label: "Fatura", amount: day.runningAmount },
    ];
    return [...entries.slice(0, -1).map((entry) => [entry]), [...entries.slice(-1), ...closing]];
  });
}

/** "fatura-nubank-croma-2026-12.pdf". */
export function getStatementFileName(
  statement: Pick<InvoiceStatementOutput, "cardName" | "period">,
) {
  const name = statement.cardName
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return ["fatura", name, statement.period].filter(Boolean).join("-").concat(".pdf");
}
