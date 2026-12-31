import type { AccountOutput } from "@openmonetis/validators/accounts";
import type { CardOutput } from "@openmonetis/validators/cards";
import type { CategoryOutput } from "@openmonetis/validators/categories";
import type { TransactionSuggestion } from "@openmonetis/validators/transactions";
import type { ReactNode } from "react";
import { MobileDatePicker as DatePicker } from "@/components/forms/mobile-date-picker";
import { MobileSelect as Select } from "@/components/forms/mobile-select";
import { MobileSelectContent as SelectContent } from "@/components/forms/mobile-select-content";
import { MobileTimePicker as TimePicker } from "@/components/forms/mobile-time-picker";
import { SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  getCategoryLabel,
  getCategorySelectionError,
  getSubcategoryOptions,
  missingSubcategoryMessage,
  noSubcategoriesNotice,
} from "@/features/categories/categories.presentation";
import { CategoryPicker } from "@/features/categories/components/category-picker";
import { SubcategoryPicker } from "@/features/categories/components/subcategory-picker";
import {
  getTransactionDateLabel,
  getTransactionDateRowClassName,
  getTransactionSuggestionDetail,
  transactionTypeLabels,
} from "../transactions.presentation";
import type { useTransactionForm } from "../useTransactionForm";
import { EstablishmentInput } from "./establishment-input";
import { FieldShell, FieldShellControl } from "./transaction-field-shell";
import {
  getTransactionFormErrorMessage,
  type TransactionFormValues,
  validateTransactionName,
} from "./transaction-form.validation";
import { TransactionTypeOption } from "./transaction-type-option";
export function TransactionBasicFields({
  mobile,
  setRelatedRecord,
  form,
  handleTypeChange,
  lockType,
  showTypeSelector,
  suggestionsLoading,
  suggestions,
  onSelectSuggestion,
  accounts,
  cards,
  values,
  isSubmitting,
  isTransfer,
  isSeriesEdit,
  visibleCategories,
  amountField,
}: {
  mobile: ReturnType<typeof useTransactionForm>["mobile"];
  setRelatedRecord: ReturnType<typeof useTransactionForm>["setRelatedRecord"];
  form: ReturnType<typeof useTransactionForm>["form"];
  handleTypeChange: ReturnType<typeof useTransactionForm>["handleTypeChange"];
  lockType: boolean;
  showTypeSelector: boolean;
  suggestionsLoading: boolean;
  suggestions: TransactionSuggestion[];
  onSelectSuggestion: ReturnType<typeof useTransactionForm>["applySuggestion"];
  accounts: AccountOutput[];
  cards: CardOutput[];
  values: TransactionFormValues;
  isSubmitting: boolean;
  isTransfer: boolean;
  isSeriesEdit: boolean;
  visibleCategories: CategoryOutput[];
  amountField: ReactNode;
}) {
  const categoryLabels = new Map(
    visibleCategories.map((category) => [category.id, getCategoryLabel(category)]),
  );
  // Recurring rules repeat by date only, so they carry no purchase time.
  const showTime = values.condition !== "recurring";
  return (
    <section className="grid gap-4">
      <form.Field
        name="name"
        validators={{ onChange: ({ value }) => validateTransactionName(value) }}
      >
        {(field) => (
          <FieldShell
            error={getTransactionFormErrorMessage("name", field.state.meta.errors)}
            label="Descrição"
          >
            <EstablishmentInput
              describe={(suggestion) =>
                getTransactionSuggestionDetail(suggestion, {
                  category: categoryLabels.get(suggestion.categoryId ?? ""),
                  card: cards.find((card) => card.id === suggestion.cardId)?.name,
                  account: accounts.find((account) => account.id === suggestion.accountId)?.name,
                  sourceAccount: accounts.find(
                    (account) => account.id === suggestion.sourceAccountId,
                  )?.name,
                  destinationAccount: accounts.find(
                    (account) => account.id === suggestion.destinationAccountId,
                  )?.name,
                })
              }
              disabled={isSubmitting}
              invalid={field.state.meta.errors.length > 0}
              loading={suggestionsLoading}
              onSelectSuggestion={onSelectSuggestion}
              suggestions={suggestions}
              type={values.type}
              maxLength={160}
              onBlur={field.handleBlur}
              onChange={field.handleChange}
              placeholder={isTransfer ? "Ex.: Transferência para reserva" : "Ex.: Restaurante"}
              value={field.state.value}
            />
          </FieldShell>
        )}
      </form.Field>

      {mobile ? amountField : null}

      <div className={getTransactionDateRowClassName({ mobile: Boolean(mobile), showTime })}>
        <form.Field name="purchaseDate">
          {(field) => (
            <FieldShell
              error={getTransactionFormErrorMessage("purchaseDate", field.state.meta.errors)}
              label={getTransactionDateLabel(values.type, values.condition)}
            >
              <FieldShellControl withOwnText>
                <DatePicker
                  aria-invalid={field.state.meta.errors.length > 0}
                  disabled={isSubmitting}
                  onChange={field.handleChange}
                  value={field.state.value}
                />
              </FieldShellControl>
            </FieldShell>
          )}
        </form.Field>

        {showTime ? (
          <form.Field name="purchaseTime">
            {(field) => (
              <FieldShell
                error={getTransactionFormErrorMessage("purchaseTime", field.state.meta.errors)}
                label="Horário"
              >
                <TimePicker
                  aria-invalid={field.state.meta.errors.length > 0}
                  aria-label="Horário (opcional)"
                  disabled={isSubmitting}
                  onChange={field.handleChange}
                  value={field.state.value}
                />
              </FieldShell>
            )}
          </form.Field>
        ) : null}

        {!mobile ? amountField : null}
      </div>

      {showTypeSelector && !isSeriesEdit ? (
        <form.Field name="type">
          {(field) => (
            <FieldShell
              error={getTransactionFormErrorMessage("type", field.state.meta.errors)}
              label="Tipo de transação"
            >
              <Select
                disabled={isSubmitting || lockType}
                onValueChange={(value) => handleTypeChange(value as TransactionFormValues["type"])}
                value={field.state.value}
              >
                <FieldShellControl>
                  <SelectTrigger
                    className="w-full"
                    aria-invalid={field.state.meta.errors.length > 0}
                  >
                    <SelectValue placeholder="Selecione">
                      <TransactionTypeOption type={field.state.value} />
                    </SelectValue>
                  </SelectTrigger>
                </FieldShellControl>
                <SelectContent>
                  {Object.keys(transactionTypeLabels).map((value) => (
                    <SelectItem key={value} value={value}>
                      <TransactionTypeOption type={value as TransactionFormValues["type"]} />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldShell>
          )}
        </form.Field>
      ) : null}

      {!isTransfer ? (
        <form.Field
          name="categoryId"
          validators={{
            onSubmit: ({ value }) => getCategorySelectionError(visibleCategories, value),
            // After a failed save the message follows the choice, so it clears once fixed.
            onChange: ({ value, fieldApi }) =>
              fieldApi.form.state.submissionAttempts > 0
                ? getCategorySelectionError(visibleCategories, value)
                : undefined,
          }}
        >
          {(field) => {
            const error = getTransactionFormErrorMessage("categoryId", field.state.meta.errors);
            const subcategoryError = error === missingSubcategoryMessage ? error : undefined;
            const categoryError = subcategoryError ? undefined : error;
            const { parent, options } = getSubcategoryOptions(visibleCategories, field.state.value);
            const withoutSubcategories = Boolean(parent && !parent.parentId && !options.length);
            return (
              <div className="grid gap-4 sm:grid-cols-2">
                <FieldShell error={categoryError} label="Categoria">
                  <CategoryPicker
                    categories={visibleCategories}
                    value={field.state.value}
                    onChange={field.handleChange}
                    onCreate={() => setRelatedRecord("category")}
                    disabled={isSubmitting}
                    invalid={Boolean(categoryError)}
                    rootsOnly
                  />
                </FieldShell>
                <FieldShell error={subcategoryError} label="Subcategoria">
                  <SubcategoryPicker
                    categories={visibleCategories}
                    value={field.state.value}
                    onChange={field.handleChange}
                    onCreate={() => setRelatedRecord("subcategory")}
                    disabled={isSubmitting}
                    invalid={Boolean(subcategoryError)}
                  />
                  {withoutSubcategories ? (
                    <p className="text-muted-foreground text-xs">{noSubcategoriesNotice}</p>
                  ) : null}
                </FieldShell>
              </div>
            );
          }}
        </form.Field>
      ) : null}
    </section>
  );
}
