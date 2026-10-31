import {
  ANNOUNCEMENT_CATEGORIES,
  ANNOUNCEMENT_LABELS,
  COMPLAINT_STATUS_LABELS,
  COMPLAINT_STATUSES,
  EXPENSE_APPROVAL_LABELS,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  formatDate,
  formatPeriod,
  INVOICE_ITEM_LABELS,
  INVOICE_ITEM_TYPES,
  INVOICE_STATUS_LABELS,
  INVOICE_STATUSES,
  monthEnd,
  PAYMENT_KIND_LABELS,
  PAYMENT_KINDS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUSES,
  periodOf,
  PERMISSION_LABELS,
  PERMISSIONS,
  STAFF_ROLE_PRESETS,
  todayIST,
  type AnnouncementCategory,
  type ExpenseCategory,
  type InvoiceItemType,
  type PaymentKind,
  type Permission,
} from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { api } from '../api';
import { useAuth } from '../auth';
import { Body, Btn, Card, Chips, confirmAction, Empty, FilePick, Form, FormSheet, H, Input, inr, KV, ListRow, Load, Muted, Notice, notifyUser, PropertyPicker, Row, s, Screen, SecureImage, Sheet, ShareBtn, Status, Tile, Tiles, useAction } from '../ui';

const methodOptions = PAYMENT_METHODS.map((m) => [m, PAYMENT_METHOD_LABELS[m]] as [string, string]);
const propertyField = (properties: { id: string; name: string }[]) =>
  properties.length > 1 ? [{ name: 'propertyId', label: 'PG', type: 'select' as const, required: true, options: properties.map((p) => [p.id, p.name] as [string, string]) }] : [];

// --- Invoices -------------------------------------------------------------------------------------

export function InvoicesScreen({ navigation, route }: any) {
  const { propertyId, me, can } = useAuth();
  const [status, setStatus] = useState('');
  const [period, setPeriod] = useState(periodOf(todayIST()));
  const [q, setQ] = useState('');
  const [generating, setGenerating] = useState(false);
  const trigger = route?.params?.generate;
  useEffect(() => {
    if (trigger) setGenerating(true);
  }, [trigger]);
  const query = useQuery({ queryKey: ['invoices', propertyId, status, period, q], queryFn: () => api.get('/invoices', { propertyId, status, period, q, limit: 300 }) });
  const lateFees = useAction(async () => {
    let applied = 0;
    for (const id of propertyId ? [propertyId] : me!.properties.map((p) => p.id)) applied += (await api.post('/invoices/apply-late-fees', { propertyId: id })).applied;
    return applied;
  }, { onDone: (n) => notifyUser(n ? `Late fee added to ${n} invoice${n === 1 ? '' : 's'}` : 'No invoices need a late fee right now') });
  return (
    <Screen query={query}>
      <PropertyPicker />
      {can('rent') && <Row><Btn small kind="primary" title="Generate rent" onPress={() => setGenerating(true)} /><Btn small title="Apply late fees" onPress={() => lateFees.mutate()} /></Row>}
      <Input placeholder="Search by student or invoice number" value={q} onChangeText={setQ} />
      <Input label="Month" value={period} onChangeText={setPeriod} placeholder="YYYY-MM" hint="Clear this to see every month" />
      <Chips value={status} onChange={setStatus} options={[['', 'All'], ['open', 'Open'], ...INVOICE_STATUSES.map((x) => [x, INVOICE_STATUS_LABELS[x]] as [string, string])]} />
      <Load query={query}>
        {(d: any) => (
          <>
            <Tiles>
              <Tile label="Invoiced" value={inr(d.sum.total)} note={`${d.total} invoices`} />
              <Tile label="Paid" value={inr(d.sum.paid)} tone="good" />
              <Tile label="Balance" value={inr(d.sum.total - d.sum.paid)} tone={d.sum.total > d.sum.paid ? 'warn' : undefined} />
            </Tiles>
            <Card>
              {d.invoices.length === 0 && <Empty title="No invoices for this view" />}
              {d.invoices.map((i: any) => <ListRow key={i.id} title={i.studentName} sub={`${formatPeriod(i.period)} · Room ${i.roomNumber ?? '—'} · Due ${formatDate(i.dueDate)}`} right={i.status === 'cancelled' ? '—' : inr(i.total - i.paid)} badge={<Status value={i.status} />} onPress={() => navigation.navigate('InvoiceDetail', { id: i.id })} />)}
            </Card>
          </>
        )}
      </Load>
      {generating && (
        <FormSheet
          title="Generate monthly rent"
          onClose={() => setGenerating(false)}
          initial={{ period: periodOf(todayIST()), propertyId: propertyId || me?.properties[0]?.id }}
          fields={[...propertyField(me?.properties ?? []), { name: 'period', label: 'Month', type: 'month', required: true, hint: 'Safe to run more than once. Students already billed for this month are skipped.' }]}
          submit={(v) => api.post('/invoices/generate', { propertyId: v.propertyId ?? me!.properties[0].id, period: v.period })}
          onDone={(r) => notifyUser(`${r.created} invoice${r.created === 1 ? '' : 's'} created, ${r.skipped} skipped`)}
          submitLabel="Generate"
        />
      )}
    </Screen>
  );
}

