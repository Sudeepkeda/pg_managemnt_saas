import {
  BED_STATUS_LABELS,
  BED_STATUSES,
  DEPOSIT_TX_LABELS,
  DEPOSIT_TX_TYPES,
  formatDate,
  formatPeriod,
  PAYMENT_KIND_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  PROPERTY_TYPE_LABELS,
  PROPERTY_TYPES,
  PRORATION_LABELS,
  PRORATION_RULES,
  STUDENT_STATUS_LABELS,
  STUDENT_STATUSES,
  toPaise,
  todayIST,
  type DepositTxType,
  type PaymentKind,
} from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { Linking, Pressable, Share, Text, View } from 'react-native';
import { api } from '../api';
import { useAuth } from '../auth';
import { Body, Btn, c, Card, Chips, confirmAction, Empty, FilePick, FormSheet, H, Input, inr, KV, ListRow, Load, Muted, Notice, notifyUser, PropertyPicker, Row, s, Screen, SecureImage, Sheet, ShareBtn, Status, Tile, Tiles, useAction } from '../ui';

const methodOptions = PAYMENT_METHODS.map((m) => [m, PAYMENT_METHOD_LABELS[m]] as [string, string]);

export function OwnerDashboard({ navigation }: any) {
  const { propertyId, can } = useAuth();
  const query = useQuery({ queryKey: ['dashboard', propertyId], queryFn: () => api.get('/dashboard', { propertyId }) });
  const actions: [string, string, any, boolean][] = [
    ['Add student', 'Students', { add: Date.now() }, can('students')],
    ['Add room', 'Rooms', undefined, can('rooms')],
    ['Allocate bed', 'Rooms', undefined, can('rooms')],
    ['Generate rent', 'Invoices', { generate: Date.now() }, can('rent')],
    ['Record payment', 'Payments', { record: Date.now() }, can('payments')],
    ['Verify payment', 'Payments', { status: 'pending_verification' }, can('payments')],
    ['Add expense', 'Expenses', { add: Date.now() }, can('expenses')],
    ['View reports', 'Reports', undefined, can('reports')],
  ];
  return (
    <Screen query={query}>
      <PropertyPicker />
      <Row>{actions.filter((a) => a[3]).map(([label, screen, params]) => <Btn key={label} small title={label} onPress={() => navigation.navigate(screen, params)} />)}</Row>
      <Load query={query}>
        {(d: any) => (
          <>
            {d.awaitingApproval.count > 0 && can('payments') && <Notice tone="warn">{d.awaitingApproval.count} payment{d.awaitingApproval.count > 1 ? 's' : ''} worth {inr(d.awaitingApproval.amount)} waiting for you to verify against your bank statement.</Notice>}
            <Tiles>
              <Tile label="Total students" value={d.totalStudents} onPress={() => navigation.navigate('Students')} />
              <Tile label="Active students" value={d.activeStudents} />
              <Tile label="Vacant beds" value={d.vacantBeds} tone="good" />
              <Tile label="Occupied beds" value={d.occupiedBeds} />
              <Tile label={`Rent generated, ${formatPeriod(d.period)}`} value={inr(d.rentGenerated)} />
              <Tile label="Rent collected this month" value={inr(d.rentCollected)} tone="good" />
              <Tile label="Pending payments" value={inr(d.pendingPayments)} tone={d.pendingPayments ? 'warn' : undefined} />
              <Tile label="Overdue payments" value={inr(d.overduePayments)} tone={d.overduePayments ? 'bad' : undefined} />
              <Tile label="Awaiting approval" value={d.awaitingApproval.count} tone={d.awaitingApproval.count ? 'warn' : undefined} onPress={() => navigation.navigate('Payments', { status: 'pending_verification' })} />
              <Tile label="Expenses this month" value={inr(d.monthlyExpenses)} />
              <Tile label="Pending complaints" value={d.pendingComplaintsCount} tone={d.pendingComplaintsCount ? 'warn' : undefined} onPress={() => navigation.navigate('Complaints')} />
            </Tiles>
            <Card title="Advance payments" right={<Text style={s.num}>{inr(d.advances.total)}</Text>}>
              <Muted>Kept apart from rent. It counts as rent only when applied to an invoice.</Muted>
              {d.advances.list.map((a: any) => <ListRow key={a.studentId} title={a.studentName} right={inr(a.balance)} onPress={() => navigation.navigate('StudentDetail', { id: a.studentId })} />)}
            </Card>
            <Card title="Security deposits received" right={<Text style={s.num}>{inr(d.depositsReceived)}</Text>}><Muted>From students currently staying.</Muted></Card>
            <Card title="Recent admissions">
              {d.recentAdmissions.length === 0 && <Empty title="No students yet" />}
              {d.recentAdmissions.map((x: any) => <ListRow key={x.id} title={x.name} sub={`Room ${x.roomNumber ?? '—'} · ${formatDate(x.joiningDate)}`} badge={<Status value={x.status} />} onPress={() => navigation.navigate('StudentDetail', { id: x.id })} />)}
            </Card>
            <Card title="Upcoming checkouts">
              {d.upcomingCheckouts.length === 0 && <Empty title="None in the next 30 days" />}
              {d.upcomingCheckouts.map((x: any) => <ListRow key={x.id} title={x.name} sub={`Room ${x.roomNumber ?? '—'}`} right={formatDate(x.expectedCheckoutDate)} onPress={() => navigation.navigate('StudentDetail', { id: x.id })} />)}
            </Card>
            <Card title="Pending complaints">
              {d.pendingComplaints.length === 0 && <Empty title="All clear" />}
              {d.pendingComplaints.map((x: any) => <ListRow key={x.id} title={x.category} sub={x.studentName} badge={<Status value={x.status} />} onPress={() => navigation.navigate('ComplaintDetail', { id: x.id })} />)}
            </Card>
          </>
        )}
      </Load>
    </Screen>
  );
}

