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
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Linking, Share, Text, View } from 'react-native';
import { api } from '../api';
import { useAuth } from '../auth';
import { Body, Btn, c, Card, Chips, Empty, FilePick, Form, FormSheet, H, Input, inr, KV, ListRow, Load, Muted, Notice, notifyUser, Row, s, Screen, SecureImage, ShareBtn, Status, Tile, Tiles, useAction } from '../ui';

const toOption = (x: string) => [x, x] as [string, string];

export function StudentDashboard({ navigation }: any) {
  const { me } = useAuth();
  const query = useQuery({ queryKey: ['portal', 'dashboard'], queryFn: () => api.get('/portal/dashboard') });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => (
          <>
            <View><H>Hello, {d.student.name.split(' ')[0]}</H><Muted>{d.pgName}</Muted></View>
            {!me?.student?.profileCompletedAt && !d.profileComplete && <Notice tone="warn">Your profile isn't complete yet. Complete it so your PG can activate your account.</Notice>}
            {!d.profileComplete && <Btn title="Complete my profile" kind="primary" onPress={() => navigation.navigate('Profile')} />}
            <Tiles>
              <Tile label="Outstanding" value={inr(d.outstanding)} tone={d.outstanding ? 'bad' : 'good'} onPress={() => navigation.navigate('Rent')} />
              <Tile label="Monthly rent" value={inr(d.student.monthlyRent)} />
              <Tile label="Room" value={d.room?.roomNumber ?? '—'} note={d.room ? `Bed ${d.room.bedNumber}` : undefined} onPress={() => navigation.navigate('Room')} />
              <Tile label="Advance balance" value={inr(d.advanceBalance)} />
              <Tile label="Deposit held" value={inr(Math.max(0, d.deposit.held))} />
            </Tiles>
            {d.pendingProofs.length > 0 && <Notice>{d.pendingProofs.length} payment{d.pendingProofs.length > 1 ? 's are' : ' is'} waiting for your PG to verify. Your receipt appears once approved.</Notice>}
            <Card title="Rent to pay">
              {d.openInvoices.length === 0 && <Empty title="You're all paid up" />}
              {d.openInvoices.map((i: any) => <ListRow key={i.id} title={formatPeriod(i.period)} sub={`Due ${formatDate(i.dueDate)}`} right={inr(i.total - i.paid)} badge={<Status value={i.status} />} onPress={() => navigation.navigate('InvoiceView', { id: i.id })} />)}
            </Card>
            <Card title="Announcements">
              {d.announcements.length === 0 && <Empty title="Nothing new" />}
              {d.announcements.map((a: any) => <ListRow key={a.id} title={a.title} sub={a.body} />)}
            </Card>
          </>
        )}
      </Load>
    </Screen>
  );
}

export function StudentMore({ navigation }: any) {
  const items: [string, string][] = [['My profile', 'Profile'], ['My room', 'Room'], ['Payment history', 'StudentPayments'], ['Download receipts', 'StudentReceipts'], ['Announcements', 'StudentAnnouncements'], ['Notifications', 'Notifications'], ['Account settings', 'Account']];
  return <Screen><Card>{items.map(([label, screen]) => <ListRow key={screen} title={label} onPress={() => navigation.navigate(screen)} right="›" />)}</Card></Screen>;
}

export function ProfileScreen({ navigation }: any) {
  const { refresh } = useAuth();
  const query = useQuery({ queryKey: ['portal', 'profile'], queryFn: () => api.get('/portal/profile') });
  return (
    <Screen query={query}>
      <Muted>Your PG can see these details. Identity numbers are stored encrypted.</Muted>
      <Load query={query}>
        {(d: any) => (
          <Card>
            <Form
              initial={d.student}
              fields={[
                { name: 'name', label: 'Full name', required: true },
                { name: 'dob', label: 'Date of birth', type: 'date', required: true },
                { name: 'gender', label: 'Gender', type: 'select', required: true, options: GENDERS.map(toOption) },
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
                { name: 'aadhaar', label: 'Aadhaar number', type: 'tel', required: d.requireIdProof && !d.student.hasAadhaar && !d.student.hasAltId, hint: d.aadhaarMasked ? `Saved: ${d.aadhaarMasked}. Leave blank to keep it.` : d.requireIdProof ? 'Your PG requires an Aadhaar or another ID.' : undefined },
                { name: 'altIdType', label: 'Alternative ID type', type: 'select', options: ID_TYPES.map(toOption) },
                { name: 'altIdNumber', label: 'Alternative ID number', hint: d.altIdMasked ? `Saved: ${d.altIdMasked}. Leave blank to keep it.` : undefined },
              ]}
              submit={(v) => api.patch('/portal/profile', Object.fromEntries(Object.entries(v).map(([k, value]) => [k, value ?? undefined])))}
              onDone={async () => { await refresh(); notifyUser('Profile saved'); navigation.goBack(); }}
              submitLabel="Save profile"
            />
          </Card>
        )}
      </Load>
    </Screen>
  );
}