export function InvoiceDetailScreen({ route, navigation }: any) {
  const { id } = route.params;
  const { can } = useAuth();
  const [dialog, setDialog] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get(`/invoices/${id}`) });
  const history = useQuery({ queryKey: ['invoice', id, 'history', query.data?.student?.id], queryFn: () => api.get(`/students/${query.data.student.id}/rent-history`), enabled: !!query.data });
  const removeItem = useAction((itemId: string) => api.delete(`/invoices/${id}/items/${itemId}`), { success: 'Charge removed' });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => {
          const i = d.invoice;
          const balance = i.total - i.paid;
          const open = i.status !== 'cancelled';
          return (
            <>
              <Row between><View style={{ flex: 1 }}><H>{d.student.name}</H><Muted>{i.number} · {formatPeriod(i.period)} · Due {formatDate(i.dueDate)}</Muted></View><Status value={i.status} /></Row>
              {i.status === 'cancelled' && <Notice tone="bad">Cancelled: {i.cancelReason}</Notice>}
              <Tiles>
                <Tile label="Total" value={inr(i.total)} />
                <Tile label="Paid" value={inr(i.paid)} tone="good" />
                <Tile label="Balance" value={inr(Math.max(0, balance))} tone={balance > 0 ? 'warn' : undefined} />
              </Tiles>
              {i.broughtForward > 0 && <Muted>Earlier unpaid balance when this was issued: {inr(i.broughtForward)}. Those invoices stay open.</Muted>}
              <Row>
                {can('payments') && open && balance > 0 && <Btn small kind="primary" title="Record payment" onPress={() => setDialog('pay')} />}
                {can('payments') && open && balance > 0 && <Btn small title="Apply advance" onPress={() => setDialog('advance')} />}
                {can('rent') && open && <Btn small title="Add charge or discount" onPress={() => setDialog('item')} />}
                <ShareBtn path={`/invoices/${id}/statement.pdf`} filename={`${i.number}.pdf`} label="Statement PDF" />
                {can('rent') && open && i.paid === 0 && <Btn small kind="danger" title="Cancel invoice" onPress={() => setDialog('cancel')} />}
              </Row>
              <Card title="Charges">
                {d.items.map((item: any) => (
                  <ListRow key={item.id} title={item.description} sub={INVOICE_ITEM_LABELS[item.type as InvoiceItemType]} right={inr(item.amount)} onPress={can('rent') && open && item.type !== 'rent' ? () => confirmAction('Remove this charge?', item.description, 'Remove', () => removeItem.mutate(item.id)) : undefined} />
                ))}
              </Card>
              <Card title="Payments">
                {d.payments.length === 0 && <Empty title="No payments yet" />}
                {d.payments.map((p: any) => <ListRow key={p.id} title={formatDate(p.paymentDate)} sub={`${PAYMENT_METHOD_LABELS[p.method]}${p.utr ? ` · ${p.utr}` : ''}`} right={inr(p.approvedAmount ?? p.amount)} badge={<Status value={p.status} />} onPress={() => navigation.navigate('PaymentDetail', { id: p.id })} />)}
              </Card>
              {dialog === 'item' && (
                <FormSheet title="Add to invoice" onClose={() => setDialog(null)} fields={[{ name: 'type', label: 'Type', type: 'select', required: true, options: INVOICE_ITEM_TYPES.filter((t) => t !== 'rent').map((t) => [t, INVOICE_ITEM_LABELS[t]] as [string, string]) }, { name: 'amount', label: 'Amount', type: 'money', required: true }, { name: 'description', label: 'Description' }]} submit={(v) => api.post(`/invoices/${id}/items`, v)} success="Invoice updated" />
              )}
              {dialog === 'cancel' && <FormSheet title={`Cancel ${i.number}?`} onClose={() => setDialog(null)} fields={[{ name: 'reason', label: 'Reason', required: true }]} submit={(v) => api.post(`/invoices/${id}/cancel`, v)} submitLabel="Cancel invoice" success="Invoice cancelled" />}
              {dialog === 'advance' && <FormSheet title="Apply advance" onClose={() => setDialog(null)} initial={{ amount: Math.min(balance, history.data?.advanceBalance ?? 0) }} fields={[{ name: 'amount', label: 'Amount', type: 'money', required: true, hint: `Advance balance: ${inr(history.data?.advanceBalance ?? 0)}` }]} submit={(v) => api.post(`/invoices/${id}/apply-advance`, v)} success="Advance applied" submitLabel="Apply" />}
              {dialog === 'pay' && (
                <FormSheet
                  title="Record payment"
                  onClose={() => setDialog(null)}
                  initial={{ amount: balance, paymentDate: todayIST(), method: 'cash' }}
                  fields={[{ name: 'amount', label: 'Amount received', type: 'money', required: true }, { name: 'paymentDate', label: 'Payment date', type: 'date', required: true }, { name: 'method', label: 'Method', type: 'select', required: true, options: methodOptions }, { name: 'utr', label: 'UTR / reference' }]}
                  submit={(v) => api.post('/payments', { ...v, studentId: d.student.id, kind: 'rent', invoiceId: id })}
                  success="Payment recorded and receipt generated"
                />
              )}
            </>
          );
        }}
      </Load>
    </Screen>
  );
}

// --- Payments -------------------------------------------------------------------------------------