export function OwnerMore({ navigation }: any) {
  const { can, me } = useAuth();
  const items: [string, string, boolean][] = [
    ['Rooms & beds', 'Rooms', can('rooms')],
    ['Receipts', 'Receipts', can('payments')],
    ['Security deposits', 'Deposits', can('payments')],
    ['Expenses', 'Expenses', can('expenses')],
    ['Complaints', 'Complaints', can('complaints')],
    ['Announcements', 'Announcements', can('announcements')],
    ['Reports', 'Reports', can('reports')],
    ['Properties', 'Properties', can('property')],
    ['Staff', 'Staff', me?.user.role === 'owner'],
    ['Activity log', 'Activity', can('reports')],
    ['Notifications', 'Notifications', true],
    ['Account & subscription', 'Account', true],
  ];
  return <Screen><Card>{items.filter((i) => i[2]).map(([label, screen]) => <ListRow key={screen} title={label} right="›" onPress={() => navigation.navigate(screen)} />)}</Card></Screen>;
}

// --- Students -------------------------------------------------------------------------------------

export function StudentsScreen({ navigation, route }: any) {
  const { propertyId, can } = useAuth();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [adding, setAdding] = useState(false);
  const addTrigger = route?.params?.add;
  useEffect(() => {
    if (addTrigger) setAdding(true);
  }, [addTrigger]);
  const query = useQuery({ queryKey: ['students', propertyId, q, status], queryFn: () => api.get('/students', { propertyId, q, status, limit: 200 }) });
  return (
    <Screen query={query}>
      <PropertyPicker />
      {can('students') && (
        <Row>
          <Btn small kind="primary" title="Add student" onPress={() => setAdding(true)} />
          <ShareBtn path="/students/export" query={{ propertyId, format: 'xlsx' }} filename="students.xlsx" label="Excel" />
          <ShareBtn path="/students/export" query={{ propertyId, format: 'csv' }} filename="students.csv" label="CSV" />
          <ShareBtn path="/students/export" query={{ propertyId, format: 'pdf' }} filename="students.pdf" label="PDF" />
        </Row>
      )}
      <Input placeholder="Search by name, phone or room" value={q} onChangeText={setQ} />
      <Chips value={status} onChange={setStatus} options={[['', 'Current'], ...STUDENT_STATUSES.map((x) => [x, STUDENT_STATUS_LABELS[x]] as [string, string])]} />
      <Load query={query}>
        {(d: any) => (
          <Card>
            {d.students.length === 0 && <Empty title="No students found" />}
            {d.students.map((x: any) => <ListRow key={x.id} title={x.name} sub={`${x.phone}\n${x.roomNumber ? `Room ${x.roomNumber} / Bed ${x.bedNumber}` : 'No bed'} · ${inr(x.monthlyRent)}`} badge={<Status value={x.status} />} onPress={() => navigation.navigate('StudentDetail', { id: x.id })} />)}
          </Card>
        )}
      </Load>
      {adding && <AddStudent onClose={() => setAdding(false)} />}
    </Screen>
  );
}

function shareInvite(name: string, url: string) {
  void Share.share({ message: `Hi ${name}, please complete your PG registration: ${url}` });
}

