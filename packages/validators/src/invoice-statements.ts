import { z } from "@hono/zod-openapi";
import { CardOutputSchema } from "./cards";

const periodSchema = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);

export const InvoiceStatementParamsSchema = z.object({
  cardId: z.uuid().openapi({ param: { name: "cardId", in: "path" } }),
  period: periodSchema.openapi({ param: { name: "period", in: "path" } }),
});

export const InvoiceStatementEntryOutputSchema = z
  .object({
    kind: z.enum(["charge", "advancePayment"]),
    time: z.string().nullable(),
    name: z.string().nullable(),
    currentInstallment: z.number().int().positive().nullable(),
    installmentCount: z.number().int().positive().nullable(),
    categoryName: z.string().nullable(),
    tagNames: z.array(z.string()),
    amount: z.number().openapi({
      description: "Positive for what adds to the invoice; negative for credits and advances.",
    }),
  })
  .openapi("InvoiceStatementEntry");

export const InvoiceStatementOutputSchema = z
  .object({
    period: periodSchema,
    cardName: z.string(),
    cardLogo: z.string().nullable(),
    cardBrand: CardOutputSchema.shape.brand,
    ownerName: z.string().nullable(),
    closingDate: z.iso.date(),
    dueDate: z.iso.date(),
    totalAmount: z.number(),
    recurringAmount: z.number(),
    installmentAmount: z.number(),
    variableAmount: z.number(),
    advancePaymentAmount: z.number().nonnegative(),
    days: z.array(
      z.object({
        date: z.iso.date(),
        entries: z.array(InvoiceStatementEntryOutputSchema),
        netAmount: z.number(),
        runningAmount: z.number(),
      }),
    ),
  })
  .openapi("InvoiceStatement");

export type InvoiceStatementEntryOutput = z.infer<typeof InvoiceStatementEntryOutputSchema>;
export type InvoiceStatementOutput = z.infer<typeof InvoiceStatementOutputSchema>;
