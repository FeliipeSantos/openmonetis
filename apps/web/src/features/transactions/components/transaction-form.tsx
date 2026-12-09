import { invoicePaymentCategoryName } from "@openmonetis/domain/categories";
import { MobileFormState } from "@/components/forms/mobile-form-state";
import {
  getMainCategoryId,
  sortCategoryOptions,
} from "@/features/categories/categories.presentation";
import { useTransactionForm } from "../useTransactionForm";
import { TransactionAdvancedFields } from "./transaction-advanced-fields";
import { TransactionAmountField } from "./transaction-amount-field";
import { TransactionBasicFields } from "./transaction-basic-fields";
import { TransactionDueDateField } from "./transaction-due-date-field";
import type { TransactionFormProps } from "./transaction-form.types";
import { TransactionFormActions } from "./transaction-form-actions";
import { TransactionFormScopeDialogs } from "./transaction-form-scope-dialogs";
import { TransactionInstallmentAmountModeField } from "./transaction-installment-amount-mode-field";
import { TransactionPaymentFields } from "./transaction-payment-fields";
import { TransactionPeopleFields } from "./transaction-people-fields";
import { TransactionRelatedRecordDialog } from "./transaction-related-record-dialog";
import { TransactionScheduleFields } from "./transaction-schedule-fields";
import { TransactionSettlementField } from "./transaction-settlement-field";
import { TransactionStartInstallmentField } from "./transaction-start-installment-field";

export type { TransactionFormHandle } from "./transaction-form.types";

