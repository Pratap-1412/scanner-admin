import { formatMoney } from './money';

/*
 * Billing in the admin panel (a copy of web/lib/billing.ts, trimmed). Types mirror api/src/modules/billing (presentBill, /meta,
 * /summary, /reports). The totals maths is a copy of the server's (orders/tax.ts computeBill and
 * billing.service computeDocument) so the editor can show live totals; the server's answer is
 * what gets saved.
 */

export type BillKind = 'invoice' | 'credit_note' | 'estimate' | 'purchase' | 'debit_note' | 'expense';
export type PaymentMode = 'cash' | 'upi' | 'card' | 'bank' | 'cheque' | 'other' | 'adjustment';
export type PaymentStatus = 'unpaid' | 'partial' | 'paid' | 'na';
export type BillStatus = 'active' | 'cancelled' | 'converted';

export const BILL_KINDS: BillKind[] = ['invoice', 'credit_note', 'estimate', 'purchase', 'debit_note', 'expense'];
export const isBillKind = (v: string | null): v is BillKind => Boolean(v && (BILL_KINDS as string[]).includes(v));
export const sideOf = (k: BillKind) => (k === 'invoice' || k === 'credit_note' || k === 'estimate' ? 'sales' : 'purchase');

export const KIND_LABEL: Record<BillKind, string> = {
  invoice: 'Invoice',
  credit_note: 'Credit note',
  estimate: 'Estimate',
  purchase: 'Purchase',
  debit_note: 'Debit note',
  expense: 'Expense',
};
/** What "New …" buttons and editor titles say. */
export const KIND_NEW: Record<BillKind, string> = {
  invoice: 'New bill',
  credit_note: 'New credit note',
  estimate: 'New estimate',
  purchase: 'Record a purchase',
  debit_note: 'New debit note',
  expense: 'Record an expense',
};
export const KIND_HINT: Record<BillKind, string> = {
  invoice: 'A bill for something you sold or a service you gave.',
  credit_note: 'For goods returned or a price cut after billing. Lowers what the customer owes.',
  estimate: 'A quotation. It becomes an invoice when the customer says yes.',
  purchase: 'A bill from a supplier. Adds stock and records GST you can claim back.',
  debit_note: 'Goods you sent back to a supplier. Lowers what you owe them.',
  expense: 'Rent, electricity, salaries and other running costs.',
};

export const MODE_LABEL: Record<PaymentMode, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  bank: 'Bank transfer',
  cheque: 'Cheque',
  other: 'Other',
  adjustment: 'Adjusted',
};

export type Party = {
  name: string;
  phone: string;
  email: string;
  gstin: string;
  address: string;
  stateCode: string;
  key?: string;
  customerId: string | null;
  supplierId: string | null;
};

export type BillLine = {
  catalogueItemId: string | null;
  inventoryItemId: string | null;
  name: string;
  description: string;
  hsnCode: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  discountPercent: number;
  discountAmount: number;
  gstRate: number;
  gross: number;
  amount: number;
  billDiscount: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  taxAmount: number;
  total: number;
  stockMoved: number;
};

export type RateRow = { rate: number; taxableValue: number; cgst: number; sgst: number; igst: number; taxAmount: number };
export type Charge = { label: string; amount: number; gstRate: number; taxableValue?: number; taxAmount?: number };
export type Payment = {
  id: string;
  date: string;
  amount: number;
  mode: PaymentMode;
  reference: string;
  note: string;
  source: 'manual' | 'order' | 'note';
  byName: string;
  at: string;
};

export type Bill = {
  id: string;
  kind: BillKind;
  side: 'sales' | 'purchase';
  number: string;
  fy: string;
  date: string;
  dueDate: string | null;
  status: BillStatus;
  cancelReason: string;
  party: Party;
  partyRef: string;
  partyRefDate: string | null;
  expenseCategory: string;
  gstEnabled: boolean;
  pricesIncludeTax: boolean;
  supplyType: 'intra' | 'inter';
  placeOfSupply: string;
  placeOfSupplyLabel: string;
  storeStateCode: string;
  storeGstin: string;
  reverseCharge: boolean;
  itcEligible: boolean;
  lines: BillLine[];
  charges: Charge[];
  billDiscountPercent: number;
  billDiscountAmount: number;
  subtotal: number;
  discountTotal: number;
  chargesTotal: number;
  taxableTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  roundOff: number;
  grandTotal: number;
  taxSummary: RateRow[];
  payments: Payment[];
  paidTotal: number;
  balance: number;
  paymentStatus: PaymentStatus;
  orderId: string | null;
  orderReference: string;
  againstBillId: string | null;
  againstNumber: string;
  convertedToBillId: string | null;
  convertedFromBillId: string | null;
  affectsStock: boolean;
  notes: string;
  terms: string;
  createdByName: string;
  editedAt: string | null;
  editedByName: string;
  createdAt: string;
  updatedAt: string;
};

