import { z } from "zod";

const date = z.iso.date();
const period = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);
const id = z.uuid();
const unsigned = z.string().regex(/^\d{1,10}\.\d{2}$/);
const name = z.string().trim().min(1).max(160);
const note = z.string().max(2000).nullable();
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable();

const category = z.object({
  kind: z.enum(["income", "expense"]),
  id: id.optional(),
  name: z.string().trim().min(1).max(120),
  subcategory: z.string().trim().min(1).max(120).nullable(),
});

const entry = z.object({
  id,
  kind: z.enum(["income", "expense"]),
  name,
  amount: unsigned,
  date,
  time,
  category,
  note,
  accountId: id.nullable(),
  cardId: id.nullable(),
  period,
  paid: z.boolean(),
  paidAt: date.nullable(),
  installment: z.number().int().min(1).nullable(),
  installments: z.number().int().min(2).nullable(),
});

const set = z.object({
  name: name.optional(),
  /** Signed: an expense is negative. */
  amount: z
    .string()
    .regex(/^-?\d{1,10}\.\d{2}$/)
    .optional(),
  date: date.optional(),
  time: time.optional(),
  category: category.optional(),
  note: note.optional(),
  place: z
    .union([
      z.object({ cardId: id, moved: z.boolean().optional() }),
      z.object({ accountId: id.nullable() }),
    ])
    .optional(),
  paid: z.union([z.literal(false), z.object({ at: date.nullable() })]).optional(),
});

const change = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("create"),
    entries: z.array(entry).min(1).max(120),
    seriesId: id.nullable(),
    transferId: id.nullable(),
  }),
  z.object({
    op: z.literal("repeat"),
    seriesId: id,
    anchorDate: date,
    endDate: date.nullable(),
    entry,
    paid: z.array(z.object({ date, at: date.nullable() })).max(400),
  }),
  z.object({ op: z.literal("update"), id, period: period.nullable(), set }),
  z.object({ op: z.literal("following"), id, period: period.nullable(), set }),
  z.object({ op: z.literal("delete"), id }),
  z.object({ op: z.literal("end"), id }),
  z.object({
    op: z.literal("pay"),
    id,
    transactionId: id,
    cardId: id,
    period,
    amount: unsigned,
    paidAt: date,
    accountId: id.nullable(),
  }),
  z.object({ op: z.literal("unpay"), id }),
  z.object({
    op: z.literal("settle"),
    cardId: id,
    period,
    paidAt: date,
    accountId: id.nullable(),
  }),
  z.object({ op: z.literal("reopen"), cardId: id, period }),
]);

/** What openhumis sends when something is changed there ("openhumis-changes-1"). */
export const openhumisChangesSchema = z.object({
  format: z.literal("openhumis-changes-1"),
  accounts: z
    .array(
      z.object({
        id,
        name: z.string().trim().min(1).max(120),
        type: z.enum(["checking", "savings", "investment", "cash", "other"]),
      }),
    )
    .max(200),
  cards: z
    .array(
      z.object({
        id,
        name: z.string().trim().min(1).max(120),
        brand: z.string().max(20),
        limit: unsigned.nullable(),
        closingDay: z.number().int().min(1).max(31),
        dueDay: z.number().int().min(1).max(31),
        accountId: id.nullable(),
      }),
    )
    .max(200),
  changes: z.array(change).max(5000),
});

export type OpenhumisChanges = z.infer<typeof openhumisChangesSchema>;
export type OpenhumisChange = OpenhumisChanges["changes"][number];
export type OpenhumisEntry = z.infer<typeof entry>;
export type OpenhumisSet = z.infer<typeof set>;
export type OpenhumisCategory = z.infer<typeof category>;