function RecordAnyPayment({ onClose }: { onClose: () => void }) {
  const { propertyId } = useAuth();
  const [studentId, setStudentId] = useState('');
  const [kind, setKind] = useState('rent');
  const [invoiceId, setInvoiceId] = useState('');
  const [q, setQ] = useState('');
  const students = useQuery({ queryKey: ['students', 'pick', propertyId, q], queryFn: () => api.get('/students', { propertyId, q, limit: 30 }) });
  const invoices = useQuery({ queryKey: ['invoices', 'open', studentId], queryFn: () => api.get('/invoices', { studentId, status: 'open' }), enabled: !!studentId && kind === 'rent' });
  return (
    <Sheet title="Record payment" onClose={onClose}>
      <Input label="Find student" value={q} onChangeText={setQ} placeholder="Name, phone or room" />
      <Chips value={studentId} onChange={setStudentId} options={(students.data?.students ?? []).map((x: any) => [x.id, `${x.name}${x.roomNumber ? ` (${x.roomNumber})` : ''}`] as [string, string])} />
      <View style={{ gap: 5 }}><Text style={s.label}>Payment for</Text><Chips value={kind} onChange={setKind} options={PAYMENT_KINDS.map((k) => [k, PAYMENT_KIND_LABELS[k]] as [string, string])} /></View>
      {kind === 'rent' && !!studentId && (
        <View style={{ gap: 5 }}>
          <Text style={s.label}>Invoice</Text>
          {invoices.data?.invoices.length === 0 && <Muted>This student has no unpaid invoices.</Muted>}
          <Chips value={invoiceId} onChange={setInvoiceId} options={(invoices.data?.invoices ?? []).map((i: any) => [i.id, `${formatPeriod(i.period)}: ${inr(i.total - i.paid)}`] as [string, string])} />
        </View>
      )}
      <Form
        initial={{ paymentDate: todayIST(), method: 'cash' }}
        fields={[{ name: 'amount', label: 'Amount received', type: 'money', required: true }, { name: 'paymentDate', label: 'Payment date', type: 'date', required: true }, { name: 'method', label: 'Method', type: 'select', required: true, options: methodOptions }, { name: 'utr', label: 'UTR / reference' }]}
        submit={async (v) => {
          if (!studentId) throw new Error('Select a student');
          return api.post('/payments', { ...v, studentId, kind, invoiceId: kind === 'rent' ? invoiceId || null : null });
        }}
        success="Payment recorded and receipt generated"
        onDone={onClose}
        onCancel={onClose}
        submitLabel="Record payment"
      />
    </Sheet>
  );
}

export function PaymentsScreen({ navigation, route }: any) {
  const { propertyId, can } = useAuth();
  const [view, setView] = useState('all');
  const [status, setStatus] = useState(route?.params?.status ?? '');
  const [q, setQ] = useState('');
  const [recording, setRecording] = useState(false);
  useEffect(() => {
    if (route?.params?.status) setStatus(route.params.status);
    if (route?.params?.record) setRecording(true);
  }, [route?.params?.status, route?.params?.record]);
  const query = useQuery({ queryKey: ['payments', propertyId, status, q], queryFn: () => api.get('/payments', { propertyId, status, q, limit: 200 }), enabled: view === 'all' });
  const advances = useQuery({ queryKey: ['advances', propertyId], queryFn: () => api.get('/payments/advances', { propertyId }), enabled: view === 'advance' });
  return (
    <Screen query={view === 'all' ? query : advances}>
      <PropertyPicker />
      <Muted>Student submissions are claims until you verify them against your bank statement.</Muted>
      {can('payments') && <Btn kind="primary" title="Record payment" onPress={() => setRecording(true)} />}
      <Chips value={view} onChange={setView} options={[['all', 'All payments'], ['advance', 'Advance payments']]} />
      {view === 'all' && (
        <>
          <Input placeholder="Search by student or UTR" value={q} onChangeText={setQ} />
          <Chips value={status} onChange={setStatus} options={[['', 'All'], ...PAYMENT_STATUSES.map((x) => [x, PAYMENT_STATUS_LABELS[x]] as [string, string])]} />
          <Load query={query}>
            {(d: any) => (
              <Card>
                {d.payments.length === 0 && <Empty title="No payments in this view" />}
                {d.payments.map((p: any) => <ListRow key={p.id} title={p.studentName} sub={`${p.kind === 'rent' ? formatPeriod(p.invoicePeriod) : PAYMENT_KIND_LABELS[p.kind as PaymentKind]} · ${formatDate(p.paymentDate)}${p.utr ? `\nUTR ${p.utr}` : ''}`} right={inr(p.approvedAmount ?? p.amount)} badge={<Status value={p.status} />} onPress={() => navigation.navigate('PaymentDetail', { id: p.id })} />)}
              </Card>
            )}
          </Load>
        </>
      )}
      {view === 'advance' && (
        <Load query={advances}>
          {(d: any) => (
            <>
              <Tiles><Tile label="Advance balance held" value={inr(d.totalHeld)} note="Not counted as rent until applied" /></Tiles>
              <Card>
                {d.advances.length === 0 && <Empty title="No advance payments yet" />}
                {d.advances.map((p: any) => <ListRow key={p.id} title={p.studentName} sub={`${formatDate(p.paymentDate)} · Balance ${inr(p.studentBalance)}`} right={inr(p.approvedAmount ?? p.amount)} badge={<Status value={p.status} />} onPress={() => navigation.navigate('PaymentDetail', { id: p.id })} />)}
              </Card>
            </>
          )}
        </Load>
      )}
      {recording && <RecordAnyPayment onClose={() => setRecording(false)} />}
    </Screen>
  );
}