/** Rows in the bills list: no lines or payments, plus a count and the first line's name. */
export type BillRow = Omit<Bill, 'lines' | 'payments'> & { lineCount: number; firstLine: string };
export type Related = { id: string; kind: BillKind; number: string; date: string; grandTotal: number; status: BillStatus };

export type BillingSettings = {
  roundOff?: boolean;
  autoInvoiceOrders?: boolean;
  composition?: boolean;
  invoiceTitle?: string;
  terms?: string;
  footer?: string;
  showUpiOnInvoice?: boolean;
  bank?: { accountName?: string; accountNumber?: string; ifsc?: string; bankName?: string; branch?: string };
  creditDays?: number;
  printSize?: 'a4' | 'thermal';
};

export type BillingMeta = {
  store: {
    name: string;
    legalName: string;
    gstin: string;
    stateCode: string;
    stateLabel: string;
    gstEnabled: boolean;
    registeredForGst: boolean;
    composition: boolean;
    pricesIncludeTax: boolean;
    defaultGstRate: number;
    address: { line1: string; line2: string; city: string; state: string; postalCode: string } | null;
    phone: string;
    email: string;
    logo: { url: string } | null;
    upiId: string;
    upiName: string;
  };
  settings: BillingSettings;
  today: string;
  fy: string;
  states: Array<{ code: string; name: string }>;
  gstRates: number[];
  paymentModes: PaymentMode[];
  expenseCategories: string[];
  nextNumbers: Record<BillKind, string>;
};

export type PeriodTotals = { sales: number; salesTax: number; purchases: number; purchaseTax: number; expenses: number; bills: number };
export type BillingSummary = {
  today: string;
  fy: string;
  gstEnabled: boolean;
  periods: { today: PeriodTotals; month: PeriodTotals; fy: PeriodTotals };
  gstPayableThisMonth: number;
  receivable: { amount: number; count: number; overdue: number };
  payable: { amount: number; count: number; overdue: number };
  days: Array<{ date: string; sales: number; bills: number }>;
  openEstimates: number;
};

export type LookupItem = {
  source: 'catalogue' | 'inventory';
  catalogueItemId: string | null;
  inventoryItemId: string | null;
  name: string;
  unit: string;
  salePrice: number;
  costPrice: number;
  gstRate: number | null;
  hsnCode: string;
  stock: number | null;
  sku?: string;
  barcode?: string;
};

/**
 * Extra fields a sale line (invoice or estimate) may send when it isn't linked to an item. The
 * server finds the store's item by barcode or name, or makes one hidden from the online store.
 * saveToCatalogue defaults to true on the server. Never sent on linked lines.
 */
export type NewLineFields = { barcode?: string; saveToCatalogue?: boolean; itemKind?: 'product' | 'service' };
/** What a code must look like to be kept as a new item's barcode (same rule as the server). */
export const BARCODE_PATTERN = /^[A-Za-z0-9\-_./]{3,60}$/;
/** An item the server created from a bill line. */
export type SavedItem = { id: string; name: string };
/** POST and PATCH /billing/bills. savedItems lists only newly created items. */
export type BillSaved = { bill: Bill; warnings: string[]; savedItems?: SavedItem[] };

/* ---------- Display helpers ---------- */

const twoPlaces = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** ₹ with paise when there are any (₹52.50, never ₹52.5); whole rupees stay short (₹887). */
export const rupees = (paise: number) => (Math.round(paise) % 100 === 0 ? formatMoney(paise, 'INR') : twoPlaces.format(paise / 100));

export function formatDay(ymd: string | null | undefined, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!ymd) return '';
  return new Date(`${ymd}T00:00:00`).toLocaleDateString('en-IN', opts);
}

