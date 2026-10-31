import {
  ANNOUNCEMENT_LABELS,
  COMPLAINT_CATEGORIES,
  formatDate,
  formatPeriod,
  GENDERS,
  ID_TYPES,
  INVOICE_ITEM_LABELS,
  PAYMENT_KIND_LABELS,
  PAYMENT_METHOD_LABELS,
  toPaise,
  todayIST,
  type AnnouncementCategory,
  type InvoiceItemType,
  type PaymentKind,
} from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { DownloadBtn, Empty, Field, FilePick, Form, FormDialog, inr, KV, Load, PageHead, SecureImage, Status, Tile, useAction, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function Dashboard() {
  const query = useQuery({ queryKey: ['portal', 'dashboard'], queryFn: () => api.get('/portal/dashboard') });
  return (
    <Load query={query}>
      {(d: any) => (
        <>
          <PageHead title={`Hello, ${d.student.name.split(' ')[0]}`} sub={d.pgName} actions={<Link className="btn primary" to="/portal/pay">Make payment</Link>} />
          <div className="stack">
            <div className="tiles">
              <Tile label="Outstanding" value={inr(d.outstanding)} tone={d.outstanding ? 'bad' : 'good'} to="/portal/invoices" />
              <Tile label="Monthly rent" value={inr(d.student.monthlyRent)} />
              <Tile label="Room" value={d.room ? d.room.roomNumber : '—'} note={d.room ? `Bed ${d.room.bedNumber}` : undefined} to="/portal/room" />
              <Tile label="Advance balance" value={inr(d.advanceBalance)} />
              <Tile label="Deposit held" value={inr(Math.max(0, d.deposit.held))} />
            </div>
            {d.pendingProofs.length > 0 && <div className="notice">{d.pendingProofs.length} payment{d.pendingProofs.length > 1 ? 's are' : ' is'} waiting for your PG to verify. Your receipt appears once approved.</div>}
            <div className="grid-2">
              <div className="card">
                <h2 className="mb">Rent to pay</h2>
                {d.openInvoices.length === 0 && <Empty title="You're all paid up" />}
                {d.openInvoices.map((i: any) => (
                  <div className="list-row" key={i.id}>
                    <div className="grow"><Link to={`/portal/invoices/${i.id}`}><strong>{formatPeriod(i.period)}</strong></Link><div className="small muted">Due {formatDate(i.dueDate)}</div></div>
                    <span className="num">{inr(i.total - i.paid)}</span>
                    <Status value={i.status} />
                  </div>
                ))}
              </div>
              <div className="card">
                <h2 className="mb">Announcements</h2>
                {d.announcements.length === 0 && <Empty title="Nothing new" />}
                {d.announcements.map((a: any) => (
                  <div className="list-row" key={a.id}>
                    <div><strong>{a.title}</strong><div className="small muted">{a.body}</div></div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </Load>
  );
}

export function Profile() {
  const { refresh } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ['portal', 'profile'], queryFn: () => api.get('/portal/profile') });
  return (
    <>
      <PageHead title="My profile" sub="Your PG can see these details. Identity numbers are stored encrypted." />
      <Load query={query}>
        {(d: any) => (
          <div className="card" style={{ maxWidth: 780 }}>
            <Form
              initial={d.student}
              fields={[
                { name: 'name', label: 'Full name', required: true },
                { name: 'dob', label: 'Date of birth', type: 'date', required: true },
                { name: 'gender', label: 'Gender', type: 'select', required: true, options: GENDERS as unknown as string[] },
                { name: 'email', label: 'Email', type: 'email' },
                { name: 'permanentAddress', label: 'Permanent address', type: 'textarea', required: true },
                { name: 'city', label: 'City', required: true },
                { name: 'state', label: 'State', required: true },
                { name: 'occupation', label: 'Occupation', required: true },
                { name: 'institution', label: 'College / company name', required: true },
                { name: 'guardianName', label: 'Father / guardian name', required: true },
                { name: 'motherName', label: 'Mother name' },
                { name: 'guardianPhone', label: 'Guardian phone number', type: 'tel', required: true },
                { name: 'emergencyContact', label: 'Emergency contact number', type: 'tel', required: true },
                { name: 'emergencyRelation', label: 'Relationship with emergency contact', required: true },
                { name: 'aadhaar', label: 'Aadhaar number', required: d.requireIdProof && !d.student.hasAadhaar && !d.student.hasAltId, hint: d.aadhaarMasked ? `Saved: ${d.aadhaarMasked}. Leave blank to keep it.` : d.requireIdProof ? 'Your PG requires an Aadhaar or another ID.' : undefined },
                { name: 'altIdType', label: 'Alternative ID type', type: 'select', options: ID_TYPES as unknown as string[] },
                { name: 'altIdNumber', label: 'Alternative ID number', hint: d.altIdMasked ? `Saved: ${d.altIdMasked}. Leave blank to keep it.` : undefined },
              ]}
              submit={(v) => api.patch('/portal/profile', Object.fromEntries(Object.entries(v).map(([k, value]) => [k, value ?? undefined])))}
              onDone={async () => {
                await refresh();
                toast('Profile saved');
                navigate('/portal');
              }}
              submitLabel="Save profile"
            />
          </div>
        )}
      </Load>
    </>
  );
}

export function Room() {
  const query = useQuery({ queryKey: ['portal', 'room'], queryFn: () => api.get('/portal/room') });
  return (
    <>
      <PageHead title="My room" />
      <Load query={query}>
        {(d: any) => (
          <div className="grid-2">
            <div className="stack">
              <div className="card">
                <h2 className="mb">Allocation</h2>
                {d.room ? (
                  <KV items={[['Room', d.room.roomNumber], ['Bed', d.room.bedNumber], ['Floor', d.room.floorName], ['Building', d.room.buildingName], ['Room capacity', `${d.room.capacity} beds`], ['Joining date', formatDate(d.joiningDate)], ['Monthly rent', inr(d.monthlyRent)]]} />
                ) : <p className="muted">No bed is allocated yet. Please contact your PG.</p>}
              </div>
              <div className="card">
                <h2 className="mb">Check-in history</h2>
                {d.history.map((a: any) => <div className="list-row" key={a.id}><span>Room {a.roomNumber}, bed {a.bedNumber}</span><span className="small muted">{formatDate(a.fromDate)} → {a.toDate ? formatDate(a.toDate) : 'now'}</span></div>)}
              </div>
            </div>
            <div className="card">
              <h2 className="mb">{d.property.name}</h2>
              <KV items={[['Address', d.property.address], ['Phone', d.property.phone], ['Email', d.property.email], ['Facilities', d.property.facilities.join(', ')], ['Food', d.property.foodAvailable ? d.property.foodDetails || 'Available' : 'Not available'], ['Rules', <span className="pre">{d.property.rules}</span>], ['Check-in policy', d.property.checkinPolicy], ['Checkout policy', d.property.checkoutPolicy]]} />
            </div>
          </div>
        )}
      </Load>
    </>
  );
}

export function Invoices() {
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ['portal', 'invoices'], queryFn: () => api.get('/portal/invoices') });
  return (
    <>
      <PageHead title="Rent & invoices" />
      <Load query={query}>
        {(d: any) => (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Month</th><th>Due</th><th className="right">Total</th><th className="right">Paid</th><th className="right">Balance</th><th>Status</th><th /></tr></thead>
              <tbody>
                {d.invoices.map((i: any) => (
                  <tr key={i.id} className="clickable" onClick={() => navigate(`/portal/invoices/${i.id}`)}>
                    <td><strong>{formatPeriod(i.period)}</strong></td><td className="nowrap">{formatDate(i.dueDate)}</td><td className="right num">{inr(i.total)}</td><td className="right num">{inr(i.paid)}</td>
                    <td className="right num">{i.status === 'cancelled' ? '—' : inr(i.total - i.paid)}</td><td><Status value={i.status} /></td>
                    <td>{['unpaid', 'partial', 'overdue'].includes(i.status) && <Link className="btn sm primary" to={`/portal/pay?invoice=${i.id}`} onClick={(e) => e.stopPropagation()}>Pay</Link>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.invoices.length === 0 && <Empty title="No invoices yet" />}
          </div>
        )}
      </Load>
    </>
  );
}

export function InvoiceView() {
  const { id } = useParams();
  const query = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get(`/invoices/${id}`) });
  return (
    <Load query={query}>
      {(d: any) => {
        const i = d.invoice;
        const balance = i.total - i.paid;
        const open = ['unpaid', 'partial', 'overdue'].includes(i.status);
        return (
          <>
            <PageHead
              title={<span className="row">{formatPeriod(i.period)} <Status value={i.status} /></span>}
              sub={<><Link to="/portal/invoices">← Invoices</Link> · {i.number}</>}
              actions={<><DownloadBtn path={`/invoices/${id}/statement.pdf`} label="Statement PDF" />{open && <Link className="btn primary" to={`/portal/pay?invoice=${id}`}>Pay {inr(balance)}</Link>}</>}
            />
            <div className="grid-2">
              <div className="card">
                <h2 className="mb">Charges</h2>
                {d.items.map((item: any) => <div className="list-row" key={item.id}><div><span>{item.description}</span><div className="small muted">{INVOICE_ITEM_LABELS[item.type as InvoiceItemType]}</div></div><span className="num">{inr(item.amount)}</span></div>)}
                <div className="list-row"><strong>Total</strong><strong className="num">{inr(i.total)}</strong></div>
                <div className="list-row"><span>Paid</span><span className="num">{inr(i.paid)}</span></div>
                <div className="list-row"><strong>Balance</strong><strong className="num">{inr(Math.max(0, balance))}</strong></div>
                {i.broughtForward > 0 && <p className="small muted" style={{ marginTop: 8 }}>You also had {inr(i.broughtForward)} unpaid from earlier invoices when this was issued. Those are shown separately.</p>}
              </div>
              <div className="card">
                <h2 className="mb">Payments</h2>
                {d.payments.length === 0 && <Empty title="No payments yet" />}
                {d.payments.map((p: any) => (
                  <div className="list-row" key={p.id}>
                    <div className="grow"><span>{formatDate(p.paymentDate)}</span><div className="small muted">{PAYMENT_METHOD_LABELS[p.method]}{p.utr ? ` · ${p.utr}` : ''}{p.rejectionReason ? ` · ${p.rejectionReason}` : ''}</div></div>
                    <span className="num">{inr(p.approvedAmount ?? p.amount)}</span>
                    <Status value={p.status} />
                  </div>
                ))}
              </div>
            </div>
          </>
        );
      }}
    </Load>
  );
}

export function Pay() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const info = useQuery({ queryKey: ['portal', 'payment-info'], queryFn: () => api.get('/portal/payment-info') });
  const invoices = useQuery({ queryKey: ['portal', 'invoices'], queryFn: () => api.get('/portal/invoices') });
  const [kind, setKind] = useState('rent');
  const [invoiceId, setInvoiceId] = useState(params.get('invoice') ?? '');
  const [amount, setAmount] = useState('');
  const [utr, setUtr] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayIST());
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const toast = useToast();
  const open = (invoices.data?.invoices ?? []).filter((i: any) => ['unpaid', 'partial', 'overdue'].includes(i.status));
  const selected = open.find((i: any) => i.id === invoiceId) ?? (kind === 'rent' ? open[0] : undefined);
  const activeInvoiceId = kind === 'rent' ? selected?.id ?? '' : null;
  const balance = selected ? selected.total - selected.paid : 0;
  const displayAmount = amount || (kind === 'rent' && balance ? String(balance / 100) : '');

  const submit = useAction(
    () => {
      setErrors({});
      setError('');
      return api.post('/portal/payments', { kind, invoiceId: activeInvoiceId, amount: toPaise(displayAmount), utr, paymentDate, screenshotFileId: screenshot });
    },
    { onDone: () => { toast('Submitted. Your PG will verify it against their bank statement.'); navigate('/portal/payments'); } },
  );
  const failure: any = submit.error;

  return (
    <Load query={info}>
      {(p: any) => (
        <>
          <PageHead title="Make payment" sub="Pay your PG directly by UPI, then submit the details here" />
          {!p.paymentSubmissionsEnabled && <div className="notice warn mb">Your PG isn't accepting payment submissions here right now. Please talk to the manager.</div>}
          <div className="grid-2">
            <div className="card">
              <h2 className="mb">Step 1: Pay by UPI</h2>
              <p className="small muted mb">Open PhonePe, Google Pay, Paytm or any UPI app and pay {p.upiAccountHolder ?? p.pgName}.</p>
              {p.upiQrFileId && <div className="mb"><SecureImage id={p.upiQrFileId} className="qr" alt="UPI QR code" /></div>}
              {p.upiId ? (
                <div className="row mb">
                  <div><div className="small muted">UPI ID</div><strong style={{ overflowWrap: 'anywhere' }}>{p.upiId}</strong></div>
                  <button className="btn sm" onClick={async () => { await navigator.clipboard.writeText(p.upiId); toast('UPI ID copied'); }}>Copy</button>
                  {displayAmount && <a className="btn sm primary" href={`upi://pay?pa=${encodeURIComponent(p.upiId)}&pn=${encodeURIComponent(p.upiAccountHolder ?? p.pgName)}&am=${encodeURIComponent(displayAmount)}&cu=INR`}>Open UPI app</a>}
                </div>
              ) : !p.upiQrFileId && <div className="notice warn mb">Your PG hasn't added its UPI details yet. Please ask the manager how to pay.</div>}
              {p.paymentInstructions && <p className="pre small">{p.paymentInstructions}</p>}
            </div>
            <form className="card" onSubmit={(e) => {
              e.preventDefault();
              const missing: Record<string, string> = {};
              if (!screenshot) missing.screenshotFileId = 'Upload the payment screenshot';
              if (!displayAmount) missing.amount = 'Enter the amount paid';
              if (!utr.trim()) missing.utr = 'Enter the UTR/reference number';
              if (kind === 'rent' && !activeInvoiceId) missing.invoiceId = 'You have no unpaid invoice. Choose advance instead.';
              setErrors(missing);
              if (!Object.keys(missing).length) submit.mutate(undefined);
            }}>
              <h2 className="mb">Step 2: Submit for verification</h2>
              <div className="stack">
                <Field label="This payment is for">
                  <select className="input" value={kind} onChange={(e) => { setKind(e.target.value); setAmount(''); }}>
                    <option value="rent">{PAYMENT_KIND_LABELS.rent}</option>
                    <option value="advance">{PAYMENT_KIND_LABELS.advance}</option>
                    <option value="deposit">{PAYMENT_KIND_LABELS.deposit}</option>
                  </select>
                </Field>
                {kind === 'rent' && (
                  <Field label="Invoice" error={errors.invoiceId}>
                    <select className="input" value={activeInvoiceId ?? ''} onChange={(e) => { setInvoiceId(e.target.value); setAmount(''); }}>
                      {open.length === 0 && <option value="">No unpaid invoices</option>}
                      {open.map((i: any) => <option key={i.id} value={i.id}>{formatPeriod(i.period)}, balance {inr(i.total - i.paid)}</option>)}
                    </select>
                  </Field>
                )}
                <Field label="Amount paid" error={errors.amount ?? failure?.fields?.amount}><input className="input" inputMode="decimal" placeholder="₹" value={displayAmount} onChange={(e) => setAmount(e.target.value)} /></Field>
                <Field label="UTR / reference number" error={errors.utr ?? failure?.fields?.utr} hint="The 12-digit number in your UPI app's payment details"><input className="input" value={utr} onChange={(e) => setUtr(e.target.value)} /></Field>
                <Field label="Payment date" error={failure?.fields?.paymentDate}><input className="input" type="date" max={todayIST()} value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} /></Field>
                <div>
                  <FilePick label="Payment screenshot" accept="image/*" required onUploaded={setScreenshot} />
                  {errors.screenshotFileId && <span className="field-error">{errors.screenshotFileId}</span>}
                </div>
                {error && <div className="notice bad">{error}</div>}
                <button className="btn primary" disabled={submit.isPending || !p.paymentSubmissionsEnabled}>{submit.isPending ? 'Submitting…' : 'Submit for verification'}</button>
                <p className="small muted">Your PG checks this against their bank statement. A receipt is generated after they approve it.</p>
              </div>
            </form>
          </div>
        </>
      )}
    </Load>
  );
}

export function Payments() {
  const query = useQuery({ queryKey: ['portal', 'payments'], queryFn: () => api.get('/portal/payments') });
  return (
    <>
      <PageHead title="Payment history" sub="Includes the proofs you've submitted" actions={<Link className="btn primary" to="/portal/pay">Make payment</Link>} />
      <Load query={query}>
        {(d: any) => (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>For</th><th>Method</th><th>UTR</th><th className="right">Amount</th><th>Status</th><th>Receipt</th></tr></thead>
              <tbody>
                {d.payments.map((p: any) => (
                  <tr key={p.id}>
                    <td className="nowrap">{formatDate(p.paymentDate)}</td>
                    <td>{p.kind === 'rent' ? formatPeriod(p.invoicePeriod) : PAYMENT_KIND_LABELS[p.kind as PaymentKind]}</td>
                    <td>{PAYMENT_METHOD_LABELS[p.method]}</td><td className="small">{p.utr ?? '—'}</td>
                    <td className="right num">{inr(p.approvedAmount ?? p.amount)}</td>
                    <td><Status value={p.status} />{p.rejectionReason && <div className="small muted">{p.rejectionReason}</div>}</td>
                    <td>{p.receiptId ? <Link to={`/portal/receipts/${p.receiptId}`}>{p.receiptNumber}</Link> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.payments.length === 0 && <Empty title="No payments yet" />}
          </div>
        )}
      </Load>
    </>
  );
}

export function Receipts() {
  const [q, setQ] = useState('');
  const query = useQuery({ queryKey: ['portal', 'receipts', q], queryFn: () => api.get('/receipts', { q }) });
  return (
    <>
      <PageHead title="Receipts" />
      <div className="filters"><input className="input search" placeholder="Search by receipt number" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <Load query={query}>
        {(d: any) => (
          <div className="card">
            {d.receipts.length === 0 && <Empty title="No receipts yet"><p>A receipt appears when your PG approves a payment.</p></Empty>}
            {d.receipts.map((r: any) => (
              <div className="list-row" key={r.id}>
                <div className="grow">
                  <Link to={`/portal/receipts/${r.id}`}><strong>{r.number}</strong></Link>{r.voidedAt && <> <span className="badge red">Void</span></>}
                  <div className="small muted">{formatDate(r.snapshot.paymentDate)} · {r.snapshot.invoicePeriod ? formatPeriod(r.snapshot.invoicePeriod) : PAYMENT_KIND_LABELS[r.snapshot.kind as PaymentKind]}</div>
                </div>
                <span className="num">{inr(r.snapshot.amount)}</span>
                <DownloadBtn path={`/receipts/${r.id}/pdf`} label="PDF" className="btn sm" />
              </div>
            ))}
          </div>
        )}
      </Load>
    </>
  );
}

export function Complaints() {
  const [adding, setAdding] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['portal', 'complaints'], queryFn: () => api.get('/portal/complaints') });
  return (
    <>
      <PageHead title="Complaints" actions={<button className="btn primary" onClick={() => { setPhoto(null); setAdding(true); }}>New complaint</button>} />
      <Load query={query}>
        {(d: any) => (
          <div className="card">
            {d.complaints.length === 0 && <Empty title="No complaints" />}
            {d.complaints.map((c: any) => (
              <div className="list-row" key={c.id}>
                <div className="grow"><Link to={`/portal/complaints/${c.id}`}><strong>{c.category}</strong></Link><div className="small muted">{c.description.slice(0, 110)} · {formatDate(c.createdAt)}</div></div>
                <Status value={c.status} />
              </div>
            ))}
          </div>
        )}
      </Load>
      {adding && (
        <FormDialog
          title="New complaint"
          onClose={() => setAdding(false)}
          fields={[
            { name: 'category', label: 'Category', type: 'select', required: true, span: true, options: COMPLAINT_CATEGORIES as unknown as string[] },
            { name: 'description', label: 'What is the problem?', type: 'textarea', required: true },
          ]}
          submit={(v) => api.post('/portal/complaints', { ...v, photoFileId: photo })}
          success="Complaint submitted"
          submitLabel="Submit"
        >
          <div style={{ marginTop: 12 }}><FilePick label="Photo" accept="image/*" onUploaded={setPhoto} /></div>
        </FormDialog>
      )}
    </>
  );
}

export function ComplaintView() {
  const { id } = useParams();
  const [comment, setComment] = useState('');
  const query = useQuery({ queryKey: ['portal', 'complaint', id], queryFn: () => api.get(`/portal/complaints/${id}`) });
  const send = useAction(() => api.post(`/portal/complaints/${id}/comments`, { body: comment }), { onDone: () => setComment('') });
  return (
    <Load query={query}>
      {(d: any) => (
        <>
          <PageHead title={<span className="row">{d.complaint.category} <Status value={d.complaint.status} /></span>} sub={<Link to="/portal/complaints">← Complaints</Link>} />
          <div className="stack" style={{ maxWidth: 680 }}>
            <div className="card">
              <p className="pre mb">{d.complaint.description}</p>
              {d.complaint.photoFileId && <div className="mb"><SecureImage id={d.complaint.photoFileId} className="proof" alt="Complaint" /></div>}
              {d.complaint.resolution && <div className="notice good">Resolution: {d.complaint.resolution}</div>}
            </div>
            <div className="card">
              <h2 className="mb">Responses</h2>
              <div className="stack-sm mb">
                {d.comments.length === 0 && <p className="small muted">No responses yet.</p>}
                {d.comments.map((m: any) => <div className="comment" key={m.id}><div className="small muted">{m.authorName} · {formatDate(m.createdAt)}</div><div className="pre">{m.body}</div></div>)}
              </div>
              <form className="stack-sm" onSubmit={(e) => { e.preventDefault(); if (comment.trim()) send.mutate(undefined); }}>
                <textarea className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a reply" aria-label="Reply" />
                <div><button className="btn primary sm" disabled={!comment.trim() || send.isPending}>Send</button></div>
              </form>
            </div>
          </div>
        </>
      )}
    </Load>
  );
}

export function Announcements() {
  const query = useQuery({ queryKey: ['portal', 'announcements'], queryFn: () => api.get('/portal/announcements') });
  return (
    <>
      <PageHead title="Announcements" />
      <Load query={query}>
        {(d: any) => (
          <div className="stack" style={{ maxWidth: 680 }}>
            {d.announcements.length === 0 && <div className="card"><Empty title="No announcements yet" /></div>}
            {d.announcements.map((a: any) => (
              <div className="card" key={a.id}>
                <div className="card-head"><div><span className="badge blue">{ANNOUNCEMENT_LABELS[a.category as AnnouncementCategory]}</span> <strong>{a.title}</strong></div><span className="small muted">{formatDate(a.createdAt)}</span></div>
                <p className="pre">{a.body}</p>
              </div>
            ))}
          </div>
        )}
      </Load>
    </>
  );
}