export function PaymentDetailScreen({ route, navigation }: any) {
  const { id } = route.params;
  const { can } = useAuth();
  const [dialog, setDialog] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['payment', id], queryFn: () => api.get(`/payments/${id}`) });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => {
          const p = d.payment;
          const pending = p.status === 'pending_verification';
          const collected = ['approved', 'partially_paid'].includes(p.status);
          const internal = p.method.endsWith('_adjustment');
          const balance = d.invoice ? d.invoice.total - d.invoice.paid : null;
          return (
            <>
              <Row between><H>{inr(p.approvedAmount ?? p.amount)}</H><Status value={p.status} /></Row>
              {pending && <Notice tone="warn">Check your bank statement before approving. The UTR and screenshot are the student's claim and haven't been verified. Only your approval marks this money as collected.</Notice>}
              {d.sameUtr.length > 0 && <Notice tone="bad">This UTR also appears on {d.sameUtr.length} other payment{d.sameUtr.length > 1 ? 's' : ''}.</Notice>}
              {p.status === 'rejected' && <Notice tone="bad">Rejected: {p.rejectionReason}</Notice>}
              {can('payments') && (
                <Row>
                  {pending && <Btn kind="primary" title="Approve" onPress={() => setDialog('approve')} />}
                  {pending && <Btn kind="danger" title="Reject" onPress={() => setDialog('reject')} />}
                  {collected && !internal && <Btn small kind="danger" title="Reverse" onPress={() => setDialog('reverse')} />}
                  {collected && !internal && p.kind !== 'deposit' && <Btn small title="Mark refunded" onPress={() => setDialog('refund')} />}
                </Row>
              )}
              {p.screenshotFileId && <Card title="Payment screenshot"><SecureImage id={p.screenshotFileId} height={340} /></Card>}
              <Card title="Payment">
                <KV items={[['Type', PAYMENT_KIND_LABELS[p.kind as PaymentKind]], ['Submitted', inr(p.amount)], ['Confirmed', p.approvedAmount === null ? 'Not yet' : inr(p.approvedAmount)], ['Date', formatDate(p.paymentDate)], ['Method', PAYMENT_METHOD_LABELS[p.method]], ['UTR / reference', p.utr], ['Receipt', d.receipt ? `${d.receipt.number}${d.receipt.voidedAt ? ' (void)' : ''}` : null]]} />
                {d.receipt && <View style={{ marginTop: 8 }}><Btn small title="View receipt" onPress={() => navigation.navigate('ReceiptView', { id: d.receipt.id })} /></View>}
              </Card>
              <Card title="Student">
                <ListRow title={d.student.name} sub={`${d.student.phone}${d.student.roomNumber ? ` · Room ${d.student.roomNumber}/${d.student.bedNumber}` : ''}`} right="›" onPress={() => navigation.navigate('StudentDetail', { id: d.student.id })} />
              </Card>
              {d.invoice && (
                <Card title="Invoice">
                  <ListRow title={`${d.invoice.number} · ${formatPeriod(d.invoice.period)}`} sub={`Total ${inr(d.invoice.total)} · Paid ${inr(d.invoice.paid)} · Balance ${inr(balance)}`} badge={<Status value={d.invoice.status} />} onPress={() => navigation.navigate('InvoiceDetail', { id: d.invoice.id })} />
                </Card>
              )}
              <Card title="Approval history">
                {d.events.length === 0 && <Muted>No history.</Muted>}
                {d.events.map((e: any) => <ListRow key={e.id} title={`${e.action.replace('_', ' ')}${e.amount != null ? ` ${inr(e.amount)}` : ''}`} sub={`${e.actorName ?? ''}${e.reason ? `: ${e.reason}` : ''} · ${formatDate(e.createdAt)}`} />)}
              </Card>
              {dialog === 'approve' && <FormSheet title="Approve payment" onClose={() => setDialog(null)} initial={{ approvedAmount: p.amount }} fields={[{ name: 'approvedAmount', label: 'Amount you received', type: 'money', required: true, hint: balance !== null ? `Invoice balance: ${inr(balance)}. A lower amount marks it partially paid.` : undefined }, { name: 'note', label: 'Note' }]} submit={(v) => api.post(`/payments/${id}/approve`, v)} submitLabel="Approve and issue receipt" success="Approved. Receipt generated." />}
              {dialog === 'reject' && <FormSheet title="Reject payment" onClose={() => setDialog(null)} fields={[{ name: 'reason', label: 'Reason', required: true, hint: 'The student sees this' }]} submit={(v) => api.post(`/payments/${id}/reject`, v)} submitLabel="Reject" success="Payment rejected" />}
              {dialog === 'reverse' && <FormSheet title="Reverse this payment?" onClose={() => setDialog(null)} fields={[{ name: 'reason', label: 'Reason', required: true }]} submit={(v) => api.post(`/payments/${id}/reverse`, v)} submitLabel="Reverse" success="Payment reversed and receipt voided" />}
              {dialog === 'refund' && <FormSheet title="Mark as refunded?" onClose={() => setDialog(null)} fields={[{ name: 'reason', label: 'Note' }]} submit={(v) => api.post(`/payments/${id}/refund`, v)} submitLabel="Mark refunded" success="Marked as refunded" />}
            </>
          );
        }}
      </Load>
    </Screen>
  );
}

