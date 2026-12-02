import { ArrowLeft, Camera, Minus, Plus, UserRound, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { LoadError } from '@/components/admin-ui';
import { ScannerDialog, type ScanRead } from '@/components/scanner';
import { useStoreWorkspace } from '@/components/store-context';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea, Toggle } from '@/components/ui/field';
import { FormAlert } from '@/components/ui/form-alert';
import { PriceInput } from '@/components/ui/price-input';
import { Segmented } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { qs, useResource } from '@/lib/admin';
import { api, isApiError, type FieldErrors } from '@/lib/api';
import {
  BARCODE_PATTERN,
  GSTIN_PATTERN,
  KIND_HINT,
  MODE_LABEL,
  computeTotals,
  fmtQty,
  rupees,
  type BillSaved,
  type BillingMeta,
  type LookupItem,
  type NewLineFields,
  type Party,
  type PaymentMode,
} from '@/lib/billing';
import { cn } from '@/lib/cn';
import { Link, useRouter } from '@/lib/router';
import { useDebouncedValue } from '@/lib/use-debounced';
import { PAY_MODES } from './billing-bill';
import type { ScanResult } from './catalogue';

type CounterKind = 'invoice' | 'estimate';

/** A line on the counter. Quantity and discount stay as typed until the bill is saved. */
type Line = {
  key: string;
  catalogueItemId: string | null;
  inventoryItemId: string | null;
  name: string;
  unit: string;
  qty: string;
  unitPrice: number | null;
  discount: string;
  gstRate: number | null;
  hsnCode: string;
  stock: number | null;
  /** The item's barcode or code; on a line that isn't an item yet, the code that was scanned for it. */
  code: string;
  /** Only for lines that aren't an item yet: make it one of the store's items when the bill is saved. */
  save: boolean;
};

/** What a search result or a scan adds. */
type Found = Pick<Line, 'catalogueItemId' | 'inventoryItemId' | 'name' | 'unit' | 'gstRate' | 'hsnCode' | 'stock' | 'code'> & { price: number };

const fromLookup = (i: LookupItem): Found => ({
  catalogueItemId: i.catalogueItemId,
  inventoryItemId: i.inventoryItemId,
  name: i.name,
  unit: i.unit || 'pcs',
  price: i.salePrice,
  gstRate: i.gstRate,
  hsnCode: i.hsnCode,
  stock: i.stock,
  code: i.barcode || i.sku || '',
});

/** A scan or typed code rather than a name: no spaces and a run of digits (EAN, UPC, item codes). */
const looksLikeCode = (v: string) => BARCODE_PATTERN.test(v) && /\d{4,}/.test(v);

const qtyOf = (l: Line) => {
  const n = Number(l.qty);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : 0;
};
const pctOf = (l: Line) => {
  const n = Number(l.discount);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
};

let seq = 0;
const newKey = () => `l${Date.now().toString(36)}${(seq++).toString(36)}`;

type PartyDraft = { name: string; phone: string; gstin: string; stateCode: string; customerId: string | null };
const NO_PARTY: PartyDraft = { name: '', phone: '', gstin: '', stateCode: '', customerId: null };

/**
 * The counter: scan or search items into the bill (a USB scanner types the code and Enter), or
 * keep the camera open and scan pack after pack. Totals here are a preview worked out the same
 * way as the server; the saved bill shows the server's own figures.
 */
