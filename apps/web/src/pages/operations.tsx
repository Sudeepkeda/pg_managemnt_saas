import {
  COMPLAINT_STATUS_LABELS,
  COMPLAINT_STATUSES,
  EXPENSE_APPROVAL_LABELS,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  formatDate,
  monthEnd,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  periodOf,
  todayIST,
  type ExpenseCategory,
} from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Empty, FilePick, FormDialog, inr, KV, Load, PageHead, SecureImage, Status, Tile, useAction } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function ExpensesPage() {
  const { propertyId, me } = useAuth();
  const [params, setParams] = useSearchParams();
  const period = periodOf(todayIST());
  const [from, setFrom] = useState(`${period}-01`);
  const [to, setTo] = useState(monthEnd(period));
  const [category, setCategory] = useState('');
  const [editing, setEditing] = useState<any>(null);
  const [attachment, setAttachment] = useState<string | null | undefined>(undefined);
  const query = useQuery({ queryKey: ['expenses', propertyId, from, to, category], queryFn: () => api.get('/expenses', { propertyId, from, to, category }) });
  const adding = params.get('new') === '1';
  const close = () => { setParams({}, { replace: true }); setEditing(null); setAttachment(undefined); };
  const remove = useAction((id: string) => api.delete(`/expenses/${id}`), { success: 'Expense deleted' });
  const review = useAction(({ id, status }: { id: string; status: string }) => api.post(`/expenses/${id}/review`, { status }), { success: 'Expense reviewed' });
  const isOwner = me?.user.role === 'owner';

  return (
    <>
      <PageHead title="Expenses" actions={<button className="btn primary" onClick={() => setParams({ new: '1' })}>Add expense</button>} />
      <div className="filters">
        <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
        <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        <select className="input" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
          <option value="">All categories</option>
          {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{EXPENSE_CATEGORY_LABELS[c]}</option>)}
        </select>
      </div>
      <Load query={query}>
        {(d: any) => {
          const counted = d.expenses.filter((e: any) => ['not_required', 'approved'].includes(e.approvalStatus));
          const total = counted.reduce((sum: number, e: any) => sum + e.amount, 0);
          const waiting = d.expenses.filter((e: any) => e.approvalStatus === 'pending').length;
          return (
            <>
              <div className="tiles mb">
                <Tile label="Total for this period" value={inr(total)} note={`${counted.length} expense${counted.length === 1 ? '' : 's'}`} />
                {waiting > 0 && <Tile label="Waiting for approval" value={waiting} tone="warn" />}
              </div>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>PG</th><th>Method</th><th>Added by</th><th className="right">Amount</th><th>Approval</th><th /></tr></thead>
                  <tbody>
                    {d.expenses.map((e: any) => (
                      <tr key={e.id}>
                        <td className="nowrap">{formatDate(e.date)}</td><td>{EXPENSE_CATEGORY_LABELS[e.category as ExpenseCategory]}</td>
                        <td>{e.description}{e.attachmentFileId && <div><SecureImage id={e.attachmentFileId} alt="Bill" className="qr" /></div>}</td>
                        <td className="small muted">{e.propertyName}</td><td>{PAYMENT_METHOD_LABELS[e.method]}</td><td>{e.addedByName}</td>
                        <td className="right num">{inr(e.amount)}</td>
                        <td>{e.approvalStatus !== 'not_required' && <Status value={e.approvalStatus} label={EXPENSE_APPROVAL_LABELS[e.approvalStatus]} />}</td>
                        <td className="nowrap">
                          {isOwner && e.approvalStatus === 'pending' && (
                            <>
                              <button className="btn sm" onClick={() => review.mutate({ id: e.id, status: 'approved' })}>Approve</button>{' '}
                              <button className="btn sm danger" onClick={() => review.mutate({ id: e.id, status: 'rejected' })}>Reject</button>{' '}
                            </>
                          )}
                          <button className="btn sm" onClick={() => setEditing(e)}>Edit</button>{' '}
                          <button className="btn sm danger" onClick={() => { if (window.confirm('Delete this expense?')) remove.mutate(e.id); }}>Delete</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {d.expenses.length === 0 && <Empty title="No expenses in this period" />}
              </div>
            </>
          );
        }}
      </Load>
      {(adding || editing) && (
        <FormDialog
          title={editing ? 'Edit expense' : 'Add expense'}
          onClose={close}
          initial={editing ?? { date: todayIST(), propertyId: propertyId || me?.properties[0]?.id, category: 'electricity', method: 'upi' }}
          fields={[
            ...(me && me.properties.length > 1 ? [{ name: 'propertyId', label: 'PG', type: 'select' as const, required: true, span: true, options: me.properties.map((p) => [p.id, p.name] as [string, string]) }] : []),
            { name: 'category', label: 'Category', type: 'select', required: true, options: EXPENSE_CATEGORIES.map((c) => [c, EXPENSE_CATEGORY_LABELS[c]] as [string, string]) },
            { name: 'amount', label: 'Amount', type: 'money', required: true },
            { name: 'date', label: 'Date', type: 'date', required: true },
            { name: 'method', label: 'Payment method', type: 'select', required: true, options: PAYMENT_METHODS.map((m) => [m, PAYMENT_METHOD_LABELS[m]] as [string, string]) },
            { name: 'description', label: 'Description', span: true },
          ]}
          submit={(v) => {
            const body = { ...v, propertyId: v.propertyId ?? me!.properties[0].id, attachmentFileId: attachment === undefined ? editing?.attachmentFileId ?? null : attachment };
            return editing ? api.patch(`/expenses/${editing.id}`, body) : api.post('/expenses', body);
          }}
          success="Expense saved"
        >
          <div style={{ marginTop: 12 }}><FilePick label="Receipt or bill" fileId={editing?.attachmentFileId} onUploaded={setAttachment} /></div>
        </FormDialog>
      )}
    </>
  );
}

export function ComplaintsPage() {
  const { propertyId } = useAuth();
  const [status, setStatus] = useState('');
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ['complaints', propertyId, status], queryFn: () => api.get('/complaints', { propertyId, status }) });
  return (
    <>
      <PageHead title="Complaints" sub="Everything raised by students" />
      <div className="filters">
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          {COMPLAINT_STATUSES.map((s) => <option key={s} value={s}>{COMPLAINT_STATUS_LABELS[s]}</option>)}
        </select>
      </div>
      <Load query={query}>
        {(d: any) => (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Raised</th><th>Student</th><th>Room</th><th>Category</th><th>Description</th><th>Assigned to</th><th>Status</th></tr></thead>
              <tbody>
                {d.complaints.map((c: any) => (
                  <tr key={c.id} className="clickable" onClick={() => navigate(`/complaints/${c.id}`)}>
                    <td className="nowrap">{formatDate(c.createdAt)}</td><td><strong>{c.studentName}</strong></td><td>{c.roomNumber ?? '—'}</td><td>{c.category}</td>
                    <td style={{ maxWidth: 280 }}>{c.description.length > 80 ? `${c.description.slice(0, 80)}…` : c.description}</td><td>{c.assigneeName ?? '—'}</td><td><Status value={c.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.complaints.length === 0 && <Empty title="No complaints in this view" />}
          </div>
        )}
      </Load>
    </>
  );
}

export function ComplaintDetail() {
  const { id } = useParams();
  const [resolving, setResolving] = useState(false);
  const [comment, setComment] = useState('');
  const query = useQuery({ queryKey: ['complaint', id], queryFn: () => api.get(`/complaints/${id}`) });
  const staff = useQuery({ queryKey: ['staff'], queryFn: () => api.get('/staff') });
  const update = useAction((body: any) => api.patch(`/complaints/${id}`, body), { success: 'Complaint updated' });
  const send = useAction(() => api.post(`/complaints/${id}/comments`, { body: comment }), { success: 'Comment added', onDone: () => setComment('') });
  return (
    <Load query={query}>
      {(d: any) => {
        const c = d.complaint;
        return (
          <>
            <PageHead title={<span className="row">{c.category} complaint <Status value={c.status} /></span>} sub={<Link to="/complaints">← Complaints</Link>} />
            <div className="grid-2">
              <div className="stack">
                <div className="card">
                  <p className="pre mb">{c.description}</p>
                  {c.photoFileId && <div className="mb"><SecureImage id={c.photoFileId} className="proof" alt="Complaint" /></div>}
                  <KV items={[['Student', <Link to={`/students/${d.student.id}`}>{d.student.name}</Link>], ['Phone', d.student.phone], ['Raised', formatDate(c.createdAt)], ['Resolution', c.resolution]]} />
                </div>
                <div className="card">
                  <h2 className="mb">Responses</h2>
                  <div className="stack-sm mb">
                    {d.comments.length === 0 && <p className="small muted">No responses yet.</p>}
                    {d.comments.map((m: any) => (
                      <div className="comment" key={m.id}>
                        <div className="small muted">{m.authorName} · {formatDate(m.createdAt)}</div>
                        <div className="pre">{m.body}</div>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={(e) => { e.preventDefault(); if (comment.trim()) send.mutate(undefined); }} className="stack-sm">
                    <textarea className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Write a response. The student can see this." aria-label="Response" />
                    <div><button className="btn primary sm" disabled={send.isPending || !comment.trim()}>Add comment</button></div>
                  </form>
                </div>
              </div>
              <div className="card" style={{ alignSelf: 'start' }}>
                <h2 className="mb">Manage</h2>
                <div className="stack">
                  <label className="field">Assign to
                    <select className="input" value={c.assignedToUserId ?? ''} onChange={(e) => update.mutate({ assignedToUserId: e.target.value || null })}>
                      <option value="">Not assigned</option>
                      {staff.data?.staff.filter((s: any) => s.active).map((s: any) => <option key={s.id} value={s.id}>{s.name} ({s.role === 'owner' ? 'Owner' : s.staffRole})</option>)}
                    </select>
                  </label>
                  <label className="field">Status
                    <select className="input" value={c.status} onChange={(e) => (e.target.value === 'resolved' && !c.resolution ? setResolving(true) : update.mutate({ status: e.target.value }))}>
                      {COMPLAINT_STATUSES.map((s) => <option key={s} value={s}>{COMPLAINT_STATUS_LABELS[s]}</option>)}
                    </select>
                  </label>
                  <button className="btn" onClick={() => setResolving(true)}>Record resolution</button>
                  {c.status !== 'closed' && <button className="btn" onClick={() => update.mutate({ status: 'closed' })}>Close complaint</button>}
                </div>
              </div>
            </div>
            {resolving && (
              <FormDialog
                title="Record resolution"
                onClose={() => setResolving(false)}
                initial={{ resolution: c.resolution }}
                fields={[{ name: 'resolution', label: 'How was this resolved?', type: 'textarea', required: true }]}
                submit={(v) => api.patch(`/complaints/${id}`, { status: 'resolved', resolution: v.resolution })}
                submitLabel="Mark resolved"
                success="Complaint resolved"
              />
            )}
          </>
        );
      }}
    </Load>
  );
}