export function ReceiptsScreen({ navigation }: any) {
  const { propertyId } = useAuth();
  const [q, setQ] = useState('');
  const query = useQuery({ queryKey: ['receipts', propertyId, q], queryFn: () => api.get('/receipts', { propertyId, q, limit: 200 }) });
  return (
    <Screen query={query}>
      <PropertyPicker />
      <Input placeholder="Search by receipt number or student" value={q} onChangeText={setQ} />
      <Load query={query}>
        {(d: any) => (
          <Card>
            {d.receipts.length === 0 && <Empty title="No receipts found" />}
            {d.receipts.map((r: any) => <ListRow key={r.id} title={r.number} sub={`${r.studentName} · ${formatDate(r.snapshot.paymentDate)}`} right={inr(r.snapshot.amount)} badge={r.voidedAt ? <Status value="rejected" label="Void" /> : undefined} onPress={() => navigation.navigate('ReceiptView', { id: r.id })} />)}
          </Card>
        )}
      </Load>
    </Screen>
  );
}

export function DepositsScreen({ navigation }: any) {
  const { propertyId } = useAuth();
  const query = useQuery({ queryKey: ['deposits', propertyId], queryFn: () => api.get('/deposits', { propertyId }) });
  return (
    <Screen query={query}>
      <PropertyPicker />
      <Load query={query}>
        {(d: any) => (
          <>
            <Tiles><Tile label="Deposit balance held" value={inr(d.totals.held)} tone="good" /><Tile label="Agreed, current students" value={inr(d.totals.agreed)} /></Tiles>
            <Card>
              {d.deposits.length === 0 && <Empty title="No deposits recorded yet" />}
              {d.deposits.map((row: any) => <ListRow key={row.id} title={row.name} sub={`Received ${inr(row.received)} of ${inr(row.depositAmount)}`} right={inr(Math.max(0, row.held))} badge={<Status value={row.status} />} onPress={() => navigation.navigate('StudentDetail', { id: row.id })} />)}
            </Card>
          </>
        )}
      </Load>
    </Screen>
  );
}

// --- Expenses -------------------------------------------------------------------------------------

export function ExpensesScreen({ route }: any) {
  const { propertyId, me } = useAuth();
  const period = periodOf(todayIST());
  const [from, setFrom] = useState(`${period}-01`);
  const [to, setTo] = useState(monthEnd(period));
  const [dialog, setDialog] = useState<any>(null);
  const [attachment, setAttachment] = useState<string | null | undefined>(undefined);
  const trigger = route?.params?.add;
  useEffect(() => {
    if (trigger) setDialog({});
  }, [trigger]);
  const query = useQuery({ queryKey: ['expenses', propertyId, from, to], queryFn: () => api.get('/expenses', { propertyId, from, to }) });
  const remove = useAction((id: string) => api.delete(`/expenses/${id}`), { success: 'Expense deleted' });
  const review = useAction(({ id, status }: { id: string; status: string }) => api.post(`/expenses/${id}/review`, { status }), { success: 'Expense reviewed' });
  return (
    <Screen query={query}>
      <PropertyPicker />
      <Btn kind="primary" title="Add expense" onPress={() => { setAttachment(undefined); setDialog({}); }} />
      <Row style={{ flexWrap: 'nowrap' }}>
        <View style={{ flex: 1 }}><Input label="From" value={from} onChangeText={setFrom} placeholder="YYYY-MM-DD" /></View>
        <View style={{ flex: 1 }}><Input label="To" value={to} onChangeText={setTo} placeholder="YYYY-MM-DD" /></View>
      </Row>
      <Load query={query}>
        {(d: any) => {
          const counted = d.expenses.filter((e: any) => ['not_required', 'approved'].includes(e.approvalStatus));
          return (
            <>
              <Tiles><Tile label="Total for this period" value={inr(counted.reduce((sum: number, e: any) => sum + e.amount, 0))} /></Tiles>
              {d.expenses.length === 0 && <Card><Empty title="No expenses in this period" /></Card>}
              {d.expenses.map((e: any) => (
                <Card key={e.id} title={EXPENSE_CATEGORY_LABELS[e.category as ExpenseCategory]} right={<Text style={s.num}>{inr(e.amount)}</Text>}>
                  <Muted>{formatDate(e.date)} · {PAYMENT_METHOD_LABELS[e.method]} · {e.addedByName}{e.propertyName ? ` · ${e.propertyName}` : ''}</Muted>
                  {e.description ? <Body>{e.description}</Body> : null}
                  {e.attachmentFileId && <View style={{ marginTop: 6 }}><SecureImage id={e.attachmentFileId} height={150} /></View>}
                  {e.approvalStatus !== 'not_required' && <View style={{ marginTop: 6 }}><Status value={e.approvalStatus} label={EXPENSE_APPROVAL_LABELS[e.approvalStatus]} /></View>}
                  <Row style={{ marginTop: 8 }}>
                    {me?.user.role === 'owner' && e.approvalStatus === 'pending' && (
                      <>
                        <Btn small kind="primary" title="Approve" onPress={() => review.mutate({ id: e.id, status: 'approved' })} />
                        <Btn small kind="danger" title="Reject" onPress={() => review.mutate({ id: e.id, status: 'rejected' })} />
                      </>
                    )}
                    <Btn small title="Edit" onPress={() => { setAttachment(undefined); setDialog({ expense: e }); }} />
                    <Btn small kind="danger" title="Delete" onPress={() => confirmAction('Delete this expense?', '', 'Delete', () => remove.mutate(e.id))} />
                  </Row>
                </Card>
              ))}
            </>
          );
        }}
      </Load>
      {dialog && (
        <FormSheet
          title={dialog.expense ? 'Edit expense' : 'Add expense'}
          onClose={() => setDialog(null)}
          initial={dialog.expense ?? { date: todayIST(), propertyId: propertyId || me?.properties[0]?.id, category: 'electricity', method: 'upi' }}
          fields={[
            ...propertyField(me?.properties ?? []),
            { name: 'category', label: 'Category', type: 'select', required: true, options: EXPENSE_CATEGORIES.map((x) => [x, EXPENSE_CATEGORY_LABELS[x]] as [string, string]) },
            { name: 'amount', label: 'Amount', type: 'money', required: true }, { name: 'date', label: 'Date', type: 'date', required: true },
            { name: 'method', label: 'Payment method', type: 'select', required: true, options: methodOptions }, { name: 'description', label: 'Description' },
          ]}
          submit={(v) => {
            const body = { ...v, propertyId: v.propertyId ?? dialog.expense?.propertyId ?? me!.properties[0].id, attachmentFileId: attachment === undefined ? dialog.expense?.attachmentFileId ?? null : attachment };
            return dialog.expense ? api.patch(`/expenses/${dialog.expense.id}`, body) : api.post('/expenses', body);
          }}
          success="Expense saved"
        >
          <FilePick label="Receipt or bill" onUploaded={setAttachment} />
        </FormSheet>
      )}
    </Screen>
  );
}