function AddStudent({ onClose }: { onClose: () => void }) {
  const { me, propertyId } = useAuth();
  const [property, setProperty] = useState(propertyId || me?.properties[0]?.id || '');
  const [bedId, setBedId] = useState('');
  const [form, setForm] = useState({ name: '', phone: '', joiningDate: todayIST(), monthlyRent: '', depositAmount: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const beds = useQuery({ queryKey: ['beds', 'vacant', property], queryFn: () => api.get('/beds/vacant', { propertyId: property }), enabled: !!property });
  const set = (k: string) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    setErrors({});
    setError('');
    setBusy(true);
    try {
      const result = await api.post('/students', { propertyId: property, name: form.name, phone: form.phone, joiningDate: form.joiningDate, bedId, monthlyRent: form.monthlyRent === '' ? undefined : toPaise(form.monthlyRent), depositAmount: form.depositAmount === '' ? 0 : toPaise(form.depositAmount), sendInvite: true });
      setCreated(result.inviteUrl);
    } catch (e: any) {
      if (e.fields) setErrors(e.fields);
      else setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    return (
      <Sheet title={`${form.name} has been added`} onClose={onClose}>
        <Body>Share this link with the student. They verify their phone with a code, then fill in their own details.</Body>
        <Text selectable style={s.small}>{created}</Text>
        <Row>
          <Btn title="Share link" kind="primary" onPress={() => shareInvite(form.name, created)} />
          <Btn title="Copy" onPress={async () => { await Clipboard.setStringAsync(created); notifyUser('Link copied'); }} />
          <Btn title="Done" onPress={onClose} />
        </Row>
      </Sheet>
    );
  }
  return (
    <Sheet title="Add student" onClose={onClose}>
      {me && me.properties.length > 1 && <View style={{ gap: 5 }}><Text style={s.label}>PG</Text><Chips value={property} onChange={(v) => { setProperty(v); setBedId(''); }} options={me.properties.map((p) => [p.id, p.name] as [string, string])} /></View>}
      <Input label="Student full name" value={form.name} onChangeText={set('name')} error={errors.name} />
      <Input label="Phone number" value={form.phone} onChangeText={set('phone')} keyboardType="number-pad" error={errors.phone} />
      <Input label="Joining date" value={form.joiningDate} onChangeText={set('joiningDate')} hint="Format: YYYY-MM-DD" error={errors.joiningDate} />
      <View style={{ gap: 5 }}>
        <Text style={s.label}>Room and bed</Text>
        {beds.data?.beds.length === 0 && <Muted>No vacant beds in this PG. Add rooms first.</Muted>}
        <Chips
          value={bedId}
          onChange={(v) => {
            setBedId(v);
            const bed = beds.data?.beds.find((b: any) => b.id === v);
            if (bed && !form.monthlyRent) set('monthlyRent')(String(bed.rent / 100));
          }}
          options={(beds.data?.beds ?? []).map((b: any) => [b.id, `${b.roomNumber}/${b.number}`] as [string, string])}
        />
        {errors.bedId ? <Text style={{ color: c.red, fontSize: 12.5 }}>{errors.bedId}</Text> : null}
      </View>
      <Input label="Monthly rent" value={form.monthlyRent} onChangeText={set('monthlyRent')} keyboardType="decimal-pad" placeholder="₹" error={errors.monthlyRent} />
      <Input label="Security deposit (optional)" value={form.depositAmount} onChangeText={set('depositAmount')} keyboardType="decimal-pad" placeholder="₹" hint="The amount agreed. Record it when received." />
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <Btn kind="primary" title={busy ? 'Adding…' : 'Add student'} disabled={busy} onPress={submit} />
    </Sheet>
  );
}

export function StudentDetailScreen({ route, navigation }: any) {
  const { id } = route.params;
  const { can } = useAuth();
  const [dialog, setDialog] = useState<string | null>(null);
  const [identity, setIdentity] = useState<any>(null);
  const query = useQuery({ queryKey: ['student', id], queryFn: () => api.get(`/students/${id}`) });
  const activate = useAction(() => api.post(`/students/${id}/activate`), { success: 'Student activated' });
  const deactivate = useAction(() => api.post(`/students/${id}/deactivate`), { success: 'Account deactivated' });
  const reactivate = useAction(() => api.post(`/students/${id}/reactivate`), { success: 'Account reactivated' });
  const invite = useAction(() => api.post(`/students/${id}/invite`), { onDone: (r) => shareInvite(query.data?.student.name, r.inviteUrl) });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => {
          const x = d.student;
          const out = x.status === 'checked_out';
          const manage = can('students');
          return (
            <>
              <Row between><View style={{ flex: 1 }}><H>{x.name}</H><Muted>{d.propertyName} · Room {d.roomNumber} / Bed {d.bedNumber}</Muted></View><Status value={x.status} /></Row>
              {!d.account.active && !out && <Notice tone="warn">This student's account is deactivated. They cannot log in.</Notice>}
              {x.expectedCheckoutDate && <Notice>Planned checkout on {formatDate(x.expectedCheckoutDate)}.</Notice>}
              {manage && !out && (
                <Row>
                  <Btn small title={x.status === 'invitation_pending' ? 'Send invitation' : 'Resend invitation'} onPress={() => invite.mutate()} />
                  {d.inviteUrl && <Btn small title="Share invite link" onPress={() => shareInvite(x.name, d.inviteUrl)} />}
                  {x.status !== 'active' && <Btn small kind="primary" title="Activate" onPress={() => activate.mutate()} />}
                  <Btn small title="Edit" onPress={() => setDialog('edit')} />
                  <Btn small title={x.bedId ? 'Transfer' : 'Allocate bed'} onPress={() => setDialog('transfer')} />
                  <Btn small title="Notice" onPress={() => setDialog('notice')} />
                  <Btn small kind="danger" title="Check out" onPress={() => setDialog('checkout')} />
                  {d.account.active
                    ? <Btn small kind="danger" title="Deactivate" onPress={() => confirmAction(`Deactivate ${x.name}?`, 'They will not be able to log in.', 'Deactivate', () => deactivate.mutate())} />
                    : <Btn small title="Reactivate" onPress={() => reactivate.mutate()} />}
                </Row>
              )}
              <Row><Btn small title="Call" onPress={() => Linking.openURL(`tel:${x.phone}`)} /></Row>
              <Tiles>
                <Tile label="Monthly rent" value={inr(x.monthlyRent)} />
                <Tile label="Outstanding" value={inr(Math.max(0, d.outstanding))} tone={d.outstanding > 0 ? 'bad' : 'good'} />
                <Tile label="Advance balance" value={inr(d.advanceBalance)} />
                <Tile label="Deposit held" value={inr(Math.max(0, d.deposit.held))} note={x.depositAmount ? `${inr(x.depositAmount)} agreed` : undefined} onPress={() => setDialog('deposit')} />
              </Tiles>
              <Card title="Personal">
                <KV items={[['Phone', x.phone], ['Date of birth', x.dob ? formatDate(x.dob) : null], ['Gender', x.gender], ['Email', x.email], ['Occupation', x.occupation], ['College / company', x.institution], ['Address', x.permanentAddress], ['City, state', [x.city, x.state].filter(Boolean).join(', ')], ['Joined', formatDate(x.joiningDate)], ['Left', x.leavingDate ? formatDate(x.leavingDate) : null]]} />
              </Card>
              <Card title="Family & emergency">
                <KV items={[['Father / guardian', x.guardianName], ['Mother', x.motherName], ['Guardian phone', x.guardianPhone], ['Emergency contact', x.emergencyContact], ['Relationship', x.emergencyRelation]]} />
              </Card>
              <Card title="Identity" right={manage && (x.hasAadhaar || x.hasAltId) && !identity ? <Btn small title="Show numbers" onPress={async () => { try { setIdentity(await api.get(`/students/${id}/identity`)); } catch (e: any) { notifyUser('Could not load', e.message); } }} /> : undefined}>
                <KV items={[['Aadhaar', identity?.aadhaar ?? (x.aadhaarLast4 ? `XXXX XXXX ${x.aadhaarLast4}` : null)], [x.altIdType ?? 'Alternative ID', identity?.altIdNumber ?? (x.altIdLast4 ? `****${x.altIdLast4}` : null)]]} />
              </Card>
              <Card title="Rent history">
                {d.invoices.length === 0 && <Empty title="No invoices yet" />}
                {d.invoices.map((i: any) => <ListRow key={i.id} title={formatPeriod(i.period)} sub={`Paid ${inr(i.paid)} of ${inr(i.total)}`} badge={<Status value={i.status} />} onPress={() => navigation.navigate('InvoiceDetail', { id: i.id })} />)}
              </Card>
              <Card title="Payments & proofs">
                {d.payments.length === 0 && <Empty title="No payments yet" />}
                {d.payments.map((p: any) => <ListRow key={p.id} title={`${PAYMENT_KIND_LABELS[p.kind as PaymentKind]} · ${formatDate(p.paymentDate)}`} sub={p.utr ?? PAYMENT_METHOD_LABELS[p.method]} right={inr(p.approvedAmount ?? p.amount)} badge={<Status value={p.status} />} onPress={() => navigation.navigate('PaymentDetail', { id: p.id })} />)}
              </Card>
              <Card title="Complaints">
                {d.complaints.length === 0 && <Empty title="No complaints" />}
                {d.complaints.map((m: any) => <ListRow key={m.id} title={m.category} sub={m.description.slice(0, 80)} badge={<Status value={m.status} />} onPress={() => navigation.navigate('ComplaintDetail', { id: m.id })} />)}
              </Card>
              <Card title="Check-in history">
                {d.history.map((a: any) => <ListRow key={a.id} title={`Room ${a.roomNumber}, bed ${a.bedNumber}`} sub={`${a.reason.replace('_', ' ')} · ${formatDate(a.fromDate)} → ${a.toDate ? formatDate(a.toDate) : 'now'}`} />)}
              </Card>
              <Card title="Activity">
                {d.activity.length === 0 && <Empty title="No activity yet" />}
                {d.activity.slice(0, 15).map((a: any) => <ListRow key={a.id} title={a.summary} sub={`${a.actorName} · ${formatDate(a.createdAt)}`} />)}
              </Card>
              {dialog === 'edit' && (
                <FormSheet
                  title={`Edit ${x.name}`}
                  onClose={() => setDialog(null)}
                  initial={x}
                  fields={[
                    { name: 'name', label: 'Full name', required: true }, { name: 'phone', label: 'Phone number', type: 'tel', required: true },
                    { name: 'monthlyRent', label: 'Monthly rent', type: 'money' }, { name: 'rentDueDay', label: 'Rent due day', type: 'number', hint: 'Leave blank to use the PG default' },
                    { name: 'depositAmount', label: 'Agreed deposit', type: 'money' }, { name: 'joiningDate', label: 'Joining date', type: 'date' },
                    { name: 'email', label: 'Email', type: 'email' }, { name: 'occupation', label: 'Occupation' }, { name: 'institution', label: 'College / company' },
                    { name: 'permanentAddress', label: 'Permanent address', type: 'textarea' }, { name: 'guardianName', label: 'Father / guardian name' }, { name: 'guardianPhone', label: 'Guardian phone', type: 'tel' },
                    { name: 'emergencyContact', label: 'Emergency contact', type: 'tel' }, { name: 'emergencyRelation', label: 'Relationship' },
                  ]}
                  submit={(v) => api.patch(`/students/${id}`, Object.fromEntries(Object.entries(v).filter(([, value]) => value !== null && value !== undefined && value !== '')))}
                  success="Student updated"
                />
              )}
              {dialog === 'transfer' && <TransferSheet student={x} onClose={() => setDialog(null)} />}
              {dialog === 'notice' && <FormSheet title="Planned checkout" onClose={() => setDialog(null)} initial={x} fields={[{ name: 'expectedCheckoutDate', label: 'Expected checkout date', type: 'date', hint: 'Format: YYYY-MM-DD. Clear this if they change their mind.' }]} submit={(v) => api.post(`/students/${id}/notice`, { expectedCheckoutDate: v.expectedCheckoutDate })} success="Saved" />}
              {dialog === 'checkout' && <CheckoutSheet student={x} onClose={() => setDialog(null)} />}
              {dialog === 'deposit' && <DepositSheet student={x} settled={d.settlements.length > 0} onClose={() => setDialog(null)} />}
            </>
          );
        }}
      </Load>
    </Screen>
  );
}

function TransferSheet({ student, onClose }: { student: any; onClose: () => void }) {
  const beds = useQuery({ queryKey: ['beds', 'vacant', student.propertyId], queryFn: () => api.get('/beds/vacant', { propertyId: student.propertyId }) });
  if (beds.isLoading) return null;
  return (
    <FormSheet
      title={student.bedId ? 'Transfer to another bed' : 'Allocate a bed'}
      onClose={onClose}
      fields={[
        { name: 'bedId', label: 'New room and bed', type: 'select', required: true, options: (beds.data?.beds ?? []).map((b: any) => [b.id, `${b.roomNumber}/${b.number}`] as [string, string]) },
        { name: 'monthlyRent', label: 'New monthly rent', type: 'money', hint: 'Leave blank to keep the current rent' },
        { name: 'note', label: 'Note' },
      ]}
      submit={(v) => api.post(`/students/${student.id}/allocate`, { bedId: v.bedId, note: v.note, ...(v.monthlyRent !== undefined ? { monthlyRent: v.monthlyRent } : {}) })}
      success="Bed updated"
      submitLabel="Confirm"
    />
  );
}

function CheckoutSheet({ student, onClose }: { student: any; onClose: () => void }) {
  const [leavingDate, setLeavingDate] = useState(student.expectedCheckoutDate ?? todayIST());
  const [charge, setCharge] = useState({ description: '', amount: '' });
  const [damage, setDamage] = useState({ description: '', amount: '' });
  const [statement, setStatement] = useState<any>(null);
  const [error, setError] = useState('');
  const line = (row: { description: string; amount: string }) => (row.description || row.amount ? [{ description: row.description, amount: toPaise(row.amount || 0) }] : []);
  const payload = () => ({ leavingDate, charges: line(charge), damages: line(damage) });
  useEffect(() => {
    setStatement(null);
    setError('');
    const timer = setTimeout(() => api.post(`/students/${student.id}/checkout/preview`, payload()).then((r) => setStatement(r.statement)).catch((e) => setError(e.message)), 400);
    return () => clearTimeout(timer);
    // The preview follows every edit to the form.
  }, [leavingDate, charge.description, charge.amount, damage.description, damage.amount]);
  const confirm = useAction(() => api.post(`/students/${student.id}/checkout`, payload()), { success: `${student.name} checked out`, onDone: onClose });
  return (
    <Sheet title={`Check out ${student.name}`} onClose={onClose}>
      <Input label="Leaving date" value={leavingDate} onChangeText={setLeavingDate} hint="Format: YYYY-MM-DD" />
      <Input label="Pending charge (optional)" value={charge.description} onChangeText={(v) => setCharge({ ...charge, description: v })} placeholder="Description" />
      <Input value={charge.amount} onChangeText={(v) => setCharge({ ...charge, amount: v })} placeholder="₹" keyboardType="decimal-pad" />
      <Input label="Damage (optional)" value={damage.description} onChangeText={(v) => setDamage({ ...damage, description: v })} placeholder="Description" />
      <Input value={damage.amount} onChangeText={(v) => setDamage({ ...damage, amount: v })} placeholder="₹" keyboardType="decimal-pad" />
      <Card title="Settlement">
        {error ? <Notice tone="bad">{error}</Notice> : null}
        {!statement && !error ? <Muted>Calculating…</Muted> : null}
        {statement && (
          <View style={{ gap: 10 }}>
            <KV items={[
              [`Final rent (${statement.occupiedDays} days)`, inr(statement.finalRent)], ['Unpaid on invoices', inr(statement.outstanding)], ['Deposit held', inr(statement.depositHeld)],
              ['Advance balance', inr(statement.advanceBalance)], ['Paid from advance', inr(statement.advanceUsed)], ['Paid from deposit', inr(statement.depositUsedForDues)],
            ]} />
            <Notice tone={statement.amountDue > 0 ? 'bad' : 'good'}>{statement.amountDue > 0 ? `Student still owes ${inr(statement.amountDue)}` : `Refund to student: ${inr(statement.refundable)}`}</Notice>
          </View>
        )}
      </Card>
      <Muted>Confirming releases the bed, archives the student and ends their login. It can't be undone.</Muted>
      <Btn kind="danger" title={confirm.isPending ? 'Checking out…' : 'Confirm checkout'} disabled={!statement || confirm.isPending} onPress={() => confirm.mutate()} />
    </Sheet>
  );
}

function DepositSheet({ student, settled, onClose }: { student: any; settled: boolean; onClose: () => void }) {
  const { can } = useAuth();
  const [form, setForm] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['student', student.id, 'deposit'], queryFn: () => api.get(`/students/${student.id}/deposit`) });
  const d = query.data;
  return (
    <Sheet title={`${student.name}: deposit`} onClose={onClose}>
      {d && (
        <>
          <KV items={[['Agreed', inr(d.agreed)], ['Received', inr(d.received)], ['Deductions & refunds', inr(d.used)], [student.status === 'checked_out' ? 'Still to refund' : 'Refundable now', inr(Math.max(0, d.refundable))]]} />
          <Row>
            {can('payments') && student.status !== 'checked_out' && <Btn small kind="primary" title="Record payment" onPress={() => setForm('pay')} />}
            {can('payments') && <Btn small title="Deduction or refund" onPress={() => setForm('tx')} />}
            <ShareBtn path={`/students/${student.id}/deposit/statement.pdf`} filename="deposit-statement.pdf" label="Statement" />
            {settled && <ShareBtn path={`/students/${student.id}/settlement.pdf`} filename="settlement.pdf" label="Settlement" />}
          </Row>
          {d.payments.map((p: any) => <ListRow key={p.id} title={`Received · ${formatDate(p.paymentDate)}`} right={inr(p.approvedAmount ?? p.amount)} badge={<Status value={p.status} />} />)}
          {d.transactions.map((t: any) => <ListRow key={t.id} title={`${DEPOSIT_TX_LABELS[t.type as DepositTxType]} · ${formatDate(t.date)}`} sub={t.description} right={`-${inr(t.amount)}`} />)}
        </>
      )}
      {form === 'pay' && (
        <FormSheet
          title="Record deposit payment"
          onClose={() => setForm(null)}
          initial={{ amount: Math.max(0, d.agreed - d.received), paymentDate: todayIST(), method: 'cash' }}
          fields={[{ name: 'amount', label: 'Amount', type: 'money', required: true }, { name: 'paymentDate', label: 'Date', type: 'date', required: true }, { name: 'method', label: 'Method', type: 'select', required: true, options: methodOptions }, { name: 'utr', label: 'UTR / reference' }]}
          submit={(v) => api.post('/payments', { ...v, studentId: student.id, kind: 'deposit' })}
          success="Deposit recorded and receipt generated"
        />
      )}
      {form === 'tx' && (
        <FormSheet
          title="Deposit transaction"
          onClose={() => setForm(null)}
          initial={{ date: todayIST() }}
          fields={[
            { name: 'type', label: 'Type', type: 'select', required: true, options: DEPOSIT_TX_TYPES.filter((t) => t !== 'outstanding_adjustment').map((t) => [t, DEPOSIT_TX_LABELS[t]] as [string, string]) },
            { name: 'amount', label: 'Amount', type: 'money', required: true, hint: `Up to ${inr(Math.max(0, d.refundable))}` },
            { name: 'date', label: 'Date', type: 'date', required: true },
            { name: 'description', label: 'Description' },
          ]}
          submit={(v) => api.post(`/students/${student.id}/deposit/transactions`, v)}
          success="Saved"
        />
      )}
    </Sheet>
  );
}