export function RoomScreen() {
  const query = useQuery({ queryKey: ['portal', 'room'], queryFn: () => api.get('/portal/room') });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => (
          <>
            <Card title="Allocation">
              {d.room ? <KV items={[['Room', d.room.roomNumber], ['Bed', d.room.bedNumber], ['Floor', d.room.floorName], ['Building', d.room.buildingName], ['Capacity', `${d.room.capacity} beds`], ['Joining date', formatDate(d.joiningDate)], ['Monthly rent', inr(d.monthlyRent)]]} /> : <Body>No bed is allocated yet. Please contact your PG.</Body>}
            </Card>
            <Card title="Check-in history">{d.history.map((a: any) => <ListRow key={a.id} title={`Room ${a.roomNumber}, bed ${a.bedNumber}`} sub={`${formatDate(a.fromDate)} → ${a.toDate ? formatDate(a.toDate) : 'now'}`} />)}</Card>
            <Card title={d.property.name}>
              <KV items={[['Address', d.property.address], ['Phone', d.property.phone], ['Facilities', d.property.facilities.join(', ')], ['Food', d.property.foodAvailable ? d.property.foodDetails || 'Available' : 'Not available'], ['Rules', d.property.rules], ['Check-in policy', d.property.checkinPolicy], ['Checkout policy', d.property.checkoutPolicy]]} />
            </Card>
          </>
        )}
      </Load>
    </Screen>
  );
}

export function RentScreen({ navigation }: any) {
  const query = useQuery({ queryKey: ['portal', 'invoices'], queryFn: () => api.get('/portal/invoices') });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => (
          <Card title="Rent & invoices">
            {d.invoices.length === 0 && <Empty title="No invoices yet" />}
            {d.invoices.map((i: any) => <ListRow key={i.id} title={formatPeriod(i.period)} sub={`Due ${formatDate(i.dueDate)} · Total ${inr(i.total)}`} right={i.status === 'cancelled' ? '—' : inr(i.total - i.paid)} badge={<Status value={i.status} />} onPress={() => navigation.navigate('InvoiceView', { id: i.id })} />)}
          </Card>
        )}
      </Load>
    </Screen>
  );
}

export function InvoiceViewScreen({ route, navigation }: any) {
  const { id } = route.params;
  const query = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get(`/invoices/${id}`) });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => {
          const i = d.invoice;
          const balance = i.total - i.paid;
          return (
            <>
              <Row between><View><H>{formatPeriod(i.period)}</H><Muted>{i.number} · Due {formatDate(i.dueDate)}</Muted></View><Status value={i.status} /></Row>
              <Row>
                {['unpaid', 'partial', 'overdue'].includes(i.status) && <Btn kind="primary" title={`Pay ${inr(balance)}`} onPress={() => navigation.navigate('Pay', { invoiceId: id })} />}
                <ShareBtn small={false} path={`/invoices/${id}/statement.pdf`} filename={`${i.number}.pdf`} label="Statement PDF" />
              </Row>
              <Card title="Charges">
                {d.items.map((item: any) => <ListRow key={item.id} title={item.description} sub={INVOICE_ITEM_LABELS[item.type as InvoiceItemType]} right={inr(item.amount)} />)}
                <ListRow title="Total" right={inr(i.total)} />
                <ListRow title="Paid" right={inr(i.paid)} />
                <ListRow title="Balance" right={inr(Math.max(0, balance))} />
                {i.broughtForward > 0 && <Muted>You also had {inr(i.broughtForward)} unpaid from earlier invoices when this was issued. Those are shown separately.</Muted>}
              </Card>
              <Card title="Payments">
                {d.payments.length === 0 && <Empty title="No payments yet" />}
                {d.payments.map((p: any) => <ListRow key={p.id} title={formatDate(p.paymentDate)} sub={`${PAYMENT_METHOD_LABELS[p.method]}${p.utr ? ` · ${p.utr}` : ''}${p.rejectionReason ? `\n${p.rejectionReason}` : ''}`} right={inr(p.approvedAmount ?? p.amount)} badge={<Status value={p.status} />} />)}
              </Card>
            </>
          );
        }}
      </Load>
    </Screen>
  );
}