// --- Complaints -----------------------------------------------------------------------------------

export function ComplaintsScreen({ navigation }: any) {
  const { propertyId } = useAuth();
  const [status, setStatus] = useState('');
  const query = useQuery({ queryKey: ['complaints', propertyId, status], queryFn: () => api.get('/complaints', { propertyId, status }) });
  return (
    <Screen query={query}>
      <PropertyPicker />
      <Chips value={status} onChange={setStatus} options={[['', 'All'], ...COMPLAINT_STATUSES.map((x) => [x, COMPLAINT_STATUS_LABELS[x]] as [string, string])]} />
      <Load query={query}>
        {(d: any) => (
          <Card>
            {d.complaints.length === 0 && <Empty title="No complaints in this view" />}
            {d.complaints.map((x: any) => <ListRow key={x.id} title={`${x.category} · ${x.studentName}`} sub={`${x.description.slice(0, 80)}\n${formatDate(x.createdAt)}${x.assigneeName ? ` · ${x.assigneeName}` : ''}`} badge={<Status value={x.status} />} onPress={() => navigation.navigate('ComplaintDetail', { id: x.id })} />)}
          </Card>
        )}
      </Load>
    </Screen>
  );
}

export function ComplaintDetailScreen({ route }: any) {
  const { id } = route.params;
  const [comment, setComment] = useState('');
  const [resolving, setResolving] = useState(false);
  const query = useQuery({ queryKey: ['complaint', id], queryFn: () => api.get(`/complaints/${id}`) });
  const staff = useQuery({ queryKey: ['staff'], queryFn: () => api.get('/staff') });
  const update = useAction((body: any) => api.patch(`/complaints/${id}`, body), { success: 'Complaint updated' });
  const send = useAction(() => api.post(`/complaints/${id}/comments`, { body: comment }), { onDone: () => setComment('') });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => {
          const x = d.complaint;
          return (
            <>
              <Row between><H>{x.category}</H><Status value={x.status} /></Row>
              <Card>
                <View style={{ gap: 10 }}>
                  <Body>{x.description}</Body>
                  {x.photoFileId && <SecureImage id={x.photoFileId} />}
                  <KV items={[['Student', d.student.name], ['Phone', d.student.phone], ['Raised', formatDate(x.createdAt)], ['Resolution', x.resolution]]} />
                </View>
              </Card>
              <Card title="Manage">
                <View style={{ gap: 10 }}>
                  <View style={{ gap: 5 }}>
                    <Text style={s.label}>Assign to</Text>
                    <Chips value={x.assignedToUserId ?? ''} onChange={(v) => update.mutate({ assignedToUserId: v || null })} options={[['', 'Not assigned'], ...(staff.data?.staff ?? []).filter((m: any) => m.active).map((m: any) => [m.id, m.name] as [string, string])]} />
                  </View>
                  <View style={{ gap: 5 }}>
                    <Text style={s.label}>Status</Text>
                    <Chips value={x.status} onChange={(v) => (v === 'resolved' && !x.resolution ? setResolving(true) : update.mutate({ status: v }))} options={COMPLAINT_STATUSES.map((v) => [v, COMPLAINT_STATUS_LABELS[v]] as [string, string])} />
                  </View>
                  <Btn small title="Record resolution" onPress={() => setResolving(true)} />
                </View>
              </Card>
              <Card title="Responses">
                {d.comments.length === 0 && <Muted>No responses yet.</Muted>}
                {d.comments.map((m: any) => <ListRow key={m.id} title={m.body} sub={`${m.authorName} · ${formatDate(m.createdAt)}`} />)}
                <View style={{ gap: 8, marginTop: 10 }}>
                  <Input value={comment} onChangeText={setComment} placeholder="Write a response. The student can see this." multiline />
                  <Btn small kind="primary" title="Add comment" disabled={!comment.trim() || send.isPending} onPress={() => send.mutate()} />
                </View>
              </Card>
              {resolving && <FormSheet title="Record resolution" onClose={() => setResolving(false)} initial={{ resolution: x.resolution }} fields={[{ name: 'resolution', label: 'How was this resolved?', type: 'textarea', required: true }]} submit={(v) => api.patch(`/complaints/${id}`, { status: 'resolved', resolution: v.resolution })} submitLabel="Mark resolved" success="Complaint resolved" />}
            </>
          );
        }}
      </Load>
    </Screen>
  );
}

