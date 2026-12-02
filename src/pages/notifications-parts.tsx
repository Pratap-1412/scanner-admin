import { ChevronDown, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrandMark } from '@/components/ui/brand';
import { Input } from '@/components/ui/field';
import { qs, useResource, type AdminStore, type AdminUser, type Paged } from '@/lib/admin';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { APP_NAME } from '@/lib/site';
import { useDebouncedValue } from '@/lib/use-debounced';

/* ---------- API shapes (api/src/modules/notifications/broadcast.routes.ts) ---------- */

export type BroadcastStatus = 'draft' | 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';
export type Audience = 'all' | 'owners' | 'business_types' | 'stores' | 'users';

export type Broadcast = {
  id: string;
  name: string;
  title: string;
  body: string;
  imageUrl: string;
  link: string;
  actions: { key: string; label: string; link: string }[];
  category: 'updates' | 'system';
  eventAt: string | null;
  deadlineAt: string | null;
  dismissAtDeadline: boolean;
  reminders: number[];
  remindersSent: number[];
  audience: Audience;
  businessTypes: string[];
  storeIds: string[];
  userIds: string[];
  scheduledAt: string | null;
  status: BroadcastStatus;
  sentAt: string | null;
  counts: { recipients: number; reminders: number };
  lastError: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
};

export const STATUS: Record<BroadcastStatus, { label: string; tone: 'neutral' | 'brand' | 'success' | 'warning' | 'danger' }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  scheduled: { label: 'Scheduled', tone: 'brand' },
  sending: { label: 'Sending', tone: 'warning' },
  sent: { label: 'Sent', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'danger' },
};

export const AUDIENCE_LABEL: Record<Audience, string> = {
  all: 'All shop accounts',
  owners: 'Store owners only',
  business_types: 'Kinds of shop',
  stores: 'Specific stores',
  users: 'Specific accounts',
};

/** Minutes before the deadline. */
export const REMINDER_CHOICES = [
  { minutes: 1440, label: '1 day before' },
  { minutes: 180, label: '3 hours before' },
  { minutes: 60, label: '1 hour before' },
  { minutes: 15, label: '15 min before' },
];
export const reminderLabel = (m: number) =>
  REMINDER_CHOICES.find((c) => c.minutes === m)?.label ??
  (m % 1440 === 0 ? `${m / 1440} days before` : m % 60 === 0 ? `${m / 60} hours before` : `${m} min before`);

/* ---------- India time ---------- */

/** Campaign times are entered and shown in India time, whatever the admin's computer is set to. */
export const TIME_ZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 330 * 60_000;

/** ISO instant → "YYYY-MM-DDTHH:mm" for a datetime-local input, in India time. */
export const toIstInput = (iso: string | null | undefined) =>
  iso ? new Date(new Date(iso).getTime() + IST_OFFSET_MS).toISOString().slice(0, 16) : '';
