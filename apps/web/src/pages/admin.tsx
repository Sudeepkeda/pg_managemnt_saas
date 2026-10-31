import { addMonths, formatDate, formatPeriod, PLAN_LABELS, PLAN_MONTHS, PLANS, PROPERTY_TYPE_LABELS, todayIST, type Plan } from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Empty, FormDialog, inr, KV, Load, PageHead, Status, Tile, useAction } from '../components/ui';
import { api } from '../lib/api';

const planOptions = PLANS.map((p) => [p, PLAN_LABELS[p]] as [string, string]);

export function AdminDashboard() {
  const query = useQuery({ queryKey: ['admin', 'dashboard'], queryFn: () => api.get('/admin/dashboard') });
  return (
    <>
      <PageHead title="Platform dashboard" sub="Your SaaS business at a glance" />
      <Load query={query}>
        {(d: any) => {
          const max = Math.max(1, ...d.registrations.map((r: any) => r.count));
          return (
            <div className="stack">
              <div className="tiles">
                <Tile label="Monthly recurring revenue" value={inr(d.mrr)} tone="good" />
                <Tile label="Annual recurring revenue" value={inr(d.arr)} />
                <Tile label="Registered PG owners" value={d.totalOwners} to="/admin/customers" />
                <Tile label="Active students" value={d.activeStudents} note={`${d.totalStudents} including pending`} />
                <Tile label="Active subscriptions" value={d.activeSubscriptions} to="/admin/customers?state=active" />
                <Tile label="Free trial accounts" value={d.trialAccounts} to="/admin/customers?state=trial" />
                <Tile label="Expired subscriptions" value={d.expiredSubscriptions} tone={d.expiredSubscriptions ? 'bad' : undefined} to="/admin/customers?state=expired" />
                <Tile label="New registrations" value={d.newRegistrations} note="This month" />
              </div>
              <div className="grid-2">
                <div className="card">
                  <div className="card-head"><h2>Subscription renewals</h2><span className="small muted">{d.renewals.expiringIn7} in 7 days · {d.renewals.expiringIn30} in 30 days</span></div>
                  {d.renewals.list.length === 0 && <Empty title="Nothing due in the next 30 days" />}
                  {d.renewals.list.map((t: any) => (
                    <div className="list-row" key={t.id}>
                      <div className="grow">
                        <Link to={`/admin/customers/${t.id}`}><strong>{t.businessName}</strong></Link>
                        <div className="small muted">{t.ownerName} · {t.ownerPhone} · {t.students} students</div>
                      </div>
                      <div className="right">
                        <Status value={t.state} />
                        <div className="small muted">{t.daysLeft < 0 ? `Expired ${-t.daysLeft}d ago` : `${t.daysLeft}d left`}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="card">
                  <div className="card-head"><h2>New registrations</h2><span className="small muted">Last 6 months</span></div>
                  <div className="stack-sm">
                    {d.registrations.map((r: any) => (
                      <div className="row" key={r.period}>
                        <span className="small muted" style={{ width: 66 }}>{formatPeriod(r.period)}</span>
                        <div className="bar grow"><i style={{ width: `${(r.count / max) * 100}%` }} /></div>
                        <span className="small num" style={{ width: 22, textAlign: 'right' }}>{r.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          );
        }}
      </Load>
    </>
  );
}

export function AdminTenants() {
  const initialState = new URLSearchParams(window.location.search).get('state') ?? '';
  const [q, setQ] = useState('');
  const [state, setState] = useState(initialState);
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ['admin', 'tenants', q, state], queryFn: () => api.get('/admin/tenants', { q, state }) });
  return (
    <>
      <PageHead title="PG customers" sub="Everyone registered on the platform" actions={<button className="btn primary" onClick={() => setAdding(true)}>Add customer</button>} />
      <div className="filters">
        <input className="input search" placeholder="Search by name, phone or email" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" value={state} onChange={(e) => setState(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="trial">Free trial</option>
          <option value="expired">Expired</option>
          <option value="inactive">Deactivated</option>
        </select>
      </div>
      <Load query={query}>
        {(d: any) => (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Customer</th><th>Owner</th><th className="right">PGs</th><th className="right">Students</th><th>Plan</th><th>Expires</th><th>Status</th><th>Registered</th></tr></thead>
              <tbody>
                {d.tenants.map((t: any) => (
                  <tr key={t.id} className="clickable" onClick={() => navigate(`/admin/customers/${t.id}`)}>
                    <td><strong>{t.businessName}</strong></td>
                    <td>{t.ownerName}<div className="small muted">{t.ownerPhone}</div></td>
                    <td className="right num">{t.propertyCount}</td>
                    <td className="right num">{t.studentCount}</td>
                    <td>{PLAN_LABELS[t.plan as Plan]}<div className="small muted">{t.planPrice ? inr(t.planPrice) : ''}</div></td>
                    <td className="nowrap">{formatDate(t.expiresAt)}</td>
                    <td><Status value={t.state} /></td>
                    <td className="nowrap">{formatDate(t.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.tenants.length === 0 && <Empty title="No customers match" />}
          </div>
        )}
      </Load>
      {adding && (
        <FormDialog
          title="Add PG customer"
          onClose={() => setAdding(false)}
          fields={[
            { name: 'businessName', label: 'Business name', required: true, span: true },
            { name: 'ownerName', label: 'Owner name', required: true },
            { name: 'phone', label: 'Owner mobile', type: 'tel', required: true },
            { name: 'email', label: 'Owner email', type: 'email', required: true },
            { name: 'password', label: 'Temporary password', type: 'password', required: true, hint: 'At least 8 characters. Share it with the owner.' },
            { name: 'plan', label: 'Plan', type: 'select', options: planOptions, required: true },
            { name: 'planPrice', label: 'Price for the plan', type: 'money' },
            { name: 'expiresAt', label: 'Subscription expiry date', type: 'date', required: true, span: true },
          ]}
          submit={(v) => api.post('/admin/tenants', { ...v, planPrice: v.planPrice ?? 0 })}
          success="Customer added"
          submitLabel="Add customer"
        />
      )}
    </>
  );
}

export function AdminTenantDetail() {
  const { id } = useParams();
  const [dialog, setDialog] = useState<'renew' | 'deactivate' | 'remind' | null>(null);
  const [propertyId, setPropertyId] = useState('');
  const query = useQuery({ queryKey: ['admin', 'tenant', id], queryFn: () => api.get(`/admin/tenants/${id}`) });
  const students = useQuery({ queryKey: ['admin', 'tenant', id, 'students', propertyId], queryFn: () => api.get(`/admin/tenants/${id}/students`, { propertyId }) });
  const activate = useAction(() => api.post(`/admin/tenants/${id}/activate`), { success: 'Account activated' });
  return (
    <Load query={query}>
      {(d: any) => {
        const t = d.tenant;
        const baseDate = t.expiresAt > todayIST() ? t.expiresAt : todayIST();
        const defaultMonths = PLAN_MONTHS[t.plan as Plan] || 1;
        return (
          <>
            <PageHead
              title={t.businessName}
              sub={<Link to="/admin/customers">← All customers</Link>}
              actions={
                <>
                  <button className="btn" onClick={() => setDialog('remind')}>Send reminder</button>
                  {t.state === 'inactive'
                    ? <button className="btn primary" onClick={() => activate.mutate(undefined)}>Activate account</button>
                    : <button className="btn danger" onClick={() => setDialog('deactivate')}>Deactivate</button>}
                  <button className="btn primary" onClick={() => setDialog('renew')}>Renew / change plan</button>
                </>
              }
            />
            {t.state === 'expired' && <div className="notice bad mb">This subscription expired on {formatDate(t.expiresAt)}. The owner, staff and students cannot log in until you renew it.</div>}
            {t.state === 'inactive' && <div className="notice bad mb">This account is deactivated. The owner, staff and students cannot log in.</div>}
            <div className="grid-2 mb">
              <div className="card">
                <h2 className="mb">Owner</h2>
                <KV items={[['Name', t.ownerName], ['Phone', t.ownerPhone], ['Email', t.ownerEmail], ['Registered', formatDate(t.createdAt)]]} />
              </div>
              <div className="card">
                <h2 className="mb">Subscription</h2>
                <KV items={[['Status', <Status value={t.state} />], ['Plan', PLAN_LABELS[t.plan as Plan]], ['Price', t.planPrice ? inr(t.planPrice) : '—'], ['Expires', `${formatDate(t.expiresAt)} (${t.daysLeft < 0 ? `${-t.daysLeft} days ago` : `${t.daysLeft} days left`})`]]} />
              </div>
            </div>
            <h2 className="mb">Properties ({d.properties.length})</h2>
            <div className="grid-2 mb">
              {d.properties.map((p: any) => (
                <div className="card" key={p.id}>
                  <div className="card-head"><strong>{p.name}</strong><span className="badge">{PROPERTY_TYPE_LABELS[p.type]}</span></div>
                  <p className="small muted mb">{p.address}</p>
                  <KV items={[['Active students', p.activeStudents], ['Beds', `${p.occupiedBeds} occupied of ${p.totalBeds}`], ['Phone', p.phone], ['Food', p.foodAvailable ? 'Available' : 'Not available'], ['Facilities', p.facilities.join(', ')]]} />
                </div>
              ))}
              {d.properties.length === 0 && <div className="card"><Empty title="No properties added yet" /></div>}
            </div>
            <div className="card-head">
              <h2>Students</h2>
              {d.properties.length > 1 && (
                <select className="input" style={{ width: 'auto' }} value={propertyId} onChange={(e) => setPropertyId(e.target.value)} aria-label="Choose PG">
                  <option value="">All PGs</option>
                  {d.properties.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              )}
            </div>
            <Load query={students}>
              {(s: any) => (
                <div className="table-wrap mb">
                  <table>
                    <thead><tr><th>Name</th><th>Phone</th><th>PG</th><th>Room</th><th>Joined</th><th>Status</th></tr></thead>
                    <tbody>
                      {s.students.map((row: any) => (
                        <tr key={row.id}><td>{row.name}</td><td>{row.phone}</td><td>{row.propertyName}</td><td>{row.roomNumber ? `${row.roomNumber} / ${row.bedNumber}` : '—'}</td><td className="nowrap">{formatDate(row.joiningDate)}</td><td><Status value={row.status} /></td></tr>
                      ))}
                    </tbody>
                  </table>
                  {s.students.length === 0 && <Empty title="No students here yet" />}
                </div>
              )}
            </Load>
            <h2 className="mb">Subscription history</h2>
            <div className="card">
              {d.history.map((e: any) => (
                <div className="list-row" key={e.id}>
                  <div>
                    <strong style={{ textTransform: 'capitalize' }}>{e.action.replace('_', ' ')}</strong>
                    {e.plan && <span className="muted"> · {PLAN_LABELS[e.plan as Plan]} {e.planPrice ? inr(e.planPrice) : ''}</span>}
                    {e.expiresAt && <span className="muted"> · until {formatDate(e.expiresAt)}</span>}
                    {e.note && <div className="small muted">{e.note}</div>}
                  </div>
                  <span className="small muted nowrap">{formatDate(e.createdAt)}</span>
                </div>
              ))}
            </div>
            {dialog === 'renew' && (
              <FormDialog
                title="Renew subscription"
                onClose={() => setDialog(null)}
                initial={{ plan: t.plan === 'trial' ? 'monthly' : t.plan, planPrice: t.planPrice, expiresAt: addMonths(baseDate, defaultMonths) }}
                fields={[
                  { name: 'plan', label: 'Plan', type: 'select', options: planOptions, required: true },
                  { name: 'planPrice', label: 'Price for the plan', type: 'money', required: true },
                  { name: 'expiresAt', label: 'New expiry date', type: 'date', required: true, span: true },
                  { name: 'note', label: 'Note', hint: 'For example, how the customer paid', span: true },
                ]}
                submit={(v) => api.patch(`/admin/tenants/${id}/subscription`, v)}
                success="Subscription updated"
              />
            )}
            {dialog === 'deactivate' && (
              <FormDialog
                title={`Deactivate ${t.businessName}?`}
                onClose={() => setDialog(null)}
                fields={[{ name: 'reason', label: 'Reason', required: true, span: true }]}
                submit={(v) => api.post(`/admin/tenants/${id}/deactivate`, v)}
                submitLabel="Deactivate account"
                success="Account deactivated"
              >
                <p className="small muted" style={{ marginTop: 10 }}>Everyone on this account is logged out straight away. No data is deleted.</p>
              </FormDialog>
            )}
            {dialog === 'remind' && (
              <FormDialog
                title="Send expiry reminder"
                onClose={() => setDialog(null)}
                initial={{ message: `Your PG Manager subscription expires on ${formatDate(t.expiresAt)}. Please renew to keep your access.` }}
                fields={[{ name: 'message', label: 'Message', type: 'textarea', required: true }]}
                submit={(v) => api.post(`/admin/tenants/${id}/remind`, v)}
                submitLabel="Send to owner"
                success="Reminder sent"
              />
            )}
          </>
        );
      }}
    </Load>
  );
}