// --- Rooms ----------------------------------------------------------------------------------------

export function RoomsScreen({ navigation }: any) {
  const { propertyId, me, can } = useAuth();
  const [picked, setPicked] = useState(me?.properties[0]?.id ?? '');
  const active = propertyId || picked;
  const [dialog, setDialog] = useState<any>(null);
  const query = useQuery({ queryKey: ['structure', active], queryFn: () => api.get('/structure', { propertyId: active }), enabled: !!active });
  const edit = can('rooms');
  return (
    <Screen query={query}>
      {!propertyId && me && me.properties.length > 1 && <Chips value={picked} onChange={setPicked} options={me.properties.map((p) => [p.id, p.name] as [string, string])} />}
      <Load query={query}>
        {(d: any) => (
          <>
            <Tiles>
              <Tile label="Rooms" value={d.summary.rooms} />
              <Tile label="Occupied" value={`${d.summary.occupied} of ${d.summary.beds}`} />
              <Tile label="Vacant" value={d.summary.vacant} tone="good" />
              <Tile label="Maintenance" value={d.summary.maintenance} tone={d.summary.maintenance ? 'warn' : undefined} />
            </Tiles>
            {edit && <Btn kind="primary" title="Add building" onPress={() => setDialog({ type: 'building' })} />}
            {d.buildings.map((b: any) => (
              <Card key={b.id} title={b.name} right={edit ? <Btn small title="Add floor" onPress={() => setDialog({ type: 'floor', buildingId: b.id })} /> : undefined}>
                {b.floors.map((f: any) => (
                  <View key={f.id} style={{ gap: 8, marginBottom: 10 }}>
                    <Row between><Text style={s.rowTitle}>{f.name}</Text>{edit && <Btn small title="Add room" onPress={() => setDialog({ type: 'room', floorId: f.id })} />}</Row>
                    {f.rooms.map((room: any) => (
                      <View key={room.id} style={{ gap: 6, borderTopWidth: 1, borderTopColor: c.line, paddingTop: 8 }}>
                        <Row between>
                          <Text style={s.rowTitle}>Room {room.number}</Text>
                          <Muted>{room.beds.filter((x: any) => x.status === 'occupied').length} of {room.beds.length} occupied</Muted>
                        </Row>
                        <Row>
                          {room.beds.map((bed: any) => (
                            <Pressable key={bed.id} onPress={() => (bed.student ? navigation.navigate('StudentDetail', { id: bed.student.id }) : edit && setDialog({ type: 'bed', bed, room }))} style={{ borderWidth: 1, borderColor: c.line, borderRadius: 8, padding: 8, minWidth: 104, backgroundColor: bed.status === 'vacant' ? c.greenSoft : bed.status === 'maintenance' ? c.amberSoft : c.surface }}>
                              <Text style={s.rowTitle}>Bed {bed.number}</Text>
                              <Muted>{bed.student?.name ?? BED_STATUS_LABELS[bed.status as keyof typeof BED_STATUS_LABELS]}</Muted>
                              <Muted>{inr(bed.rent)}</Muted>
                            </Pressable>
                          ))}
                          {edit && <Btn small title="Add bed" onPress={() => setDialog({ type: 'addBed', room })} />}
                        </Row>
                      </View>
                    ))}
                  </View>
                ))}
                {b.floors.length === 0 && <Muted>No floors yet.</Muted>}
              </Card>
            ))}
            {d.buildings.length === 0 && <Card><Empty title="Add a building, then its floors and rooms" /></Card>}
          </>
        )}
      </Load>
      {dialog?.type === 'building' && <FormSheet title="Add building" onClose={() => setDialog(null)} initial={{ name: 'Main block' }} fields={[{ name: 'name', label: 'Building name', required: true }]} submit={(v) => api.post('/buildings', { ...v, propertyId: active })} success="Building added" />}
      {dialog?.type === 'floor' && <FormSheet title="Add floor" onClose={() => setDialog(null)} fields={[{ name: 'name', label: 'Floor name', required: true }]} submit={(v) => api.post('/floors', { ...v, buildingId: dialog.buildingId })} success="Floor added" />}
      {dialog?.type === 'room' && <FormSheet title="Add room" onClose={() => setDialog(null)} initial={{ capacity: 2 }} fields={[{ name: 'number', label: 'Room number', required: true }, { name: 'capacity', label: 'Capacity (beds)', type: 'number', required: true }, { name: 'defaultRent', label: 'Rent per bed', type: 'money', required: true }]} submit={(v) => api.post('/rooms', { ...v, floorId: dialog.floorId })} success="Room added with its beds" />}
      {dialog?.type === 'addBed' && <FormSheet title={`Add a bed to room ${dialog.room.number}`} onClose={() => setDialog(null)} initial={{ rent: dialog.room.defaultRent }} fields={[{ name: 'number', label: 'Bed number', required: true }, { name: 'rent', label: 'Rent', type: 'money', required: true }]} submit={(v) => api.post(`/rooms/${dialog.room.id}/beds`, v)} success="Bed added" />}
      {dialog?.type === 'bed' && (
        <FormSheet
          title={`Room ${dialog.room.number}, bed ${dialog.bed.number}`}
          onClose={() => setDialog(null)}
          initial={dialog.bed}
          fields={[{ name: 'number', label: 'Bed number', required: true }, { name: 'rent', label: 'Rent', type: 'money', required: true }, { name: 'status', label: 'Status', type: 'select', required: true, options: BED_STATUSES.filter((x) => x !== 'occupied').map((x) => [x, BED_STATUS_LABELS[x]] as [string, string]) }]}
          submit={(v) => api.patch(`/beds/${dialog.bed.id}`, v)}
          success="Bed updated"
        />
      )}
    </Screen>
  );
}

