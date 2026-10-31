import {
  formatDate,
  formatPeriod,
  INVOICE_ITEM_LABELS,
  INVOICE_ITEM_TYPES,
  INVOICE_STATUS_LABELS,
  INVOICE_STATUSES,
  PAYMENT_KIND_LABELS,
  PAYMENT_KINDS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUSES,
  periodOf,
  todayIST,
  type InvoiceItemType,
  type PaymentKind,
} from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Dialog, DownloadBtn, Empty, Field, FormDialog, inr, KV, Load, PageHead, SecureImage, Status, Tabs, Tile, useAction, useToast } from '../components/ui';
import { api, openPdfForPrint, shareFile } from '../lib/api';
import { useAuth } from '../lib/auth';

// --- Invoices -------------------------------------------------------------------------------------

export function InvoicesPage() {
  const { propertyId, me, can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [period, setPeriod] = useState(params.get('status') ? '' : periodOf(todayIST()));
  const [q, setQ] = useState('');
  const navigate = useNavigate();
  const toast = useToast();
  const query = useQuery({ queryKey: ['invoices', propertyId, status, period, q], queryFn: () => api.get('/invoices', { propertyId, status, period, q, limit: 300 }) });
  const generating = params.get('generate') === '1';
  const closeGenerate = () => setParams({}, { replace: true });
  const lateFees = useAction(async () => {
    const targets = propertyId ? [propertyId] : me!.properties.map((p) => p.id);
    let applied = 0;
    for (const id of targets) applied += (await api.post('/invoices/apply-late-fees', { propertyId: id })).applied;
    return applied;
  }, { onDone: (applied) => toast(applied ? `Late fee added to ${applied} invoice${applied === 1 ? '' : 's'}` : 'No invoices need a late fee right now') });

  return (
    <>
      <PageHead
        title="Rent & invoices"
        sub="Monthly invoices for every student"
        actions={can('rent') && (
          <>
            <button className="btn" onClick={() => lateFees.mutate(undefined)} disabled={lateFees.isPending}>Apply late fees</button>
            <button className="btn primary" onClick={() => setParams({ generate: '1' })}>Generate rent</button>
          </>
        )}
      />
      <div className="filters">
        <input className="input search" placeholder="Search by student or invoice number" value={q} onChange={(e) => setQ(e.target.value)} />
        <input className="input" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Month" />
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          <option value="open">All open (unpaid, partial, overdue)</option>
          {INVOICE_STATUSES.map((s) => <option key={s} value={s}>{INVOICE_STATUS_LABELS[s]}</option>)}
        </select>
      </div>
      <Load query={query}>
        {(d: any) => (
          <>
            <div className="tiles mb">
              <Tile label="Invoiced" value={inr(d.sum.total)} note={`${d.total} invoice${d.total === 1 ? '' : 's'}`} />
              <Tile label="Paid" value={inr(d.sum.paid)} tone="good" />
              <Tile label="Balance" value={inr(d.sum.total - d.sum.paid)} tone={d.sum.total > d.sum.paid ? 'warn' : undefined} />
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Student</th><th>Room</th><th>Invoice</th><th>Month</th><th>Due</th><th className="right">Total</th><th className="right">Paid</th><th className="right">Balance</th><th>Status</th></tr></thead>
                <tbody>
                  {d.invoices.map((i: any) => (
                    <tr key={i.id} className="clickable" onClick={() => navigate(`/invoices/${i.id}`)}>
                      <td><strong>{i.studentName}</strong></td><td>{i.roomNumber ?? '—'}</td><td className="small nowrap">{i.number}</td><td className="nowrap">{formatPeriod(i.period)}</td><td className="nowrap">{formatDate(i.dueDate)}</td>
                      <td className="right num">{inr(i.total)}</td><td className="right num">{inr(i.paid)}</td><td className="right num">{i.status === 'cancelled' ? '—' : inr(i.total - i.paid)}</td><td><Status value={i.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {d.invoices.length === 0 && <Empty title="No invoices for this view">{can('rent') && <p>Use Generate rent to create this month's invoices.</p>}</Empty>}
            </div>
          </>
        )}
      </Load>
      {generating && (
        <FormDialog
          title="Generate monthly rent"
          onClose={closeGenerate}
          initial={{ period: periodOf(todayIST()), propertyId: propertyId || me?.properties[0]?.id }}
          fields={[
            ...(me && me.properties.length > 1 ? [{ name: 'propertyId', label: 'PG', type: 'select' as const, required: true, span: true, options: me.properties.map((p) => [p.id, p.name] as [string, string]) }] : []),
            { name: 'period', label: 'Month', type: 'month', required: true, span: true, hint: 'Safe to run more than once. Students already billed for this month are skipped.' },
          ]}
          submit={(v) => api.post('/invoices/generate', { propertyId: v.propertyId ?? me!.properties[0].id, period: v.period })}
          onDone={(r) => toast(`${r.created} invoice${r.created === 1 ? '' : 's'} created, ${r.skipped} skipped`)}
          submitLabel="Generate"
        />
      )}
    </>
  );
}

export function InvoiceDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const [dialog, setDialog] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get(`/invoices/${id}`) });
  const history = useQuery({ queryKey: ['invoice', id, 'rent-history', query.data?.student?.id], queryFn: () => api.get(`/students/${query.data.student.id}/rent-history`), enabled: !!query.data });
  const removeItem = useAction((itemId: string) => api.delete(`/invoices/${id}/items/${itemId}`), { success: 'Charge removed' });
  return (
    <Load query={query}>
      {(d: any) => {
        const i = d.invoice;
        const balance = i.total - i.paid;
        const open = i.status !== 'cancelled';
        const canRent = can('rent');
        const canPay = can('payments');
        return (
          <>
            <PageHead
              title={<span className="row">{i.number} <Status value={i.status} /></span>}
              sub={<><Link to="/invoices">← Invoices</Link> · <Link to={`/students/${d.student.id}`}>{d.student.name}</Link> · {formatPeriod(i.period)}</>}
              actions={
                <>
                  <DownloadBtn path={`/invoices/${id}/statement.pdf`} label="Statement PDF" />
                  {canRent && open && <button className="btn" onClick={() => setDialog('item')}>Add charge or discount</button>}
                  {canPay && open && balance > 0 && <button className="btn" onClick={() => setDialog('advance')}>Apply advance</button>}
                  {canPay && open && balance > 0 && <button className="btn primary" onClick={() => setDialog('pay')}>Record payment</button>}
                  {canRent && open && i.paid === 0 && <button className="btn danger" onClick={() => setDialog('cancel')}>Cancel invoice</button>}
                </>
              }
            />
            {i.status === 'cancelled' && <div className="notice bad mb">Cancelled: {i.cancelReason}</div>}
            <div className="tiles mb">
              <Tile label="Total" value={inr(i.total)} />
              <Tile label="Paid" value={inr(i.paid)} tone="good" />
              <Tile label="Balance" value={inr(Math.max(0, balance))} tone={balance > 0 ? 'warn' : undefined} note={`Due ${formatDate(i.dueDate)}`} />
              {i.broughtForward > 0 && <Tile label="Earlier unpaid balance" value={inr(i.broughtForward)} note="When this was issued. Those invoices stay open." />}
            </div>
            <div className="grid-2">
              <div className="card">
                <h2 className="mb">Charges</h2>
                {d.items.map((item: any) => (
                  <div className="list-row" key={item.id}>
                    <div className="grow"><span>{item.description}</span><div className="small muted">{INVOICE_ITEM_LABELS[item.type as InvoiceItemType]}</div></div>
                    <span className="num">{inr(item.amount)}</span>
                    {canRent && open && item.type !== 'rent' && <button className="x" aria-label={`Remove ${item.description}`} onClick={() => removeItem.mutate(item.id)}>×</button>}
                  </div>
                ))}
              </div>
              <div className="card">
                <h2 className="mb">Payments on this invoice</h2>
                {d.payments.length === 0 && <Empty title="No payments yet" />}
                {d.payments.map((p: any) => (
                  <div className="list-row" key={p.id}>
                    <div className="grow"><Link to={`/payments/${p.id}`}>{formatDate(p.paymentDate)}</Link><div className="small muted">{PAYMENT_METHOD_LABELS[p.method]}{p.utr ? ` · ${p.utr}` : ''}</div></div>
                    <span className="num">{inr(p.approvedAmount ?? p.amount)}</span>
                    <Status value={p.status} />
                  </div>
                ))}
              </div>
            </div>
            {dialog === 'item' && (
              <FormDialog
                title="Add to invoice"
                onClose={() => setDialog(null)}
                fields={[
                  { name: 'type', label: 'Type', type: 'select', required: true, options: INVOICE_ITEM_TYPES.filter((t) => t !== 'rent').map((t) => [t, INVOICE_ITEM_LABELS[t]] as [string, string]) },
                  { name: 'amount', label: 'Amount', type: 'money', required: true },
                  { name: 'description', label: 'Description', span: true, placeholder: 'For example, electricity for this month' },
                ]}
                submit={(v) => api.post(`/invoices/${id}/items`, v)}
                success="Invoice updated"
              />
            )}
            {dialog === 'cancel' && (
              <FormDialog title={`Cancel ${i.number}?`} onClose={() => setDialog(null)} fields={[{ name: 'reason', label: 'Reason', required: true, span: true }]} submit={(v) => api.post(`/invoices/${id}/cancel`, v)} submitLabel="Cancel invoice" success="Invoice cancelled" />
            )}
            {dialog === 'advance' && (
              <FormDialog
                title="Apply advance to this invoice"
                onClose={() => setDialog(null)}
                initial={{ amount: Math.min(balance, history.data?.advanceBalance ?? 0) }}
                fields={[{ name: 'amount', label: 'Amount', type: 'money', required: true, span: true, hint: `Advance balance: ${inr(history.data?.advanceBalance ?? 0)}` }]}
                submit={(v) => api.post(`/invoices/${id}/apply-advance`, v)}
                success="Advance applied"
                submitLabel="Apply"
              />
            )}
            {dialog === 'pay' && <RecordPayment studentId={d.student.id} invoiceId={id} amount={balance} kind="rent" onClose={() => setDialog(null)} />}
          </>
        );
      }}
    </Load>
  );
}

// --- Payments -------------------------------------------------------------------------------------

function RecordPayment({ studentId, invoiceId, amount, kind, onClose }: { studentId?: string; invoiceId?: string; amount?: number; kind: string; onClose: () => void }) {
  const { propertyId } = useAuth();
  const [student, setStudent] = useState(studentId ?? '');
  const [selectedKind, setSelectedKind] = useState(kind);
  const toast = useToast();
  const students = useQuery({ queryKey: ['students', 'all', propertyId], queryFn: () => api.get('/students', { propertyId, limit: 500 }), enabled: !studentId });
  const invoices = useQuery({ queryKey: ['invoices', 'open', student], queryFn: () => api.get('/invoices', { studentId: student, status: 'open' }), enabled: !!student && selectedKind === 'rent' && !invoiceId });
  return (
    <Dialog title="Record payment" onClose={onClose}>
      {!studentId && (
        <div className="form-grid mb">
          <Field label="Student" span>
            <select className="input" value={student} onChange={(e) => setStudent(e.target.value)}>
              <option value="">Select student…</option>
              {students.data?.students.map((s: any) => <option key={s.id} value={s.id}>{s.name}{s.roomNumber ? ` (room ${s.roomNumber})` : ''}</option>)}
            </select>
          </Field>
          <Field label="Payment for" span>
            <select className="input" value={selectedKind} onChange={(e) => setSelectedKind(e.target.value)}>
              {PAYMENT_KINDS.map((k) => <option key={k} value={k}>{PAYMENT_KIND_LABELS[k]}</option>)}
            </select>
          </Field>
        </div>
      )}
      <RecordForm
        key={`${student}-${selectedKind}`}
        disabled={!student}
        invoiceOptions={selectedKind === 'rent' && !invoiceId ? (invoices.data?.invoices ?? []).map((i: any) => [i.id, `${formatPeriod(i.period)}, balance ${inr(i.total - i.paid)}`]) : null}
        amount={amount}
        onClose={onClose}
        onDone={() => toast('Payment recorded and receipt generated')}
        submit={(v: any) => api.post('/payments', { ...v, studentId: student, kind: selectedKind, invoiceId: invoiceId ?? v.invoiceId ?? null })}
      />
    </Dialog>
  );
}

function RecordForm({ invoiceOptions, amount, onClose, submit, onDone, disabled }: any) {
  const [form, setForm] = useState({ invoiceId: '', amount: amount ? String(amount / 100) : '', paymentDate: todayIST(), method: 'cash', utr: '', notes: '' });
  const [error, setError] = useState('');
  const save = useAction(submit, { onDone: () => { onDone(); onClose(); } });
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError('');
        const paise = Math.round(Number(form.amount.replace(/,/g, '')) * 100);
        if (!paise) return setError('Enter the amount received');
        save.mutate({ ...form, amount: paise, invoiceId: form.invoiceId || null, utr: form.utr || null, notes: form.notes || null } as never);
      }}
    >
      <div className="form-grid">
        {invoiceOptions && (
          <Field label="Invoice" span>
            <select className="input" value={form.invoiceId} onChange={(e) => set('invoiceId', e.target.value)}>
              <option value="">Select invoice…</option>
              {invoiceOptions.map(([value, label]: string[]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </Field>
        )}
        <Field label="Amount received"><input className="input" inputMode="decimal" placeholder="₹" value={form.amount} onChange={(e) => set('amount', e.target.value)} /></Field>
        <Field label="Payment date"><input className="input" type="date" value={form.paymentDate} onChange={(e) => set('paymentDate', e.target.value)} /></Field>
        <Field label="Method">
          <select className="input" value={form.method} onChange={(e) => set('method', e.target.value)}>
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}
          </select>
        </Field>
        <Field label={<span>UTR / reference <span className="hint">(optional)</span></span>}><input className="input" value={form.utr} onChange={(e) => set('utr', e.target.value)} /></Field>
      </div>
      {error && <div className="notice bad" style={{ marginTop: 12 }}>{error}</div>}
      <div className="dialog-foot">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={disabled || save.isPending}>{save.isPending ? 'Saving…' : 'Record payment'}</button>
      </div>
    </form>
  );
}

export function PaymentsPage() {
  const { propertyId, can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState(params.get('tab') === 'advance' ? 'advance' : 'all');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [q, setQ] = useState('');
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ['payments', propertyId, status, q], queryFn: () => api.get('/payments', { propertyId, status, q, limit: 300 }), enabled: tab === 'all' });
  const advances = useQuery({ queryKey: ['advances', propertyId], queryFn: () => api.get('/payments/advances', { propertyId }), enabled: tab === 'advance' });
  const recording = params.get('record') === '1';

  return (
    <>
      <PageHead title="Payments" sub="Student submissions are claims until you verify them against your bank statement" actions={can('payments') && <button className="btn primary" onClick={() => setParams({ record: '1' })}>Record payment</button>} />
      <Tabs value={tab} onChange={setTab} tabs={[['all', 'All payments'], ['advance', 'Advance payments']]} />
      {tab === 'all' && (
        <>
          <div className="filters">
            <input className="input search" placeholder="Search by student or UTR" value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
              <option value="">All statuses</option>
              {PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{PAYMENT_STATUS_LABELS[s]}</option>)}
            </select>
          </div>
          <Load query={query}>
            {(d: any) => (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Date</th><th>Student</th><th>For</th><th>Method</th><th>UTR</th><th className="right">Amount</th><th>Status</th></tr></thead>
                  <tbody>
                    {d.payments.map((p: any) => (
                      <tr key={p.id} className="clickable" onClick={() => navigate(`/payments/${p.id}`)}>
                        <td className="nowrap">{formatDate(p.paymentDate)}</td><td><strong>{p.studentName}</strong></td>
                        <td>{p.kind === 'rent' ? formatPeriod(p.invoicePeriod) : PAYMENT_KIND_LABELS[p.kind as PaymentKind]}</td>
                        <td>{PAYMENT_METHOD_LABELS[p.method]}</td><td className="small">{p.utr ?? '—'}</td>
                        <td className="right num">{inr(p.approvedAmount ?? p.amount)}</td><td><Status value={p.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {d.payments.length === 0 && <Empty title="No payments in this view" />}
              </div>
            )}
          </Load>
        </>
      )}
      {tab === 'advance' && (
        <Load query={advances}>
          {(d: any) => (
            <>
              <div className="tiles mb"><Tile label="Advance balance held" value={inr(d.totalHeld)} note="Not counted as rent until applied" /></div>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Date</th><th>Student</th><th>PG</th><th>Method</th><th className="right">Amount</th><th className="right">Student's balance</th><th>Status</th></tr></thead>
                  <tbody>
                    {d.advances.map((p: any) => (
                      <tr key={p.id} className="clickable" onClick={() => navigate(`/payments/${p.id}`)}>
                        <td className="nowrap">{formatDate(p.paymentDate)}</td><td><strong>{p.studentName}</strong></td><td className="small muted">{p.propertyName}</td><td>{PAYMENT_METHOD_LABELS[p.method]}</td>
                        <td className="right num">{inr(p.approvedAmount ?? p.amount)}</td><td className="right num">{inr(p.studentBalance)}</td><td><Status value={p.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {d.advances.length === 0 && <Empty title="No advance payments yet" />}
              </div>
            </>
          )}
        </Load>
      )}
      {recording && <RecordPayment kind="rent" onClose={() => setParams({}, { replace: true })} />}
    </>
  );
}

export function PaymentDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const [dialog, setDialog] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['payment', id], queryFn: () => api.get(`/payments/${id}`) });
  return (
    <Load query={query}>
      {(d: any) => {
        const p = d.payment;
        const pending = p.status === 'pending_verification';
        const collected = ['approved', 'partially_paid'].includes(p.status);
        const balance = d.invoice ? d.invoice.total - d.invoice.paid : null;
        const manageable = can('payments');
        return (
          <>
            <PageHead
              title={<span className="row">{inr(p.approvedAmount ?? p.amount)} <Status value={p.status} /></span>}
              sub={<><Link to="/payments">← Payments</Link> · {PAYMENT_KIND_LABELS[p.kind as PaymentKind]}</>}
              actions={manageable && (
                <>
                  {pending && <button className="btn danger" onClick={() => setDialog('reject')}>Reject</button>}
                  {pending && <button className="btn primary" onClick={() => setDialog('approve')}>Approve</button>}
                  {collected && !p.method.endsWith('_adjustment') && <button className="btn danger" onClick={() => setDialog('reverse')}>Reverse</button>}
                  {collected && p.kind !== 'deposit' && !p.method.endsWith('_adjustment') && <button className="btn" onClick={() => setDialog('refund')}>Mark refunded</button>}
                </>
              )}
            />
            {pending && <div className="notice warn mb"><strong>Check your bank statement before approving.</strong> The UTR and screenshot below are the student's claim and haven't been verified. Only your approval marks this money as collected.</div>}
            {d.sameUtr.length > 0 && <div className="notice bad mb">This UTR also appears on {d.sameUtr.length} other payment{d.sameUtr.length > 1 ? 's' : ''} ({d.sameUtr.map((s: any) => PAYMENT_STATUS_LABELS[s.status as keyof typeof PAYMENT_STATUS_LABELS]).join(', ')}).</div>}
            {p.status === 'rejected' && <div className="notice bad mb">Rejected: {p.rejectionReason}</div>}
            <div className="grid-2">
              <div className="stack">
                <div className="card">
                  <h2 className="mb">Payment</h2>
                  <KV items={[
                    ['Amount submitted', inr(p.amount)],
                    ['Amount confirmed', p.approvedAmount === null ? 'Not yet' : inr(p.approvedAmount)],
                    ['Payment date', formatDate(p.paymentDate)],
                    ['Method', PAYMENT_METHOD_LABELS[p.method]],
                    ['UTR / reference', p.utr],
                    ['Notes', p.notes],
                    ['Receipt', d.receipt && <Link to={`/receipts/${d.receipt.id}`}>{d.receipt.number}{d.receipt.voidedAt ? ' (void)' : ''}</Link>],
                  ]} />
                </div>
                <div className="card">
                  <h2 className="mb">Student</h2>
                  <KV items={[['Name', <Link to={`/students/${d.student.id}`}>{d.student.name}</Link>], ['Phone', d.student.phone], ['Room', d.student.roomNumber ? `${d.student.roomNumber} / ${d.student.bedNumber}` : null]]} />
                </div>
                {d.invoice && (
                  <div className="card">
                    <h2 className="mb">Invoice</h2>
                    <KV items={[['Number', <Link to={`/invoices/${d.invoice.id}`}>{d.invoice.number}</Link>], ['Month', formatPeriod(d.invoice.period)], ['Total', inr(d.invoice.total)], ['Already paid', inr(d.invoice.paid)], ['Balance', inr(balance)], ['Status', <Status value={d.invoice.status} />]]} />
                  </div>
                )}
              </div>
              <div className="stack">
                {p.screenshotFileId && (
                  <div className="card">
                    <h2 className="mb">Payment screenshot</h2>
                    <SecureImage id={p.screenshotFileId} className="proof" alt="Payment screenshot submitted by the student" />
                  </div>
                )}
                <div className="card">
                  <h2 className="mb">Approval history</h2>
                  {d.events.length === 0 && <p className="small muted">No history.</p>}
                  {d.events.map((e: any) => (
                    <div className="list-row" key={e.id}>
                      <div><strong style={{ textTransform: 'capitalize' }}>{e.action.replace('_', ' ')}</strong> {e.amount != null && <span className="num">{inr(e.amount)}</span>}<div className="small muted">{e.actorName}{e.reason ? `: ${e.reason}` : ''}</div></div>
                      <span className="small muted nowrap">{formatDate(e.createdAt)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            {dialog === 'approve' && (
              <FormDialog
                title="Approve payment"
                onClose={() => setDialog(null)}
                initial={{ approvedAmount: p.amount }}
                fields={[
                  { name: 'approvedAmount', label: 'Amount you received', type: 'money', required: true, span: true, hint: balance !== null ? `Invoice balance: ${inr(balance)}. A lower amount marks the payment as partially paid.` : undefined },
                  { name: 'note', label: 'Note', span: true },
                ]}
                submit={(v) => api.post(`/payments/${id}/approve`, v)}
                submitLabel="Approve and issue receipt"
                success="Approved. Receipt generated."
              />
            )}
            {dialog === 'reject' && <FormDialog title="Reject payment" onClose={() => setDialog(null)} fields={[{ name: 'reason', label: 'Reason', required: true, span: true, hint: 'The student sees this', placeholder: 'For example, no matching credit in the bank statement' }]} submit={(v) => api.post(`/payments/${id}/reject`, v)} submitLabel="Reject" success="Payment rejected" />}
            {dialog === 'reverse' && <FormDialog title="Reverse this payment?" onClose={() => setDialog(null)} fields={[{ name: 'reason', label: 'Reason', required: true, span: true }]} submit={(v) => api.post(`/payments/${id}/reverse`, v)} submitLabel="Reverse payment" success="Payment reversed and receipt voided" />}
            {dialog === 'refund' && <FormDialog title="Mark as refunded?" onClose={() => setDialog(null)} fields={[{ name: 'reason', label: 'Note', span: true }]} submit={(v) => api.post(`/payments/${id}/refund`, v)} submitLabel="Mark refunded" success="Payment marked as refunded" />}
          </>
        );
      }}
    </Load>
  );
}

// --- Receipts -------------------------------------------------------------------------------------

export function ReceiptsPage() {
  const { propertyId } = useAuth();
  const [q, setQ] = useState('');
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ['receipts', propertyId, q], queryFn: () => api.get('/receipts', { propertyId, q, limit: 300 }) });
  return (
    <>
      <PageHead title="Receipts" sub="Generated automatically when a payment is approved" />
      <div className="filters"><input className="input search" placeholder="Search by receipt number or student" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <Load query={query}>
        {(d: any) => (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Receipt</th><th>Student</th><th>Date</th><th>For</th><th className="right">Amount</th><th /></tr></thead>
              <tbody>
                {d.receipts.map((r: any) => (
                  <tr key={r.id} className="clickable" onClick={() => navigate(`/receipts/${r.id}`)}>
                    <td className="nowrap"><strong>{r.number}</strong></td><td>{r.studentName}</td><td className="nowrap">{formatDate(r.snapshot.paymentDate)}</td>
                    <td>{r.snapshot.invoicePeriod ? formatPeriod(r.snapshot.invoicePeriod) : PAYMENT_KIND_LABELS[r.snapshot.kind as PaymentKind]}</td>
                    <td className="right num">{inr(r.snapshot.amount)}</td>
                    <td>{r.voidedAt && <span className="badge red">Void</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.receipts.length === 0 && <Empty title="No receipts found" />}
          </div>
        )}
      </Load>
    </>
  );
}

export function ReceiptDetail() {
  const { id } = useParams();
  const { me } = useAuth();
  const toast = useToast();
  const query = useQuery({ queryKey: ['receipt', id], queryFn: () => api.get(`/receipts/${id}`) });
  const back = me?.user.role === 'student' ? '/portal/receipts' : '/receipts';
  return (
    <Load query={query}>
      {(d: any) => {
        const r = d.receipt;
        const s = r.snapshot;
        return (
          <>
            <PageHead
              title={`Receipt ${r.number}`}
              sub={<Link to={back}>← Receipts</Link>}
              actions={
                <>
                  <DownloadBtn path={`/receipts/${id}/pdf`} label="Download PDF" />
                  <button className="btn" onClick={() => openPdfForPrint(`/receipts/${id}/pdf`).catch((e) => toast(e.message, true))}>Print</button>
                  <button className="btn" onClick={async () => {
                    try {
                      const shared = await shareFile(`/receipts/${id}/pdf`, `Receipt ${r.number}`);
                      if (!shared) {
                        await navigator.clipboard.writeText(`Receipt ${r.number}: ${inr(s.amount)} received from ${s.studentName} on ${formatDate(s.paymentDate)}.`);
                        toast('Sharing is not available in this browser, so the receipt details were copied instead');
                      }
                    } catch (e: any) {
                      if (e.name !== 'AbortError') toast(e.message, true);
                    }
                  }}>Share</button>
                </>
              }
            />
            {r.voidedAt && <div className="notice bad mb">This receipt is void: {r.voidReason}</div>}
            <div className="card print-sheet">
              <div className="row between mb">
                <div><h2>{s.pgName}</h2><p className="small muted">{s.propertyAddress}</p><p className="small muted">{s.propertyPhone}{s.propertyEmail ? ` · ${s.propertyEmail}` : ''}</p></div>
                <div className="right"><strong>{r.number}</strong><p className="small muted">{formatDate(s.paymentDate)}</p></div>
              </div>
              <KV items={[
                ['Student', s.studentName],
                ['Room', `${s.roomNumber} (bed ${s.bedNumber})`],
                ['Towards', s.invoicePeriod ? `${PAYMENT_KIND_LABELS[s.kind as PaymentKind]} for ${formatPeriod(s.invoicePeriod)}` : PAYMENT_KIND_LABELS[s.kind as PaymentKind]],
                ['Invoice', s.invoiceNumber],
                ['Payment method', PAYMENT_METHOD_LABELS[s.method]],
                ['UTR / reference', s.utr],
                ['Outstanding balance', inr(s.outstandingBalance)],
                ['Issued by', `${s.ownerName}, ${s.pgName}`],
              ]} />
              <div className="notice good row between" style={{ marginTop: 14 }}><span>Amount received</span><strong style={{ fontSize: '1.15rem' }}>{inr(s.amount)}</strong></div>
            </div>
          </>
        );
      }}
    </Load>
  );
}

// --- Deposits -------------------------------------------------------------------------------------

export function DepositsPage() {
  const { propertyId } = useAuth();
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ['deposits', propertyId], queryFn: () => api.get('/deposits', { propertyId }) });
  return (
    <>
      <PageHead title="Security deposits" sub="Open a student to record a payment, deduction or refund" />
      <Load query={query}>
        {(d: any) => (
          <>
            <div className="tiles mb">
              <Tile label="Deposit balance held" value={inr(d.totals.held)} tone="good" />
              <Tile label="Agreed, current students" value={inr(d.totals.agreed)} />
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Student</th><th>Room</th><th className="right">Agreed</th><th className="right">Received</th><th className="right">Deductions & refunds</th><th className="right">Held</th><th>Status</th></tr></thead>
                <tbody>
                  {d.deposits.map((row: any) => (
                    <tr key={row.id} className="clickable" onClick={() => navigate(`/students/${row.id}`)}>
                      <td><strong>{row.name}</strong><div className="small muted">{row.propertyName}</div></td><td>{row.roomNumber ?? '—'}</td>
                      <td className="right num">{inr(row.depositAmount)}</td><td className="right num">{inr(row.received)}</td><td className="right num">{inr(row.used)}</td><td className="right num">{inr(Math.max(0, row.held))}</td>
                      <td><Status value={row.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {d.deposits.length === 0 && <Empty title="No deposits recorded yet" />}
            </div>
          </>
        )}
      </Load>
    </>
  );
}
