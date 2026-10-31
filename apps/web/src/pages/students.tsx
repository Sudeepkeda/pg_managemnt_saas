import {
  DEPOSIT_TX_LABELS,
  DEPOSIT_TX_TYPES,
  formatDate,
  formatPeriod,
  GENDERS,
  ID_TYPES,
  PAYMENT_KIND_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  STUDENT_STATUS_LABELS,
  STUDENT_STATUSES,
  toPaise,
  todayIST,
  type DepositTxType,
  type PaymentKind,
} from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Dialog, DownloadBtn, Empty, ErrorNote, ExportMenu, Field, FormDialog, inr, KV, Load, PageHead, Status, Tabs, Tile, useAction, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function StudentsPage() {
  const { propertyId, can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [created, setCreated] = useState<{ name: string; phone: string; url: string | null } | null>(null);
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ['students', propertyId, q, status], queryFn: () => api.get('/students', { propertyId, q, status, limit: 200 }) });
  const adding = params.get('new') === '1';
  const closeAdd = () => setParams({}, { replace: true });

  return (
    <>
      <PageHead
        title="Students"
        sub={query.data ? `${query.data.total} ${status ? STUDENT_STATUS_LABELS[status as keyof typeof STUDENT_STATUS_LABELS].toLowerCase() : 'current'} student${query.data.total === 1 ? '' : 's'}` : undefined}
        actions={
          <>
            {can('students') && <ExportMenu path="/students/export" query={{ propertyId }} />}
            {can('students') && <button className="btn primary" onClick={() => setParams({ new: '1' })}>Add student</button>}
          </>
        }
      />
      <div className="filters">
        <input className="input search" placeholder="Search by name, phone or room" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">Current students</option>
          {STUDENT_STATUSES.map((s) => <option key={s} value={s}>{STUDENT_STATUS_LABELS[s]}</option>)}
        </select>
      </div>
      <Load query={query}>
        {(d: any) => (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Phone</th><th>Room / bed</th><th>PG</th><th>Joined</th><th className="right">Rent</th><th>Status</th></tr></thead>
              <tbody>
                {d.students.map((s: any) => (
                  <tr key={s.id} className="clickable" onClick={() => navigate(`/students/${s.id}`)}>
                    <td><strong>{s.name}</strong></td>
                    <td className="nowrap">{s.phone}</td>
                    <td>{s.roomNumber ? `${s.roomNumber} / ${s.bedNumber}` : '—'}</td>
                    <td className="small muted">{s.propertyName}</td>
                    <td className="nowrap">{formatDate(s.joiningDate)}</td>
                    <td className="right num">{inr(s.monthlyRent)}</td>
                    <td><Status value={s.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.students.length === 0 && <Empty title="No students found">{!q && !status && <p>Add your first student to get started.</p>}</Empty>}
          </div>
        )}
      </Load>
      {adding && <AddStudent params={params} onClose={closeAdd} onCreated={(c) => { closeAdd(); setCreated(c); }} />}
      {created && <InviteLinkDialog {...created} onClose={() => setCreated(null)} />}
    </>
  );
}

function AddStudent({ params, onClose, onCreated }: { params: URLSearchParams; onClose: () => void; onCreated: (c: { name: string; phone: string; url: string | null }) => void }) {
  const { me, propertyId } = useAuth();
  const [property, setProperty] = useState(params.get('property') || propertyId || me?.properties[0]?.id || '');
  const beds = useQuery({ queryKey: ['beds', 'vacant', property], queryFn: () => api.get('/beds/vacant', { propertyId: property }), enabled: !!property });
  const [form, setForm] = useState({ name: '', phone: '', joiningDate: todayIST(), bedId: params.get('bed') ?? '', monthlyRent: params.get('rent') ? String(Number(params.get('rent')) / 100) : '', depositAmount: '', sendInvite: true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: string, value: any) => setForm((f) => ({ ...f, [key]: value }));
  const bedRows: any[] = beds.data?.beds ?? [];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setError('');
    setBusy(true);
    try {
      const result = await api.post('/students', {
        propertyId: property, name: form.name, phone: form.phone, joiningDate: form.joiningDate, bedId: form.bedId, sendInvite: form.sendInvite,
        monthlyRent: form.monthlyRent === '' ? undefined : toPaise(form.monthlyRent),
        depositAmount: form.depositAmount === '' ? 0 : toPaise(form.depositAmount),
      });
      onCreated({ name: form.name, phone: form.phone, url: result.inviteUrl });
    } catch (err: any) {
      if (err.fields) setErrors(err.fields);
      setError(err.fields && Object.keys(err.fields).length ? '' : err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Add student" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <div className="form-grid">
          {me && me.properties.length > 1 && (
            <Field label="PG" span>
              <select className="input" value={property} onChange={(e) => { setProperty(e.target.value); set('bedId', ''); }}>
                {me.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Student full name" error={errors.name} span><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Phone number" error={errors.phone}><input className="input" type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="Joining date" error={errors.joiningDate}><input className="input" type="date" value={form.joiningDate} onChange={(e) => set('joiningDate', e.target.value)} /></Field>
          <Field label="Room and bed" error={errors.bedId} span hint={beds.data && bedRows.length === 0 ? 'No vacant beds in this PG. Add rooms first.' : undefined}>
            <select
              className="input"
              value={form.bedId}
              onChange={(e) => {
                const bed = bedRows.find((b) => b.id === e.target.value);
                setForm((f) => ({ ...f, bedId: e.target.value, monthlyRent: bed && !f.monthlyRent ? String(bed.rent / 100) : f.monthlyRent }));
              }}
            >
              <option value="">Select a vacant bed…</option>
              {bedRows.map((b) => <option key={b.id} value={b.id}>Room {b.roomNumber}, bed {b.number} ({b.floorName}) {inr(b.rent)}</option>)}
            </select>
          </Field>
          <Field label="Monthly rent" error={errors.monthlyRent}><input className="input" inputMode="decimal" placeholder="₹" value={form.monthlyRent} onChange={(e) => set('monthlyRent', e.target.value)} /></Field>
          <Field label={<span>Security deposit <span className="hint">(optional)</span></span>} error={errors.depositAmount} hint="The amount agreed. Record it when received."><input className="input" inputMode="decimal" placeholder="₹" value={form.depositAmount} onChange={(e) => set('depositAmount', e.target.value)} /></Field>
          <label className="check span-2"><input type="checkbox" checked={form.sendInvite} onChange={(e) => set('sendInvite', e.target.checked)} /> Create a registration invitation now</label>
        </div>
        {error && <div className="notice bad" style={{ marginTop: 12 }}>{error}</div>}
        <div className="dialog-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Adding…' : 'Add student'}</button>
        </div>
      </form>
    </Dialog>
  );
}

function InviteLinkDialog({ name, phone, url, onClose }: { name: string; phone: string; url: string | null; onClose: () => void }) {
  const toast = useToast();
  const message = url ? `Hi ${name}, please complete your PG registration: ${url}` : '';
  return (
    <Dialog title={`${name} has been added`} onClose={onClose}>
      {url ? (
        <div className="stack">
          <p>Share this link with the student. They verify their phone with a code, then fill in their own details.</p>
          <input className="input" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Invitation link" />
          <div className="row">
            <button className="btn" onClick={async () => { await navigator.clipboard.writeText(url); toast('Link copied'); }}>Copy link</button>
            <a className="btn primary" href={`https://wa.me/91${phone}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
          </div>
        </div>
      ) : <p>You can send the invitation later from the student's page.</p>}
      <div className="dialog-foot"><button className="btn" onClick={onClose}>Done</button></div>
    </Dialog>
  );
}

const profileFields = [
  { name: 'name', label: 'Full name', required: true },
  { name: 'phone', label: 'Phone number', type: 'tel' as const, required: true },
  { name: 'dob', label: 'Date of birth', type: 'date' as const },
  { name: 'gender', label: 'Gender', type: 'select' as const, options: GENDERS as unknown as string[] },
  { name: 'email', label: 'Email', type: 'email' as const },
  { name: 'occupation', label: 'Occupation' },
  { name: 'institution', label: 'College / company name' },
  { name: 'permanentAddress', label: 'Permanent address', type: 'textarea' as const },
  { name: 'city', label: 'City' },
  { name: 'state', label: 'State' },
  { name: 'guardianName', label: 'Father / guardian name' },
  { name: 'motherName', label: 'Mother name' },
  { name: 'guardianPhone', label: 'Guardian phone', type: 'tel' as const },
  { name: 'emergencyContact', label: 'Emergency contact', type: 'tel' as const },
  { name: 'emergencyRelation', label: 'Relationship with emergency contact' },
  { name: 'altIdType', label: 'Alternative ID type', type: 'select' as const, options: ID_TYPES as unknown as string[] },
  { name: 'aadhaar', label: 'Aadhaar number', hint: 'Leave blank to keep the saved number' },
  { name: 'altIdNumber', label: 'Alternative ID number', hint: 'Leave blank to keep the saved number' },
];

/** Removes nulls from the partial update, so untouched empty fields aren't validated. */
const present = (v: Record<string, any>) => Object.fromEntries(Object.entries(v).filter(([, value]) => value !== null && value !== undefined && value !== ''));

export function StudentDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const [tab, setTab] = useState('overview');
  const [dialog, setDialog] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [identity, setIdentity] = useState<any>(null);
  const toast = useToast();
  const query = useQuery({ queryKey: ['student', id], queryFn: () => api.get(`/students/${id}`) });
  const act = (path: string, success: string) => useAction(() => api.post(`/students/${id}/${path}`), { success });
  const activate = act('activate', 'Student activated');
  const deactivate = act('deactivate', 'Account deactivated');
  const reactivate = act('reactivate', 'Account reactivated');
  const invite = useAction(() => api.post(`/students/${id}/invite`), { success: 'New invitation created', onDone: (r) => setInviteLink(r.inviteUrl) });

  return (
    <Load query={query}>
      {(d: any) => {
        const s = d.student;
        const out = s.status === 'checked_out';
        const canManage = can('students');
        return (
          <>
            <PageHead
              title={<span className="row">{s.name} <Status value={s.status} /></span>}
              sub={<><Link to="/students">← Students</Link> · {d.propertyName} · Room {d.roomNumber} / Bed {d.bedNumber}</>}
              actions={canManage && !out && (
                <>
                  <button className="btn" onClick={() => invite.mutate(undefined)} disabled={invite.isPending}>{['invitation_pending'].includes(s.status) ? 'Send invitation' : 'Resend invitation'}</button>
                  {s.status !== 'active' && <button className="btn primary" onClick={() => activate.mutate(undefined)}>Activate</button>}
                  <button className="btn" onClick={() => setDialog('edit')}>Edit</button>
                  <button className="btn" onClick={() => setDialog('transfer')}>{s.bedId ? 'Transfer' : 'Allocate bed'}</button>
                  <button className="btn" onClick={() => setDialog('notice')}>Notice</button>
                  <button className="btn danger" onClick={() => setDialog('checkout')}>Check out</button>
                </>
              )}
            />
            {!d.account.active && !out && (
              <div className="notice warn mb row between">
                <span>This student's account is deactivated. They cannot log in.</span>
                {canManage && <button className="btn sm" onClick={() => reactivate.mutate(undefined)}>Reactivate</button>}
              </div>
            )}
            {(inviteLink || d.inviteUrl) && !out && <InviteBanner url={inviteLink ?? d.inviteUrl} phone={s.phone} name={s.name} />}
            {s.expectedCheckoutDate && <div className="notice mb">Planned checkout on {formatDate(s.expectedCheckoutDate)}.</div>}
            <div className="tiles mb">
              <Tile label="Monthly rent" value={inr(s.monthlyRent)} />
              <Tile label="Outstanding" value={inr(Math.max(0, d.outstanding))} tone={d.outstanding > 0 ? 'bad' : 'good'} />
              <Tile label="Advance balance" value={inr(d.advanceBalance)} />
              <Tile label="Deposit held" value={inr(Math.max(0, d.deposit.held))} note={s.depositAmount ? `${inr(s.depositAmount)} agreed` : undefined} />
            </div>
            <Tabs value={tab} onChange={setTab} tabs={[['overview', 'Profile'], ['rent', 'Rent history'], ['payments', 'Payments'], ['deposit', 'Deposit'], ['complaints', 'Complaints'], ['history', 'Check-in history'], ['activity', 'Activity']]} />
            {tab === 'overview' && (
              <div className="grid-2">
                <div className="card">
                  <h2 className="mb">Personal</h2>
                  <KV items={[['Phone', s.phone], ['Date of birth', s.dob && formatDate(s.dob)], ['Gender', s.gender], ['Email', s.email], ['Occupation', s.occupation], ['College / company', s.institution], ['Address', s.permanentAddress], ['City, state', [s.city, s.state].filter(Boolean).join(', ')]]} />
                </div>
                <div className="stack">
                  <div className="card">
                    <h2 className="mb">Family & emergency</h2>
                    <KV items={[['Father / guardian', s.guardianName], ['Mother', s.motherName], ['Guardian phone', s.guardianPhone], ['Emergency contact', s.emergencyContact], ['Relationship', s.emergencyRelation]]} />
                  </div>
                  <div className="card">
                    <div className="card-head">
                      <h2>Identity</h2>
                      {canManage && (s.hasAadhaar || s.hasAltId) && !identity && (
                        <button className="btn sm" onClick={async () => {
                          try {
                            setIdentity(await api.get(`/students/${id}/identity`));
                          } catch (e: any) {
                            toast(e.message, true);
                          }
                        }}>Show numbers</button>
                      )}
                    </div>
                    <KV items={[
                      ['Aadhaar', identity?.aadhaar ?? (s.aadhaarLast4 ? `XXXX XXXX ${s.aadhaarLast4}` : null)],
                      [s.altIdType ?? 'Alternative ID', identity?.altIdNumber ?? (s.altIdLast4 ? `****${s.altIdLast4}` : null)],
                    ]} />
                    {canManage && <p className="small muted" style={{ marginTop: 8 }}>Viewing full numbers is recorded in the activity log.</p>}
                  </div>
                  <div className="card">
                    <h2 className="mb">Stay</h2>
                    <KV items={[['Joined', formatDate(s.joiningDate)], ['Left', s.leavingDate && formatDate(s.leavingDate)], ['Last login', d.account.lastLoginAt ? formatDate(d.account.lastLoginAt) : 'Never']]} />
                    {canManage && !out && (
                      <button className="btn sm danger" style={{ marginTop: 10 }} disabled={!d.account.active} onClick={() => { if (window.confirm(`Deactivate ${s.name}'s login?`)) deactivate.mutate(undefined); }}>Deactivate account</button>
                    )}
                  </div>
                </div>
              </div>
            )}
            {tab === 'rent' && (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Invoice</th><th>Month</th><th>Due</th><th className="right">Total</th><th className="right">Paid</th><th>Status</th></tr></thead>
                  <tbody>{d.invoices.map((i: any) => <tr key={i.id}><td><Link to={`/invoices/${i.id}`}>{i.number}</Link></td><td>{formatPeriod(i.period)}</td><td className="nowrap">{formatDate(i.dueDate)}</td><td className="right num">{inr(i.total)}</td><td className="right num">{inr(i.paid)}</td><td><Status value={i.status} /></td></tr>)}</tbody>
                </table>
                {d.invoices.length === 0 && <Empty title="No invoices yet" />}
              </div>
            )}
            {tab === 'payments' && (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Date</th><th>Type</th><th>Method</th><th>UTR</th><th className="right">Claimed</th><th className="right">Confirmed</th><th>Status</th></tr></thead>
                  <tbody>{d.payments.map((p: any) => <tr key={p.id}><td className="nowrap"><Link to={`/payments/${p.id}`}>{formatDate(p.paymentDate)}</Link></td><td>{PAYMENT_KIND_LABELS[p.kind as PaymentKind]}</td><td>{PAYMENT_METHOD_LABELS[p.method]}</td><td className="small">{p.utr ?? '—'}</td><td className="right num">{inr(p.amount)}</td><td className="right num">{p.approvedAmount === null ? '—' : inr(p.approvedAmount)}</td><td><Status value={p.status} /></td></tr>)}</tbody>
                </table>
                {d.payments.length === 0 && <Empty title="No payments yet" />}
              </div>
            )}
            {tab === 'deposit' && <DepositTab id={id!} student={s} settlements={d.settlements} />}
            {tab === 'complaints' && (
              <div className="card">
                {d.complaints.length === 0 && <Empty title="No complaints" />}
                {d.complaints.map((c: any) => <div className="list-row" key={c.id}><div className="grow"><Link to={`/complaints/${c.id}`}>{c.category}</Link><div className="small muted">{c.description}</div></div><Status value={c.status} /></div>)}
              </div>
            )}
            {tab === 'history' && (
              <div className="card">
                {d.history.map((a: any) => (
                  <div className="list-row" key={a.id}>
                    <div><strong>Room {a.roomNumber}, bed {a.bedNumber}</strong> <span className="badge">{a.reason.replace('_', ' ')}</span>{a.note && <div className="small muted">{a.note}</div>}</div>
                    <span className="small muted nowrap">{formatDate(a.fromDate)} → {a.toDate ? formatDate(a.toDate) : 'now'}</span>
                  </div>
                ))}
                {s.leavingDate && <div className="list-row"><strong>Checked out</strong><span className="small muted">{formatDate(s.leavingDate)}</span></div>}
              </div>
            )}
            {tab === 'activity' && (
              <div className="card">
                {d.activity.length === 0 && <Empty title="No activity yet" />}
                {d.activity.map((a: any) => <div className="list-row" key={a.id}><div><span>{a.summary}</span><div className="small muted">{a.actorName}</div></div><span className="small muted nowrap">{formatDate(a.createdAt)}</span></div>)}
              </div>
            )}
            {dialog === 'edit' && (
              <FormDialog
                wide
                title={`Edit ${s.name}`}
                onClose={() => setDialog(null)}
                initial={s}
                fields={[...profileFields, { name: 'monthlyRent', label: 'Monthly rent', type: 'money' }, { name: 'rentDueDay', label: 'Rent due day', type: 'number', hint: 'Leave blank to use the PG default' }, { name: 'depositAmount', label: 'Agreed deposit', type: 'money' }, { name: 'joiningDate', label: 'Joining date', type: 'date' }]}
                submit={(v) => api.patch(`/students/${id}`, present(v))}
                success="Student updated"
              />
            )}
            {dialog === 'transfer' && <TransferDialog student={s} onClose={() => setDialog(null)} />}
            {dialog === 'notice' && (
              <FormDialog title="Planned checkout" onClose={() => setDialog(null)} initial={s} fields={[{ name: 'expectedCheckoutDate', label: 'Expected checkout date', type: 'date', span: true, hint: 'Clear this if they change their mind.' }]} submit={(v) => api.post(`/students/${id}/notice`, { expectedCheckoutDate: v.expectedCheckoutDate })} success="Saved" />
            )}
            {dialog === 'checkout' && <CheckoutDialog student={s} onClose={() => setDialog(null)} />}
          </>
        );
      }}
    </Load>
  );
}

function InviteBanner({ url, phone, name }: { url: string; phone: string; name: string }) {
  const toast = useToast();
  return (
    <div className="notice mb row between">
      <span>This student hasn't accepted their invitation yet.</span>
      <span className="row">
        <button className="btn sm" onClick={async () => { await navigator.clipboard.writeText(url); toast('Link copied'); }}>Copy link</button>
        <a className="btn sm" href={`https://wa.me/91${phone}?text=${encodeURIComponent(`Hi ${name}, please complete your PG registration: ${url}`)}`} target="_blank" rel="noreferrer">WhatsApp</a>
      </span>
    </div>
  );
}

function DepositTab({ id, student, settlements }: { id: string; student: any; settlements: any[] }) {
  const { can } = useAuth();
  const [adding, setAdding] = useState(false);
  const [recording, setRecording] = useState(false);
  const query = useQuery({ queryKey: ['student', id, 'deposit'], queryFn: () => api.get(`/students/${id}/deposit`) });
  return (
    <Load query={query}>
      {(d: any) => (
        <div className="stack">
          <div className="row">
            {can('payments') && student.status !== 'checked_out' && <button className="btn primary sm" onClick={() => setRecording(true)}>Record deposit payment</button>}
            {can('payments') && <button className="btn sm" onClick={() => setAdding(true)}>Add deduction or refund</button>}
            <DownloadBtn path={`/students/${id}/deposit/statement.pdf`} label="Deposit statement" className="btn sm" />
            {settlements.length > 0 && <DownloadBtn path={`/students/${id}/settlement.pdf`} label="Settlement statement" className="btn sm" />}
          </div>
          <div className="tiles">
            <Tile label="Agreed" value={inr(d.agreed)} />
            <Tile label="Received" value={inr(d.received)} />
            <Tile label="Deductions & refunds" value={inr(d.used)} />
            <Tile label={student.status === 'checked_out' ? 'Still to refund' : 'Refundable now'} value={inr(Math.max(0, d.refundable))} tone="good" />
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Type</th><th>Details</th><th className="right">Amount</th></tr></thead>
              <tbody>
                {d.payments.map((p: any) => <tr key={p.id}><td className="nowrap">{formatDate(p.paymentDate)}</td><td>Received</td><td><Status value={p.status} /> {PAYMENT_METHOD_LABELS[p.method]} {p.status !== 'pending_verification' && <Link className="small" to={`/payments/${p.id}`}>View</Link>}</td><td className="right num">{inr(p.approvedAmount ?? p.amount)}</td></tr>)}
                {d.transactions.map((t: any) => <tr key={t.id}><td className="nowrap">{formatDate(t.date)}</td><td>{DEPOSIT_TX_LABELS[t.type as DepositTxType]}</td><td>{t.description}</td><td className="right num">-{inr(t.amount)}</td></tr>)}
              </tbody>
            </table>
            {!d.payments.length && !d.transactions.length && <Empty title="No deposit recorded yet" />}
          </div>
          {recording && (
            <FormDialog
              title="Record deposit payment"
              onClose={() => setRecording(false)}
              initial={{ amount: Math.max(0, d.agreed - d.received), paymentDate: todayIST(), method: 'cash' }}
              fields={[
                { name: 'amount', label: 'Amount', type: 'money', required: true },
                { name: 'paymentDate', label: 'Date', type: 'date', required: true },
                { name: 'method', label: 'Method', type: 'select', required: true, options: PAYMENT_METHODS.map((m) => [m, PAYMENT_METHOD_LABELS[m]] as [string, string]) },
                { name: 'utr', label: 'UTR / reference' },
              ]}
              submit={(v) => api.post('/payments', { ...v, studentId: id, kind: 'deposit' })}
              success="Deposit recorded and receipt generated"
            />
          )}
          {adding && (
            <FormDialog
              title="Add deposit transaction"
              onClose={() => setAdding(false)}
              initial={{ date: todayIST() }}
              fields={[
                { name: 'type', label: 'Type', type: 'select', required: true, options: DEPOSIT_TX_TYPES.filter((t) => t !== 'outstanding_adjustment').map((t) => [t, DEPOSIT_TX_LABELS[t]] as [string, string]) },
                { name: 'amount', label: 'Amount', type: 'money', required: true, hint: `Up to ${inr(Math.max(0, d.refundable))}` },
                { name: 'date', label: 'Date', type: 'date', required: true, hint: 'For a refund, the date it was paid' },
                { name: 'method', label: 'Method (for refunds)' },
                { name: 'description', label: 'Description', span: true },
              ]}
              submit={(v) => api.post(`/students/${id}/deposit/transactions`, v)}
              success="Saved"
            />
          )}
        </div>
      )}
    </Load>
  );
}

function TransferDialog({ student, onClose }: { student: any; onClose: () => void }) {
  const beds = useQuery({ queryKey: ['beds', 'vacant', student.propertyId], queryFn: () => api.get('/beds/vacant', { propertyId: student.propertyId }) });
  const options = (beds.data?.beds ?? []).map((b: any) => [b.id, `Room ${b.roomNumber}, bed ${b.number} (${inr(b.rent)})`] as [string, string]);
  if (beds.isLoading) return null;
  return (
    <FormDialog
      title={student.bedId ? 'Transfer to another bed' : 'Allocate a bed'}
      onClose={onClose}
      fields={[
        { name: 'bedId', label: 'New room and bed', type: 'select', required: true, span: true, options },
        { name: 'monthlyRent', label: 'New monthly rent', type: 'money', hint: 'Leave blank to keep the current rent', span: true },
        { name: 'note', label: 'Note', span: true },
      ]}
      submit={(v) => api.post(`/students/${student.id}/allocate`, { bedId: v.bedId, note: v.note, ...(v.monthlyRent !== undefined ? { monthlyRent: v.monthlyRent } : {}) })}
      success="Bed updated"
      submitLabel="Confirm"
    />
  );
}

function CheckoutDialog({ student, onClose }: { student: any; onClose: () => void }) {
  const [leavingDate, setLeavingDate] = useState(student.expectedCheckoutDate ?? todayIST());
  const [charges, setCharges] = useState<{ description: string; amount: string }[]>([]);
  const [damages, setDamages] = useState<{ description: string; amount: string }[]>([]);
  const [notes, setNotes] = useState('');
  const [statement, setStatement] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  const toPayload = (rows: { description: string; amount: string }[]) => rows.filter((r) => r.description || r.amount).map((r) => ({ description: r.description, amount: toPaise(r.amount || 0) }));
  const payload = () => ({ leavingDate, charges: toPayload(charges), damages: toPayload(damages), notes: notes || null });

  useEffect(() => {
    setStatement(null);
    setError(null);
    const timer = setTimeout(() => {
      api.post(`/students/${student.id}/checkout/preview`, payload()).then((r) => setStatement(r.statement)).catch(setError);
    }, 350);
    return () => clearTimeout(timer);
    // The preview follows every edit to the form.
  }, [leavingDate, JSON.stringify(charges), JSON.stringify(damages)]);

  const confirm = useAction(() => api.post(`/students/${student.id}/checkout`, payload()), { success: `${student.name} checked out`, onDone: onClose });

  const lineEditor = (label: string, rows: typeof charges, set: typeof setCharges) => (
    <div>
      <div className="row between" style={{ marginBottom: 6 }}><strong className="small">{label}</strong><button type="button" className="btn sm" onClick={() => set([...rows, { description: '', amount: '' }])}>Add</button></div>
      {rows.map((row, i) => (
        <div className="row" key={i} style={{ marginBottom: 6, flexWrap: 'nowrap' }}>
          <input className="input grow" placeholder="Description" value={row.description} aria-label={`${label} description`} onChange={(e) => set(rows.map((r, j) => (j === i ? { ...r, description: e.target.value } : r)))} />
          <input className="input" style={{ width: 110 }} placeholder="₹" inputMode="decimal" value={row.amount} aria-label={`${label} amount`} onChange={(e) => set(rows.map((r, j) => (j === i ? { ...r, amount: e.target.value } : r)))} />
          <button type="button" className="x" aria-label="Remove" onClick={() => set(rows.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
    </div>
  );

  return (
    <Dialog wide title={`Check out ${student.name}`} onClose={onClose}>
      <div className="grid-2">
        <div className="stack">
          <Field label="Leaving date"><input className="input" type="date" value={leavingDate} onChange={(e) => setLeavingDate(e.target.value)} /></Field>
          {lineEditor('Pending charges', charges, setCharges)}
          {lineEditor('Damages', damages, setDamages)}
          <Field label={<span>Notes <span className="hint">(optional)</span></span>}><textarea className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>
        <div className="card" style={{ background: 'var(--surface-2)' }}>
          <h3 className="mb">Settlement</h3>
          {!!error && <ErrorNote error={error} />}
          {!statement && !error && <p className="small muted">Calculating…</p>}
          {statement && (
            <KV items={[
              [`Final rent (${statement.occupiedDays} days, ${formatPeriod(statement.finalPeriod)})`, inr(statement.finalRent)],
              ['Unpaid on invoices', inr(statement.outstanding)],
              ['Deposit held', inr(statement.depositHeld)],
              ['Advance balance', inr(statement.advanceBalance)],
              ['Damages', inr(statement.damages.reduce((sum: number, x: any) => sum + x.amount, 0))],
              ['Paid from advance', inr(statement.advanceUsed)],
              ['Paid from deposit', inr(statement.depositUsedForDues)],
            ]} />
          )}
          {statement && (
            <div className={`notice ${statement.amountDue > 0 ? 'bad' : 'good'}`} style={{ marginTop: 12 }}>
              {statement.amountDue > 0 ? <>Student still owes <strong>{inr(statement.amountDue)}</strong></> : <>Refund to student: <strong>{inr(statement.refundable)}</strong></>}
            </div>
          )}
        </div>
      </div>
      <p className="small muted" style={{ marginTop: 12 }}>Confirming releases the bed, archives the student and ends their login. It can't be undone.</p>
      <div className="dialog-foot">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn danger" disabled={!statement || confirm.isPending} onClick={() => confirm.mutate(undefined)}>{confirm.isPending ? 'Checking out…' : 'Confirm checkout'}</button>
      </div>
    </Dialog>
  );
}