export function TransactionForm({
  accounts,
  cards,
  categories,
  people,
  transaction,
  mode = transaction ? "edit" : "create",
  defaultType = "expense",
  defaultPeriod,
  createDefaults,
  allowedConditions,
  lockType = false,
  showTypeSelector = false,
  submitLabel,
  attachmentBusy = false,
  suggestions = [],
  suggestionsLoading = false,
  onAttachmentBusyChange,
  onCreate,
  onCreated,
  onSaved,
  onCancel,
  ref,
}: TransactionFormProps) {
  const {
    mobile,
    updateTransaction,
    updateRecurringRule,
    pendingFiles,
    setPendingFiles,
    pendingInstallmentUpdate,
    setPendingInstallmentUpdate,
    pendingRecurringUpdate,
    setPendingRecurringUpdate,
    pendingPaidInvoiceCreate,
    setPendingPaidInvoiceCreate,
    persistTransactionCreate,
    createTransaction,
    isAdvancedOpen,
    setIsAdvancedOpen,
    activeAccounts,
    activeCards,
    activePeople,
    relatedAccountField,
    setRelatedAccountField,
    relatedRecord,
    setRelatedRecord,
    form,
    persistTransactionUpdate,
    handleTypeChange,
    handlePersonChange,
    handlePaymentMethodChange,
    handleCardChange,
    applySuggestion,
  } = useTransactionForm({
    accounts,
    cards,
    categories,
    people,
    transaction,
    mode,
    defaultType,
    defaultPeriod,
    createDefaults,
    allowedConditions,
    lockType,
    showTypeSelector,
    submitLabel,
    attachmentBusy,
    suggestions,
    suggestionsLoading,
    onAttachmentBusyChange,
    onCreate,
    onCreated,
    onSaved,
    onCancel,
    ref,
  });
  return (
    <>
      <form
        data-mobile-page-form
        noValidate
        aria-busy={attachmentBusy || undefined}
        className="flex min-h-0 flex-1 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void form.handleSubmit();
        }}
      >
        <form.Subscribe
          selector={(state) => ({
            isDirty: !state.isDefaultValue,
            isSubmitting: state.isSubmitting,
          })}
        >
          {(state) => <MobileFormState {...state} />}
        </form.Subscribe>
        <form.Subscribe
          selector={(state) => ({
            isDirty: state.isDirty,
            isSubmitting: state.isSubmitting,
            values: state.values,
          })}
        >
          {({ isDirty, isSubmitting, values }) => {
            const isTransfer = values.type === "transfer";
            const isSplitBetweenPeople = values.splitShares.length >= 2;
            const isSeriesEdit =
              mode === "edit" &&
              Boolean(
                transaction && (transaction.condition === "installment" || transaction.isRecurring),
              );
            const isCreditCard = values.paymentMethod === "credit_card";
            const isBoleto = values.paymentMethod === "boleto";
            const visibleCategories = sortCategoryOptions(
              categories.filter(
                (category) =>
                  category.type === values.type &&
                  !(category.isSystem && category.name === invoicePaymentCategoryName),
              ),
            );
            const installmentCount = Number(values.installmentCount);
            const startInstallment = Number(values.startInstallment);
            const showStartInstallment = values.condition === "installment" && mode !== "edit";

            const amountField = <TransactionAmountField form={form} isSubmitting={isSubmitting} />;

            return (
              <>
                <div
                  data-mobile-form-body
                  className="-ml-1 -mr-3 flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto pr-3 pl-1"
                >
                  <TransactionBasicFields
                    mobile={mobile}
                    setRelatedRecord={setRelatedRecord}
                    form={form}
                    handleTypeChange={handleTypeChange}
                    lockType={lockType}
                    showTypeSelector={showTypeSelector}
                    suggestionsLoading={suggestionsLoading}
                    suggestions={suggestions}
                    onSelectSuggestion={applySuggestion}
                    accounts={activeAccounts}
                    cards={activeCards}
                    values={values}
                    isSubmitting={isSubmitting}
                    isTransfer={isTransfer}
                    isSeriesEdit={isSeriesEdit}
                    visibleCategories={visibleCategories}
                    amountField={amountField}
                  />

                  <TransactionPeopleFields
                    activePeople={activePeople}
                    setRelatedRecord={setRelatedRecord}
                    form={form}
                    handlePersonChange={handlePersonChange}
                    values={values}
                    isSubmitting={isSubmitting}
                    isTransfer={isTransfer}
                    isSplitBetweenPeople={isSplitBetweenPeople}
                  />

                  <section className="grid gap-4">
                    <TransactionPaymentFields
                      activeAccounts={activeAccounts}
                      activeCards={activeCards}
                      setRelatedAccountField={setRelatedAccountField}
                      setRelatedRecord={setRelatedRecord}
                      form={form}
                      handlePaymentMethodChange={handlePaymentMethodChange}
                      handleCardChange={handleCardChange}
                      values={values}
                      isSubmitting={isSubmitting}
                      isTransfer={isTransfer}
                      isSeriesEdit={isSeriesEdit}
                      isCreditCard={isCreditCard}
                    />

                    <TransactionDueDateField
                      form={form}
                      isSubmitting={isSubmitting}
                      visible={values.type === "expense" && !isCreditCard}
                    />

                    <TransactionScheduleFields
                      pendingFiles={pendingFiles}
                      setPendingFiles={setPendingFiles}
                      form={form}
                      transaction={transaction}
                      allowedConditions={allowedConditions}
                      values={values}
                      isSubmitting={isSubmitting}
                      isTransfer={isTransfer}
                      isSeriesEdit={isSeriesEdit}
                    />

                    {mode !== "edit" &&
                    !isTransfer &&
                    !isSeriesEdit &&
                    values.condition === "installment" ? (
                      <TransactionInstallmentAmountModeField
                        form={form}
                        isSubmitting={isSubmitting}
                      />
                    ) : null}

                    <TransactionSettlementField
                      form={form}
                      transaction={transaction}
                      mode={mode}
                      values={values}
                      isSubmitting={isSubmitting}
                      isTransfer={isTransfer}
                      isCreditCard={isCreditCard}
                      isBoleto={isBoleto}
                    />
                  </section>

                  <TransactionStartInstallmentField
                    form={form}
                    isSubmitting={isSubmitting}
                    isTransfer={isTransfer}
                    showStartInstallment={showStartInstallment}
                    installmentCount={installmentCount}
                    startInstallment={startInstallment}
                  />

                  <TransactionAdvancedFields
                    accounts={accounts}
                    categories={categories}
                    people={people}
                    pendingFiles={pendingFiles}
                    setPendingFiles={setPendingFiles}
                    isAdvancedOpen={isAdvancedOpen}
                    setIsAdvancedOpen={setIsAdvancedOpen}
                    form={form}
                    transaction={transaction}
                    onAttachmentBusyChange={onAttachmentBusyChange}
                    mode={mode}
                    values={values}
                    isSubmitting={isSubmitting}
                  />
                </div>

                <TransactionFormActions
                  transaction={transaction}
                  attachmentBusy={attachmentBusy}
                  onCancel={onCancel}
                  submitLabel={submitLabel}
                  mode={mode}
                  values={values}
                  isDirty={isDirty}
                  isSubmitting={isSubmitting}
                />
              </>
            );
          }}
        </form.Subscribe>
        <TransactionFormScopeDialogs
          pendingInstallmentUpdate={pendingInstallmentUpdate}
          setPendingInstallmentUpdate={setPendingInstallmentUpdate}
          pendingRecurringUpdate={pendingRecurringUpdate}
          setPendingRecurringUpdate={setPendingRecurringUpdate}
          pendingPaidInvoiceCreate={pendingPaidInvoiceCreate}
          setPendingPaidInvoiceCreate={setPendingPaidInvoiceCreate}
          persistTransactionCreate={persistTransactionCreate}
          createTransaction={createTransaction}
          persistTransactionUpdate={persistTransactionUpdate}
          updateTransaction={updateTransaction}
          updateRecurringRule={updateRecurringRule}
          transaction={transaction}
          onSaved={onSaved}
        />{" "}
      </form>
      <form.Subscribe
        selector={(state) => ({ type: state.values.type, categoryId: state.values.categoryId })}
      >
        {({ type, categoryId }) => (
          <TransactionRelatedRecordDialog
            kind={relatedRecord}
            categoryType={type === "income" ? "income" : "expense"}
            categoryParentId={getMainCategoryId(categories, categoryId)}
            accounts={accounts}
            onClose={() => setRelatedRecord(null)}
            onCreated={(kind, id) => {
              if (kind === "card") handleCardChange(id);
              else
                form.setFieldValue(
                  kind === "account"
                    ? relatedAccountField
                    : kind === "person"
                      ? "personId"
                      : "categoryId",
                  id,
                );
              setRelatedRecord(null);
            }}
          />
        )}
      </form.Subscribe>
    </>
  );
}