export default function NewBill({ kind: initialKind }: { kind: CounterKind }) {
  const { storeId } = useStoreWorkspace();
  const base = `/stores/${storeId}/billing`;
  const meta = useResource<BillingMeta>(`${base}/meta`);

  if (meta.error && !meta.data) {
    return (
      <div>
        <BackLink />
        <div className="mt-4">
          <LoadError onRetry={meta.reload} />
        </div>
      </div>
    );
  }
  if (!meta.data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-14" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  return <Counter meta={meta.data} initialKind={initialKind} />;
}

function BackLink() {
  const { storeId } = useStoreWorkspace();
  return (
    <Link href={`/stores/${storeId}/billing`} className="inline-flex items-center gap-1.5 text-[15px] font-medium text-ink-2 hover:text-ink">
      <ArrowLeft size={16} strokeWidth={1.75} aria-hidden /> All bills
    </Link>
  );
}

function Counter({ meta, initialKind }: { meta: BillingMeta; initialKind: CounterKind }) {
  const { storeId, can } = useStoreWorkspace();
  const base = `/stores/${storeId}/billing`;
  const toast = useToast();
  // New lines become store items only for admins whose role can edit the store's items.
  const canSaveItems = can('catalogue.edit');
  const router = useRouter();
  const searchRef = useRef<HTMLInputElement>(null);

  const [kind, setKind] = useState<CounterKind>(initialKind);
  const [lines, setLines] = useState<Line[]>([]);
  // Scans can arrive faster than React renders; adds read and write this copy so none are lost.
  const linesRef = useRef<Line[]>(lines);
  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);
  const [flashKey, setFlashKey] = useState('');
  const [text, setText] = useState('');
  const [highlight, setHighlight] = useState(-1);
  const [lookupNote, setLookupNote] = useState('');
  const [resolving, setResolving] = useState(false);
  const [camera, setCamera] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);

  const [party, setParty] = useState<PartyDraft>(NO_PARTY);
  const [showParty, setShowParty] = useState(false);
  const [billDiscount, setBillDiscount] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [paidNow, setPaidNow] = useState(true);
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [payAmount, setPayAmount] = useState<number | null>(null);
  const [payTouched, setPayTouched] = useState(false);
  const [cashGiven, setCashGiven] = useState<number | null>(null);
  const [reference, setReference] = useState('');

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const q = useDebouncedValue(text.trim(), 200);
  const results = useResource<{ items: LookupItem[] }>(q.length >= 1 ? `${base}/lookup/items${qs({ q })}` : null);
  const options = q.length >= 1 && text.trim() === q ? (results.data?.items ?? []).slice(0, 8) : [];

  const { store } = meta;
  const inclusive = store.pricesIncludeTax;
  const inter = Boolean(store.gstEnabled && party.stateCode && store.stateCode && party.stateCode !== store.stateCode);
  const totals = useMemo(
    () =>
      computeTotals({
        lines: lines.map((l) => ({
          key: l.key,
          catalogueItemId: l.catalogueItemId,
          inventoryItemId: l.inventoryItemId,
          name: l.name,
          hsnCode: l.hsnCode,
          unit: l.unit,
          quantity: qtyOf(l),
          unitPrice: l.unitPrice ?? 0,
          discountPercent: pctOf(l),
          gstRate: l.gstRate ?? store.defaultGstRate,
          stock: l.stock,
        })),
        charges: [],
        gstEnabled: store.gstEnabled,
        inclusive,
        inter,
        billDiscountPercent: 0,
        billDiscountAmount: billDiscount ?? 0,
        roundOff: meta.settings.roundOff !== false,
      }),
    [lines, store.gstEnabled, store.defaultGstRate, inclusive, inter, billDiscount, meta.settings.roundOff],
  );

  // The payment follows the total until someone types their own amount.
  const amountDue = payTouched ? (payAmount ?? 0) : totals.grandTotal;

  // A USB scanner "types" wherever the focus is. When nothing is being typed into, send it to the search box.
  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || camera) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || t.closest('dialog'))) return;
      searchRef.current?.focus();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [camera]);

  function flash(key: string) {
    setFlashKey(key);
    setTimeout(() => setFlashKey((k) => (k === key ? '' : k)), 900);
  }

  /** Adds the item, or one more of it if it's already on the bill. Returns the line's new quantity. */
  function add(f: Found): { name: string; qty: number } {
    const ls = linesRef.current;
    const same =
      f.catalogueItemId || f.inventoryItemId
        ? ls.find(
            (l) => l.catalogueItemId === f.catalogueItemId && l.inventoryItemId === f.inventoryItemId && l.name === f.name && l.unitPrice === f.price,
          )
        : undefined;
    let next: Line[];
    let qty = 1;
    if (same) {
      qty = Math.round((qtyOf(same) + 1) * 1000) / 1000;
      next = ls.map((l) => (l.key === same.key ? { ...l, qty: fmtQty(qty) } : l));
      flash(same.key);
    } else {
      const key = newKey();
      next = [...ls, { key, ...f, unitPrice: f.price, qty: '1', discount: '', save: true }];
      flash(key);
    }
    linesRef.current = next;
    setLines(next);
    setFormError('');
    return { name: f.name, qty };
  }

  /** An exact code: this store's barcode (any pack form), item code, or its own product QR. */
  async function findByCode(code: string): Promise<Found | null> {
    const res = await api<ScanResult>(`/stores/${storeId}/scan${qs({ code, lookup: 'false' })}`);
    const m = res.matches.find((x) => x.source === 'catalogue') ?? res.matches[0];
    if (!m) return null;
    return {
      catalogueItemId: m.catalogueItemId,
      inventoryItemId: m.inventoryItemId,
      name: m.name,
      unit: m.unit || 'pcs',
      price: m.price,
      gstRate: m.gstRate,
      hsnCode: m.hsnCode,
      stock: m.stock,
      code: m.barcode || m.sku,
    };
  }

  function clearSearch() {
    setText('');
    setHighlight(-1);
    searchRef.current?.focus();
  }

  async function onSearchKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' && options.length) {
      e.preventDefault();
      setHighlight((h) => (h + 1) % options.length);
      return;
    }
    if (e.key === 'ArrowUp' && options.length) {
      e.preventDefault();
      setHighlight((h) => (h <= 0 ? options.length - 1 : h - 1));
      return;
    }
    if (e.key === 'Escape') {
      clearSearch();
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const value = text.trim();
    if (!value || resolving) return;
    if (highlight >= 0 && options[highlight]) {
      add(fromLookup(options[highlight]!));
      clearSearch();
      return;
    }
    setResolving(true);
    setLookupNote('');
    try {
      const hit = await findByCode(value);
      if (hit) {
        add(hit);
        clearSearch();
        return;
      }
      // Not a code: a single search result is what they meant.
      const list = await api<{ items: LookupItem[] }>(`${base}/lookup/items${qs({ q: value })}`);
      if (list.items.length === 1) {
        add(fromLookup(list.items[0]!));
        clearSearch();
      } else {
        setLookupNote(
          list.items.length
            ? `More than one item matches “${value}”. Pick one with the arrow keys or the mouse.`
            : `Nothing in this store matches “${value}”. Add it below as a new line if it’s right.`,
        );
      }
    } catch (err) {
      setLookupNote(isApiError(err) ? err.message : 'The lookup failed. Try again.');
    } finally {
      setResolving(false);
    }
  }

  async function onCameraRead(read: ScanRead) {
    setCameraBusy(true);
    try {
      const hit = await findByCode(read.code);
      if (!hit) {
        // Leave the code in the search box so "Add … as a new line" keeps it on the line.
        setText(read.code);
        setLookupNote(`Nothing in this store matches “${read.code}”. Add it below as a new line if it’s right.`);
        setCameraStatus({ tone: 'error', text: `${read.code} isn’t in this store yet. Close the camera to add it as a new line.` });
        return;
      }
      const r = add(hit);
      setCameraStatus({ tone: 'success', text: `${r.name}${r.qty > 1 ? ` × ${fmtQty(r.qty)}` : ''} on the bill` });
    } catch (err) {
      setCameraStatus({ tone: 'error', text: isApiError(err) ? err.message : 'The lookup failed. Scan again.' });
    } finally {
      setCameraBusy(false);
    }
  }

  function addOneOff() {
    const value = text.trim();
    // A scanned code that wasn't found stays on the line as its barcode; the name is typed next.
    const code = looksLikeCode(value) ? value : '';
    const name = code ? '' : value;
    const key = newKey();
    setLines((ls) => [
      ...ls,
      {
        key,
        catalogueItemId: null,
        inventoryItemId: null,
        name,
        unit: 'pcs',
        qty: '1',
        unitPrice: null,
        discount: '',
        gstRate: null,
        hsnCode: '',
        stock: null,
        code,
        save: true,
      },
    ]);
    setText('');
    setLookupNote('');
    // Straight to the price of the new line.
    setTimeout(() => document.getElementById(`${key}-${name ? 'price' : 'name'}`)?.focus(), 0);
  }

  const setLine = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const bump = (l: Line, by: number) => setLine(l.key, { qty: fmtQty(Math.max(0, Math.round((qtyOf(l) + by) * 1000) / 1000) || 1) });

  async function save() {
    setFormError('');
    setFieldErrors({});
    if (!lines.length) return setFormError('Add at least one item.');
    const bad = lines.find((l) => !l.name.trim() || qtyOf(l) <= 0 || l.unitPrice === null);
    if (bad) {
      return setFormError(
        !bad.name.trim()
          ? 'Name every line.'
          : qtyOf(bad) <= 0
            ? `Enter a quantity for ${bad.name}.`
            : `Enter a price for ${bad.name}, like 20 or 49.50.`,
      );
    }
    if (party.gstin && !GSTIN_PATTERN.test(party.gstin)) return setFormError('The customer’s GSTIN doesn’t look right. It has 15 characters.');
    const hasParty = Boolean(party.name.trim() || party.phone.trim() || party.gstin);
    const body = {
      kind,
      ...(hasParty
        ? {
            party: {
              name: party.name.trim(),
              phone: party.phone.trim(),
              gstin: party.gstin,
              stateCode: party.stateCode,
              customerId: party.customerId,
            },
          }
        : {}),
      lines: lines.map((l) => ({
        catalogueItemId: l.catalogueItemId,
        inventoryItemId: l.inventoryItemId,
        name: l.name.trim().slice(0, 140),
        quantity: qtyOf(l),
        unitPrice: l.unitPrice ?? 0,
        unit: l.unit || 'pcs',
        ...(l.gstRate != null ? { gstRate: l.gstRate } : {}),
        ...(l.hsnCode ? { hsnCode: l.hsnCode } : {}),
        discountPercent: pctOf(l),
        ...newLineFields(l),
      })),
      billDiscountAmount: billDiscount ?? 0,
      notes: notes.trim(),
      ...(kind === 'invoice' && paidNow && amountDue > 0
        ? { payment: { amount: amountDue, mode, ...(reference.trim() ? { reference: reference.trim() } : {}) } }
        : {}),
    };
    setSaving(true);
    try {
      const out = await api<BillSaved>(`${base}/bills`, { body });
      toast({ tone: 'success', message: `${kind === 'invoice' ? 'Bill' : 'Estimate'} ${out.bill.number} saved · ${rupees(out.bill.grandTotal)}` });
      const saved = out.savedItems ?? [];
      if (saved.length)
        toast({
          tone: 'success',
          message: saved.length === 1 ? `${saved[0]!.name} saved to the store’s items` : `${saved.length} new items saved to the store’s items`,
        });
      out.warnings.forEach((w) => toast({ tone: 'error', message: w }));
      router.push(`${base}/${out.bill.id}`);
    } catch (err) {
      if (isApiError(err)) {
        setFieldErrors(err.fields);
        setFormError(err.message);
      } else setFormError('Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  /** barcode and saveToCatalogue, only on lines that aren't one of the store's items. */
  function newLineFields(l: Line): NewLineFields {
    if (l.catalogueItemId || l.inventoryItemId) return {};
    return { ...(BARCODE_PATTERN.test(l.code) ? { barcode: l.code } : {}), saveToCatalogue: canSaveItems && l.save };
  }

  const lineError = (i: number) =>
    Object.entries(fieldErrors)
      .filter(([k]) => k.startsWith(`lines[${i}]`))
      .map(([, v]) => v)[0];
  const change = cashGiven != null && mode === 'cash' ? cashGiven - amountDue : null;

  return (
    <div>
      <BackLink />
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold">{kind === 'invoice' ? 'New bill' : 'New estimate'}</h2>
          <p className="text-[15px] text-ink-2">
            {KIND_HINT[kind]} Next number <span className="num font-semibold text-ink">{meta.nextNumbers[kind]}</span>
          </p>
        </div>
        <Segmented<CounterKind>
          label="Bill or estimate"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'invoice', label: 'Bill' },
            { value: 'estimate', label: 'Estimate' },
          ]}
        />
      </div>

      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">
          {/* Search and scan */}
          <div className="relative">
            <div className="flex gap-2">
              <label htmlFor="counter-search" className="sr-only">
                Scan or search an item
              </label>
              <Input
                ref={searchRef}
                id="counter-search"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setHighlight(-1);
                  setLookupNote('');
                }}
                onKeyDown={onSearchKey}
                placeholder="Scan a barcode, or type an item name or code"
                autoComplete="off"
                spellCheck={false}
                autoFocus
                role="combobox"
                aria-expanded={options.length > 0}
                aria-controls="counter-results"
                aria-activedescendant={highlight >= 0 ? `counter-opt-${highlight}` : undefined}
                className="h-14 min-w-0 flex-1 text-[17px]"
              />
              <Button
                variant="secondary"
                className="h-14"
                onClick={() => {
                  setCameraStatus(null);
                  setCamera(true);
                }}
                icon={<Camera size={19} strokeWidth={1.75} aria-hidden />}
              >
                <span className="hidden sm:inline">Camera</span>
              </Button>
            </div>
            {options.length > 0 && (
              <ul
                id="counter-results"
                role="listbox"
                aria-label="Matching items"
                className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-[var(--radius-card)] border border-line-strong bg-surface shadow-[var(--shadow-float)]"
              >
                {options.map((o, i) => (
                  <li
                    key={`${o.source}-${o.catalogueItemId ?? o.inventoryItemId}-${o.name}`}
                    id={`counter-opt-${i}`}
                    role="option"
                    aria-selected={i === highlight}
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        add(fromLookup(o));
                        clearSearch();
                      }}
                      className={cn(
                        'flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-paper',
                        i === highlight && 'bg-brand-tint',
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{o.name}</span>
                        <span className="num block truncate text-sm text-ink-2">
                          {[o.barcode, o.sku].filter(Boolean).join(' · ') || (o.source === 'inventory' ? 'Stock item' : 'Catalogue')}
                          {o.stock != null && ` · ${fmtQty(o.stock)} ${o.unit} in stock`}
                        </span>
                      </span>
                      <span className="num shrink-0 font-semibold">{rupees(o.salePrice)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="mt-2 flex min-h-6 flex-wrap items-center justify-between gap-2 text-sm">
            <p className={lookupNote ? 'font-medium text-danger' : 'text-ink-2'} role="status">
              {resolving ? 'Looking up…' : lookupNote || 'A USB barcode scanner works anywhere on this page. Enter adds the item.'}
            </p>
            <button
              type="button"
              onClick={addOneOff}
              className="font-semibold underline decoration-line-strong underline-offset-4 hover:decoration-ink"
            >
              {text.trim() ? `Add “${text.trim().slice(0, 30)}” as a new line` : 'Add a line by hand'}
            </button>
          </div>

          {/* Lines */}
          <div className="mt-4">
            {lines.length === 0 ? (
              <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong px-5 py-10 text-center text-ink-2">
                Scan or search to add the first item.
              </div>
            ) : (
              <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
                {lines.map((l, i) => {
                  const t = totals.lines[i];
                  const err = lineError(i);
                  const free = !l.catalogueItemId && !l.inventoryItemId;
                  return (
                    <li key={l.key} className={cn('px-3 py-3 transition-colors duration-500 sm:px-4', flashKey === l.key && 'bg-accent-tint')}>
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          {free ? (
                            <Input
                              id={`${l.key}-name`}
                              value={l.name}
                              onChange={(e) => setLine(l.key, { name: e.target.value })}
                              placeholder={l.code ? 'Name this item' : 'What was sold'}
                              maxLength={140}
                              aria-label={`Line ${i + 1} name`}
                              className="h-10"
                            />
                          ) : (
                            <p className="font-semibold [overflow-wrap:anywhere]">{l.name}</p>
                          )}
                          <p className="num text-sm text-ink-2">
                            {[l.code, store.gstEnabled ? `GST ${l.gstRate ?? store.defaultGstRate}%` : ''].filter(Boolean).join(' · ')}
                            {l.stock != null && (
                              <span className={l.stock < qtyOf(l) ? 'font-semibold text-danger' : undefined}>
                                {l.code || store.gstEnabled ? ' · ' : ''}
                                {fmtQty(l.stock)} {l.unit} in stock
                              </span>
                            )}
                          </p>
                        </div>
                        <span className="num shrink-0 pt-0.5 text-right font-semibold">{rupees(t?.total ?? 0)}</span>
                        <button
                          type="button"
                          onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                          className="-mr-1 inline-flex size-9 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-paper hover:text-danger"
                          aria-label={`Remove ${l.name || `line ${i + 1}`}`}
                        >
                          <X size={18} aria-hidden />
                        </button>
                      </div>
                      <div className="mt-2 flex flex-wrap items-end gap-2">
                        <div>
                          <span className="block text-[13px] font-medium text-ink-2">Qty</span>
                          <div className="flex items-center">
                            <button
                              type="button"
                              onClick={() => bump(l, -1)}
                              className="inline-flex size-10 items-center justify-center rounded-l-[var(--radius-input)] border-[1.5px] border-r-0 border-line-strong bg-surface hover:bg-paper"
                              aria-label={`One less ${l.name}`}
                            >
                              <Minus size={16} aria-hidden />
                            </button>
                            <input
                              value={l.qty}
                              onChange={(e) => setLine(l.key, { qty: e.target.value.replace(/[^\d.]/g, '') })}
                              inputMode="decimal"
                              aria-label={`Quantity of ${l.name || `line ${i + 1}`}`}
                              className="num h-10 w-16 border-[1.5px] border-line-strong bg-surface px-2 text-center text-[16px] focus:border-brand focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => bump(l, 1)}
                              className="inline-flex size-10 items-center justify-center rounded-r-[var(--radius-input)] border-[1.5px] border-l-0 border-line-strong bg-surface hover:bg-paper"
                              aria-label={`One more ${l.name}`}
                            >
                              <Plus size={16} aria-hidden />
                            </button>
                          </div>
                        </div>
                        <label className="block w-28">
                          <span className="block text-[13px] font-medium text-ink-2">Price</span>
                          <PriceInput
                            id={`${l.key}-price`}
                            value={l.unitPrice}
                            onValueChange={(v) => setLine(l.key, { unitPrice: v })}
                            className="h-10"
                          />
                        </label>
                        <label className="block w-20">
                          <span className="block text-[13px] font-medium text-ink-2">Disc. %</span>
                          <Input
                            value={l.discount}
                            onChange={(e) => setLine(l.key, { discount: e.target.value.replace(/[^\d.]/g, '') })}
                            inputMode="decimal"
                            placeholder="0"
                            className="num h-10"
                          />
                        </label>
                        {free && store.gstEnabled && (
                          <label className="block w-24">
                            <span className="block text-[13px] font-medium text-ink-2">GST</span>
                            <Select
                              value={l.gstRate == null ? '' : String(l.gstRate)}
                              onChange={(e) => setLine(l.key, { gstRate: e.target.value === '' ? null : Number(e.target.value) })}
                              className="h-10 px-2 pr-7 text-[15px]"
                            >
                              <option value="">{store.defaultGstRate}%</option>
                              {meta.gstRates.map((r) => (
                                <option key={r} value={r}>
                                  {r}%
                                </option>
                              ))}
                            </Select>
                          </label>
                        )}
                      </div>
                      {free &&
                        (canSaveItems ? (
                          <Checkbox
                            checked={l.save}
                            onChange={(e) => setLine(l.key, { save: e.target.checked })}
                            className="mt-2"
                            label={
                              <span className="text-sm">
                                Save to the store’s items <span className="text-ink-2">· Hidden from the online store until shown</span>
                              </span>
                            }
                          />
                        ) : (
                          <p className="mt-2 text-sm text-ink-2">Only on this bill. Your role can’t add items to this store.</p>
                        ))}
                      {err && (
                        <p className="mt-1 text-sm font-medium text-danger" role="alert">
                          {err}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Customer */}
          <div className="mt-6">
            {!showParty && !party.name && !party.phone ? (
              <Button variant="secondary" onClick={() => setShowParty(true)} icon={<UserRound size={17} strokeWidth={1.75} aria-hidden />}>
                Add customer
              </Button>
            ) : (
              <PartyEditor
                value={party}
                onChange={setParty}
                states={meta.states}
                gstEnabled={store.gstEnabled}
                onRemove={() => {
                  setParty(NO_PARTY);
                  setShowParty(false);
                }}
              />
            )}
          </div>

          <Field label="Note on the bill" optional className="mt-5">
            {(f) => <Textarea id={f.id} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />}
          </Field>
        </div>

        {/* Totals and payment */}
        <aside className="h-fit space-y-4 rounded-[var(--radius-card)] border border-line bg-surface p-4 lg:sticky lg:top-4">
          <dl className="space-y-1 text-[15px]">
            <Row label={`Items (${lines.length})`} value={rupees(totals.subtotal)} />
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-2">
                <label htmlFor="bill-discount">Discount</label>
              </dt>
              <dd className="w-28">
                <PriceInput id="bill-discount" value={billDiscount} onValueChange={setBillDiscount} className="h-10" />
              </dd>
            </div>
            {store.gstEnabled && (
              <>
                <Row label="Taxable value" value={rupees(totals.taxable)} />
                {inter ? (
                  <Row label="IGST" value={rupees(totals.igst)} />
                ) : (
                  <>
                    <Row label="CGST" value={rupees(totals.cgst)} />
                    <Row label="SGST" value={rupees(totals.sgst)} />
                  </>
                )}
              </>
            )}
            {totals.roundOff !== 0 && <Row label="Round off" value={`${totals.roundOff > 0 ? '+' : '−'} ${rupees(Math.abs(totals.roundOff))}`} />}
            <div className="flex items-baseline justify-between gap-3 border-t border-line pt-2">
              <dt className="text-lg font-bold">Total</dt>
              <dd className="num text-2xl font-bold">{rupees(totals.grandTotal)}</dd>
            </div>
            <p className="text-sm text-ink-2">
              {store.gstEnabled ? `Prices ${inclusive ? 'include' : 'exclude'} GST. ` : ''}The saved bill shows the final figures.
            </p>
          </dl>

          {kind === 'invoice' && (
            <div className="space-y-3 border-t border-line pt-4">
              <Toggle
                checked={paidNow}
                onChange={setPaidNow}
                label="Paid now"
                description={paidNow ? undefined : 'Saved as unpaid. Record the payment later.'}
              />
              {paidNow && (
                <>
                  <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Paid by">
                    {PAY_MODES.map((m) => (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={mode === m}
                        onClick={() => setMode(m)}
                        className={cn(
                          'h-9 rounded-full border px-3 text-[14px] font-semibold',
                          mode === m ? 'border-ink bg-ink text-paper' : 'border-line-strong bg-surface text-ink-2 hover:text-ink',
                        )}
                      >
                        {MODE_LABEL[m]}
                      </button>
                    ))}
                  </div>
                  <label className="block">
                    <span className="block text-[14px] font-semibold">Amount received</span>
                    <PriceInput
                      value={payTouched ? payAmount : totals.grandTotal}
                      onValueChange={(v) => {
                        setPayTouched(true);
                        setPayAmount(v);
                      }}
                    />
                  </label>
                  {payTouched && amountDue < totals.grandTotal && (
                    <p className="text-sm text-ink-2">
                      <span className="num font-semibold text-ink">{rupees(totals.grandTotal - amountDue)}</span> stays on the bill as owed.{' '}
                      <button
                        type="button"
                        className="font-semibold underline underline-offset-4"
                        onClick={() => {
                          setPayTouched(false);
                          setPayAmount(null);
                        }}
                      >
                        Full amount
                      </button>
                    </p>
                  )}
                  {mode === 'cash' ? (
                    <label className="block">
                      <span className="block text-[14px] font-semibold">
                        Cash given <span className="font-normal text-ink-3">(optional)</span>
                      </span>
                      <PriceInput value={cashGiven} onValueChange={setCashGiven} />
                      {change != null && (
                        <span className={cn('mt-1 block text-[15px]', change < 0 ? 'text-danger' : 'text-ink')}>
                          {change < 0 ? (
                            <>
                              <span className="num font-semibold">{rupees(-change)}</span> short
                            </>
                          ) : (
                            <>
                              Give back <span className="num font-semibold">{rupees(change)}</span>
                            </>
                          )}
                        </span>
                      )}
                    </label>
                  ) : (
                    <label className="block">
                      <span className="block text-[14px] font-semibold">
                        Reference <span className="font-normal text-ink-3">(optional)</span>
                      </span>
                      <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} className="h-11" />
                    </label>
                  )}
                </>
              )}
            </div>
          )}

          <FormAlert>{formError}</FormAlert>
          <Button block size="lg" onClick={save} loading={saving} disabled={!lines.length}>
            {kind === 'invoice' ? `Save bill · ${rupees(totals.grandTotal)}` : 'Save estimate'}
          </Button>
        </aside>
      </div>

      {camera && (
        <ScannerDialog
          continuous
          title="Scan items onto the bill"
          hint="Keep scanning: each pack adds one, the same pack again adds one more."
          onClose={() => {
            setCamera(false);
            searchRef.current?.focus();
          }}
          onScan={(r) => void onCameraRead(r)}
          busy={cameraBusy}
          status={cameraStatus}
        />
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-ink-2">{label}</dt>
      <dd className="num">{value}</dd>
    </div>
  );
}

/** Customer on the bill: pick someone billed before or a store customer, or type them in. */
function PartyEditor({
  value,
  onChange,
  onRemove,
  states,
  gstEnabled,
}: {
  value: PartyDraft;
  onChange: (p: PartyDraft) => void;
  onRemove: () => void;
  states: BillingMeta['states'];
  gstEnabled: boolean;
}) {
  const { storeId } = useStoreWorkspace();
  const [query, setQuery] = useState('');
  const q = useDebouncedValue(query.trim(), 250);
  const found = useResource<{ parties: Party[] }>(q.length >= 2 ? `/stores/${storeId}/billing/lookup/parties${qs({ q, side: 'sales' })}` : null);
  const set = (patch: Partial<PartyDraft>) => onChange({ ...value, ...patch });
  const picked = Boolean(value.customerId || value.name || value.phone);

  return (
    <section aria-labelledby="party-heading" className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 id="party-heading" className="text-[15px] font-semibold">
          Customer
        </h3>
        <button type="button" onClick={onRemove} className="text-sm font-semibold text-ink-2 underline underline-offset-4 hover:text-ink">
          No customer
        </button>
      </div>
      {!picked && (
        <div className="mt-2">
          <label htmlFor="party-search" className="sr-only">
            Find a customer
          </label>
          <Input
            id="party-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find by name, phone or GSTIN"
            autoComplete="off"
            className="h-11"
          />
          {q.length >= 2 && (
            <ul className="mt-1 divide-y divide-line overflow-hidden rounded-[var(--radius-input)] border border-line">
              {(found.data?.parties ?? []).slice(0, 6).map((p, i) => (
                <li key={`${p.key ?? p.customerId ?? ''}-${i}`}>
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left hover:bg-paper"
                    onClick={() => {
                      onChange({
                        name: p.name,
                        phone: p.phone,
                        gstin: p.gstin ?? '',
                        stateCode: p.stateCode ?? '',
                        customerId: p.customerId ?? null,
                      });
                      setQuery('');
                    }}
                  >
                    <span className="block truncate font-medium">{p.name || p.phone}</span>
                    <span className="num block truncate text-sm text-ink-2">{[p.phone, p.gstin].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              ))}
              {found.data && found.data.parties.length === 0 && (
                <li className="px-3 py-2 text-sm text-ink-2">No one matches. Type their details below.</li>
              )}
            </ul>
          )}
        </div>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="block text-[14px] font-semibold">Name</span>
          <Input value={value.name} onChange={(e) => set({ name: e.target.value, customerId: null })} maxLength={120} className="h-11" />
        </label>
        <label className="block">
          <span className="block text-[14px] font-semibold">Phone</span>
          <Input
            value={value.phone}
            onChange={(e) => set({ phone: e.target.value, customerId: null })}
            inputMode="tel"
            maxLength={20}
            className="num h-11"
          />
        </label>
        {gstEnabled && (
          <>
            <label className="block">
              <span className="block text-[14px] font-semibold">
                GSTIN <span className="font-normal text-ink-3">(for a business)</span>
              </span>
              <Input
                value={value.gstin}
                onChange={(e) => {
                  const gstin = e.target.value.toUpperCase().replace(/\s/g, '').slice(0, 15);
                  // The first two digits of a GSTIN are the state.
                  set({ gstin, ...(/^\d{2}/.test(gstin) ? { stateCode: gstin.slice(0, 2) } : {}) });
                }}
                maxLength={15}
                spellCheck={false}
                className="num h-11"
              />
            </label>
            <label className="block">
              <span className="block text-[14px] font-semibold">State</span>
              <Select value={value.stateCode} onChange={(e) => set({ stateCode: e.target.value })} className="h-11">
                <option value="">Same as the store</option>
                {states.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </label>
          </>
        )}
      </div>
    </section>
  );
}