export function PayScreen({ route, navigation }: any) {
  const info = useQuery({ queryKey: ['portal', 'payment-info'], queryFn: () => api.get('/portal/payment-info') });
  const invoices = useQuery({ queryKey: ['portal', 'invoices'], queryFn: () => api.get('/portal/invoices') });
  const [kind, setKind] = useState('rent');
  const [invoiceId, setInvoiceId] = useState<string>(route?.params?.invoiceId ?? '');
  const [amount, setAmount] = useState('');
  const [utr, setUtr] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayIST());
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const open = (invoices.data?.invoices ?? []).filter((i: any) => ['unpaid', 'partial', 'overdue'].includes(i.status));
  const selected = open.find((i: any) => i.id === (route?.params?.invoiceId && !invoiceId ? route.params.invoiceId : invoiceId)) ?? (kind === 'rent' ? open[0] : undefined);
  const balance = selected ? selected.total - selected.paid : 0;
  const shownAmount = amount || (kind === 'rent' && balance ? String(balance / 100) : '');
  const submit = useAction(
    () => api.post('/portal/payments', { kind, invoiceId: kind === 'rent' ? selected?.id : null, amount: toPaise(shownAmount), utr, paymentDate, screenshotFileId: screenshot }),
    { success: 'Submitted. Your PG will verify it against their bank statement.', onDone: () => { setUtr(''); setAmount(''); setScreenshot(null); navigation.navigate('StudentPayments'); } },
  );
  const send = () => {
    const missing: Record<string, string> = {};
    if (kind === 'rent' && !selected) missing.invoice = 'You have no unpaid invoice. Choose advance instead.';
    if (!shownAmount) missing.amount = 'Enter the amount paid';
    if (!utr.trim()) missing.utr = 'Enter the UTR/reference number';
    if (!screenshot) missing.screenshot = 'Upload the payment screenshot';
    setErrors(missing);
    if (!Object.keys(missing).length) submit.mutate();
  };
  return (
    <Screen query={info}>
      <Load query={info}>
        {(p: any) => (
          <>
            {!p.paymentSubmissionsEnabled && <Notice tone="warn">Your PG isn't accepting payment submissions here right now. Please talk to the manager.</Notice>}
            <Card title="Step 1: Pay by UPI">
              <View style={{ gap: 10 }}>
                <Muted>Pay {p.upiAccountHolder ?? p.pgName} using PhonePe, Google Pay, Paytm or any UPI app.</Muted>
                {p.upiQrFileId && <SecureImage id={p.upiQrFileId} height={220} />}
                {p.upiId ? (
                  <>
                    <View><Muted>UPI ID</Muted><Text style={s.rowTitle} selectable>{p.upiId}</Text></View>
                    <Row>
                      <Btn small title="Copy UPI ID" onPress={async () => { await Clipboard.setStringAsync(p.upiId); notifyUser('UPI ID copied'); }} />
                      <Btn small kind="primary" title="Open UPI app" onPress={() => Linking.openURL(`upi://pay?pa=${encodeURIComponent(p.upiId)}&pn=${encodeURIComponent(p.upiAccountHolder ?? p.pgName)}${shownAmount ? `&am=${encodeURIComponent(shownAmount)}` : ''}&cu=INR`).catch(() => notifyUser('No UPI app found', 'Copy the UPI ID and pay from your banking app.'))} />
                    </Row>
                  </>
                ) : !p.upiQrFileId && <Notice tone="warn">Your PG hasn't added its UPI details yet. Please ask the manager how to pay.</Notice>}
                {p.paymentInstructions ? <Muted>{p.paymentInstructions}</Muted> : null}
              </View>
            </Card>
            <Card title="Step 2: Submit for verification">
              <View style={{ gap: 12 }}>
                <View style={{ gap: 5 }}>
                  <Text style={s.label}>This payment is for</Text>
                  <Chips value={kind} onChange={(v) => { setKind(v); setAmount(''); }} options={[['rent', PAYMENT_KIND_LABELS.rent], ['advance', PAYMENT_KIND_LABELS.advance], ['deposit', PAYMENT_KIND_LABELS.deposit]]} />
                </View>
                {kind === 'rent' && (
                  <View style={{ gap: 5 }}>
                    <Text style={s.label}>Invoice</Text>
                    {open.length === 0 ? <Muted>No unpaid invoices</Muted> : <Chips value={selected?.id ?? ''} onChange={(v) => { setInvoiceId(v); setAmount(''); }} options={open.map((i: any) => [i.id, `${formatPeriod(i.period)}: ${inr(i.total - i.paid)}`] as [string, string])} />}
                    {errors.invoice ? <Text style={{ color: c.red, fontSize: 12.5 }}>{errors.invoice}</Text> : null}
                  </View>
                )}
                <Input label="Amount paid" value={shownAmount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="₹" error={errors.amount} />
                <Input label="UTR / reference number" value={utr} onChangeText={setUtr} autoCapitalize="characters" hint="The 12-digit number in your UPI app's payment details" error={errors.utr} />
                <Input label="Payment date" value={paymentDate} onChangeText={setPaymentDate} hint="Format: YYYY-MM-DD" />
                <View>
                  <FilePick label="Payment screenshot" required onUploaded={setScreenshot} />
                  {errors.screenshot ? <Text style={{ color: c.red, fontSize: 12.5, marginTop: 4 }}>{errors.screenshot}</Text> : null}
                </View>
                <Btn kind="primary" title={submit.isPending ? 'Submitting…' : 'Submit for verification'} disabled={submit.isPending || !p.paymentSubmissionsEnabled} onPress={send} />
                <Muted>Your PG checks this against their bank statement. A receipt is generated after they approve it.</Muted>
              </View>
            </Card>
          </>
        )}
      </Load>
    </Screen>
  );
}

export function StudentPaymentsScreen({ navigation }: any) {
  const query = useQuery({ queryKey: ['portal', 'payments'], queryFn: () => api.get('/portal/payments') });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => (
          <Card title="Payment history">
            {d.payments.length === 0 && <Empty title="No payments yet" />}
            {d.payments.map((p: any) => (
              <ListRow
                key={p.id}
                title={p.kind === 'rent' ? formatPeriod(p.invoicePeriod) : PAYMENT_KIND_LABELS[p.kind as PaymentKind]}
                sub={`${formatDate(p.paymentDate)} · ${PAYMENT_METHOD_LABELS[p.method]}${p.utr ? `\nUTR ${p.utr}` : ''}${p.rejectionReason ? `\nReason: ${p.rejectionReason}` : ''}${p.receiptNumber ? `\nReceipt ${p.receiptNumber}` : ''}`}
                right={inr(p.approvedAmount ?? p.amount)}
                badge={<Status value={p.status} />}
                onPress={p.receiptId ? () => navigation.navigate('ReceiptView', { id: p.receiptId }) : undefined}
              />
            ))}
          </Card>
        )}
      </Load>
    </Screen>
  );
}