/** "YYYY-MM-DDTHH:mm" in India time → ISO instant, or null when empty or unreadable. */
export function fromIstInput(v: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}:00+05:30`);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

const istFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: TIME_ZONE,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
const istTime = new Intl.DateTimeFormat('en-IN', { timeZone: TIME_ZONE, hour: 'numeric', minute: '2-digit' });
export const formatIst = (iso: string | null | undefined) => (iso ? istFormat.format(new Date(iso)) : '—');

/** "2d 4h", "3h 12m", "45m", "40s". */
export function countdown(ms: number) {
  if (ms <= 0) return 'Ended';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

/** The current time, ticking. */
export function useNow(everyMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/* ---------- Phone preview ---------- */

export type PreviewData = {
  title: string;
  body: string;
  imageUrl: string;
  actions: { label: string }[];
  eventAt: string | null;
  deadlineAt: string | null;
  category: 'updates' | 'system';
};

/**
 * Roughly how the push looks in an Android notification shade: app name and time, title, body,
 * the big picture and up to two buttons. Collapsed shows one line of body like the real thing.
 */
export function PhonePreview({ data }: { data: PreviewData }) {
  const now = useNow(1000);
  const [expanded, setExpanded] = useState(true);
  const [imageFailed, setImageFailed] = useState('');
  const deadline = data.deadlineAt ? new Date(data.deadlineAt).getTime() : null;
  const showImage = Boolean(data.imageUrl && /^https:\/\//.test(data.imageUrl) && imageFailed !== data.imageUrl);
  const actions = data.actions.filter((a) => a.label.trim());

  return (
    <figure aria-label="Preview on an Android phone" className="mx-auto w-full max-w-[320px]">
      <div className="rounded-[34px] border-[6px] border-ink bg-ink p-1">
        <div className="min-h-[420px] rounded-[26px] bg-[#dfe3e1] px-2.5 pb-6 pt-2">
          {/* Status bar */}
          <div className="num flex items-center justify-between px-2 text-[11px] font-semibold text-ink">
            <span>{istTime.format(new Date(now))}</span>
            <span className="h-3 w-12 rounded-full bg-ink" aria-hidden />
            <span aria-hidden>5G ▮</span>
          </div>
          <div className="mt-4 rounded-[22px] bg-surface p-3.5 text-ink shadow-[0_1px_2px_rgb(29_38_34/0.12)]">
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="flex w-full items-center gap-1.5 text-left text-[11px] text-ink-2"
              aria-expanded={expanded}
              aria-label={expanded ? 'Collapse the preview' : 'Expand the preview'}
            >
              <span className="flex size-5 items-center justify-center rounded-full bg-brand">
                <BrandMark tone="reverse" className="size-3.5" />
              </span>
              <span className="font-medium text-ink">{APP_NAME}</span>
              <span>· {data.category === 'system' ? 'Important' : 'Updates'}</span>
              <span>· now</span>
              <ChevronDown size={14} className={cn('ml-auto transition-transform', expanded && 'rotate-180')} aria-hidden />
            </button>
            <div className="mt-1.5 flex gap-3">
              <div className="min-w-0 flex-1">
                <p className={cn('text-[14px] font-semibold leading-snug [overflow-wrap:anywhere]', !expanded && 'truncate')}>
                  {data.title || <span className="text-ink-3">Title</span>}
                </p>
                {data.body && (
                  <p
                    className={cn(
                      'mt-0.5 whitespace-pre-line text-[13px] leading-snug text-ink-2 [overflow-wrap:anywhere]',
                      !expanded && 'line-clamp-1',
                    )}
                  >
                    {data.body}
                  </p>
                )}
              </div>
              {!expanded && showImage && (
                <img src={data.imageUrl} alt="" referrerPolicy="no-referrer" className="size-10 shrink-0 rounded-md object-cover" />
              )}
            </div>
            {(data.eventAt || deadline) && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {data.eventAt && (
                  <span className="num inline-flex h-6 items-center rounded-full bg-paper-deep px-2 text-[11px] font-semibold text-ink-2">
                    {formatIst(data.eventAt)}
                  </span>
                )}
                {deadline && (
                  <span
                    className={cn(
                      'num inline-flex h-6 items-center rounded-full px-2 text-[11px] font-semibold',
                      deadline - now < 3_600_000 ? 'bg-danger-tint text-danger' : 'bg-accent-tint text-warning',
                    )}
                  >
                    {deadline > now ? `Ends in ${countdown(deadline - now)}` : 'Ended'}
                  </span>
                )}
              </div>
            )}
            {expanded && showImage && (
              <img
                src={data.imageUrl}
                alt=""
                referrerPolicy="no-referrer"
                onError={() => setImageFailed(data.imageUrl)}
                className="mt-2.5 aspect-[2/1] w-full rounded-xl bg-paper-deep object-cover"
              />
            )}
            {expanded && actions.length > 0 && (
              <div className="mt-2.5 flex gap-4">
                {actions.map((a, i) => (
                  <span key={i} className="truncate text-[13px] font-semibold text-brand">
                    {a.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      <figcaption className="mt-2 text-center text-sm text-ink-2">
        Preview. Each phone draws it a little differently{imageFailed === data.imageUrl && data.imageUrl ? '; the picture didn’t load' : ''}.
      </figcaption>
    </figure>
  );
}

/* ---------- Audience pickers ---------- */

export type Picked = { id: string; name: string; detail: string };

/** Names for ids saved on a campaign, fetched one by one (there is no batch lookup). */
export function useNames(ids: string[], kind: 'stores' | 'users', known: Picked[]) {
  const [names, setNames] = useState<Record<string, Picked>>({});
  const missing = ids.filter((id) => !names[id] && !known.some((k) => k.id === id)).slice(0, 50);
  const key = missing.join(',');
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    Promise.all(
      key.split(',').map(async (id): Promise<Picked> => {
        try {
          if (kind === 'stores') {
            const r = await api<{ store: { name: string; slug: string } }>(`/stores/${id}`);
            return { id, name: r.store.name, detail: `/s/${r.store.slug}` };
          }
          const r = await api<{ user: AdminUser }>(`/admin/users/${id}`);
          return { id, name: r.user.name, detail: r.user.email };
        } catch {
          return { id, name: kind === 'stores' ? 'A store' : 'An account', detail: `…${id.slice(-6)}` };
        }
      }),
    ).then((list) => {
      if (!cancelled) setNames((n) => ({ ...n, ...Object.fromEntries(list.map((p) => [p.id, p])) }));
    });
    return () => {
      cancelled = true;
    };
  }, [key, kind]);
  return (id: string) => known.find((k) => k.id === id) ?? names[id] ?? { id, name: 'Loading…', detail: '' };
}

/** Search stores (or accounts) and collect several. */
export function MultiPicker({
  kind,
  ids,
  onChange,
  invalid,
  disabled,
}: {
  kind: 'stores' | 'users';
  ids: string[];
  onChange: (ids: string[]) => void;
  invalid?: boolean;
  disabled?: boolean;
}) {
  const [text, setText] = useState('');
  const [known, setKnown] = useState<Picked[]>([]);
  const q = useDebouncedValue(text.trim(), 250);
  const path = q.length >= 2 ? (kind === 'stores' ? `/admin/stores${qs({ q })}` : `/admin/users${qs({ q, status: 'active' })}`) : null;
  const res = useResource<Paged<'stores', AdminStore> & Paged<'users', AdminUser>>(path);
  const nameOf = useNames(ids, kind, known);
  const options: Picked[] = (
    kind === 'stores'
      ? (res.data?.stores ?? []).map((s) => ({ id: s.id, name: s.name, detail: `/s/${s.slug}${s.owner ? ` · ${s.owner.name}` : ''}` }))
      : (res.data?.users ?? []).map((u) => ({ id: u.id, name: u.name, detail: `${u.email}${u.phone ? ` · ${u.phone}` : ''}` }))
  )
    .filter((o) => !ids.includes(o.id))
    .slice(0, 8);
  const noun = kind === 'stores' ? 'store' : 'account';

  function pick(o: Picked) {
    setKnown((k) => [...k.filter((x) => x.id !== o.id), o]);
    onChange([...ids, o.id]);
    setText('');
  }

  return (
    <div>
      {ids.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5" aria-label={`Chosen ${noun}s`}>
          {ids.map((id) => {
            const p = nameOf(id);
            return (
              <li
                key={id}
                className="inline-flex h-9 max-w-full items-center gap-1 rounded-full border border-line-strong bg-surface pl-3 pr-1 text-[14px]"
              >
                <span className="truncate font-medium" title={p.detail}>
                  {p.name}
                </span>
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => onChange(ids.filter((x) => x !== id))}
                    className="inline-flex size-7 items-center justify-center rounded-full text-ink-2 hover:bg-paper hover:text-ink"
                    aria-label={`Remove ${p.name}`}
                  >
                    <X size={14} aria-hidden />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!disabled && (
        <>
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={kind === 'stores' ? 'Search store name or link' : 'Search name, email or phone'}
            aria-label={`Add a ${noun}`}
            aria-invalid={invalid}
            autoComplete="off"
            className="h-11"
          />
          {q.length >= 2 && (
            <ul className="mt-1 divide-y divide-line overflow-hidden rounded-[var(--radius-input)] border border-line bg-surface">
              {res.error ? (
                <li className="px-3 py-2.5 text-sm text-danger">
                  {kind === 'stores'
                    ? 'Searching stores needs the “view stores” permission.'
                    : 'Searching accounts needs the “view accounts” permission.'}
                </li>
              ) : options.length === 0 ? (
                <li className="px-3 py-2.5 text-sm text-ink-2">{res.data ? `No ${noun} matches.` : 'Searching…'}</li>
              ) : (
                options.map((o) => (
                  <li key={o.id}>
                    <button type="button" onClick={() => pick(o)} className="block w-full px-3 py-2 text-left hover:bg-paper">
                      <span className="block truncate font-medium">{o.name}</span>
                      <span className="block truncate text-sm text-ink-2">{o.detail}</span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
