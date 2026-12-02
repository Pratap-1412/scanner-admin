import { ScanLine } from 'lucide-react';
import { useState } from 'react';
import { LoadError, SearchBox } from '@/components/admin-ui';
import { useStoreWorkspace } from '@/components/store-context';
import { Button, ButtonLink } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/field';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusPill } from '@/components/ui/status-pill';
import { qs, useResource } from '@/lib/admin';
import { KIND_LABEL, formatDay, rupees, statusOf, type BillRow, type BillingSummary } from '@/lib/billing';
import { Link } from '@/lib/router';
import { useDebouncedValue } from '@/lib/use-debounced';
import BillDetail from './billing-bill';
import NewBill from './billing-new';

/**
 * Billing inside a store: the bills list, one bill, and the counter screen for a new bill or
 * estimate. Shown with billing.manage (make bills, take payments) or billing.reports (read only).
 */
export default function BillingTab() {
  const { sub, can } = useStoreWorkspace();
  if (sub === 'new' && can('billing.manage')) return <NewBill kind="invoice" />;
  if (sub === 'estimate' && can('billing.manage')) return <NewBill kind="estimate" />;
  if (/^[a-f\d]{24}$/.test(sub)) return <BillDetail key={sub} billId={sub} />;
  return <BillsList />;
}

type ListPage = { bills: BillRow[]; total: number; page: number; pages: number; totals: { grandTotal: number; balance: number; taxTotal: number } };

const KIND_FILTERS: { value: string; label: string }[] = [
  { value: 'invoice,credit_note', label: 'Sales bills and returns' },
  { value: 'invoice', label: 'Invoices' },
  { value: 'estimate', label: 'Estimates' },
  { value: 'credit_note', label: 'Credit notes' },
  { value: 'purchase,debit_note,expense', label: 'Purchases and expenses' },
  { value: '', label: 'Everything' },
];