export const fmtQty = (n: number) => String(Math.round(n * 1000) / 1000);

export function statusOf(b: Pick<Bill, 'status' | 'paymentStatus' | 'kind' | 'dueDate' | 'balance'>, today?: string) {
  if (b.status === 'cancelled') return { label: 'Cancelled', tone: 'neutral' as const };
  if (b.status === 'converted') return { label: 'Converted', tone: 'brand' as const };
  if (b.kind === 'estimate') return { label: 'Open', tone: 'brand' as const };
  if (b.paymentStatus === 'paid')
    return { label: b.kind === 'credit_note' || b.kind === 'debit_note' ? 'Settled' : 'Paid', tone: 'success' as const };
  const overdue = today && b.dueDate && b.dueDate < today && b.balance > 0;
  if (overdue) return { label: 'Overdue', tone: 'danger' as const };
  if (b.paymentStatus === 'partial') return { label: 'Partly paid', tone: 'warning' as const };
  return { label: b.kind === 'credit_note' || b.kind === 'debit_note' ? 'To settle' : 'Unpaid', tone: 'warning' as const };
}

/** Document title as printed. */
export function printTitle(b: Pick<Bill, 'kind' | 'gstEnabled'>, settings?: BillingSettings) {
  switch (b.kind) {
    case 'invoice':
      return settings?.invoiceTitle || (b.gstEnabled ? 'Tax Invoice' : 'Bill of Supply');
    case 'credit_note':
      return 'Credit Note';
    case 'debit_note':
      return 'Debit Note';
    case 'estimate':
      return 'Estimate / Quotation';
    case 'purchase':
      return 'Purchase Bill';
    case 'expense':
      return 'Expense Voucher';
  }
}

export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/* ---------- Amount in words (Indian: lakh, crore) ---------- */

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const belowHundred = (n: number) => (n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const belowThousand = (n: number) => {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? belowHundred(r) : ''].filter(Boolean).join(' ');
};
export function numberInWords(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return 'Zero';
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1000);
  const rest = n % 1000;
  return [
    crore ? `${crore >= 100 ? numberInWords(crore) : belowHundred(crore)} Crore` : '',
    lakh ? `${belowHundred(lakh)} Lakh` : '',
    thousand ? `${belowHundred(thousand)} Thousand` : '',
    rest ? belowThousand(rest) : '',
  ]
    .filter(Boolean)
    .join(' ');
}
export function amountInWords(paise: number): string {
  const p = Math.round(Math.abs(paise));
  const rest = p % 100;
  return `Rupees ${numberInWords(Math.floor(p / 100))}${rest ? ` and ${belowHundred(rest)} Paise` : ''} Only`;
}

/* ---------- Totals (mirror of the server) ---------- */

const bp = (rate: number) => Math.round(rate * 100);
const divRound = (a: number, b: number) => Math.floor((2 * a + b) / (2 * b));

function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, w) => a + Math.max(0, w), 0);
  if (total <= 0 || sum <= 0) return weights.map(() => 0);
  const t = BigInt(Math.min(Math.round(total), sum));
  const s = BigInt(sum);
  const shares = weights.map((w) => {
    const p = t * BigInt(Math.max(0, w));
    return { share: Number(p / s), remainder: p % s };
  });
  let left = Number(t) - shares.reduce((a, x) => a + x.share, 0);
  const order = shares
    .map((_, i) => i)
    .sort((a, b) => (shares[b]!.remainder > shares[a]!.remainder ? 1 : shares[b]!.remainder < shares[a]!.remainder ? -1 : a - b));
  for (const i of order) {
    if (left <= 0) break;
    shares[i]!.share += 1;
    left -= 1;
  }
  return shares.map((x) => x.share);
}

function taxFor(net: number, rate: number, inclusive: boolean) {
  const value = Math.max(0, Math.round(net));
  const b = bp(rate);
  if (b <= 0 || value === 0) return { taxableValue: value, taxAmount: 0 };
  if (inclusive) {
    const taxableValue = divRound(value * 10_000, 10_000 + b);
    return { taxableValue, taxAmount: value - taxableValue };
  }
  return { taxableValue: value, taxAmount: divRound(value * b, 10_000) };
}

const splitTax = (tax: number, inter: boolean) =>
  inter ? { cgst: 0, sgst: 0, igst: tax } : { cgst: Math.floor(tax / 2), sgst: tax - Math.floor(tax / 2), igst: 0 };

