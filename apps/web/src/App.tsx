import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Loading } from './components/ui';
import { api } from './lib/api';
import { useAuth } from './lib/auth';
import { AdminDashboard, AdminTenantDetail, AdminTenants } from './pages/admin';
import { ForgotPassword, InvitePage, LoginPage, RegisterPage } from './pages/auth';
import { ActivityPage, AnnouncementsPage, NotificationsPage, ReportsPage, SettingsAccount, StaffPage, SubscriptionPage } from './pages/manage';
import { OwnerDashboard } from './pages/dashboard';
import { DepositsPage, InvoiceDetail, InvoicesPage, PaymentDetail, PaymentsPage, ReceiptDetail, ReceiptsPage } from './pages/money';
import { ComplaintDetail, ComplaintsPage, ExpensesPage } from './pages/operations';
import { PropertiesPage, PropertyForm, PropertySettings, RoomsPage } from './pages/property';
import { StudentDetail, StudentsPage } from './pages/students';
import * as Portal from './pages/portal';

type NavItem = { to: string; label: string; end?: boolean; count?: number };

function Shell({ groups, children }: { groups: { title?: string; items: NavItem[] }[]; children: ReactNode }) {
  const { me, signOut, propertyId, setPropertyId } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);
  const unread = useQuery({ queryKey: ['notifications'], queryFn: () => api.get('/notifications'), refetchInterval: 60_000, enabled: !!me });
  const managing = me?.user.role === 'owner' || me?.user.role === 'staff';
  const notificationsPath = me?.user.role === 'student' ? '/portal/notifications' : '/notifications';

  return (
    <div className="shell">
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="brand"><span className="brand-mark">PG</span> PG Manager</div>
        {groups.map((group, i) => (
          <div key={i}>
            {group.title && <div className="nav-group">{group.title}</div>}
            {group.items.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                {item.label}
                {!!item.count && <span className="nav-count">{item.count}</span>}
              </NavLink>
            ))}
          </div>
        ))}
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="btn sm menu-btn" onClick={() => setOpen(true)} aria-label="Open menu">Menu</button>
          {managing && me!.properties.length > 1 ? (
            <select className="input" style={{ width: 'auto', maxWidth: 240 }} value={propertyId} onChange={(e) => setPropertyId(e.target.value)} aria-label="Choose PG">
              <option value="">All PGs ({me!.properties.length})</option>
              {me!.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          ) : (
            <strong className="nowrap" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{managing ? me!.properties[0]?.name ?? me!.tenant?.businessName : me?.user.role === 'super_admin' ? 'Platform admin' : me?.properties[0]?.name}</strong>
          )}
          <div className="grow" />
          <NavLink to={notificationsPath} className="btn sm">
            Alerts{unread.data?.unread ? <span className="badge red" style={{ marginLeft: 2 }}>{unread.data.unread}</span> : null}
          </NavLink>
          <span className="small muted nowrap" style={{ display: 'inline-block', maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis' }}>{me?.user.name}</span>
          <button className="btn sm" onClick={() => void signOut()}>Log out</button>
        </header>
        <div className="content">
          {me?.tenant && me.tenant.daysLeft <= 7 && me.user.role !== 'student' && (
            <div className="notice warn mb">
              Your subscription {me.tenant.daysLeft === 0 ? 'expires today' : `expires in ${me.tenant.daysLeft} day${me.tenant.daysLeft === 1 ? '' : 's'}`}. After that, you, your staff and your students will not be able to log in. <NavLink to="/settings/subscription">View details</NavLink>
            </div>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

function AdminApp() {
  return (
    <Shell groups={[{ items: [{ to: '/admin', label: 'Dashboard', end: true }, { to: '/admin/customers', label: 'PG customers' }] }, { title: 'Account', items: [{ to: '/settings/account', label: 'Account settings' }] }]}>
      <Routes>
        <Route path="/admin" element={<AdminDashboard />} />
        <Route path="/admin/customers" element={<AdminTenants />} />
        <Route path="/admin/customers/:id" element={<AdminTenantDetail />} />
        <Route path="/settings/account" element={<SettingsAccount />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </Shell>
  );
}

function OwnerApp() {
  const { me, can, propertyId } = useAuth();
  const pending = useQuery({
    queryKey: ['payments', 'pending-count', propertyId],
    queryFn: () => api.get('/payments', { status: 'pending_verification', propertyId, limit: 100 }),
    enabled: can('payments'),
    refetchInterval: 60_000,
  });
  const isOwner = me?.user.role === 'owner';
  const noProperty = me!.properties.length === 0;
  const location = useLocation();

  if (noProperty && isOwner && location.pathname !== '/properties/new') return <Navigate to="/properties/new" replace />;

  const groups = [
    { items: [{ to: '/', label: 'Dashboard', end: true }] },
    { title: 'People & rooms', items: [
      ...(can('students') ? [{ to: '/students', label: 'Students' }] : []),
      ...(can('rooms') ? [{ to: '/rooms', label: 'Rooms & beds' }] : []),
    ] },
    { title: 'Money', items: [
      ...(can('rent') ? [{ to: '/invoices', label: 'Rent & invoices' }] : []),
      ...(can('payments') ? [{ to: '/payments', label: 'Payments', count: pending.data?.payments?.length }, { to: '/receipts', label: 'Receipts' }, { to: '/deposits', label: 'Security deposits' }] : []),
      ...(can('expenses') ? [{ to: '/expenses', label: 'Expenses' }] : []),
    ] },
    { title: 'Operations', items: [
      ...(can('complaints') ? [{ to: '/complaints', label: 'Complaints' }] : []),
      ...(can('announcements') ? [{ to: '/announcements', label: 'Announcements' }] : []),
      ...(can('reports') ? [{ to: '/reports', label: 'Reports' }] : []),
    ] },
    { title: 'Settings', items: [
      ...(can('property') ? [{ to: '/properties', label: 'Properties' }] : []),
      ...(isOwner ? [{ to: '/staff', label: 'Staff' }, { to: '/settings/subscription', label: 'Subscription' }] : []),
      { to: '/settings/account', label: 'Account settings' },
    ] },
  ].filter((g) => g.items.length);

  return (
    <Shell groups={groups}>
      <Routes>
        <Route path="/" element={<OwnerDashboard />} />
        <Route path="/students" element={<StudentsPage />} />
        <Route path="/students/:id" element={<StudentDetail />} />
        <Route path="/rooms" element={<RoomsPage />} />
        <Route path="/invoices" element={<InvoicesPage />} />
        <Route path="/invoices/:id" element={<InvoiceDetail />} />
        <Route path="/payments" element={<PaymentsPage />} />
        <Route path="/payments/:id" element={<PaymentDetail />} />
        <Route path="/receipts" element={<ReceiptsPage />} />
        <Route path="/receipts/:id" element={<ReceiptDetail />} />
        <Route path="/deposits" element={<DepositsPage />} />
        <Route path="/expenses" element={<ExpensesPage />} />
        <Route path="/complaints" element={<ComplaintsPage />} />
        <Route path="/complaints/:id" element={<ComplaintDetail />} />
        <Route path="/announcements" element={<AnnouncementsPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/activity" element={<ActivityPage />} />
        <Route path="/properties" element={<PropertiesPage />} />
        <Route path="/properties/new" element={<PropertyForm />} />
        <Route path="/properties/:id" element={<PropertyForm />} />
        <Route path="/properties/:id/settings" element={<PropertySettings />} />
        <Route path="/staff" element={<StaffPage />} />
        <Route path="/settings/subscription" element={<SubscriptionPage />} />
        <Route path="/settings/account" element={<SettingsAccount />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}

function StudentApp() {
  const { me } = useAuth();
  const incomplete = !me?.student?.profileCompletedAt;
  return (
    <Shell groups={[
      { items: [
        { to: '/portal', label: 'Dashboard', end: true },
        { to: '/portal/profile', label: 'My profile' },
        { to: '/portal/room', label: 'My room' },
      ] },
      { title: 'Rent', items: [
        { to: '/portal/invoices', label: 'Rent & invoices' },
        { to: '/portal/pay', label: 'Make payment' },
        { to: '/portal/payments', label: 'Payment history' },
        { to: '/portal/receipts', label: 'Download receipts' },
      ] },
      { title: 'Stay', items: [
        { to: '/portal/complaints', label: 'Complaints' },
        { to: '/portal/announcements', label: 'Announcements' },
        { to: '/portal/notifications', label: 'Notifications' },
        { to: '/portal/settings', label: 'Account settings' },
      ] },
    ]}>
      {incomplete && <div className="notice warn mb">Your profile isn't complete yet. <NavLink to="/portal/profile">Complete it now</NavLink> so your PG can activate your account.</div>}
      <Routes>
        <Route path="/portal" element={<Portal.Dashboard />} />
        <Route path="/portal/profile" element={<Portal.Profile />} />
        <Route path="/portal/room" element={<Portal.Room />} />
        <Route path="/portal/invoices" element={<Portal.Invoices />} />
        <Route path="/portal/invoices/:id" element={<Portal.InvoiceView />} />
        <Route path="/portal/pay" element={<Portal.Pay />} />
        <Route path="/portal/payments" element={<Portal.Payments />} />
        <Route path="/portal/receipts" element={<Portal.Receipts />} />
        <Route path="/portal/receipts/:id" element={<ReceiptDetail />} />
        <Route path="/portal/complaints" element={<Portal.Complaints />} />
        <Route path="/portal/complaints/:id" element={<Portal.ComplaintView />} />
        <Route path="/portal/announcements" element={<Portal.Announcements />} />
        <Route path="/portal/notifications" element={<NotificationsPage />} />
        <Route path="/portal/settings" element={<SettingsAccount />} />
        <Route path="*" element={<Navigate to="/portal" replace />} />
      </Routes>
    </Shell>
  );
}

export default function App() {
  const { me, loading } = useAuth();
  if (loading) return <Loading />;
  return (
    <Routes>
      <Route path="/invite/:token" element={<InvitePage />} />
      {!me && <Route path="/register" element={<RegisterPage />} />}
      {!me && <Route path="/forgot-password" element={<ForgotPassword />} />}
      {!me && <Route path="*" element={<LoginPage />} />}
      {me && <Route path="*" element={me.user.role === 'super_admin' ? <AdminApp /> : me.user.role === 'student' ? <StudentApp /> : <OwnerApp />} />}
    </Routes>
  );
}
