import { pool } from "@openmonetis/db";

/**
 * One account's finances in the format openhumis imports ("openmonetis-finance-1"). Must stay
 * equal to scripts/openmonetis-export.sql in the openhumis repository.
 */
const exportSql = `
SELECT json_build_object(
  'format', 'openmonetis-finance-1',
  'accounts', (SELECT coalesce(json_agg(json_build_object('id', id, 'name', name, 'type', type, 'logo', logo) ORDER BY created_at), '[]')
    FROM financial_accounts WHERE user_id = $1::uuid),
  'cards', (SELECT coalesce(json_agg(json_build_object('id', id, 'name', name, 'brand', brand, 'logo', logo, 'accountId', account_id,
      'limit', "limit"::text, 'closingDay', closing_day, 'closingOffsetDays', closing_offset_days, 'closingOffsetMode', closing_offset_mode,
      'closingDayNext', closing_day_purchases_next_invoice, 'dueDay', due_day) ORDER BY created_at), '[]')
    FROM cards WHERE user_id = $1::uuid),
  'categories', (SELECT coalesce(json_agg(json_build_object('id', id, 'name', name, 'type', type, 'parentId', parent_id, 'icon', icon)), '[]')
    FROM categories WHERE user_id = $1::uuid),
  'people', (SELECT coalesce(json_agg(json_build_object('id', id, 'name', name, 'external', role = 'external')), '[]')
    FROM people WHERE user_id = $1::uuid),
  'transactions', (SELECT coalesce(json_agg(json_build_object('id', id, 'type', type, 'origin', origin, 'name', name, 'amount', amount::text,
      'settledAmount', settled_amount::text, 'settledDate', coalesce(settled_date, boleto_payment_date), 'purchaseDate', purchase_date,
      'time', purchase_time, 'period', period, 'dueDate', due_date, 'accountId', account_id, 'cardId', card_id, 'categoryId', category_id,
      'personId', person_id, 'installment', current_installment, 'installments', installment_count, 'seriesId', series_id,
      'transferId', transfer_id, 'settled', coalesce(is_settled, false), 'note', note) ORDER BY purchase_date, created_at), '[]')
    FROM transactions WHERE user_id = $1::uuid),
  'rules', (SELECT coalesce(json_agg(json_build_object('id', id, 'seriesId', series_id, 'type', type, 'name', name, 'amount', amount::text,
      'anchorDate', anchor_date, 'startDate', start_date, 'endDate', end_date, 'recurrenceEndDate', recurrence_end_date,
      'frequency', frequency, 'status', status, 'accountId', account_id, 'cardId', card_id, 'categoryId', category_id, 'personId', person_id,
      'sourceAccountId', source_account_id, 'destinationAccountId', destination_account_id, 'dueDate', due_date, 'note', note)
      ORDER BY start_date, created_at), '[]')
    FROM recurring_transaction_rules WHERE user_id = $1::uuid),
  'occurrences', (SELECT coalesce(json_agg(json_build_object('seriesId', recurring_series_id, 'date', purchase_date, 'settled', is_settled,
      'settledAmount', settled_amount::text, 'settledDate', coalesce(settled_date, boleto_payment_date), 'accountId', account_id)), '[]')
    FROM recurring_transaction_occurrences WHERE user_id = $1::uuid),
  'invoices', (SELECT coalesce(json_agg(json_build_object('cardId', card_id, 'period', period, 'paid', payment_status = 'paid',
      'paidAt', (paid_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo')::date, 'accountId', payment_account_id)), '[]')
    FROM invoices WHERE user_id = $1::uuid),
  'payments', (SELECT coalesce(json_agg(json_build_object('id', id, 'cardId', card_id, 'period', period, 'accountId', account_id,
      'transactionId', transaction_id, 'amount', amount::text, 'paidAt', paid_at) ORDER BY paid_at), '[]')
    FROM invoice_payments WHERE user_id = $1::uuid),
  'attachments', (SELECT coalesce(json_agg(json_build_object('id', a.id, 'transactionId', t.transaction_id, 'mimeType', a.mime_type,
      'size', a.file_size) ORDER BY a.created_at, a.id, t.transaction_id), '[]')
    FROM transaction_attachments t JOIN attachments a ON a.id = t.attachment_id
    WHERE t.user_id = $1::uuid AND a.file_key = 'attachments/' || a.id)
) AS export`;

export async function exportFinancesForOpenhumis(userId: string): Promise<unknown> {
  const { rows } = await pool.query(exportSql, [userId]);
  return rows[0].export;
}

export async function findUserIdByEmail(email: string): Promise<string | null> {
  const { rows } = await pool.query('SELECT id FROM "user" WHERE lower(email) = lower($1)', [
    email,
  ]);
  return rows[0]?.id ?? null;
}
