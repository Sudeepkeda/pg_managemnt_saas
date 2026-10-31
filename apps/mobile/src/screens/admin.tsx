import { addMonths, formatDate, formatPeriod, PLAN_LABELS, PLAN_MONTHS, PLANS, PROPERTY_TYPE_LABELS, todayIST, type Plan } from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { api } from '../api';
import { Btn, c, Card, Chips, Empty, FormSheet, H, Input, inr, KV, ListRow, Load, Muted, Notice, Row, s, Screen, Status, Tile, Tiles, useAction } from '../ui';

const planOptions = PLANS.map((p) => [p, PLAN_LABELS[p]] as [string, string]);

export function AdminDashboard({ navigation }: any) {
  const query = useQuery({ queryKey: ['admin', 'dashboard'], queryFn: () => api.get('/admin/dashboard') });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => {
          const max = Math.max(1, ...d.registrations.map((r: any) => r.count));
          return (
            <>
              <Tiles>
                <Tile label="Monthly recurring revenue" value={inr(d.mrr)} tone="good" />
                <Tile label="Annual recurring revenue" value={inr(d.arr)} />
                <Tile label="Registered PG owners" value={d.totalOwners} onPress={() => navigation.navigate('Customers')} />
                <Tile label="Active students" value={d.activeStudents} note={`${d.totalStudents} including pending`} />
                <Tile label="Active subscriptions" value={d.activeSubscriptions} />
                <Tile label="Free trial accounts" value={d.trialAccounts} />
                <Tile label="Expired subscriptions" value={d.expiredSubscriptions} tone={d.expiredSubscriptions ? 'bad' : undefined} />
                <Tile label="New registrations" value={d.newRegistrations} note="This month" />
              </Tiles>
              <Card title="Subscription renewals" right={<Muted>{d.renewals.expiringIn7} in 7 days</Muted>}>
                {d.renewals.list.length === 0 && <Empty title="Nothing due in the next 30 days" />}
                {d.renewals.list.map((t: any) => (
                  <ListRow key={t.id} title={t.businessName} sub={`${t.ownerName} · ${t.daysLeft < 0 ? `expired ${-t.daysLeft}d ago` : `${t.daysLeft}d left`}`} badge={<Status value={t.state} />} onPress={() => navigation.navigate('TenantDetail', { id: t.id })} />
                ))}
              </Card>
              <Card title="New registrations">
                {d.registrations.map((r: any) => (
                  <Row key={r.period} style={{ flexWrap: 'nowrap', marginBottom: 6 }}>
                    <Text style={[s.small, { width: 62 }]}>{formatPeriod(r.period)}</Text>
                    <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: c.grey, overflow: 'hidden' }}><View style={{ width: `${(r.count / max) * 100}%`, height: '100%', backgroundColor: c.accent }} /></View>
                    <Text style={s.small}>{r.count}</Text>
                  </Row>
                ))}
              </Card>
            </>
          );
        }}
      </Load>
    </Screen>
  );
}

export function AdminCustomers({ navigation }: any) {
  const [q, setQ] = useState('');
  const [state, setState] = useState('');
  const [adding, setAdding] = useState(false);
  const query = useQuery({ queryKey: ['admin', 'tenants', q, state], queryFn: () => api.get('/admin/tenants', { q, state }) });
  return (
    <Screen query={query}>
      <Row between><H>PG customers</H><Btn small kind="primary" title="Add" onPress={() => setAdding(true)} /></Row>
      <Input placeholder="Search by name, phone or email" value={q} onChangeText={setQ} />
      <Chips value={state} onChange={setState} options={[['', 'All'], ['active', 'Active'], ['trial', 'Trial'], ['expired', 'Expired'], ['inactive', 'Deactivated']]} />
      <Load query={query}>
        {(d: any) => (
          <Card>
            {d.tenants.length === 0 && <Empty title="No customers match" />}
            {d.tenants.map((t: any) => (
              <ListRow key={t.id} title={t.businessName} sub={`${t.ownerName} · ${t.ownerPhone}\n${t.propertyCount} PGs · ${t.studentCount} students · ${PLAN_LABELS[t.plan as Plan]}\nExpires ${formatDate(t.expiresAt)}`} badge={<Status value={t.state} />} onPress={() => navigation.navigate('TenantDetail', { id: t.id })} />
            ))}
          </Card>
        )}
      </Load>
      {adding && (
        <FormSheet
          title="Add PG customer"
          onClose={() => setAdding(false)}
          fields={[
            { name: 'businessName', label: 'Business name', required: true },
            { name: 'ownerName', label: 'Owner name', required: true },
            { name: 'phone', label: 'Owner mobile', type: 'tel', required: true },
            { name: 'email', label: 'Owner email', type: 'email', required: true },
            { name: 'password', label: 'Temporary password', type: 'password', required: true, hint: 'At least 8 characters. Share it with the owner.' },
            { name: 'plan', label: 'Plan', type: 'select', options: planOptions, required: true },
            { name: 'planPrice', label: 'Price for the plan', type: 'money' },
            { name: 'expiresAt', label: 'Subscription expiry date', type: 'date', required: true },
          ]}
          submit={(v) => api.post('/admin/tenants', { ...v, planPrice: v.planPrice ?? 0 })}
          success="Customer added"
          submitLabel="Add customer"
        />
      )}
    </Screen>
  );
}