export function StudentReceiptsScreen({ navigation }: any) {
  const [q, setQ] = useState('');
  const query = useQuery({ queryKey: ['portal', 'receipts', q], queryFn: () => api.get('/receipts', { q }) });
  return (
    <Screen query={query}>
      <Input placeholder="Search by receipt number" value={q} onChangeText={setQ} />
      <Load query={query}>
        {(d: any) => (
          <Card>
            {d.receipts.length === 0 && <Empty title="A receipt appears when your PG approves a payment" />}
            {d.receipts.map((r: any) => <ListRow key={r.id} title={r.number} sub={formatDate(r.snapshot.paymentDate)} right={inr(r.snapshot.amount)} badge={r.voidedAt ? <Status value="rejected" label="Void" /> : undefined} onPress={() => navigation.navigate('ReceiptView', { id: r.id })} />)}
          </Card>
        )}
      </Load>
    </Screen>
  );
}

export function ReceiptViewScreen({ route }: any) {
  const { id } = route.params;
  const query = useQuery({ queryKey: ['receipt', id], queryFn: () => api.get(`/receipts/${id}`) });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => {
          const r = d.receipt;
          const t = r.snapshot;
          const summary = `Receipt ${r.number}: ${inr(t.amount)} received from ${t.studentName} on ${formatDate(t.paymentDate)} by ${t.pgName}.`;
          return (
            <>
              {r.voidedAt && <Notice tone="bad">This receipt is void: {r.voidReason}</Notice>}
              <Card title={t.pgName}>
                <View style={{ gap: 10 }}>
                  <Muted>{t.propertyAddress}{'\n'}{t.propertyPhone}</Muted>
                  <KV items={[
                    ['Receipt', r.number], ['Payment date', formatDate(t.paymentDate)], ['Student', t.studentName], ['Room', `${t.roomNumber} (bed ${t.bedNumber})`],
                    ['Towards', t.invoicePeriod ? `${PAYMENT_KIND_LABELS[t.kind as PaymentKind]} for ${formatPeriod(t.invoicePeriod)}` : PAYMENT_KIND_LABELS[t.kind as PaymentKind]],
                    ['Invoice', t.invoiceNumber], ['Method', PAYMENT_METHOD_LABELS[t.method]], ['UTR / reference', t.utr], ['Outstanding', inr(t.outstandingBalance)], ['Issued by', `${t.ownerName}, ${t.pgName}`],
                  ]} />
                  <Notice tone="good">Amount received: {inr(t.amount)}</Notice>
                </View>
              </Card>
              <Row>
                <ShareBtn small={false} path={`/receipts/${id}/pdf`} filename={`${r.number}.pdf`} label="Download or print PDF" />
                <Btn title="Share details" onPress={() => Share.share({ message: summary })} />
              </Row>
            </>
          );
        }}
      </Load>
    </Screen>
  );
}