// --- Announcements, reports, staff ----------------------------------------------------------------

export function AnnouncementsScreen() {
  const { propertyId, me, can } = useAuth();
  const [adding, setAdding] = useState(false);
  const query = useQuery({ queryKey: ['announcements', propertyId], queryFn: () => api.get('/announcements', { propertyId }) });
  const remove = useAction((id: string) => api.delete(`/announcements/${id}`), { success: 'Announcement removed' });
  return (
    <Screen query={query}>
      <PropertyPicker />
      {can('announcements') && <Btn kind="primary" title="New announcement" onPress={() => setAdding(true)} />}
      <Load query={query}>
        {(d: any) => (
          <>
            {d.announcements.length === 0 && <Card><Empty title="No announcements yet" /></Card>}
            {d.announcements.map((a: any) => (
              <Card key={a.id} title={a.title} right={<Status value="assigned" label={ANNOUNCEMENT_LABELS[a.category as AnnouncementCategory]} />}>
                <Body>{a.body}</Body>
                <Row between style={{ marginTop: 6 }}>
                  <Muted>{a.propertyName} · {formatDate(a.createdAt)}</Muted>
                  {can('announcements') && <Btn small kind="danger" title="Remove" onPress={() => confirmAction('Remove this announcement?', a.title, 'Remove', () => remove.mutate(a.id))} />}
                </Row>
              </Card>
            ))}
          </>
        )}
      </Load>
      {adding && (
        <FormSheet
          title="New announcement"
          onClose={() => setAdding(false)}
          initial={{ propertyId: propertyId || me?.properties[0]?.id, category: 'general' }}
          fields={[...propertyField(me?.properties ?? []), { name: 'category', label: 'Category', type: 'select', required: true, options: ANNOUNCEMENT_CATEGORIES.map((x) => [x, ANNOUNCEMENT_LABELS[x]] as [string, string]) }, { name: 'title', label: 'Title', required: true }, { name: 'body', label: 'Message', type: 'textarea', required: true }]}
          submit={(v) => api.post('/announcements', { ...v, propertyId: v.propertyId ?? me!.properties[0].id })}
          submitLabel="Publish"
          success="Announcement published"
        />
      )}
    </Screen>
  );
}

function ExportRow({ path, name, query }: { path: string; name: string; query: any }) {
  return (
    <Row>
      <ShareBtn path={path} query={{ ...query, format: 'xlsx' }} filename={`${name}.xlsx`} label="Excel" />
      <ShareBtn path={path} query={{ ...query, format: 'csv' }} filename={`${name}.csv`} label="CSV" />
      <ShareBtn path={path} query={{ ...query, format: 'pdf' }} filename={`${name}.pdf`} label="PDF" />
    </Row>
  );
}

export function ReportsScreen() {
  const { propertyId } = useAuth();
  const period = periodOf(todayIST());
  const [from, setFrom] = useState(`${period}-01`);
  const [to, setTo] = useState(monthEnd(period));
  const range = { propertyId, from, to };
  const finance = useQuery({ queryKey: ['reports', 'financial', range], queryFn: () => api.get('/reports/financial', range) });
  const people = useQuery({ queryKey: ['reports', 'students', range], queryFn: () => api.get('/reports/students', range) });
  return (
    <Screen query={finance}>
      <PropertyPicker />
      <Row style={{ flexWrap: 'nowrap' }}>
        <View style={{ flex: 1 }}><Input label="From" value={from} onChangeText={setFrom} placeholder="YYYY-MM-DD" /></View>
        <View style={{ flex: 1 }}><Input label="To" value={to} onChangeText={setTo} placeholder="YYYY-MM-DD" /></View>
      </Row>
      <Load query={people}>
        {(x: any) => (
          <Card title="Students">
            <Tiles>
              <Tile label="Total students" value={x.totalStudents} /><Tile label="Active" value={x.activeStudents} /><Tile label="Checked out" value={x.checkedOutStudents} /><Tile label="New admissions" value={x.newAdmissions} />
              <Tile label="Incomplete profiles" value={x.incompleteProfiles} /><Tile label="Occupancy rate" value={`${x.occupancyRate}%`} /><Tile label="Available beds" value={x.availableBeds} />
            </Tiles>
            <View style={{ marginTop: 8 }}><ExportRow path="/students/export" name="students" query={{ propertyId }} /></View>
          </Card>
        )}
      </Load>
      <Load query={finance}>
        {(f: any) => (
          <>
            <Card title="Rent and collections">
              <Tiles>
                <Tile label="Rent generated" value={inr(f.rentGenerated)} /><Tile label="Rent collected" value={inr(f.rentCollected)} tone="good" /><Tile label="Pending rent" value={inr(f.pendingRent)} /><Tile label="Overdue rent" value={inr(f.overdueRent)} tone={f.overdueRent ? 'bad' : undefined} />
                <Tile label="Partly paid invoices" value={f.partialPayments} /><Tile label="Advances received" value={inr(f.advancesReceived)} /><Tile label="Deposits received" value={inr(f.depositsReceived)} />
              </Tiles>
              <View style={{ marginTop: 8 }}><ExportRow path="/reports/invoices" name="rent-invoices" query={range} /></View>
            </Card>
            <Card title="Monthly income and expenses">
              {f.monthly.length === 0 && <Empty title="No activity in this period" />}
              {f.monthly.map((m: any) => <ListRow key={m.period} title={formatPeriod(m.period)} sub={`In ${inr(m.income)} · Out ${inr(m.expenses)}`} right={inr(m.net)} />)}
              <View style={{ marginTop: 8 }}><ExportRow path="/reports/financial" name="income-expenses" query={range} /></View>
            </Card>
            <Card title="Expenses by category" right={<Text style={s.num}>{inr(f.totalExpenses)}</Text>}>
              {f.expensesByCategory.map((x: any) => <ListRow key={x.category} title={x.label} right={inr(x.amount)} />)}
              <View style={{ marginTop: 8 }}><ExportRow path="/reports/expenses" name="expenses" query={range} /></View>
            </Card>
            <Card title="Student-wise payment history"><ExportRow path="/reports/payments" name="payment-history" query={range} /></Card>
          </>
        )}
      </Load>
    </Screen>
  );
}

