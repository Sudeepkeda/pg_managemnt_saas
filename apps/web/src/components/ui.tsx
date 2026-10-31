import {
  ApiError,
  COMPLAINT_STATUS_LABELS,
  formatINR,
  INVOICE_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  STUDENT_STATUS_LABELS,
  SUBSCRIPTION_LABELS,
  toPaise,
  toRupees,
} from '@pg/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { download, fileObjectUrl, uploadFile } from '../lib/api';

export const inr = (paise: number | null | undefined) => formatINR(paise ?? 0);

// --- Toasts ---------------------------------------------------------------------------------------

type Toast = { id: number; text: string; bad?: boolean };
const ToastCtx = createContext<(text: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = (text: string, bad?: boolean) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, bad }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), bad ? 6000 : 3500);
  };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-area" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.bad ? 'bad' : ''}`}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

/** A mutation that refreshes all data and reports the outcome. */
export function useAction<T = unknown>(fn: (input: T) => Promise<any>, opts: { success?: string; onDone?: (result: any) => void } = {}) {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (result) => {
      void client.invalidateQueries();
      if (opts.success) toast(opts.success);
      opts.onDone?.(result);
    },
    onError: (error: Error) => toast(error.message, true),
  });
}

// --- Page pieces ----------------------------------------------------------------------------------

export function PageHead({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="row no-print">{actions}</div>}
    </div>
  );
}

export function Tile({ label, value, note, to, tone }: { label: string; value: ReactNode; note?: ReactNode; to?: string; tone?: 'warn' | 'bad' | 'good' }) {
  const body = (
    <>
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {note && <div className="tile-note">{note}</div>}
    </>
  );
  return to ? <Link className={`tile ${tone ?? ''}`} to={to}>{body}</Link> : <div className={`tile ${tone ?? ''}`}>{body}</div>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{children}</div>;
}

export function Loading() {
  return <div className="empty">Loading…</div>;
}

