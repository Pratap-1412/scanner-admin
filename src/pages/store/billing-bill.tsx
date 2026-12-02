import { ArrowLeft, Printer, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { LoadError } from '@/components/admin-ui';
import { useStoreWorkspace } from '@/components/store-context';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { FormAlert } from '@/components/ui/form-alert';
import { PriceInput } from '@/components/ui/price-input';
import { Segmented } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusPill } from '@/components/ui/status-pill';
import { useToast } from '@/components/ui/toast';
import { useResource } from '@/lib/admin';
import { api, isApiError } from '@/lib/api';
import {
  KIND_LABEL,
  MODE_LABEL,
  amountInWords,
  fmtQty,
  formatDay,
  printTitle,
  rupees,
  statusOf,
  type Bill,
  type BillingMeta,
  type PaymentMode,
  type Related,
} from '@/lib/billing';
import { cn } from '@/lib/cn';
import { Link, useRouter } from '@/lib/router';
import { useSubmit } from '@/lib/use-submit';

export const PAY_MODES: PaymentMode[] = ['cash', 'upi', 'card', 'bank', 'cheque', 'other'];

/** One bill: lines, GST, payments, and what can be done with it. Prints as the bill itself. */
export default function BillDetail({ billId }: { billId: string }) {
  const { storeId, can } = useStoreWorkspace();
  const toast = useToast();
  const router = useRouter();
  const base = `/stores/${storeId}/billing`;
  const res = useResource<{ bill: Bill; related: Related[] }>(`${base}/bills/${billId}`);
  const meta = useResource<BillingMeta>(`${base}/meta`);
  const canBill = can('billing.manage');
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const [busy, setBusy] = useState(false);

  if (res.error && !res.data) {
    return (
      <div>
        <BackToBills />
        <div className="mt-4">
          {isApiError(res.error) && res.error.status === 404 ? (
            <p className="text-ink-2">This bill doesn’t exist.</p>
          ) : (
            <LoadError onRetry={res.reload} />
          )}
        </div>
      </div>
    );
  }
  if (!res.data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  const { bill, related } = res.data;
  const st = statusOf(bill, meta.data?.today);
  const active = bill.status === 'active';
  const takesPayment = active && bill.kind !== 'estimate' && bill.balance > 0;
  const store = meta.data?.store;
  const settings = meta.data?.settings;
  const inter = bill.supplyType === 'inter';
  const removable = (p: Bill['payments'][number]) => p.source !== 'note';

  async function removePayment() {
    if (!removing) return;
    setBusy(true);
    try {
      await api(`${base}/bills/${billId}/payments/${removing}`, { method: 'DELETE' });
      toast({ tone: 'success', message: 'Payment removed' });
      setRemoving(null);
      res.reload();
    } catch (err) {
      toast({ tone: 'error', message: isApiError(err) ? err.message : 'Could not remove the payment.' });
    } finally {
      setBusy(false);
    }
  }

  async function convert() {
    setBusy(true);
    try {
      const out = await api<{ bill: Bill; warnings: string[] }>(`${base}/bills/${billId}/convert`, { method: 'POST' });
      toast({ tone: 'success', message: `Invoice ${out.bill.number} made from this estimate` });
      out.warnings.forEach((w) => toast({ tone: 'error', message: w }));
      setConverting(false);
      router.push(`${base}/${out.bill.id}`);
    } catch (err) {
      toast({ tone: 'error', message: isApiError(err) ? err.message : 'Could not make the invoice.' });
    } finally {
      setBusy(false);
    }
  }

  const address = store?.address
    ? [store.address.line1, store.address.line2, store.address.city, store.address.state, store.address.postalCode].filter(Boolean).join(', ')
    : '';

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <BackToBills />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => window.print()} icon={<Printer size={17} strokeWidth={1.75} aria-hidden />}>
            Print
          </Button>
          {canBill && bill.kind === 'estimate' && active && (
            <Button variant="secondary" onClick={() => setConverting(true)}>
              Make invoice
            </Button>
          )}
          {canBill && takesPayment && <Button onClick={() => setPaying(true)}>Record payment</Button>}
          {canBill && active && (
            <Button variant="danger" onClick={() => setCancelling(true)}>
              Cancel bill
            </Button>
          )}
        </div>
      </div>

      <article className="mt-5 rounded-[var(--radius-card)] border border-line bg-surface p-4 sm:p-6 print:mt-0 print:rounded-none print:border-0 print:p-0">
        {/* Printed header: who issued it. */}
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold uppercase tracking-wide text-ink-2">{printTitle(bill, settings)}</p>
            <h2 className="num mt-0.5 text-2xl font-semibold [overflow-wrap:anywhere]">{bill.number}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[15px] text-ink-2">
              <span>{formatDay(bill.date)}</span>
              {bill.dueDate && bill.balance > 0 && <span>· due {formatDay(bill.dueDate)}</span>}
              <StatusPill tone={st.tone} className="print:hidden">
                {st.label}
              </StatusPill>
            </p>
          </div>
          {store && (
            <div className="max-w-xs text-right text-sm text-ink-2">
              <p className="text-[15px] font-semibold text-ink">{store.legalName || store.name}</p>
              {address && <p>{address}</p>}
              {store.phone && <p className="num">{store.phone}</p>}
              {bill.storeGstin && <p className="num">GSTIN {bill.storeGstin}</p>}
            </div>
          )}
        </header>

        {bill.status === 'cancelled' && (
          <div className="mt-4">
            <FormAlert>This bill is cancelled{bill.cancelReason ? `: ${bill.cancelReason}` : '.'}</FormAlert>
          </div>
        )}

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-sm font-semibold text-ink-2">{bill.side === 'sales' ? 'Billed to' : 'From'}</p>
            {bill.party.name || bill.party.phone ? (
              <div className="text-[15px]">
                <p className="font-semibold">{bill.party.name || 'Customer'}</p>
                {bill.party.phone && <p className="num">{bill.party.phone}</p>}
                {bill.party.address && <p className="text-ink-2">{bill.party.address}</p>}
                {bill.party.gstin && <p className="num">GSTIN {bill.party.gstin}</p>}
              </div>
            ) : (
              <p className="text-[15px]">Walk-in customer</p>
            )}
          </div>
          {bill.gstEnabled && (
            <div className="text-[15px] sm:text-right">
              <p className="text-sm font-semibold text-ink-2">Place of supply</p>
              <p>{bill.placeOfSupplyLabel || '—'}</p>
              <p className="text-sm text-ink-2">
                {inter ? 'Inter-state (IGST)' : 'Within the state (CGST + SGST)'} · prices {bill.pricesIncludeTax ? 'include' : 'exclude'} GST
              </p>
            </div>
          )}
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-[15px]">
            <thead className="border-b border-line-strong text-sm text-ink-2">
              <tr>
                <th className="py-2 pr-2 font-medium">Item</th>
                <th className="px-2 py-2 text-right font-medium">Qty</th>
                <th className="px-2 py-2 text-right font-medium">Rate</th>
                <th className="px-2 py-2 text-right font-medium">Discount</th>
                {bill.gstEnabled && <th className="px-2 py-2 text-right font-medium">GST</th>}
                <th className="py-2 pl-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {bill.lines.map((l, i) => (
                <tr key={i} className="align-top">
                  <td className="py-2 pr-2">
                    <span className="font-medium">{l.name}</span>
                    {l.hsnCode && <span className="num block text-sm text-ink-2">HSN {l.hsnCode}</span>}
                  </td>
                  <td className="num px-2 py-2 text-right">
                    {fmtQty(l.quantity)} <span className="text-sm text-ink-2">{l.unit}</span>
                  </td>
                  <td className="num px-2 py-2 text-right">{rupees(l.unitPrice)}</td>
                  <td className="num px-2 py-2 text-right text-ink-2">
                    {l.discountAmount > 0 ? `${rupees(l.discountAmount)}${l.discountPercent ? ` (${l.discountPercent}%)` : ''}` : '—'}
                  </td>
                  {bill.gstEnabled && (
                    <td className="num px-2 py-2 text-right text-ink-2">
                      {l.gstRate}%<span className="block text-sm">{rupees(l.taxAmount)}</span>
                    </td>
                  )}
                  <td className="num py-2 pl-2 text-right font-semibold">{rupees(l.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 grid gap-6 border-t border-line pt-4 sm:grid-cols-2">
          <div className="order-2 space-y-4 sm:order-1">
            {bill.gstEnabled && bill.taxSummary.length > 0 && (
              <div>
                <p className="text-sm font-semibold text-ink-2">GST by rate</p>
                <table className="num mt-1 w-full text-sm">
                  <thead className="text-ink-2">
                    <tr>
                      <th className="py-1 text-left font-medium">Rate</th>
                      <th className="py-1 text-right font-medium">Taxable</th>
                      {inter ? (
                        <th className="py-1 text-right font-medium">IGST</th>
                      ) : (
                        <>
                          <th className="py-1 text-right font-medium">CGST</th>
                          <th className="py-1 text-right font-medium">SGST</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {bill.taxSummary.map((r) => (
                      <tr key={r.rate} className="border-t border-line">
                        <td className="py-1">{r.rate}%</td>
                        <td className="py-1 text-right">{rupees(r.taxableValue)}</td>
                        {inter ? (
                          <td className="py-1 text-right">{rupees(r.igst)}</td>
                        ) : (
                          <>
                            <td className="py-1 text-right">{rupees(r.cgst)}</td>
                            <td className="py-1 text-right">{rupees(r.sgst)}</td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {bill.notes && (
              <div>
                <p className="text-sm font-semibold text-ink-2">Notes</p>
                <p className="whitespace-pre-line text-[15px]">{bill.notes}</p>
              </div>
            )}
            {bill.terms && (
              <div>
                <p className="text-sm font-semibold text-ink-2">Terms</p>
                <p className="whitespace-pre-line text-sm text-ink-2">{bill.terms}</p>
              </div>
            )}
          </div>
          <dl className="order-1 space-y-1 text-[15px] sm:order-2">
            <Row label="Subtotal" value={rupees(bill.subtotal)} />
            {bill.discountTotal > 0 && <Row label="Discount" value={`− ${rupees(bill.discountTotal)}`} />}
            {bill.chargesTotal > 0 && <Row label="Charges" value={rupees(bill.chargesTotal)} />}
            {bill.gstEnabled && (
              <>
                <Row label="Taxable value" value={rupees(bill.taxableTotal)} />
                {inter ? (
                  <Row label="IGST" value={rupees(bill.igstTotal)} />
                ) : (
                  <>
                    <Row label="CGST" value={rupees(bill.cgstTotal)} />
                    <Row label="SGST" value={rupees(bill.sgstTotal)} />
                  </>
                )}
              </>
            )}
            {bill.roundOff !== 0 && <Row label="Round off" value={`${bill.roundOff > 0 ? '+' : '−'} ${rupees(Math.abs(bill.roundOff))}`} />}
            <Row label="Total" value={rupees(bill.grandTotal)} strong />
            <p className="text-right text-sm text-ink-2">{amountInWords(bill.grandTotal)}</p>
            {bill.kind !== 'estimate' && (
              <>
                <Row label="Paid" value={rupees(bill.paidTotal)} />
                <Row label="Balance" value={rupees(bill.balance)} strong={bill.balance > 0} />
              </>
            )}
          </dl>
        </div>

        {settings?.footer && <p className="mt-6 hidden text-center text-sm text-ink-2 print:block">{settings.footer}</p>}
      </article>

      {bill.kind !== 'estimate' && (
        <section aria-labelledby="payments-heading" className="mt-6 print:hidden">
          <h3 id="payments-heading" className="text-lg font-semibold">
            Payments
          </h3>
          {bill.payments.length === 0 ? (
            <p className="mt-1 text-ink-2">No payments recorded{active && bill.balance > 0 ? ' yet' : ''}.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
              {bill.payments.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      <span className="num">{rupees(p.amount)}</span> · {MODE_LABEL[p.mode]}
                    </p>
                    <p className="truncate text-sm text-ink-2">
                      {formatDay(p.date)}
                      {p.reference && ` · ${p.reference}`}
                      {p.byName && ` · by ${p.byName}`}
                      {p.source === 'order' && ' · with the online order'}
                      {p.note && ` · ${p.note}`}
                    </p>
                  </div>
                  {canBill && removable(p) && (
                    <button
                      type="button"
                      onClick={() => setRemoving(p.id)}
                      className="inline-flex size-10 items-center justify-center rounded-md text-ink-2 hover:bg-paper hover:text-danger"
                      aria-label={`Remove the ${rupees(p.amount)} payment`}
                    >
                      <Trash2 size={17} strokeWidth={1.75} aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {related.length > 0 && (
        <section className="mt-6 print:hidden">
          <h3 className="text-lg font-semibold">Linked</h3>
          <ul className="mt-2 space-y-1">
            {related.map((r) => (
              <li key={r.id}>
                <Link
                  href={`${base}/${r.id}`}
                  className="text-[15px] font-semibold underline decoration-line-strong underline-offset-4 hover:decoration-ink"
                >
                  {KIND_LABEL[r.kind]} <span className="num">{r.number}</span>
                </Link>{' '}
                <span className="num text-ink-2">
                  · {formatDay(r.date)} · {rupees(r.grandTotal)}
                  {r.status !== 'active' && ` · ${r.status}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(bill.createdByName || bill.editedByName) && (
        <p className="mt-6 text-sm text-ink-2 print:hidden">
          {bill.createdByName && `Made by ${bill.createdByName}`}
          {bill.editedByName && ` · last changed by ${bill.editedByName}`}
        </p>
      )}

      {paying && (
        <PaymentDialog
          bill={bill}
          onClose={() => setPaying(false)}
          onSaved={() => {
            setPaying(false);
            res.reload();
          }}
        />
      )}
      {cancelling && (
        <CancelDialog
          bill={bill}
          onClose={() => setCancelling(false)}
          onSaved={() => {
            setCancelling(false);
            res.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        onConfirm={removePayment}
        loading={busy}
        title="Remove this payment?"
        confirmLabel="Remove payment"
      >
        The bill will show as owing this amount again.
      </ConfirmDialog>
      <ConfirmDialog
        open={converting}
        onClose={() => setConverting(false)}
        onConfirm={convert}
        loading={busy}
        danger={false}
        title="Make an invoice from this estimate?"
        confirmLabel="Make invoice"
      >
        A new invoice is made with the same items and customer, and stock is taken out. The estimate is marked converted.
      </ConfirmDialog>
    </div>
  );
}

function BackToBills() {
  const { storeId } = useStoreWorkspace();
  return (
    <Link href={`/stores/${storeId}/billing`} className="inline-flex items-center gap-1.5 text-[15px] font-medium text-ink-2 hover:text-ink">
      <ArrowLeft size={16} strokeWidth={1.75} aria-hidden /> All bills
    </Link>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn('flex justify-between gap-4', strong && 'border-t border-line pt-1 text-lg font-bold')}>
      <dt className={strong ? '' : 'text-ink-2'}>{label}</dt>
      <dd className="num">{value}</dd>
    </div>
  );
}

function PaymentDialog({ bill, onClose, onSaved }: { bill: Bill; onClose: () => void; onSaved: () => void }) {
  const { storeId } = useStoreWorkspace();
  const toast = useToast();
  const { pending, fieldErrors, formError, setFormError, run } = useSubmit();
  const [amount, setAmount] = useState<number | null>(bill.balance);
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [reference, setReference] = useState('');

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!amount || amount <= 0) return setFormError('Enter the amount received.');
    if (amount > bill.balance) return setFormError(`That’s more than the ${rupees(bill.balance)} left to pay.`);
    const out = await run(() =>
      api<{ bill: Bill }>(`/stores/${storeId}/billing/bills/${bill.id}/payments`, {
        body: { amount, mode, reference: reference.trim() || undefined },
      }),
    );
    if (out) {
      toast({ tone: 'success', message: `${rupees(amount)} recorded on ${bill.number}` });
      onSaved();
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Payment for ${bill.number}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="pay-form" loading={pending}>
            Record payment
          </Button>
        </>
      }
    >
      <form id="pay-form" onSubmit={onSubmit} noValidate className="space-y-4">
        <p className="text-ink-2">
          <span className="num font-semibold text-ink">{rupees(bill.balance)}</span> left to pay.
        </p>
        <Field label="Amount" error={fieldErrors.amount}>
          {(f) => <PriceInput id={f.id} value={amount} onValueChange={setAmount} aria-invalid={f.invalid} autoFocus className="max-w-48" />}
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-[15px] font-semibold">Paid by</legend>
          <Segmented<PaymentMode>
            label="Paid by"
            value={mode}
            onChange={setMode}
            options={PAY_MODES.map((m) => ({ value: m, label: MODE_LABEL[m] }))}
          />
        </fieldset>
        {mode !== 'cash' && (
          <Field label="Reference" optional hint="UPI or card reference, or cheque number." error={fieldErrors.reference}>
            {(f) => <Input id={f.id} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} />}
          </Field>
        )}
        <FormAlert>{formError}</FormAlert>
      </form>
    </Dialog>
  );
}

function CancelDialog({ bill, onClose, onSaved }: { bill: Bill; onClose: () => void; onSaved: () => void }) {
  const { storeId } = useStoreWorkspace();
  const toast = useToast();
  const { pending, formError, run } = useSubmit();
  const [reason, setReason] = useState('');
  const manualPayments = bill.payments.filter((p) => p.source !== 'note').length;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const out = await run(() => api<{ bill: Bill }>(`/stores/${storeId}/billing/bills/${bill.id}/cancel`, { body: { reason: reason.trim() } }));
    if (out) {
      toast({ tone: 'success', message: `${bill.number} cancelled` });
      onSaved();
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Cancel ${bill.number}?`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep it
          </Button>
          <Button type="submit" form="cancel-bill" variant="danger" loading={pending} disabled={manualPayments > 0}>
            Cancel bill
          </Button>
        </>
      }
    >
      <form id="cancel-bill" onSubmit={onSubmit} noValidate className="space-y-4">
        <p className="text-ink-2">The number stays used (GST needs an unbroken series) and any stock taken out goes back. This can’t be undone.</p>
        {manualPayments > 0 && (
          <FormAlert tone="info">Remove the {manualPayments === 1 ? 'payment' : `${manualPayments} payments`} on this bill first.</FormAlert>
        )}
        <Field label="Reason" optional hint="Kept with the bill, e.g. “Wrong customer” or “Billed twice”.">
          {(f) => <Textarea id={f.id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} autoFocus />}
        </Field>
        <FormAlert>{formError}</FormAlert>
      </form>
    </Dialog>
  );
}
