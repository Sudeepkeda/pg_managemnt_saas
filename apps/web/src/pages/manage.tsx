import {
  ANNOUNCEMENT_CATEGORIES,
  ANNOUNCEMENT_LABELS,
  formatDate,
  formatPeriod,
  monthEnd,
  periodOf,
  PERMISSION_LABELS,
  PERMISSIONS,
  PLAN_LABELS,
  STAFF_ROLE_PRESETS,
  todayIST,
  type AnnouncementCategory,
  type Permission,
  type Plan,
} from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Dialog, Empty, ExportMenu, Field, Form, FormDialog, inr, KV, Load, PageHead, Status, Tile, useAction } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function AnnouncementsPage() {
  const { propertyId, me, can } = useAuth();
  const [adding, setAdding] = useState(false);
  const query = useQuery({ queryKey: ['announcements', propertyId], queryFn: () => api.get('/announcements', { propertyId }) });
  const remove = useAction((id: string) => api.delete(`/announcements/${id}`), { success: 'Announcement removed' });
  return (
    <>
      <PageHead title="Announcements" sub="Students of the selected PG see these and get a notification" actions={can('announcements') && <button className="btn primary" onClick={() => setAdding(true)}>New announcement</button>} />
      <Load query={query}>
        {(d: any) => (
          <div className="stack">
            {d.announcements.length === 0 && <div className="card"><Empty title="No announcements yet" /></div>}
            {d.announcements.map((a: any) => (
              <div className="card" key={a.id}>
                <div className="card-head">
                  <div><span className="badge blue">{ANNOUNCEMENT_LABELS[a.category as AnnouncementCategory]}</span> <strong>{a.title}</strong></div>
                  <div className="row">
                    <span className="small muted">{a.propertyName} · {formatDate(a.createdAt)}</span>
                    {can('announcements') && <button className="btn sm danger" onClick={() => { if (window.confirm('Remove this announcement?')) remove.mutate(a.id); }}>Remove</button>}
                  </div>
                </div>
                <p className="pre">{a.body}</p>
              </div>
            ))}
          </div>
        )}
      </Load>
      {adding && (
        <FormDialog
          title="New announcement"
          onClose={() => setAdding(false)}
          initial={{ propertyId: propertyId || me?.properties[0]?.id, category: 'general' }}
          fields={[
            ...(me && me.properties.length > 1 ? [{ name: 'propertyId', label: 'PG', type: 'select' as const, required: true, span: true, options: me.properties.map((p) => [p.id, p.name] as [string, string]) }] : []),
            { name: 'category', label: 'Category', type: 'select', required: true, span: true, options: ANNOUNCEMENT_CATEGORIES.map((c) => [c, ANNOUNCEMENT_LABELS[c]] as [string, string]) },
            { name: 'title', label: 'Title', required: true, span: true },
            { name: 'body', label: 'Message', type: 'textarea', required: true },
          ]}
          submit={(v) => api.post('/announcements', { ...v, propertyId: v.propertyId ?? me!.properties[0].id })}
          submitLabel="Publish"
          success="Announcement published"
        />
      )}
    </>
  );
}

