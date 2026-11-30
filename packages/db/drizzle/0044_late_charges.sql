ALTER TYPE "public"."transaction_origin" ADD VALUE 'lateCharge';--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "late_charge_source_transaction_id" uuid;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "late_charge_source_occurrence_id" uuid;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_late_charge_source_occurrence_id_recurring_transaction_occurrences_id_fk" FOREIGN KEY ("late_charge_source_occurrence_id") REFERENCES "public"."recurring_transaction_occurrences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_late_charge_source_transaction_user_fk" FOREIGN KEY ("late_charge_source_transaction_id","user_id") REFERENCES "public"."transactions"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "transactions_late_charge_source_transaction_unique" ON "transactions" USING btree ("late_charge_source_transaction_id") WHERE "transactions"."late_charge_source_transaction_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "transactions_late_charge_source_occurrence_unique" ON "transactions" USING btree ("late_charge_source_occurrence_id") WHERE "transactions"."late_charge_source_occurrence_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_late_charge_single_source_check" CHECK (num_nonnulls("transactions"."late_charge_source_transaction_id", "transactions"."late_charge_source_occurrence_id") <= 1);--> statement-breakpoint
-- Fork: last in the user's own category order, instead of tied with the first one.
INSERT INTO "categories" ("user_id", "name", "type", "icon", "is_system", "position")
SELECT "user"."id", 'Juros e multas', 'expense', 'clock', false, (
  SELECT coalesce(max("siblings"."position") + 1, 0) FROM "categories" AS "siblings"
  WHERE "siblings"."user_id" = "user"."id"
    AND "siblings"."type" = 'expense'
    AND "siblings"."parent_id" IS NULL
)
FROM "user"
WHERE NOT EXISTS (
  SELECT 1 FROM "categories"
  WHERE "categories"."user_id" = "user"."id"
    AND "categories"."type" = 'expense'
    AND "categories"."parent_id" IS NULL
    AND lower(btrim("categories"."name")) = 'juros e multas'
);