export function ErrorNote({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : 'Something went wrong';
  return <div className="notice bad">{message}</div>;
}

/** Standard wrapper around a query: shows loading and error states, renders children only with data. */
export function Load<T>({ query, children }: { query: { data?: T; isLoading: boolean; error: unknown }; children: (data: T) => ReactNode }) {
  if (query.isLoading) return <Loading />;
  if (query.error) return <ErrorNote error={query.error} />;
  if (query.data === undefined) return null;
  return <>{children(query.data)}</>;
}

const tones: Record<string, string> = {
  paid: 'green', approved: 'green', active: 'green', resolved: 'green', closed: '', profile_completed: 'blue', trial: 'blue',
  unpaid: 'amber', pending_verification: 'amber', partial: 'amber', partially_paid: 'amber', invitation_sent: 'blue', invitation_pending: 'amber', profile_incomplete: 'amber', open: 'amber', assigned: 'blue', in_progress: 'blue', pending: 'amber', not_required: '', vacant: 'green', occupied: 'blue', maintenance: 'amber',
  overdue: 'red', rejected: 'red', expired: 'red', inactive: 'red', reversed: 'red', refunded: '', cancelled: '', checked_out: '',
};
const labels: Record<string, string> = {
  ...STUDENT_STATUS_LABELS, ...INVOICE_STATUS_LABELS, ...PAYMENT_STATUS_LABELS, ...COMPLAINT_STATUS_LABELS, ...SUBSCRIPTION_LABELS,
  pending: 'Pending approval', not_required: 'No approval needed', vacant: 'Vacant', occupied: 'Occupied', maintenance: 'Maintenance',
};

export function Status({ value, label }: { value: string; label?: string }) {
  return <span className={`badge ${tones[value] ?? ''}`}>{label ?? labels[value] ?? value}</span>;
}

export function KV({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="kv">
      {items.map(([k, v], i) => (
        <div key={i} style={{ display: 'contents' }}>
          <dt>{k}</dt>
          <dd>{v === null || v === undefined || v === '' ? '—' : v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([key, label]) => (
        <button key={key} role="tab" aria-selected={value === key} className={`tab ${value === key ? 'active' : ''}`} onClick={() => onChange(key)}>{label}</button>
      ))}
    </div>
  );
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="dialog-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-head">
          <h2>{title}</h2>
          <button className="x" onClick={onClose} aria-label="Close">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

// --- Forms ----------------------------------------------------------------------------------------

export function Field({ label, error, hint, children, span }: { label: ReactNode; error?: string; hint?: string; children: ReactNode; span?: boolean }) {
  return (
    <label className={`field ${span ? 'span-2' : ''}`}>
      {label}
      {children}
      {hint && !error && <span className="hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

type Option = string | [string, string];
export interface FieldSpec {
  name: string;
  label: string;
  type?: 'text' | 'tel' | 'email' | 'date' | 'month' | 'password' | 'number' | 'money' | 'textarea' | 'select' | 'checkbox' | 'tags';
  options?: Option[];
  required?: boolean;
  hint?: string;
  span?: boolean;
  placeholder?: string;
}

/**
 * Form driven by a field list. Money fields are typed in rupees and submitted as paise. Field errors from
 * the API are shown beside the input they belong to.
 */
export function Form({ fields, initial, submit, submitLabel = 'Save', onCancel, onDone, success, children }: {
  fields: FieldSpec[];
  initial?: Record<string, any>;
  submit: (values: any) => Promise<any>;
  submitLabel?: string;
  onCancel?: () => void;
  onDone?: (result: any) => void;
  success?: string;
  children?: ReactNode;
}) {
  const [values, setValues] = useState<Record<string, any>>(() => {
    const start: Record<string, any> = {};
    for (const f of fields) {
      const v = initial?.[f.name];
      if (f.type === 'money') start[f.name] = v === undefined || v === null ? '' : String(toRupees(v));
      else if (f.type === 'checkbox') start[f.name] = !!v;
      else if (f.type === 'tags') start[f.name] = Array.isArray(v) ? v.join(', ') : '';
      else start[f.name] = v ?? (f.type === 'select' && f.required && f.options?.length ? optionValue(f.options[0]) : '');
    }
    return start;
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const client = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const handle = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    setFormError('');
    const out: Record<string, any> = {};
    for (const f of fields) {
      const raw = values[f.name];
      if (f.type === 'money') {
        if (raw === '' || raw === null) out[f.name] = f.required ? NaN : undefined;
        else out[f.name] = toPaise(raw);
        if (f.required && Number.isNaN(out[f.name])) {
          setErrors({ [f.name]: `${f.label} is required` });
          return;
        }
      } else if (f.type === 'number') out[f.name] = raw === '' ? undefined : Number(raw);
      else if (f.type === 'tags') out[f.name] = String(raw).split(',').map((s) => s.trim()).filter(Boolean);
      else out[f.name] = typeof raw === 'string' && raw === '' && !f.required ? null : raw;
    }
    setBusy(true);
    try {
      const result = await submit(out);
      await client.invalidateQueries();
      if (success) toast(success);
      onDone?.(result);
    } catch (error) {
      if (error instanceof ApiError && error.fields && Object.keys(error.fields).some((k) => fields.some((f) => f.name === k))) setErrors(error.fields);
      else setFormError(error instanceof Error ? error.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handle} noValidate>
      <div className="form-grid">
        {fields.map((f) => {
          const set = (v: any) => setValues((old) => ({ ...old, [f.name]: v }));
          if (f.type === 'checkbox') {
            return (
              <div key={f.name} className={f.span ? 'span-2' : ''}>
                <label className="check">
                  <input type="checkbox" checked={values[f.name]} onChange={(e) => set(e.target.checked)} />
                  <span>{f.label}{f.hint && <span className="hint" style={{ display: 'block' }}>{f.hint}</span>}</span>
                </label>
              </div>
            );
          }
          const label = <span>{f.label}{f.required ? '' : <span className="hint"> (optional)</span>}</span>;
          let control: ReactNode;
          if (f.type === 'textarea') control = <textarea className="input" value={values[f.name]} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} />;
          else if (f.type === 'select') {
            control = (
              <select className="input" value={values[f.name]} onChange={(e) => set(e.target.value)}>
                {!f.required && <option value="">Select…</option>}
                {f.options?.map((o) => <option key={optionValue(o)} value={optionValue(o)}>{optionLabel(o)}</option>)}
              </select>
            );
          } else {
            const inputType = f.type === 'money' ? 'text' : f.type === 'tags' ? 'text' : f.type ?? 'text';
            control = <input className="input" type={inputType} inputMode={f.type === 'money' ? 'decimal' : undefined} value={values[f.name]} placeholder={f.placeholder ?? (f.type === 'money' ? '₹' : undefined)} onChange={(e) => set(e.target.value)} />;
          }
          return <Field key={f.name} label={label} error={errors[f.name]} hint={f.hint} span={f.span || f.type === 'textarea'}>{control}</Field>;
        })}
      </div>
      {children}
      {formError && <div className="notice bad" style={{ marginTop: 12 }}>{formError}</div>}
      <div className="dialog-foot">
        {onCancel && <button type="button" className="btn" onClick={onCancel}>Cancel</button>}
        <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
      </div>
    </form>
  );
}
const optionValue = (o: Option) => (Array.isArray(o) ? o[0] : o);
const optionLabel = (o: Option) => (Array.isArray(o) ? o[1] : o);

export function FormDialog(props: Parameters<typeof Form>[0] & { title: string; onClose: () => void; wide?: boolean }) {
  const { title, onClose, wide, onDone, ...rest } = props;
  return (
    <Dialog title={title} onClose={onClose} wide={wide}>
      <Form {...rest} onCancel={onClose} onDone={(r) => { onClose(); onDone?.(r); }} />
    </Dialog>
  );
}

export function FilePick({ label, onUploaded, visibility = 'private', accept = 'image/*,application/pdf', fileId, required }: { label: string; onUploaded: (id: string | null) => void; visibility?: 'private' | 'tenant'; accept?: string; fileId?: string | null; required?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const toast = useToast();
  return (
    <label className="field">
      <span>{label}{!required && <span className="hint"> (optional)</span>}</span>
      <input
        className="input"
        type="file"
        accept={accept}
        disabled={busy}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          setBusy(true);
          try {
            onUploaded(await uploadFile(file, visibility));
            setName(file.name);
          } catch (error) {
            e.target.value = '';
            onUploaded(null);
            toast(error instanceof Error ? error.message : 'Upload failed', true);
          } finally {
            setBusy(false);
          }
        }}
      />
      <span className="hint">{busy ? 'Uploading…' : name ? `Uploaded ${name}` : fileId ? 'A file is already attached' : 'JPG, PNG, WebP or PDF, up to 5 MB'}</span>
    </label>
  );
}

/** Files need the session token, so they are fetched and shown through an object URL. */
export function SecureImage({ id, className, alt }: { id: string; className?: string; alt: string }) {
  const [state, setState] = useState<{ url: string; type: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let revoked = false;
    let current = '';
    fileObjectUrl(id)
      .then((file) => {
        if (revoked) return URL.revokeObjectURL(file.url);
        current = file.url;
        setState(file);
      })
      .catch(() => setFailed(true));
    return () => {
      revoked = true;
      if (current) URL.revokeObjectURL(current);
    };
  }, [id]);
  if (failed) return <span className="muted small">Could not load this file</span>;
  if (!state) return <span className="muted small">Loading file…</span>;
  if (state.type === 'application/pdf') return <a className="btn sm" href={state.url} target="_blank" rel="noreferrer">Open PDF</a>;
  return <a href={state.url} target="_blank" rel="noreferrer"><img src={state.url} alt={alt} className={className} /></a>;
}

export function DownloadBtn({ path, label, query, className = 'btn' }: { path: string; label: string; query?: Record<string, any>; className?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await download(path, query);
        } catch (error) {
          toast(error instanceof Error ? error.message : 'Download failed', true);
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? 'Preparing…' : label}
    </button>
  );
}

export function ExportMenu({ path, query }: { path: string; query?: Record<string, any> }) {
  return (
    <div className="row">
      <DownloadBtn path={path} query={{ ...query, format: 'xlsx' }} label="Excel" className="btn sm" />
      <DownloadBtn path={path} query={{ ...query, format: 'csv' }} label="CSV" className="btn sm" />
      <DownloadBtn path={path} query={{ ...query, format: 'pdf' }} label="PDF" className="btn sm" />
    </div>
  );
}