export type DraftLine = {
  key: string;
  catalogueItemId: string | null;
  inventoryItemId: string | null;
  name: string;
  hsnCode: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  discountPercent: number;
  gstRate: number;
  stock: number | null;
};
export type DraftCharge = { key: string; label: string; amount: number; gstRate: number };

export type Totals = {
  lines: Array<{ gross: number; amount: number; taxableValue: number; taxAmount: number; total: number }>;
  subtotal: number;
  discount: number;
  charges: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
  roundOff: number;
  grandTotal: number;
  summary: RateRow[];
};

export function computeTotals(input: {
  lines: DraftLine[];
  charges: DraftCharge[];
  gstEnabled: boolean;
  inclusive: boolean;
  inter: boolean;
  billDiscountPercent: number;
  billDiscountAmount: number;
  roundOff: boolean;
}): Totals {
  const lines = input.lines.map((l) => {
    const gross = Math.round((Math.round(l.quantity * 1000) / 1000) * l.unitPrice);
    const pct = Math.min(100, Math.max(0, l.discountPercent || 0));
    const disc = Math.min(gross, pct > 0 ? Math.round((gross * pct) / 100) : 0);
    return { gross, amount: gross - disc, rate: input.gstEnabled ? l.gstRate : 0 };
  });
  const subtotal = lines.reduce((a, l) => a + l.amount, 0);
  const pct = Math.min(100, Math.max(0, input.billDiscountPercent || 0));
  const discount = Math.min(subtotal, pct > 0 ? Math.round((subtotal * pct) / 100) : Math.max(0, Math.round(input.billDiscountAmount || 0)));
  const shares = allocate(
    discount,
    lines.map((l) => l.amount),
  );
  const charges = input.charges.filter((c) => c.amount > 0).map((c) => ({ amount: Math.round(c.amount), rate: input.gstEnabled ? c.gstRate : 0 }));

  const part = (amount: number, disc: number, rate: number) => {
    const net = Math.max(0, amount - disc);
    if (!input.gstEnabled) return { net, taxableValue: net, taxAmount: 0, cgst: 0, sgst: 0, igst: 0, rate };
    const t = taxFor(net, rate, input.inclusive);
    return { net, ...t, ...splitTax(t.taxAmount, input.inter), rate };
  };
  const lineParts = lines.map((l, i) => part(l.amount, shares[i]!, l.rate));
  const chargeParts = charges.map((c) => part(c.amount, 0, c.rate));
  const all = [...lineParts, ...chargeParts];
  const sum = (k: 'taxableValue' | 'taxAmount' | 'cgst' | 'sgst' | 'igst') => all.reduce((a, p) => a + p[k], 0);
  const tax = sum('taxAmount');
  const chargesTotal = charges.reduce((a, c) => a + c.amount, 0);
  const net = subtotal - discount + chargesTotal;
  const exact = input.gstEnabled && !input.inclusive ? net + tax : net;
  const grandTotal = input.roundOff ? Math.round(exact / 100) * 100 : exact;

  const byRate = new Map<number, RateRow>();
  if (input.gstEnabled)
    for (const p of all) {
      if (p.net <= 0 && p.taxAmount <= 0) continue;
      const row = byRate.get(bp(p.rate)) ?? { rate: p.rate, taxableValue: 0, cgst: 0, sgst: 0, igst: 0, taxAmount: 0 };
      row.taxableValue += p.taxableValue;
      row.cgst += p.cgst;
      row.sgst += p.sgst;
      row.igst += p.igst;
      row.taxAmount += p.taxAmount;
      byRate.set(bp(p.rate), row);
    }

  return {
    lines: lines.map((l, i) => {
      const p = lineParts[i]!;
      return {
        gross: l.gross,
        amount: l.amount,
        taxableValue: p.taxableValue,
        taxAmount: p.taxAmount,
        total: input.gstEnabled && !input.inclusive ? p.net + p.taxAmount : p.net,
      };
    }),
    subtotal,
    discount,
    charges: chargesTotal,
    taxable: sum('taxableValue'),
    cgst: sum('cgst'),
    sgst: sum('sgst'),
    igst: sum('igst'),
    tax,
    roundOff: grandTotal - exact,
    grandTotal,
    summary: [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r),
  };
}