function BillsList() {
  const { storeId, can } = useStoreWorkspace();
  const canBill = can('billing.manage');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('invoice,credit_note');
  const [status, setStatus] = useState('');
  const [payment, setPayment] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebouncedValue(search.trim(), 300);
  const base = `/stores/${storeId}/billing`;
  const list = useResource<ListPage>(`${base}/bills${qs({ kind, status, payment, q, page, limit: 30 })}`);
  const summary = useResource<BillingSummary>(`${base}/summary`);

  const filter =
    <T,>(setter: (v: T) => void) =>
    (v: T) => {
      setter(v);
      setPage(1);
    };
  const filtered = Boolean(q || status || payment || kind !== 'invoice,credit_note');
  const s = summary.data;

  return (
    <section aria-labelledby="bills-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="bills-heading" className="text-lg font-semibold">
            Bills
          </h2>
          <p className="text-[15px] text-ink-2">Invoices, estimates and payments, as the store sees them in its dashboard.</p>
        </div>
        {canBill && (
          <div className="flex flex-wrap gap-2">
            <ButtonLink href={`${base}/estimate`} variant="secondary">
              New estimate
            </ButtonLink>
            <ButtonLink href={`${base}/new`} icon={<ScanLine size={18} strokeWidth={1.75} aria-hidden />}>
              New bill
            </ButtonLink>
          </div>
        )}
      </div>

      {s && (
        <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-card)] border border-line bg-line sm:grid-cols-4">
          <Stat
            label="Sales today"
            value={rupees(s.periods.today.sales)}
            note={`${s.periods.today.bills} bill${s.periods.today.bills === 1 ? '' : 's'}`}
          />
          <Stat
            label="This month"
            value={rupees(s.periods.month.sales)}
            note={`${s.periods.month.bills} bill${s.periods.month.bills === 1 ? '' : 's'}`}
          />
          <Stat
            label="To collect"
            value={rupees(s.receivable.amount)}
            note={s.receivable.overdue > 0 ? `${rupees(s.receivable.overdue)} overdue` : `${s.receivable.count} unpaid`}
            danger={s.receivable.overdue > 0}
          />
          <Stat label="Open estimates" value={String(s.openEstimates)} note={s.gstEnabled ? 'GST registered' : 'No GST'} />
        </dl>
      )}

      <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchBox label="Search number, customer, phone or item" value={search} onChange={filter(setSearch)} />
        <Select aria-label="Kind of bill" value={kind} onChange={(e) => filter(setKind)(e.target.value)} className="h-11 sm:w-60">
          {KIND_FILTERS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </Select>
        <Select aria-label="Status" value={status} onChange={(e) => filter(setStatus)(e.target.value)} className="h-11 sm:w-44">
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="cancelled">Cancelled</option>
          <option value="converted">Converted estimates</option>
        </Select>
        <Select aria-label="Payment" value={payment} onChange={(e) => filter(setPayment)(e.target.value)} className="h-11 sm:w-44">
          <option value="">Paid or not</option>
          <option value="due">Money owed</option>
          <option value="unpaid">Unpaid</option>
          <option value="partial">Partly paid</option>
          <option value="paid">Paid</option>
        </Select>
      </div>

      <div className="mt-4">
        {list.error && !list.data ? (
          <LoadError onRetry={list.reload} />
        ) : !list.data ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
        ) : list.data.bills.length === 0 ? (
          filtered || page > 1 ? (
            <p className="py-8 text-ink-2">No bills match these filters.</p>
          ) : (
            <EmptyState title="No bills yet">
              {canBill ? 'Make the first one with “New bill”: scan or search items, take payment, and print.' : 'This store hasn’t made any bills.'}
            </EmptyState>
          )
        ) : (
          <>
            <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
              {list.data.bills.map((b) => {
                const st = statusOf(b, s?.today);
                return (
                  <li key={b.id}>
                    <Link href={`${base}/${b.id}`} className="flex items-center gap-3 px-3 py-3 hover:bg-paper/60 sm:gap-4 sm:px-4">
                      <div className="min-w-0 flex-1">
                        <p className="flex min-w-0 flex-wrap items-center gap-x-2">
                          <span className="num truncate font-semibold">{b.number}</span>
                          <span className="text-sm text-ink-2">{KIND_LABEL[b.kind]}</span>
                        </p>
                        <p className="truncate text-sm text-ink-2">
                          {formatDay(b.date)} · {b.party.name || b.party.phone || 'Walk-in customer'}
                          {b.firstLine && ` · ${b.firstLine}${b.lineCount > 1 ? ` + ${b.lineCount - 1} more` : ''}`}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className={b.status === 'cancelled' ? 'num font-semibold text-ink-3 line-through' : 'num font-semibold'}>
                          {rupees(b.grandTotal)}
                        </p>
                        <StatusPill tone={st.tone} className="mt-0.5">
                          {st.label}
                        </StatusPill>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-4 text-[15px]">
              <p className="text-ink-2">
                <span className="num">{list.data.total}</span> bill{list.data.total === 1 ? '' : 's'} · total{' '}
                <span className="num font-semibold text-ink">{rupees(list.data.totals.grandTotal)}</span>
                {list.data.totals.balance > 0 && (
                  <>
                    {' '}
                    · owed <span className="num font-semibold text-ink">{rupees(list.data.totals.balance)}</span>
                  </>
                )}
              </p>
              {list.data.pages > 1 && (
                <div className="flex items-center gap-2">
                  <span className="num text-ink-2">
                    Page {page} of {list.data.pages}
                  </span>
                  <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                    Previous
                  </Button>
                  <Button variant="secondary" size="sm" disabled={page >= list.data.pages} onClick={() => setPage(page + 1)}>
                    Next
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {!canBill && <p className="mt-4 text-sm text-ink-2">Your admin role can read this store’s bills but not make them.</p>}
    </section>
  );
}

function Stat({ label, value, note, danger }: { label: string; value: string; note: string; danger?: boolean }) {
  return (
    <div className="bg-surface px-4 py-3">
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="num text-xl font-semibold">{value}</dd>
      <dd className={danger ? 'text-sm font-medium text-danger' : 'text-sm text-ink-2'}>{note}</dd>
    </div>
  );
}