function StaffSheet({ member, onClose }: { member?: any; onClose: () => void }) {
  const { me } = useAuth();
  const [permissions, setPermissions] = useState<string[]>(member?.permissions ?? STAFF_ROLE_PRESETS.Manager);
  const [propertyIds, setPropertyIds] = useState<string[]>(member?.propertyIds ?? me!.properties.map((p) => p.id));
  return (
    <FormSheet
      title={member ? `Edit ${member.name}` : 'Add staff member'}
      onClose={onClose}
      initial={member ?? { staffRole: 'Manager' }}
      fields={[
        { name: 'name', label: 'Name', required: true },
        ...(member ? [] : [{ name: 'phone', label: 'Phone (used to log in)', type: 'tel' as const, required: true }, { name: 'email', label: 'Email', type: 'email' as const }]),
        { name: 'staffRole', label: 'Role', required: true },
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
      success="Staff member saved"
    >
      <View style={{ gap: 5 }}><Text style={s.label}>Start from a role template</Text><Chips value="" onChange={(r) => setPermissions(STAFF_ROLE_PRESETS[r])} options={Object.keys(STAFF_ROLE_PRESETS).map((r) => [r, r] as [string, string])} /></View>
      <View style={{ gap: 5 }}><Text style={s.label}>Permissions</Text><Chips multi value={permissions} onChange={setPermissions} options={PERMISSIONS.map((p) => [p, PERMISSION_LABELS[p]] as [string, string])} /></View>
      <View style={{ gap: 5 }}><Text style={s.label}>PGs they can access</Text><Chips multi value={propertyIds} onChange={setPropertyIds} options={me!.properties.map((p) => [p.id, p.name] as [string, string])} /></View>
    </FormSheet>
  );
}

export function StaffScreen({ navigation }: any) {
  const [dialog, setDialog] = useState<any>(null);
  const query = useQuery({ queryKey: ['staff'], queryFn: () => api.get('/staff') });
  const toggle = useAction(({ id, active }: { id: string; active: boolean }) => api.patch(`/staff/${id}`, { active }), { success: 'Staff member updated' });
  return (
    <Screen query={query}>
      <Btn kind="primary" title="Add staff" onPress={() => setDialog({})} />
      <Load query={query}>
        {(d: any) => {
          const staff = d.staff.filter((m: any) => m.role === 'staff');
          return (
            <>
              {staff.length === 0 && <Card><Empty title="No staff added yet" /></Card>}
              {staff.map((m: any) => (
                <Card key={m.id} title={m.name} right={<Status value={m.active ? 'active' : 'inactive'} label={m.active ? 'Active' : 'Deactivated'} />}>
                  <Muted>{m.staffRole} · {m.phone}</Muted>
                  <Muted>{m.permissions.map((p: Permission) => PERMISSION_LABELS[p]).join(', ') || 'No permissions'}</Muted>
                  <Row style={{ marginTop: 8 }}>
                    <Btn small title="Edit" onPress={() => setDialog({ member: m })} />
                    <Btn small title={m.active ? 'Deactivate' : 'Activate'} onPress={() => toggle.mutate({ id: m.id, active: !m.active })} />
                    <Btn small title="Activity" onPress={() => navigation.navigate('Activity', { userId: m.id })} />
                  </Row>
                </Card>
              ))}
            </>
          );
        }}
      </Load>
      {dialog && <StaffSheet member={dialog.member} onClose={() => setDialog(null)} />}
    </Screen>
  );
}

export function ActivityScreen({ route }: any) {
  const userId = route?.params?.userId;
  const query = useQuery({ queryKey: ['activity', userId], queryFn: () => api.get('/activity', { userId }) });
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => (
          <Card>
            {d.activity.length === 0 && <Empty title="No activity yet" />}
            {d.activity.map((a: any) => <ListRow key={a.id} title={a.summary ?? a.action} sub={`${a.actorName} · ${formatDate(a.createdAt)}`} />)}
          </Card>
        )}
      </Load>
    </Screen>
  );
}

