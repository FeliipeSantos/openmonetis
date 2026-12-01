import type { InvoiceStatementOutput } from "@openmonetis/validators/invoice-statements";
import { requestApiWithResponseMessage as request } from "@/lib/api-client";

export function getInvoiceStatement(cardId: string, period: string) {
  return request<InvoiceStatementOutput>(`/invoice-statements/${cardId}/${period}`);
}
