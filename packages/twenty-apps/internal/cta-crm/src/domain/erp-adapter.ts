import type { CrmRecord } from './crm-gateway.type';

// Spec §5.3 "reference ERP integration": one adapter per target. CSV is the reference until
// Anish picks Tally, Zoho Books or another ERP; a real adapter must pass the same tests.
export type ErpExport = { batchId: string; contentType: string; fileName: string; body: string; requestIds: string[] };

export type ErpAdapter = {
  key: string;
  exportOrders(requests: CrmRecord[], batchId: string): ErpExport;
};

export const ORDER_CSV_COLUMNS = [
  'request_key', 'quotation_id', 'quotation_name', 'revision', 'buyer_name', 'buyer_gstin', 'line_id', 'product_id',
  'quantity_kg', 'price_per_kg', 'currency', 'line_amount', 'incoterm', 'incoterm_place', 'payment_terms', 'lead_time_days', 'requested_at',
] as const;

// Spreadsheet formula injection: a cell starting with = + - @ (or tab/CR) is prefixed with a quote.
export const csvCell = (value: unknown): string => {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const decimal = (micros: unknown) => (micros === null || micros === undefined || micros === '' ? '' : (Number(micros) / 1_000_000).toFixed(2));

type Payload = {
  requestKey?: string;
  quotation?: { id?: string; name?: string; revision?: number };
  buyer?: { name?: string; gstin?: string } | null;
  lines?: { lineId?: string; productId?: string; quantityKg?: number; pricePerKg?: { amountMicros?: string | number; currencyCode?: string } }[];
  terms?: { incoterm?: string; incotermPlace?: string; paymentTerms?: string; leadTimeDays?: number };
};

export const csvErpAdapter: ErpAdapter = {
  key: 'csv',
  exportOrders: (requests, batchId) => {
    const rows = requests.flatMap((request) => {
      const payload = (request.payload ?? {}) as Payload;
      return (payload.lines ?? []).map((line) => {
        const quantity = Number(line.quantityKg ?? 0);
        const price = line.pricePerKg?.amountMicros;
        return [
          payload.requestKey ?? request.requestKey, payload.quotation?.id, payload.quotation?.name, payload.quotation?.revision, payload.buyer?.name, payload.buyer?.gstin,
          line.lineId, line.productId, line.quantityKg, decimal(price), line.pricePerKg?.currencyCode,
          price === undefined ? '' : ((Number(price) / 1_000_000) * quantity).toFixed(2),
          payload.terms?.incoterm, payload.terms?.incotermPlace, payload.terms?.paymentTerms, payload.terms?.leadTimeDays, request.requestedAt,
        ].map(csvCell).join(',');
      });
    });

    return {
      batchId,
      contentType: 'text/csv; charset=utf-8',
      fileName: `cta-order-requests-${batchId}.csv`,
      // A BOM so Excel and Tally import open UTF-8 buyer names correctly.
      body: `﻿${[ORDER_CSV_COLUMNS.join(','), ...rows].join('\r\n')}\r\n`,
      requestIds: requests.map((request) => request.id),
    };
  },
};
