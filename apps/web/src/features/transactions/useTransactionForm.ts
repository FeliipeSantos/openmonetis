import type { TransactionInput, TransactionSuggestion } from "@openmonetis/validators/transactions";
import { useForm } from "@tanstack/react-form";
import { useImperativeHandle, useMemo, useState } from "react";
import { useIsMobile } from "@/hooks/useIsMobile";
import { showInvalidFormToast } from "@/lib/form-feedback";
import type { TransactionFormProps } from "./components/transaction-form.types";
import {
  getDefaultTransactionFormValues,
  getTransactionFormValuesFromTransaction,
  type TransactionFormValues,
  validateTransactionForm,
} from "./components/transaction-form.validation";
import type { TransactionRelatedRecordKind } from "./components/transaction-related-record-dialog";
import { useTransactionFormSubmission } from "./useTransactionFormSubmission";

export function useTransactionForm({
  accounts,
  cards,
  categories,
  people,
  transaction,
  mode = transaction ? "edit" : "create",
  defaultType = "expense",
  defaultPeriod,
  createDefaults,
  onCreate,
  onCreated,
  onSaved,
  ref,
}: TransactionFormProps) {
  const mobile = useIsMobile();

  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [pendingInstallmentUpdate, setPendingInstallmentUpdate] = useState<{
    data: TransactionInput;
    value: TransactionFormValues;
  } | null>(null);
  const [pendingRecurringUpdate, setPendingRecurringUpdate] = useState<TransactionInput | null>(
    null,
  );
  const [pendingPaidInvoiceCreate, setPendingPaidInvoiceCreate] = useState<TransactionInput | null>(
    null,
  );
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(mode !== "edit" && Boolean(transaction));
  const activeAccounts = useMemo(
    () => accounts.filter((account) => !account.isArchived),
    [accounts],
  );
  const activeCards = useMemo(() => cards.filter((card) => card.status === "active"), [cards]);
  const activePeople = useMemo(
    () => people.filter((person) => person.status === "active"),
    [people],
  );
  const adminPerson = activePeople.find((person) => person.role === "admin");
  const defaultValues = useMemo(
    () =>
      transaction
        ? getTransactionFormValuesFromTransaction(
            transaction,
            accounts,
            cards,
            people,
            mode === "copy" ? "copy" : "edit",
          )
        : getDefaultTransactionFormValues(
            accounts,
            cards,
            people,
            defaultType,
            defaultPeriod,
            createDefaults,
          ),
    [accounts, cards, createDefaults, defaultPeriod, defaultType, mode, people, transaction],
  );
  const [relatedAccountField, setRelatedAccountField] = useState<
    "accountId" | "sourceAccountId" | "destinationAccountId"
  >("accountId");
  const [relatedRecord, setRelatedRecord] = useState<TransactionRelatedRecordKind | null>(null);
  const {
    submit,
    persistTransactionCreate,
    persistTransactionUpdate,
    createTransaction,
    updateTransaction,
    updateRecurringRule,
  } = useTransactionFormSubmission({
    mode,
    transaction,
    onCreate,
    onCreated,
    onSaved,
    pendingFiles,
    setPendingFiles,
    setPendingRecurringUpdate,
    setPendingInstallmentUpdate,
    setPendingPaidInvoiceCreate,
    defaultValues,
    resetForm: () =>
      form.reset(
        getDefaultTransactionFormValues(
          accounts,
          cards,
          people,
          defaultType,
          defaultPeriod,
          createDefaults,
        ),
      ),
  });
  const form = useForm({
    defaultValues,
    onSubmitInvalid: showInvalidFormToast,
    validators: {
      onSubmit: validateTransactionForm,
    },
    onSubmit: submit,
  });

  useImperativeHandle(ref, () => ({
    hasUnsavedChanges: () => form.state.isDirty || pendingFiles.length > 0,
    isSubmitting: () => form.state.isSubmitting,
  }));

  function handleTypeChange(value: TransactionFormValues["type"]) {
    form.setFieldValue("type", value);
    form.setFieldValue("categoryId", "");
    if (value === "income") {
      form.setFieldValue("budgetBucket", null);
    }

    if (value === "transfer") {
      form.setFieldValue("paymentMethod", "bank_transfer");
      form.setFieldValue("condition", "single");
      form.setFieldValue("personId", adminPerson?.id ?? "");
      form.setFieldValue("isSettled", "false");
      form.setFieldValue("boletoPaymentDate", "");
      form.setFieldValue("splitShares", []);
      form.setFieldValue("accountId", "");
      form.setFieldValue("cardId", "");
      form.setFieldValue(
        "sourceAccountId",
        form.getFieldValue("sourceAccountId") || activeAccounts[0]?.id || "",
      );
      form.setFieldValue("destinationAccountId", "");
    }
  }

  function handlePersonChange(personId: string) {
    form.setFieldValue("personId", personId);
    if (
      adminPerson &&
      personId !== adminPerson.id &&
      !form.getFieldValue("splitShares").some((share) => share.personId === adminPerson.id)
    ) {
      form.setFieldValue("budgetBucket", null);
    }
  }

  function handlePaymentMethodChange(value: TransactionFormValues["paymentMethod"]) {
    form.setFieldValue("paymentMethod", value);

    if (value === "credit_card") {
      form.setFieldValue("accountId", "");
      form.setFieldValue("cardId", form.getFieldValue("cardId") || activeCards[0]?.id || "");
      form.setFieldValue("isSettled", "true");
      form.setFieldValue("boletoPaymentDate", "");
      return;
    }

    form.setFieldValue("cardId", "");
    form.setFieldValue("accountId", form.getFieldValue("accountId") || activeAccounts[0]?.id || "");
    form.setFieldValue("isSettled", "false");
    form.setFieldValue("boletoPaymentDate", "");
  }

  function handleCardChange(cardId: string) {
    if (cardId === form.getFieldValue("cardId")) return;
    form.setFieldValue("cardId", cardId);
    form.setFieldValue("invoicePeriod", "");
  }

  /**
   * Fills the form from a past transaction with the same description. Only records that still
   * exist and are active are used; date, repetition and splits keep their current values.
   */
  function applySuggestion(suggestion: TransactionSuggestion) {
    form.setFieldValue("name", suggestion.name);
    if (suggestion.amount > 0) form.setFieldValue("amount", String(suggestion.amount));
    if (suggestion.type === "transfer") {
      // Transfers only carry the two accounts; both must still be active and different.
      const source = activeAccounts.find((item) => item.id === suggestion.sourceAccountId);
      const destination = activeAccounts.find(
        (item) => item.id === suggestion.destinationAccountId,
      );
      if (source) form.setFieldValue("sourceAccountId", source.id);
      if (destination && destination.id !== source?.id) {
        form.setFieldValue("destinationAccountId", destination.id);
      }
      return;
    }
    const category = categories.find(
      (item) => item.id === suggestion.categoryId && item.type === form.getFieldValue("type"),
    );
    if (category) form.setFieldValue("categoryId", category.id);
    if (activePeople.some((person) => person.id === suggestion.personId)) {
      handlePersonChange(suggestion.personId);
    }
    const card = activeCards.find((item) => item.id === suggestion.cardId);
    const account = activeAccounts.find((item) => item.id === suggestion.accountId);
    if (suggestion.paymentMethod === "credit_card") {
      if (!card) return;
      handlePaymentMethodChange("credit_card");
      handleCardChange(card.id);
      return;
    }
    if (!suggestion.paymentMethod) return;
    handlePaymentMethodChange(suggestion.paymentMethod);
    if (account) form.setFieldValue("accountId", account.id);
  }

  return {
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
  };
}