export function AdminTenantDetail({ route }: any) {
  const { id } = route.params;
  const [dialog, setDialog] = useState<string | null>(null);
  const [propertyId, setPropertyId] = useState('');
  const query = useQuery({ queryKey: ['admin', 'tenant', id], queryFn: () => api.get(`/admin/tenants/${id}`) });
  const students = useQuery({ queryKey: ['admin', 'tenant', id, 'students', propertyId], queryFn: () => api.get(`/admin/tenants/${id}/students`, { propertyId }) });
  const activate = useAction(() => api.post(`/admin/tenants/${id}/activate`), { success: 'Account activated' });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => {
          const t = d.tenant;
          const base = t.expiresAt > todayIST() ? t.expiresAt : todayIST();
          return (
            <>
              <H>{t.businessName}</H>
              {t.state === 'expired' && <Notice tone="bad">Expired on {formatDate(t.expiresAt)}. The owner, staff and students cannot log in until you renew.</Notice>}
              {t.state === 'inactive' && <Notice tone="bad">This account is deactivated. Nobody on it can log in.</Notice>}
              <Row>
                <Btn small kind="primary" title="Renew / change plan" onPress={() => setDialog('renew')} />
                <Btn small title="Send reminder" onPress={() => setDialog('remind')} />
                {t.state === 'inactive' ? <Btn small title="Activate" onPress={() => activate.mutate()} /> : <Btn small kind="danger" title="Deactivate" onPress={() => setDialog('deactivate')} />}
              </Row>
              <Card title="Owner"><KV items={[['Name', t.ownerName], ['Phone', t.ownerPhone], ['Email', t.ownerEmail], ['Registered', formatDate(t.createdAt)]]} /></Card>
              <Card title="Subscription"><KV items={[['Status', <Status value={t.state} />], ['Plan', PLAN_LABELS[t.plan as Plan]], ['Price', t.planPrice ? inr(t.planPrice) : '—'], ['Expires', formatDate(t.expiresAt)]]} /></Card>
              <Card title={`Properties (${d.properties.length})`}>
                {d.properties.length === 0 && <Empty title="No properties yet" />}
                {d.properties.map((p: any) => <ListRow key={p.id} title={p.name} sub={`${PROPERTY_TYPE_LABELS[p.type]} · ${p.address}\n${p.activeStudents} students · ${p.occupiedBeds} of ${p.totalBeds} beds occupied`} />)}
              </Card>
              <Card title="Students">
                {d.properties.length > 1 && <View style={{ marginBottom: 8 }}><Chips value={propertyId} onChange={setPropertyId} options={[['', 'All PGs'], ...d.properties.map((p: any) => [p.id, p.name] as [string, string])]} /></View>}
                {students.data?.students.length === 0 && <Empty title="No students here yet" />}
                {students.data?.students.map((row: any) => <ListRow key={row.id} title={row.name} sub={`${row.phone} · ${row.propertyName}${row.roomNumber ? ` · ${row.roomNumber}/${row.bedNumber}` : ''}`} badge={<Status value={row.status} />} />)}
              </Card>
              <Card title="Subscription history">
                {d.history.map((e: any) => <ListRow key={e.id} title={e.action.replace('_', ' ')} sub={`${e.expiresAt ? `Until ${formatDate(e.expiresAt)} · ` : ''}${formatDate(e.createdAt)}${e.note ? `\n${e.note}` : ''}`} />)}
              </Card>
              {dialog === 'renew' && (
                <FormSheet
                  title="Renew subscription"
                  onClose={() => setDialog(null)}
                  initial={{ plan: t.plan === 'trial' ? 'monthly' : t.plan, planPrice: t.planPrice, expiresAt: addMonths(base, PLAN_MONTHS[t.plan as Plan] || 1) }}
                  fields={[
                    { name: 'plan', label: 'Plan', type: 'select', options: planOptions, required: true },
                    { name: 'planPrice', label: 'Price for the plan', type: 'money', required: true },
                    { name: 'expiresAt', label: 'New expiry date', type: 'date', required: true },
                    { name: 'note', label: 'Note', hint: 'For example, how the customer paid' },
                  ]}
                  submit={(v) => api.patch(`/admin/tenants/${id}/subscription`, v)}
                  success="Subscription updated"
                />
              )}
              {dialog === 'deactivate' && (
                <FormSheet title={`Deactivate ${t.businessName}?`} onClose={() => setDialog(null)} fields={[{ name: 'reason', label: 'Reason', required: true }]} submit={(v) => api.post(`/admin/tenants/${id}/deactivate`, v)} submitLabel="Deactivate account" success="Account deactivated" intro={<Muted>Everyone on this account is logged out straight away. No data is deleted.</Muted>} />
              )}
              {dialog === 'remind' && (
                <FormSheet title="Send expiry reminder" onClose={() => setDialog(null)} initial={{ message: `Your PG Manager subscription expires on ${formatDate(t.expiresAt)}. Please renew to keep your access.` }} fields={[{ name: 'message', label: 'Message', type: 'textarea', required: true }]} submit={(v) => api.post(`/admin/tenants/${id}/remind`, v)} submitLabel="Send to owner" success="Reminder sent" />
              )}
            </>
          );
        }}
      </Load>
    </Screen>
  );
}