export function NotificationsPage() {
  const query = useQuery({ queryKey: ['notifications'], queryFn: () => api.get('/notifications') });
  const navigate = useNavigate();
  const readAll = useAction(() => api.post('/notifications/read-all'));
  const open = async (n: any) => {
    if (!n.readAt) await api.post(`/notifications/${n.id}/read`);
    void query.refetch();
    if (n.link) navigate(n.link);
  };
  return (
    <>
      <PageHead title="Notifications" actions={query.data?.unread > 0 && <button className="btn" onClick={() => readAll.mutate(undefined)}>Mark all as read</button>} />
      <Load query={query}>
        {(d: any) => (
          <div className="card">
            {d.notifications.length === 0 && <Empty title="You're all caught up" />}
            {d.notifications.map((n: any) => (
              <div className="list-row" key={n.id} style={{ cursor: 'pointer' }} onClick={() => void open(n)}>
                <div className="grow">
                  <span style={{ fontWeight: n.readAt ? 500 : 700 }}>{n.title}</span>
                  {n.body && <div className="small muted">{n.body}</div>}
                </div>
                <div className="right nowrap">
                  {!n.readAt && <span className="badge blue">New</span>}
                  <div className="small muted">{formatDate(n.createdAt)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Load>
    </>
  );
}

export function ReportsPage() {
  const { propertyId } = useAuth();
  const period = periodOf(todayIST());
  const [from, setFrom] = useState(`${period}-01`);
  const [to, setTo] = useState(monthEnd(period));
  const range = { propertyId, from, to };
  const finance = useQuery({ queryKey: ['reports', 'financial', range], queryFn: () => api.get('/reports/financial', range) });
  const people = useQuery({ queryKey: ['reports', 'students', range], queryFn: () => api.get('/reports/students', range) });
  return (
    <>
      <PageHead title="Reports" sub="Choose a period, then export or print" actions={<button className="btn" onClick={() => window.print()}>Print</button>} />
      <div className="filters no-print">
        <label className="row small">From <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="row small">To <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <div className="stack">
        <Load query={people}>
          {(s: any) => (
            <div>
              <div className="card-head"><h2>Students</h2><div className="no-print"><ExportMenu path="/students/export" query={{ propertyId }} /></div></div>
              <div className="tiles">
                <Tile label="Total students" value={s.totalStudents} />
                <Tile label="Active students" value={s.activeStudents} />
                <Tile label="Checked out" value={s.checkedOutStudents} />
                <Tile label="New admissions" value={s.newAdmissions} note="In this period" />
                <Tile label="Incomplete profiles" value={s.incompleteProfiles} tone={s.incompleteProfiles ? 'warn' : undefined} />
                <Tile label="Occupancy rate" value={`${s.occupancyRate}%`} note={`${s.occupiedBeds} of ${s.totalBeds} beds`} />
                <Tile label="Available beds" value={s.availableBeds} tone="good" />
              </div>
            </div>
          )}
        </Load>
        <Load query={finance}>
          {(f: any) => (
            <>
              <div>
                <div className="card-head"><h2>Rent and collections</h2><div className="no-print"><ExportMenu path="/reports/invoices" query={range} /></div></div>
                <div className="tiles">
                  <Tile label="Rent generated" value={inr(f.rentGenerated)} />
                  <Tile label="Rent collected" value={inr(f.rentCollected)} tone="good" />
                  <Tile label="Pending rent" value={inr(f.pendingRent)} tone={f.pendingRent ? 'warn' : undefined} />
                  <Tile label="Overdue rent" value={inr(f.overdueRent)} tone={f.overdueRent ? 'bad' : undefined} />
                  <Tile label="Partly paid invoices" value={f.partialPayments} />
                  <Tile label="Advances received" value={inr(f.advancesReceived)} />
                  <Tile label="Security deposits received" value={inr(f.depositsReceived)} />
                </div>
              </div>
              <div className="grid-2">
                <div>
                  <div className="card-head"><h2>Monthly income and expenses</h2><div className="no-print"><ExportMenu path="/reports/financial" query={range} /></div></div>
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>Month</th><th className="right">Income</th><th className="right">Expenses</th><th className="right">Net</th></tr></thead>
                      <tbody>{f.monthly.map((m: any) => <tr key={m.period}><td>{formatPeriod(m.period)}</td><td className="right num">{inr(m.income)}</td><td className="right num">{inr(m.expenses)}</td><td className="right num">{inr(m.net)}</td></tr>)}</tbody>
                    </table>
                    {f.monthly.length === 0 && <Empty title="No activity in this period" />}
                  </div>
                  <p className="small muted" style={{ marginTop: 6 }}>Income is money confirmed in this period, including advances and deposits. It leaves out transfers from an advance or deposit onto an invoice.</p>
                </div>
                <div>
                  <div className="card-head"><h2>Expenses by category</h2><div className="no-print"><ExportMenu path="/reports/expenses" query={range} /></div></div>
                  <div className="card">
                    <div className="tile-value mb">{inr(f.totalExpenses)}</div>
                    {f.expensesByCategory.length === 0 && <p className="small muted">No expenses in this period.</p>}
                    {f.expensesByCategory.map((c: any) => (
                      <div className="stack-sm" key={c.category} style={{ marginBottom: 8 }}>
                        <div className="row between small"><span>{c.label}</span><span className="num">{inr(c.amount)}</span></div>
                        <div className="bar"><i style={{ width: `${(c.amount / f.totalExpenses) * 100}%` }} /></div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div>
                <div className="card-head"><h2>Student-wise payment history</h2><div className="no-print"><ExportMenu path="/reports/payments" query={range} /></div></div>
                <p className="small muted">Download every payment in this period, grouped by student.</p>
              </div>
            </>
          )}
        </Load>
      </div>
    </>
  );
}

function PermissionPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="form-grid">
      {PERMISSIONS.map((p: Permission) => (
        <label className="check" key={p}>
          <input type="checkbox" checked={value.includes(p)} onChange={(e) => onChange(e.target.checked ? [...value, p] : value.filter((x) => x !== p))} />
          {PERMISSION_LABELS[p]}
        </label>
      ))}
    </div>
  );
}

function StaffDialog({ member, onClose }: { member?: any; onClose: () => void }) {
  const { me } = useAuth();
  const [permissions, setPermissions] = useState<string[]>(member?.permissions ?? STAFF_ROLE_PRESETS.Manager);
  const [propertyIds, setPropertyIds] = useState<string[]>(member?.propertyIds ?? me!.properties.map((p) => p.id));
  const [preset, setPreset] = useState('');
  return (
    <Dialog wide title={member ? `Edit ${member.name}` : 'Add staff member'} onClose={onClose}>
      <Form
        initial={member ?? { staffRole: 'Manager' }}
        fields={[
          { name: 'name', label: 'Name', required: true },
          ...(member ? [] : [{ name: 'phone', label: 'Phone (used to log in)', type: 'tel' as const, required: true }, { name: 'email', label: 'Email', type: 'email' as const }]),
          { name: 'staffRole', label: 'Role', required: true, hint: 'For example, Manager, Warden or Cook' },
          { name: 'password', label: member ? 'New password' : 'Temporary password', type: 'password', required: !member, hint: member ? 'Leave blank to keep the current password' : 'At least 8 characters. Share it with them.' },
        ]}
        submit={(v) => {
          const body = { ...v, permissions, propertyIds };
          if (member) {
            if (!body.password) delete body.password;
            return api.patch(`/staff/${member.id}`, body);
          }
          return api.post('/staff', body);
        }}
        onCancel={onClose}
        onDone={onClose}
        success="Staff member saved"
      >
        <div className="stack" style={{ marginTop: 14 }}>
          <Field label="Start from a role template">
            <select className="input" value={preset} onChange={(e) => { setPreset(e.target.value); if (e.target.value) setPermissions(STAFF_ROLE_PRESETS[e.target.value]); }}>
              <option value="">Custom</option>
              {Object.keys(STAFF_ROLE_PRESETS).map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </Field>
          <div><strong className="small">Permissions</strong><div style={{ marginTop: 6 }}><PermissionPicker value={permissions} onChange={setPermissions} /></div></div>
          <div>
            <strong className="small">PGs they can access</strong>
            <div className="form-grid" style={{ marginTop: 6 }}>
              {me!.properties.map((p) => (
                <label className="check" key={p.id}>
                  <input type="checkbox" checked={propertyIds.includes(p.id)} onChange={(e) => setPropertyIds(e.target.checked ? [...propertyIds, p.id] : propertyIds.filter((x) => x !== p.id))} />
                  {p.name}
                </label>
              ))}
            </div>
          </div>
        </div>
      </Form>
    </Dialog>
  );
}

export function StaffPage() {
  const [dialog, setDialog] = useState<any>(null);
  const query = useQuery({ queryKey: ['staff'], queryFn: () => api.get('/staff') });
  const toggle = useAction(({ id, active }: { id: string; active: boolean }) => api.patch(`/staff/${id}`, { active }), { success: 'Staff member updated' });
  return (
    <>
      <PageHead title="Staff" sub="Give your team their own logins and only the access they need" actions={<><Link className="btn" to="/activity">Activity log</Link><button className="btn primary" onClick={() => setDialog({})}>Add staff</button></>} />
      <Load query={query}>
        {(d: any) => {
          const staff = d.staff.filter((s: any) => s.role === 'staff');
          return (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Phone</th><th>Role</th><th>Permissions</th><th>Last login</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {staff.map((s: any) => (
                    <tr key={s.id}>
                      <td><strong>{s.name}</strong></td><td className="nowrap">{s.phone}</td><td>{s.staffRole}</td>
                      <td className="small muted" style={{ maxWidth: 280 }}>{s.permissions.map((p: Permission) => PERMISSION_LABELS[p]).join(', ') || 'None'}</td>
                      <td className="nowrap">{s.lastLoginAt ? formatDate(s.lastLoginAt) : 'Never'}</td>
                      <td><Status value={s.active ? 'active' : 'inactive'} label={s.active ? 'Active' : 'Deactivated'} /></td>
                      <td className="nowrap">
                        <button className="btn sm" onClick={() => setDialog({ member: s })}>Edit</button>{' '}
                        <button className="btn sm" onClick={() => toggle.mutate({ id: s.id, active: !s.active })}>{s.active ? 'Deactivate' : 'Activate'}</button>{' '}
                        <Link className="btn sm" to={`/activity?userId=${s.id}`}>Activity</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {staff.length === 0 && <Empty title="No staff added yet" />}
            </div>
          );
        }}
      </Load>
      {dialog && <StaffDialog member={dialog.member} onClose={() => setDialog(null)} />}
    </>
  );
}

export function ActivityPage() {
  const userId = new URLSearchParams(window.location.search).get('userId') ?? undefined;
  const query = useQuery({ queryKey: ['activity', userId], queryFn: () => api.get('/activity', { userId }) });
  return (
    <>
      <PageHead title="Activity log" sub={userId ? <Link to="/activity">Show everyone</Link> : 'What your team and students have done'} />
      <Load query={query}>
        {(d: any) => (
          <div className="card">
            {d.activity.length === 0 && <Empty title="No activity yet" />}
            {d.activity.map((a: any) => (
              <div className="list-row" key={a.id}>
                <div className="grow"><span>{a.summary ?? a.action}</span><div className="small muted">{a.actorName}</div></div>
                <span className="small muted nowrap">{formatDate(a.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </Load>
    </>
  );
}

export function SubscriptionPage() {
  const { me } = useAuth();
  const t = me!.tenant!;
  return (
    <>
      <PageHead title="Subscription" />
      <div className="card" style={{ maxWidth: 560 }}>
        <KV items={[
          ['Status', <Status value={t.state} />],
          ['Plan', PLAN_LABELS[t.plan as Plan]],
          ['Expires on', formatDate(t.expiresAt)],
          ['Days left', Math.max(0, t.daysLeft)],
        ]} />
        <div className="notice" style={{ marginTop: 14 }}>
          To renew, contact the PG Manager team and make your payment. Your access continues as soon as the renewal is recorded. If the subscription expires, you, your staff and your students cannot log in until then. Your data stays safe.
        </div>
      </div>
    </>
  );
}

export function SettingsAccount() {
  const { me } = useAuth();
  const hasPassword = me?.user.role !== 'student' || !!me?.student?.profileCompletedAt;
  return (
    <>
      <PageHead title="Account settings" />
      <div className="grid-2">
        <div className="card">
          <h2 className="mb">Your details</h2>
          <KV items={[['Name', me?.user.name], ['Phone', me?.user.phone], ['Email', me?.user.email]]} />
        </div>
        <div className="card">
          <h2 className="mb">Change password</h2>
          {me?.user.role === 'student' && <p className="small muted mb">Set a password if you'd like to log in without a code. If you've never set one, leave the current password blank.</p>}
          <Form
            fields={[
              { name: 'currentPassword', label: 'Current password', type: 'password', required: hasPassword && me?.user.role !== 'student', span: true },
              { name: 'newPassword', label: 'New password', type: 'password', required: true, span: true, hint: 'At least 8 characters' },
            ]}
            submit={(v) => api.post('/auth/change-password', { ...v, currentPassword: v.currentPassword ?? undefined })}
            submitLabel="Change password"
            success="Password changed"
            key={me?.user.id}
          />
        </div>
      </div>
    </>
  );
}
