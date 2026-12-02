import { ArrowLeft, Copy, ImagePlus, Plus, Send, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { RequirePermission } from '@/components/admin-shell';
import { LoadError, Pager } from '@/components/admin-ui';
import { PageBody, PageHeader } from '@/components/page';
import { Button, ButtonLink, Spinner } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Textarea, Toggle } from '@/components/ui/field';
import { FormAlert } from '@/components/ui/form-alert';
import { Segmented } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusPill } from '@/components/ui/status-pill';
import { useToast } from '@/components/ui/toast';
import { qs, timeAgo, useResource } from '@/lib/admin';
import { api, isApiError, type FieldErrors } from '@/lib/api';
import { BUSINESS_TYPES, businessTypeLabel } from '@/lib/business-types';
import { cn } from '@/lib/cn';
import { Link, useRouter } from '@/lib/router';
import { useDebouncedValue } from '@/lib/use-debounced';
import {
  AUDIENCE_LABEL,
  MultiPicker,
  PhonePreview,
  REMINDER_CHOICES,
  STATUS,
  countdown,
  formatIst,
  fromIstInput,
  reminderLabel,
  toIstInput,
  useNow,
  type Audience,
  type Broadcast,
  type BroadcastStatus,
} from './notifications-parts';

/** Campaigns to shop accounts: list (`/notifications`), new (`/notifications/new`) and one (`/notifications/:id`). */
export default function NotificationsPage({ open }: { open?: string }) {
  return <RequirePermission perm="notifications.send">{open ? <CampaignLoader id={open} /> : <CampaignList />}</RequirePermission>;
}

/* ---------- List ---------- */

const PAGE_SIZE = 20;