// --- Properties -----------------------------------------------------------------------------------

export function PropertiesScreen() {
  const { me, refresh } = useAuth();
  const [dialog, setDialog] = useState<any>(null);
  const [qr, setQr] = useState<string | null | undefined>(undefined);
  const [photo, setPhoto] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['properties'], queryFn: () => api.get('/properties') });
  return (
    <Screen query={query}>
      {me?.user.role === 'owner' && <Btn kind="primary" title="Add property" onPress={() => setDialog({ type: 'profile', property: null })} />}
      {me?.user.role === 'owner' && me.properties.length === 0 && <Notice>Welcome! Add your first PG to get started.</Notice>}
      <Load query={query}>
        {(d: any) => d.properties.map((p: any) => (
          <Card key={p.id} title={p.name} right={<Status value="assigned" label={PROPERTY_TYPE_LABELS[p.type]} />}>
            <KV items={[['Address', p.address], ['Phone', p.phone], ['Floors', p.floorsCount], ['Food', p.foodAvailable ? 'Available' : 'Not available'], ['Rent due', `Day ${p.rentDueDay}`], ['UPI ID', p.upiId]]} />
            <Row style={{ marginTop: 10 }}>
              <Btn small title="Edit profile" onPress={() => setDialog({ type: 'profile', property: p })} />
              <Btn small title="Payment & rent settings" onPress={() => { setQr(undefined); setDialog({ type: 'settings', property: p }); }} />
            </Row>
          </Card>
        ))}
      </Load>
      {dialog?.type === 'profile' && (
        <FormSheet
          title={dialog.property ? 'Edit property' : 'Add property'}
          onClose={() => setDialog(null)}
          initial={dialog.property ?? { type: 'boys', floorsCount: 1 }}
          fields={[
            { name: 'name', label: 'PG name', required: true }, { name: 'address', label: 'Property address', type: 'textarea', required: true }, { name: 'city', label: 'City' },
            { name: 'phone', label: 'Contact number', type: 'tel', required: true }, { name: 'email', label: 'Property email', type: 'email' },
            { name: 'type', label: 'Property type', type: 'select', required: true, options: PROPERTY_TYPES.map((t) => [t, PROPERTY_TYPE_LABELS[t]] as [string, string]) },
            { name: 'floorsCount', label: 'Number of floors', type: 'number', required: true }, { name: 'facilities', label: 'Facilities', type: 'tags', hint: 'Separate with commas' },
            { name: 'foodAvailable', label: 'Food is available', type: 'switch' }, { name: 'foodDetails', label: 'Food details and timings', type: 'textarea' }, { name: 'rules', label: 'PG rules and regulations', type: 'textarea' },
            { name: 'checkinPolicy', label: 'Check-in policy', type: 'textarea' }, { name: 'checkoutPolicy', label: 'Checkout policy', type: 'textarea' }, { name: 'ownerDetails', label: 'Owner details', type: 'textarea' },
          ]}
          submit={(v) => {
            const body = { ...v, floorsCount: v.floorsCount ?? 1, photoFileIds: [...(dialog.property?.photoFileIds ?? []), ...(photo ? [photo] : [])] };
            return dialog.property ? api.patch(`/properties/${dialog.property.id}`, body) : api.post('/properties', body);
          }}
          onDone={() => { setPhoto(null); void refresh(); }}
          success="Property saved"
        >
          <FilePick label="Add a property photo" visibility="tenant" onUploaded={setPhoto} />
        </FormSheet>
      )}
      {dialog?.type === 'settings' && (
        <FormSheet
          title="Payment & rent settings"
          onClose={() => setDialog(null)}
          initial={dialog.property}
          fields={[
            { name: 'upiId', label: 'UPI ID' }, { name: 'upiAccountHolder', label: 'Account holder name' }, { name: 'paymentInstructions', label: 'Payment instructions', type: 'textarea' },
            { name: 'paymentSubmissionsEnabled', label: 'Let students submit UPI payments', type: 'switch' }, { name: 'rentDueDay', label: 'Rent due day', type: 'number', required: true }, { name: 'invoiceDay', label: 'Generate invoices on day', type: 'number', required: true, hint: '1 to 28' },
            { name: 'autoGenerateInvoices', label: 'Generate monthly invoices automatically', type: 'switch' },
            { name: 'prorationRule', label: 'Mid-month joining and checkout rent', type: 'select', required: true, options: PRORATION_RULES.map((r) => [r, PRORATION_LABELS[r]] as [string, string]) },
            { name: 'lateFeeAmount', label: 'Late fee', type: 'money' }, { name: 'lateFeeAfterDays', label: 'Days after the due date', type: 'number' }, { name: 'autoApplyLateFee', label: 'Apply late fees automatically', type: 'switch' },
            { name: 'requireIdProof', label: 'Students must enter an identity number', type: 'switch' }, { name: 'expenseApprovalEnabled', label: 'Staff expenses need owner approval', type: 'switch' },
          ]}
          submit={(v) => api.patch(`/properties/${dialog.property.id}/settings`, { ...v, upiId: v.upiId ?? '', lateFeeAmount: v.lateFeeAmount ?? 0, upiQrFileId: qr === undefined ? dialog.property.upiQrFileId : qr })}
          success="Settings saved"
          intro={<Notice>Students pay you directly by UPI. Money only counts as collected after you verify it against your bank statement.</Notice>}
        >
          <FilePick label="UPI QR code" visibility="tenant" onUploaded={setQr} />
          {dialog.property.upiQrFileId && qr === undefined && <SecureImage id={dialog.property.upiQrFileId} height={160} />}
        </FormSheet>
      )}
    </Screen>
  );
}