export function StudentComplaintsScreen({ navigation }: any) {
  const [adding, setAdding] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['portal', 'complaints'], queryFn: () => api.get('/portal/complaints') });
  return (
    <Screen query={query}>
      <Btn kind="primary" title="New complaint" onPress={() => { setPhoto(null); setAdding(true); }} />
      <Load query={query}>
        {(d: any) => (
          <Card>
            {d.complaints.length === 0 && <Empty title="No complaints" />}
            {d.complaints.map((x: any) => <ListRow key={x.id} title={x.category} sub={`${x.description.slice(0, 90)}\n${formatDate(x.createdAt)}`} badge={<Status value={x.status} />} onPress={() => navigation.navigate('ComplaintView', { id: x.id })} />)}
          </Card>
        )}
      </Load>
      {adding && (
        <FormSheet
          title="New complaint"
          onClose={() => setAdding(false)}
          fields={[
            { name: 'category', label: 'Category', type: 'select', required: true, options: COMPLAINT_CATEGORIES.map(toOption) },
            { name: 'description', label: 'What is the problem?', type: 'textarea', required: true },
          ]}
          submit={(v) => api.post('/portal/complaints', { ...v, photoFileId: photo })}
          success="Complaint submitted"
          submitLabel="Submit"
        >
          <FilePick label="Photo" onUploaded={setPhoto} />
        </FormSheet>
      )}
    </Screen>
  );
}

export function ComplaintViewScreen({ route }: any) {
  const { id } = route.params;
  const [comment, setComment] = useState('');
  const query = useQuery({ queryKey: ['portal', 'complaint', id], queryFn: () => api.get(`/portal/complaints/${id}`) });
  const send = useAction(() => api.post(`/portal/complaints/${id}/comments`, { body: comment }), { onDone: () => setComment('') });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => (
          <>
            <Row between><H>{d.complaint.category}</H><Status value={d.complaint.status} /></Row>
            <Card>
              <View style={{ gap: 10 }}>
                <Body>{d.complaint.description}</Body>
                {d.complaint.photoFileId && <SecureImage id={d.complaint.photoFileId} />}
                {d.complaint.resolution && <Notice tone="good">Resolution: {d.complaint.resolution}</Notice>}
              </View>
            </Card>
            <Card title="Responses">
              {d.comments.length === 0 && <Muted>No responses yet.</Muted>}
              {d.comments.map((m: any) => <ListRow key={m.id} title={m.body} sub={`${m.authorName} · ${formatDate(m.createdAt)}`} />)}
              <View style={{ gap: 8, marginTop: 10 }}>
                <Input value={comment} onChangeText={setComment} placeholder="Add a reply" multiline />
                <Btn small kind="primary" title="Send" disabled={!comment.trim() || send.isPending} onPress={() => send.mutate()} />
              </View>
            </Card>
          </>
        )}
      </Load>
    </Screen>
  );
}

export function StudentAnnouncementsScreen() {
  const query = useQuery({ queryKey: ['portal', 'announcements'], queryFn: () => api.get('/portal/announcements') });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => (
          <>
            {d.announcements.length === 0 && <Card><Empty title="No announcements yet" /></Card>}
            {d.announcements.map((a: any) => (
              <Card key={a.id} title={a.title} right={<Status value="assigned" label={ANNOUNCEMENT_LABELS[a.category as AnnouncementCategory]} />}>
                <Body>{a.body}</Body>
                <View style={{ marginTop: 6 }}><Muted>{formatDate(a.createdAt)}</Muted></View>
              </Card>
            ))}
          </>
        )}
      </Load>
    </Screen>
  );
}