function CampaignList() {
  const [status, setStatus] = useState<'' | BroadcastStatus>('');
  const [page, setPage] = useState(1);
  const list = useResource<{ broadcasts: Broadcast[]; total: number; page: number }>(`/admin/notifications${qs({ status, page })}`);

  return (
    <PageBody className="max-w-6xl">
      <PageHeader
        title="Notifications"
        description="Messages to shop owners and their teams: on their phones, in the browser and in the dashboard’s notification list."
        action={
          <ButtonLink href="/notifications/new" icon={<Plus size={18} strokeWidth={1.75} aria-hidden />}>
            New campaign
          </ButtonLink>
        }
      />
      <div className="overflow-x-auto [scrollbar-width:none]">
        <Segmented<'' | BroadcastStatus>
          label="Show"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All' },
            { value: 'draft', label: 'Drafts' },
            { value: 'scheduled', label: 'Scheduled' },
            { value: 'sent', label: 'Sent' },
            { value: 'failed', label: 'Failed' },
            { value: 'cancelled', label: 'Cancelled' },
          ]}
        />
      </div>
      <div className="mt-5">
        {list.error && !list.data ? (
          <LoadError onRetry={list.reload} />
        ) : !list.data ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
        ) : list.data.broadcasts.length === 0 ? (
          <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong px-5 py-8">
            <h2 className="text-lg font-semibold">{status ? 'Nothing here' : 'No campaigns yet'}</h2>
            <p className="mt-1 max-w-md text-ink-2">
              {status
                ? 'No campaigns have this status.'
                : 'Write one with a title, an optional picture and buttons, choose who gets it, and send it now or later.'}
            </p>
          </div>
        ) : (
          <>
            <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
              {list.data.broadcasts.map((b) => (
                <li key={b.id}>
                  <Link href={`/notifications/${b.id}`} className="flex items-start gap-3 px-4 py-3.5 hover:bg-paper/60">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="truncate font-semibold">{b.name}</span>
                        <StatusPill tone={STATUS[b.status].tone}>{STATUS[b.status].label}</StatusPill>
                      </p>
                      <p className="truncate text-[15px] text-ink-2">{b.title}</p>
                      <p className="mt-0.5 text-sm text-ink-2">
                        {audienceSummary(b)} · {whenLine(b)}
                        {b.createdByName && ` · by ${b.createdByName}`}
                      </p>
                      {b.status === 'failed' && b.lastError && <p className="mt-1 text-sm font-medium text-danger">{b.lastError}</p>}
                    </div>
                    {(b.status === 'sent' || b.counts.recipients > 0) && (
                      <div className="num shrink-0 text-right text-sm text-ink-2">
                        <span className="block text-[15px] font-semibold text-ink">{b.counts.recipients}</span>
                        reached
                        {b.counts.reminders > 0 && <span className="block">{b.counts.reminders} reminders</span>}
                      </div>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
            <Pager page={list.data.page} pageSize={PAGE_SIZE} total={list.data.total} onPage={setPage} />
          </>
        )}
      </div>
    </PageBody>
  );
}

function audienceSummary(b: Pick<Broadcast, 'audience' | 'businessTypes' | 'storeIds' | 'userIds'>) {
  switch (b.audience) {
    case 'business_types':
      return b.businessTypes.length <= 2 ? b.businessTypes.map(businessTypeLabel).join(', ') : `${b.businessTypes.length} kinds of shop`;
    case 'stores':
      return `${b.storeIds.length} store${b.storeIds.length === 1 ? '' : 's'}`;
    case 'users':
      return `${b.userIds.length} account${b.userIds.length === 1 ? '' : 's'}`;
    default:
      return AUDIENCE_LABEL[b.audience];
  }
}

function whenLine(b: Broadcast) {
  if (b.status === 'scheduled') return `goes out ${formatIst(b.scheduledAt)}`;
  if (b.status === 'sent' && b.sentAt) return `sent ${formatIst(b.sentAt)}`;
  if (b.status === 'sending') return 'sending now';
  return `changed ${timeAgo(b.updatedAt)}`;
}

/* ---------- One campaign ---------- */

function CampaignLoader({ id }: { id: string }) {
  const res = useResource<{ broadcast: Broadcast }>(id === 'new' ? null : `/admin/notifications/${id}`);
  if (id === 'new') return <Composer saved={null} reload={() => undefined} />;
  if (res.error && !res.data) {
    return (
      <PageBody>
        <BackLink />
        <div className="mt-6">
          {isApiError(res.error) && res.error.status === 404 ? (
            <p className="text-ink-2">This campaign doesn’t exist.</p>
          ) : (
            <LoadError onRetry={res.reload} />
          )}
        </div>
      </PageBody>
    );
  }
  if (!res.data) {
    return (
      <PageBody className="max-w-6xl">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="mt-6 h-96" />
      </PageBody>
    );
  }
  return <Composer key={res.data.broadcast.updatedAt} saved={res.data.broadcast} reload={res.reload} />;
}

function BackLink() {
  return (
    <Link href="/notifications" className="inline-flex items-center gap-1.5 text-[15px] font-medium text-ink-2 hover:text-ink">
      <ArrowLeft size={16} strokeWidth={1.75} aria-hidden /> All campaigns
    </Link>
  );
}

type Form = {
  name: string;
  title: string;
  body: string;
  imageUrl: string;
  link: string;
  actions: { label: string; link: string }[];
  category: 'updates' | 'system';
  eventAt: string;
  deadlineAt: string;
  dismissAtDeadline: boolean;
  reminders: number[];
  audience: Audience;
  businessTypes: string[];
  storeIds: string[];
  userIds: string[];
  when: 'now' | 'later';
  scheduledAt: string;
};

const fromBroadcast = (b: Broadcast | null): Form => ({
  name: b?.name ?? '',
  title: b?.title ?? '',
  body: b?.body ?? '',
  imageUrl: b?.imageUrl ?? '',
  link: b?.link ?? '',
  actions: b?.actions.map((a) => ({ label: a.label, link: a.link })) ?? [],
  category: b?.category ?? 'updates',
  eventAt: toIstInput(b?.eventAt),
  deadlineAt: toIstInput(b?.deadlineAt),
  dismissAtDeadline: b?.dismissAtDeadline ?? false,
  reminders: b?.reminders ?? [],
  audience: b?.audience ?? 'all',
  businessTypes: b?.businessTypes ?? [],
  storeIds: b?.storeIds ?? [],
  userIds: b?.userIds ?? [],
  when: b?.scheduledAt ? 'later' : 'now',
  scheduledAt: toIstInput(b?.scheduledAt),
});

const LINK = /^(\/dashboard(\/[\w\-/?=&.%]*)?|https:\/\/\S{3,490})$/;

/** The request body for create, update and estimate. */
function bodyOf(f: Form) {
  return {
    name: f.name.trim(),
    title: f.title.trim(),
    body: f.body.trim(),
    imageUrl: f.imageUrl.trim(),
    link: f.link.trim(),
    actions: f.actions.filter((a) => a.label.trim()).map((a) => ({ label: a.label.trim(), link: a.link.trim() })),
    category: f.category,
    eventAt: fromIstInput(f.eventAt),
    deadlineAt: fromIstInput(f.deadlineAt),
    dismissAtDeadline: Boolean(f.deadlineAt) && f.dismissAtDeadline,
    reminders: f.deadlineAt ? f.reminders : [],
    audience: f.audience,
    businessTypes: f.audience === 'business_types' ? f.businessTypes : [],
    storeIds: f.audience === 'stores' ? f.storeIds : [],
    userIds: f.audience === 'users' ? f.userIds : [],
    scheduledAt: f.when === 'later' ? fromIstInput(f.scheduledAt) : null,
  };
}

/** Checks the browser can make before asking the server. Returns field errors. */
function check(f: Form): FieldErrors {
  const e: FieldErrors = {};
  if (!f.name.trim()) e.name = 'Name this campaign, for your list.';
  if (!f.title.trim()) e.title = 'Add a title.';
  if (f.imageUrl.trim() && !/^https:\/\/\S{3,990}$/.test(f.imageUrl.trim())) e.imageUrl = 'Use an https image link.';
  if (f.link.trim() && !LINK.test(f.link.trim())) e.link = 'Use a /dashboard path or an https link.';
  f.actions.forEach((a, i) => {
    if (a.link.trim() && !LINK.test(a.link.trim())) e[`actions[${i}].link`] = 'Use a /dashboard path or an https link.';
    if (!a.label.trim() && a.link.trim()) e[`actions[${i}].label`] = 'Name the button.';
  });
  const deadline = fromIstInput(f.deadlineAt);
  const scheduled = f.when === 'later' ? fromIstInput(f.scheduledAt) : null;
  if (f.deadlineAt && !deadline) e.deadlineAt = 'Pick a date and time.';
  if (deadline && Date.parse(deadline) <= Date.now()) e.deadlineAt = 'Pick a time in the future.';
  if (f.when === 'later' && !scheduled) e.scheduledAt = 'Pick when to send it.';
  if (scheduled && Date.parse(scheduled) <= Date.now()) e.scheduledAt = 'Pick a time in the future.';
  if (deadline && scheduled && deadline <= scheduled) e.deadlineAt = 'The deadline must be after the send time.';
  if (f.audience === 'business_types' && !f.businessTypes.length) e.businessTypes = 'Choose one or more.';
  if (f.audience === 'stores' && !f.storeIds.length) e.storeIds = 'Choose one or more stores.';
  if (f.audience === 'users' && !f.userIds.length) e.userIds = 'Choose one or more accounts.';
  return e;
}

const MAX_IMAGE = 5 * 1024 * 1024;

function Composer({ saved, reload }: { saved: Broadcast | null; reload: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = useState<Form>(() => fromBroadcast(saved));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'send' | 'cancel' | 'duplicate' | 'delete'>('');
  const [confirm, setConfirm] = useState<'' | 'send' | 'cancel' | 'delete'>('');
  const [uploading, setUploading] = useState(false);
  const [uploadNote, setUploadNote] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const now = useNow(30_000);

  const editable = !saved || saved.status === 'draft' || saved.status === 'scheduled';
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  // Reach estimate: who the audience covers right now.
  const audienceKey = JSON.stringify([f.audience, f.businessTypes, f.storeIds, f.userIds]);
  const settledAudience = useDebouncedValue(audienceKey, 400);
  const [reach, setReach] = useState<{ key: string; recipients: number } | null>(null);
  const [reachError, setReachError] = useState(false);
  useEffect(() => {
    const [audience, businessTypes, storeIds, userIds] = JSON.parse(settledAudience) as [Audience, string[], string[], string[]];
    const incomplete =
      (audience === 'business_types' && !businessTypes.length) ||
      (audience === 'stores' && !storeIds.length) ||
      (audience === 'users' && !userIds.length);
    if (incomplete) {
      setReach({ key: settledAudience, recipients: 0 });
      return;
    }
    const controller = new AbortController();
    setReachError(false);
    api<{ recipients: number }>('/admin/notifications/estimate', {
      body: { audience, businessTypes, storeIds, userIds },
      signal: controller.signal,
    })
      .then((r) => setReach({ key: settledAudience, recipients: r.recipients }))
      .catch((err: unknown) => {
        if ((err as Error).name !== 'AbortError') setReachError(true);
      });
    return () => controller.abort();
  }, [settledAudience]);
  const reachKnown = reach && reach.key === audienceKey ? reach.recipients : null;

  function applyServerError(err: unknown) {
    if (isApiError(err)) {
      setErrors(err.fields);
      setFormError(err.message);
    } else setFormError('Something went wrong. Please try again.');
  }

  /** Saves the form (create or update). Returns the saved campaign, or null when it didn't save. */
  async function persist(opts: { schedule: boolean }): Promise<Broadcast | null> {
    const form = opts.schedule ? f : { ...f, when: 'now' as const };
    const e = check(form);
    setErrors(e);
    setFormError(Object.keys(e).length ? 'Please check the highlighted fields.' : '');
    if (Object.keys(e).length) return null;
    const body = bodyOf(form);
    try {
      if (!saved) {
        const out = await api<{ broadcast: Broadcast }>('/admin/notifications', { body });
        return out.broadcast;
      }
      const out = await api<{ broadcast: Broadcast }>(`/admin/notifications/${saved.id}`, { method: 'PATCH', body });
      return out.broadcast;
    } catch (err) {
      applyServerError(err);
      return null;
    }
  }

  async function onSave(e?: FormEvent) {
    e?.preventDefault();
    setBusy('save');
    const b = await persist({ schedule: f.when === 'later' });
    setBusy('');
    if (!b) return;
    toast({
      tone: 'success',
      message:
        b.status === 'scheduled'
          ? `Scheduled for ${formatIst(b.scheduledAt)} (India time)`
          : saved?.status === 'scheduled'
            ? 'Unscheduled. It’s a draft again.'
            : 'Draft saved',
    });
    if (!saved) router.replace(`/notifications/${b.id}`);
    else reload();
  }

  async function sendTest() {
    setBusy('test');
    try {
      const b = editable ? await persist({ schedule: f.when === 'later' }) : saved;
      if (!b) return;
      const out = await api<{ sent: boolean; pushEnabled: boolean }>(`/admin/notifications/${b.id}/test`, { method: 'POST' });
      toast({
        tone: 'success',
        message: out.pushEnabled
          ? 'Test sent to you. Check your phone or browser, and the dashboard’s notifications.'
          : 'Test saved in your notifications. Push isn’t set up on this server, so nothing pops up.',
      });
      if (!saved) router.replace(`/notifications/${b.id}`);
      else reload();
    } catch (err) {
      applyServerError(err);
    } finally {
      setBusy('');
    }
  }

  /** Shows any problems first; only a form that can go out asks "Send to N accounts?". */
  function askToSend() {
    const e = check({ ...f, when: 'now' });
    setErrors(e);
    setFormError(Object.keys(e).length ? 'Please check the highlighted fields.' : '');
    if (!Object.keys(e).length) setConfirm('send');
  }

  async function sendNow() {
    setBusy('send');
    try {
      const b = await persist({ schedule: false });
      if (!b) return;
      const out = await api<{ broadcast: Broadcast; recipients?: number }>(`/admin/notifications/${b.id}/send`, { method: 'POST' });
      setConfirm('');
      const n = out.recipients ?? out.broadcast.counts.recipients;
      toast({ tone: 'success', message: `Sent to ${n} account${n === 1 ? '' : 's'}` });
      if (!saved) router.replace(`/notifications/${b.id}`);
      else reload();
    } catch (err) {
      setConfirm('');
      applyServerError(err);
    } finally {
      setBusy('');
    }
  }

  async function simple(action: 'cancel' | 'duplicate' | 'delete') {
    if (!saved) return;
    setBusy(action);
    try {
      if (action === 'delete') {
        await api(`/admin/notifications/${saved.id}`, { method: 'DELETE' });
        toast({ tone: 'success', message: `Deleted ${saved.name}` });
        router.replace('/notifications');
        return;
      }
      const out = await api<{ broadcast: Broadcast }>(`/admin/notifications/${saved.id}/${action}`, { method: 'POST' });
      if (action === 'duplicate') {
        toast({ tone: 'success', message: 'Copy made as a draft' });
        router.push(`/notifications/${out.broadcast.id}`);
      } else {
        toast({ tone: 'success', message: saved.status === 'sent' ? 'Reminders stopped' : 'Campaign cancelled' });
        setConfirm('');
        reload();
      }
    } catch (err) {
      setConfirm('');
      toast({ tone: 'error', message: isApiError(err) ? err.message : 'That didn’t work. Try again.' });
    } finally {
      setBusy('');
    }
  }

  async function onImage(files: FileList | null) {
    const file = files?.[0];
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    setUploadNote('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return setUploadNote('Use a JPG, PNG or WebP image.');
    if (file.size > MAX_IMAGE) return setUploadNote('That image is over 5 MB. Try a smaller one.');
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const out = await api<{ image: { url: string } }>('/admin/notifications/image', { form, signal: AbortSignal.timeout(60_000) });
      set('imageUrl', out.image.url);
    } catch (err) {
      setUploadNote(
        isApiError(err) && err.code === 'MEDIA_UNAVAILABLE'
          ? 'Uploads aren’t set up on this server (they need Cloudinary). Paste an https image link instead.'
          : isApiError(err)
            ? err.message
            : 'The upload failed. Try again, or paste a link.',
      );
    } finally {
      setUploading(false);
    }
  }

  const remindersPending = Boolean(
    saved?.status === 'sent' &&
    saved.deadlineAt &&
    Date.parse(saved.deadlineAt) > now &&
    saved.reminders.some((m) => !saved.remindersSent.includes(m)),
  );
  const preview = {
    title: f.title,
    body: f.body,
    imageUrl: f.imageUrl.trim(),
    actions: f.actions,
    eventAt: fromIstInput(f.eventAt),
    deadlineAt: fromIstInput(f.deadlineAt),
    category: f.category,
  };
  const status = saved ? STATUS[saved.status] : null;

  return (
    <PageBody className="max-w-6xl">
      <BackLink />
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="display text-[32px] [overflow-wrap:anywhere] sm:text-[38px]">{saved ? saved.name : 'New campaign'}</h1>
          {saved && status && (
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-2">
              <StatusPill tone={status.tone}>{status.label}</StatusPill>
              <span>{whenLine(saved)}</span>
              {saved.createdByName && <span>by {saved.createdByName}</span>}
            </p>
          )}
        </div>
        {saved && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => simple('duplicate')}
              loading={busy === 'duplicate'}
              icon={<Copy size={16} strokeWidth={1.75} aria-hidden />}
            >
              Duplicate
            </Button>
            {(saved.status === 'draft' || saved.status === 'scheduled' || remindersPending) && (
              <Button variant="danger" onClick={() => setConfirm('cancel')}>
                {saved.status === 'sent' ? 'Stop reminders' : 'Cancel campaign'}
              </Button>
            )}
            {(saved.status === 'draft' || saved.status === 'cancelled' || saved.status === 'failed') && (
              <Button variant="danger" onClick={() => setConfirm('delete')} icon={<Trash2 size={16} strokeWidth={1.75} aria-hidden />}>
                Delete
              </Button>
            )}
          </div>
        )}
      </div>

      {saved?.status === 'failed' && (
        <div className="mt-5">
          <FormAlert>It didn’t go out{saved.lastError ? `: ${saved.lastError}` : '.'} Duplicate it to try again.</FormAlert>
        </div>
      )}
      {saved && saved.status !== 'draft' && saved.status !== 'scheduled' && saved.status !== 'failed' && (
        <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-card)] border border-line bg-line sm:grid-cols-4">
          <Stat label="Accounts reached" value={String(saved.counts.recipients)} />
          <Stat label="Sent" value={saved.sentAt ? formatIst(saved.sentAt) : '—'} />
          <Stat label="Reminders sent" value={`${saved.remindersSent.length} of ${saved.reminders.length}`} />
          <Stat
            label="Deadline"
            value={
              saved.deadlineAt ? (Date.parse(saved.deadlineAt) > now ? `Ends in ${countdown(Date.parse(saved.deadlineAt) - now)}` : 'Ended') : 'None'
            }
          />
        </dl>
      )}

      <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <form onSubmit={onSave} noValidate className="min-w-0">
          {!editable && (
            <div className="mb-5">
              <FormAlert tone="info">This campaign has gone out, so it can’t be changed. Duplicate it to send something similar.</FormAlert>
            </div>
          )}
          <fieldset disabled={!editable} className="min-w-0 space-y-8">
            <Group title="Message">
              <Field label="Campaign name" hint="Only admins see this." error={errors.name}>
                {(x) => <Input id={x.id} value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={80} aria-invalid={x.invalid} />}
              </Field>
              <Field label="Title" hint={`${f.title.length}/120`} error={errors.title}>
                {(x) => <Input id={x.id} value={f.title} onChange={(e) => set('title', e.target.value)} maxLength={120} aria-invalid={x.invalid} />}
              </Field>
              <Field label="Message" optional hint={`${f.body.length}/600`} error={errors.body}>
                {(x) => (
                  <Textarea
                    id={x.id}
                    rows={4}
                    value={f.body}
                    onChange={(e) => set('body', e.target.value)}
                    maxLength={600}
                    aria-invalid={x.invalid}
                  />
                )}
              </Field>
              <Field
                label="Picture"
                optional
                hint="Shown large when the notification is opened out. Wide pictures (2:1) work best."
                error={errors.imageUrl}
              >
                {(x) => (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-2">
                      <Input
                        id={x.id}
                        value={f.imageUrl}
                        onChange={(e) => set('imageUrl', e.target.value)}
                        placeholder="https://…"
                        inputMode="url"
                        maxLength={1000}
                        aria-invalid={x.invalid}
                        className="min-w-0 flex-1 basis-60"
                      />
                      <Button
                        variant="secondary"
                        className="h-12"
                        onClick={() => fileRef.current?.click()}
                        disabled={uploading}
                        icon={uploading ? <Spinner /> : <ImagePlus size={17} strokeWidth={1.75} aria-hidden />}
                      >
                        {uploading ? 'Uploading' : 'Upload'}
                      </Button>
                      {f.imageUrl && (
                        <Button variant="quiet" className="h-12" onClick={() => set('imageUrl', '')}>
                          Remove
                        </Button>
                      )}
                    </div>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => onImage(e.target.files)}
                    />
                    {uploadNote && <FormAlert tone="info">{uploadNote}</FormAlert>}
                  </div>
                )}
              </Field>
              <fieldset>
                <legend className="mb-1.5 text-[15px] font-semibold">Kind</legend>
                <Segmented<'updates' | 'system'>
                  label="Kind"
                  value={f.category}
                  onChange={(v) => set('category', v)}
                  disabled={!editable}
                  options={[
                    { value: 'updates', label: 'News and offers', hint: 'People can turn these off' },
                    { value: 'system', label: 'Important', hint: 'Account and service messages' },
                  ]}
                />
                <p className="mt-1 text-sm text-ink-2">
                  {f.category === 'updates'
                    ? 'Shop owners who turned off updates won’t get it.'
                    : 'For service and account matters only. Everyone gets it.'}
                </p>
              </fieldset>
            </Group>

            <Group title="Where it opens">
              <Field
                label="Link"
                optional
                hint="A dashboard page like /dashboard, or an https link. Tapping the notification opens it."
                error={errors.link}
              >
                {(x) => (
                  <Input
                    id={x.id}
                    value={f.link}
                    onChange={(e) => set('link', e.target.value)}
                    placeholder="/dashboard"
                    maxLength={500}
                    aria-invalid={x.invalid}
                  />
                )}
              </Field>
              <div>
                <p className="text-[15px] font-semibold">
                  Buttons <span className="font-normal text-ink-3">(optional, up to two)</span>
                </p>
                <div className="mt-2 space-y-2">
                  {f.actions.map((a, i) => (
                    <div key={i}>
                      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] gap-2">
                        <Input
                          value={a.label}
                          onChange={(e) =>
                            set(
                              'actions',
                              f.actions.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)),
                            )
                          }
                          placeholder="Button text"
                          maxLength={30}
                          aria-label={`Button ${i + 1} text`}
                          aria-invalid={Boolean(errors[`actions[${i}].label`])}
                        />
                        <Input
                          value={a.link}
                          onChange={(e) =>
                            set(
                              'actions',
                              f.actions.map((x, j) => (j === i ? { ...x, link: e.target.value } : x)),
                            )
                          }
                          placeholder="/dashboard/… or https://…"
                          maxLength={500}
                          aria-label={`Button ${i + 1} link`}
                          aria-invalid={Boolean(errors[`actions[${i}].link`])}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            set(
                              'actions',
                              f.actions.filter((_, j) => j !== i),
                            )
                          }
                          className="inline-flex size-12 items-center justify-center rounded-md text-ink-2 hover:bg-paper hover:text-danger"
                          aria-label={`Remove button ${i + 1}`}
                        >
                          <X size={18} aria-hidden />
                        </button>
                      </div>
                      {(errors[`actions[${i}].label`] || errors[`actions[${i}].link`]) && (
                        <p className="mt-1 text-sm font-medium text-danger" role="alert">
                          {errors[`actions[${i}].label`] ?? errors[`actions[${i}].link`]}
                        </p>
                      )}
                    </div>
                  ))}
                  {f.actions.length < 2 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => set('actions', [...f.actions, { label: '', link: '' }])}
                      icon={<Plus size={16} strokeWidth={1.75} aria-hidden />}
                    >
                      Add a button
                    </Button>
                  )}
                </div>
              </div>
            </Group>

            <Group title="Event and deadline" hint="Times are India time (IST).">
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Event time" optional hint="Shown on the notification, e.g. a webinar." error={errors.eventAt}>
                  {(x) => (
                    <Input
                      id={x.id}
                      type="datetime-local"
                      value={f.eventAt}
                      onChange={(e) => set('eventAt', e.target.value)}
                      aria-invalid={x.invalid}
                    />
                  )}
                </Field>
                <Field label="Deadline" optional hint="Shows a countdown, e.g. an offer that ends." error={errors.deadlineAt}>
                  {(x) => (
                    <Input
                      id={x.id}
                      type="datetime-local"
                      value={f.deadlineAt}
                      onChange={(e) => set('deadlineAt', e.target.value)}
                      aria-invalid={x.invalid}
                    />
                  )}
                </Field>
              </div>
              <Toggle
                checked={Boolean(f.deadlineAt) && f.dismissAtDeadline}
                onChange={(v) => set('dismissAtDeadline', v)}
                disabled={!editable || !f.deadlineAt}
                label="Remove the notification when it ends"
                description={f.deadlineAt ? 'It disappears from phones and the list at the deadline.' : 'Set a deadline first.'}
              />
              <fieldset>
                <legend className="text-[15px] font-semibold">Reminders</legend>
                <p className="text-sm text-ink-2">{f.deadlineAt ? 'Sent before the deadline. Up to three.' : 'Set a deadline to add reminders.'}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {REMINDER_CHOICES.map((c) => {
                    const on = f.reminders.includes(c.minutes);
                    const full = !on && f.reminders.length >= 3;
                    return (
                      <button
                        key={c.minutes}
                        type="button"
                        aria-pressed={on}
                        disabled={!editable || !f.deadlineAt || full}
                        onClick={() => set('reminders', on ? f.reminders.filter((m) => m !== c.minutes) : [...f.reminders, c.minutes])}
                        className={cn(
                          'h-9 rounded-full border px-3 text-[14px] font-semibold disabled:opacity-50',
                          on ? 'border-ink bg-ink text-paper' : 'border-line-strong bg-surface text-ink-2 hover:text-ink',
                        )}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                  {f.reminders
                    .filter((m) => !REMINDER_CHOICES.some((c) => c.minutes === m))
                    .map((m) => (
                      <span
                        key={m}
                        className="inline-flex h-9 items-center rounded-full border border-ink bg-ink px-3 text-[14px] font-semibold text-paper"
                      >
                        {reminderLabel(m)}
                      </span>
                    ))}
                </div>
                {errors.reminders && <p className="mt-1 text-sm font-medium text-danger">{errors.reminders}</p>}
              </fieldset>
            </Group>

            <Group title="Who gets it">
              <div className="flex flex-col gap-2">
                {(Object.keys(AUDIENCE_LABEL) as Audience[]).map((a) => (
                  <label key={a} className="flex cursor-pointer items-center gap-2.5 text-[15px]">
                    <input
                      type="radio"
                      name="audience"
                      className="size-[18px] accent-[var(--brand)]"
                      checked={f.audience === a}
                      onChange={() => set('audience', a)}
                    />
                    <span className={f.audience === a ? 'font-semibold' : undefined}>{AUDIENCE_LABEL[a]}</span>
                    {a === 'all' && <span className="text-sm text-ink-2">owners and their teams</span>}
                  </label>
                ))}
              </div>
              {f.audience === 'business_types' && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[15px] font-semibold">Kinds of shop</p>
                    <button
                      type="button"
                      className="text-sm font-semibold underline underline-offset-4"
                      onClick={() => set('businessTypes', f.businessTypes.length === BUSINESS_TYPES.length ? [] : BUSINESS_TYPES.map(([t]) => t))}
                    >
                      {f.businessTypes.length === BUSINESS_TYPES.length ? 'Clear all' : 'Choose all'}
                    </button>
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2 xl:grid-cols-3">
                    {BUSINESS_TYPES.map(([t, label]) => (
                      <Checkbox
                        key={t}
                        label={label}
                        checked={f.businessTypes.includes(t)}
                        onChange={(e) => set('businessTypes', e.target.checked ? [...f.businessTypes, t] : f.businessTypes.filter((x) => x !== t))}
                      />
                    ))}
                  </div>
                  {errors.businessTypes && <p className="mt-1 text-sm font-medium text-danger">{errors.businessTypes}</p>}
                </div>
              )}
              {f.audience === 'stores' && (
                <div>
                  <p className="mb-1.5 text-[15px] font-semibold">Stores</p>
                  <MultiPicker
                    kind="stores"
                    ids={f.storeIds}
                    onChange={(v) => set('storeIds', v)}
                    invalid={Boolean(errors.storeIds)}
                    disabled={!editable}
                  />
                  <p className="mt-1 text-sm text-ink-2">Their owners and team members get it.</p>
                  {errors.storeIds && <p className="mt-1 text-sm font-medium text-danger">{errors.storeIds}</p>}
                </div>
              )}
              {f.audience === 'users' && (
                <div>
                  <p className="mb-1.5 text-[15px] font-semibold">Accounts</p>
                  <MultiPicker
                    kind="users"
                    ids={f.userIds}
                    onChange={(v) => set('userIds', v)}
                    invalid={Boolean(errors.userIds)}
                    disabled={!editable}
                  />
                  {errors.userIds && <p className="mt-1 text-sm font-medium text-danger">{errors.userIds}</p>}
                </div>
              )}
              <p className="rounded-[var(--radius-input)] border border-line-strong bg-paper-deep px-3.5 py-2.5 text-[15px]" role="status">
                {reachError ? (
                  'The reach couldn’t be worked out right now.'
                ) : reachKnown === null ? (
                  'Working out the reach…'
                ) : (
                  <>
                    Reaches <span className="num font-semibold">{reachKnown}</span> account{reachKnown === 1 ? '' : 's'} right now.
                  </>
                )}
              </p>
            </Group>

            <Group title="When">
              <Segmented<'now' | 'later'>
                label="When to send"
                value={f.when}
                onChange={(v) => set('when', v)}
                disabled={!editable}
                options={[
                  { value: 'now', label: 'Send now' },
                  { value: 'later', label: 'Schedule' },
                ]}
              />
              {f.when === 'later' && (
                <Field label="Send at" hint="India time (IST)." error={errors.scheduledAt} className="max-w-72">
                  {(x) => (
                    <Input
                      id={x.id}
                      type="datetime-local"
                      value={f.scheduledAt}
                      onChange={(e) => set('scheduledAt', e.target.value)}
                      aria-invalid={x.invalid}
                    />
                  )}
                </Field>
              )}
            </Group>
          </fieldset>

          {editable && (
            <div className="mt-8 space-y-3 border-t border-line pt-5">
              <FormAlert>{formError}</FormAlert>
              <div className="flex flex-wrap gap-2">
                {f.when === 'now' ? (
                  <Button onClick={askToSend} loading={busy === 'send'} icon={<Send size={17} strokeWidth={1.75} aria-hidden />}>
                    Send now
                  </Button>
                ) : (
                  <Button type="submit" loading={busy === 'save'}>
                    {saved?.status === 'scheduled' ? 'Save schedule' : 'Schedule'}
                  </Button>
                )}
                <Button
                  variant="secondary"
                  type={f.when === 'now' ? 'submit' : 'button'}
                  onClick={f.when === 'now' ? undefined : () => set('when', 'now')}
                  loading={busy === 'save'}
                >
                  {f.when === 'now' ? (saved?.status === 'scheduled' ? 'Unschedule, keep as draft' : 'Save draft') : 'Don’t schedule'}
                </Button>
                <Button variant="secondary" onClick={sendTest} loading={busy === 'test'}>
                  Send a test to me
                </Button>
              </div>
              <p className="text-sm text-ink-2">The test goes only to you, so you can see it on your own phone or browser.</p>
            </div>
          )}
          {!editable && saved && (
            <div className="mt-8 border-t border-line pt-5">
              <Button variant="secondary" onClick={sendTest} loading={busy === 'test'}>
                Send a test to me
              </Button>
            </div>
          )}
        </form>

        <div className="lg:sticky lg:top-6 lg:h-fit">
          <PhonePreview data={preview} />
        </div>
      </div>

      <ConfirmDialog
        open={confirm === 'send'}
        onClose={() => setConfirm('')}
        onConfirm={sendNow}
        loading={busy === 'send'}
        danger={false}
        title={`Send to ${reachKnown ?? 'these'} account${reachKnown === 1 ? '' : 's'} now?`}
        confirmLabel="Send now"
      >
        <p>
          “{f.title.trim() || 'Untitled'}” goes out straight away to {audienceSummary(f).toLowerCase()}
          {reachKnown !== null ? ` (${reachKnown} account${reachKnown === 1 ? '' : 's'} right now)` : ''}. It can’t be taken back once sent.
        </p>
        {f.reminders.length > 0 && f.deadlineAt && <p className="mt-2">Reminders follow: {f.reminders.map(reminderLabel).join(', ')}.</p>}
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'cancel'}
        onClose={() => setConfirm('')}
        onConfirm={() => simple('cancel')}
        loading={busy === 'cancel'}
        title={saved?.status === 'sent' ? 'Stop the reminders?' : 'Cancel this campaign?'}
        confirmLabel={saved?.status === 'sent' ? 'Stop reminders' : 'Cancel campaign'}
      >
        {saved?.status === 'sent'
          ? 'The message has already gone out. No more reminders will be sent.'
          : 'It won’t be sent. You can still duplicate it later.'}
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'delete'}
        onClose={() => setConfirm('')}
        onConfirm={() => simple('delete')}
        loading={busy === 'delete'}
        title="Delete this campaign?"
        confirmLabel="Delete for good"
      >
        It disappears from the list. This can’t be undone.
      </ConfirmDialog>
    </PageBody>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
      <div className="border-b border-line pb-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        {hint && <p className="text-sm text-ink-2">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-surface px-4 py-3">
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="num text-[17px] font-semibold">{value}</dd>
    </div>
  );
}
