import { formatDate } from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../api';
import { useAuth } from '../auth';
import { Body, Btn, c, Card, Empty, Form, Input, KV, ListRow, Load, Muted, Notice, Row, s, Screen, useAction } from '../ui';

export function LoginScreen() {
  const { signIn, blocked } = useAuth();
  const [mode, setMode] = useState<'password' | 'otp' | 'register' | 'forgot'>('password');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<{ devCode?: string } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const go = (next: typeof mode) => {
    setMode(next);
    setSent(null);
    setError('');
    setNotice('');
  };
  const devCode = sent?.devCode ? <Notice>Development mode, no SMS is sent. Your code is {sent.devCode}.</Notice> : null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#0e2a25' }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 18 }} keyboardShouldPersistTaps="handled">
          <View style={[s.card, { borderRadius: 14, padding: 20, gap: 12, maxWidth: 440, width: '100%', alignSelf: 'center' }]}>
            <Text style={{ fontSize: 19, fontWeight: '800', color: c.accent }}>PG Manager</Text>
            {blocked && !error ? <Notice tone="bad">{blocked}</Notice> : null}
            {notice ? <Notice tone="good">{notice}</Notice> : null}
            {error ? <Notice tone="bad">{error}</Notice> : null}

            {mode === 'password' && (
              <>
                <Input label="Phone number or email" value={identifier} onChangeText={setIdentifier} autoCapitalize="none" autoCorrect={false} />
                <Input label="Password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" />
                <Btn title={busy ? 'Logging in…' : 'Log in'} kind="primary" disabled={busy} onPress={() => run(async () => signIn(await api.post('/auth/login', { identifier, password })))} />
                <Btn title="Student? Log in with OTP" onPress={() => go('otp')} />
                <Row between>
                  <Pressable onPress={() => go('forgot')}><Text style={{ color: c.accent, fontWeight: '600' }}>Forgot password?</Text></Pressable>
                  <Pressable onPress={() => go('register')}><Text style={{ color: c.accent, fontWeight: '600' }}>Start a free trial</Text></Pressable>
                </Row>
              </>
            )}

            {mode === 'otp' && (
              <>
                {!sent ? (
                  <>
                    <Input label="Your mobile number" value={phone} onChangeText={setPhone} keyboardType="number-pad" />
                    <Btn title={busy ? 'Sending…' : 'Send code'} kind="primary" disabled={busy} onPress={() => run(async () => setSent(await api.post('/auth/otp/request', { phone })))} />
                  </>
                ) : (
                  <>
                    <Muted>If {phone} is registered with a PG, we've sent it a 6-digit code.</Muted>
                    {devCode}
                    <Input label="6-digit code" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} textContentType="oneTimeCode" />
                    <Btn title={busy ? 'Checking…' : 'Verify and log in'} kind="primary" disabled={busy} onPress={() => run(async () => signIn(await api.post('/auth/otp/verify', { phone, code })))} />
                  </>
                )}
                <Btn title="Back to password login" onPress={() => go('password')} />
              </>
            )}

            {mode === 'register' && (
              <>
                <Text style={s.h2}>Start your free trial</Text>
                <Form
                  fields={[
                    { name: 'businessName', label: 'Business or PG name', required: true },
                    { name: 'ownerName', label: 'Your name', required: true },
                    { name: 'phone', label: 'Mobile number', type: 'tel', required: true },
                    { name: 'email', label: 'Email', type: 'email', required: true },
                    { name: 'password', label: 'Password', type: 'password', required: true, hint: 'At least 8 characters' },
                  ]}
                  submit={(v) => api.post('/auth/register-owner', v)}
                  onDone={signIn}
                  submitLabel="Create account"
                />
                <Btn title="Back to log in" onPress={() => go('password')} />
              </>
            )}

            {mode === 'forgot' && (
              <>
                <Text style={s.h2}>Reset your password</Text>
                {!sent ? (
                  <>
                    <Input label="Mobile number" value={phone} onChangeText={setPhone} keyboardType="number-pad" />
                    <Btn title={busy ? 'Sending…' : 'Send code'} kind="primary" disabled={busy} onPress={() => run(async () => setSent(await api.post('/auth/password/forgot', { phone })))} />
                  </>
                ) : (
                  <>
                    {devCode}
                    <Form
                      fields={[{ name: 'code', label: '6-digit code', required: true }, { name: 'newPassword', label: 'New password', type: 'password', required: true }]}
                      submit={(v) => api.post('/auth/password/reset', { ...v, phone })}
                      onDone={() => { go('password'); setNotice('Password changed. You can log in now.'); }}
                      submitLabel="Change password"
                    />
                  </>
                )}
                <Btn title="Back to log in" onPress={() => go('password')} />
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function NotificationsScreen({ navigation }: any) {
  const query = useQuery({ queryKey: ['notifications'], queryFn: () => api.get('/notifications') });
  const readAll = useAction(() => api.post('/notifications/read-all'));
  return (
    <Screen query={query}>
      <Load query={query}>
        {(d: any) => (
          <Card right={d.unread > 0 ? <Btn small title="Mark all as read" onPress={() => readAll.mutate()} /> : undefined}>
            {d.notifications.length === 0 && <Empty title="You're all caught up" />}
            {d.notifications.map((n: any) => (
              <ListRow
                key={n.id}
                title={`${n.readAt ? '' : '● '}${n.title}`}
                sub={`${n.body ?? ''}${n.body ? '\n' : ''}${formatDate(n.createdAt)}`}
                onPress={async () => {
                  if (!n.readAt) await api.post(`/notifications/${n.id}/read`);
                  void query.refetch();
                  const target = linkToScreen(n.link);
                  if (target) navigation.navigate(target.screen, target.params);
                }}
              />
            ))}
          </Card>
        )}
      </Load>
    </Screen>
  );
}

/** Notifications carry web paths; these are the app screens they correspond to. */
function linkToScreen(link?: string | null): { screen: string; params?: any } | null {
  if (!link) return null;
  const [, a, b, id] = link.split('/');
  if (a === 'portal') {
    if (b === 'invoices' && id) return { screen: 'InvoiceView', params: { id } };
    if (b === 'receipts' && id) return { screen: 'ReceiptView', params: { id } };
    if (b === 'complaints' && id) return { screen: 'ComplaintView', params: { id } };
    if (b === 'payments') return { screen: 'StudentPayments' };
    if (b === 'profile') return { screen: 'Profile' };
    if (b === 'room') return { screen: 'Room' };
    if (b === 'announcements') return { screen: 'StudentAnnouncements' };
    return null;
  }
  if (a === 'students' && b) return { screen: 'StudentDetail', params: { id: b } };
  if (a === 'payments' && b) return { screen: 'PaymentDetail', params: { id: b } };
  if (a === 'complaints' && b) return { screen: 'ComplaintDetail', params: { id: b } };
  if (a === 'settings') return { screen: 'Account' };
  return null;
}

export function AccountScreen() {
  const { me, signOut } = useAuth();
  const t = me?.tenant;
  return (
    <Screen>
      <Card title="Your details">
        <KV items={[['Name', me?.user.name], ['Phone', me?.user.phone], ['Email', me?.user.email], ...(me?.user.staffRole ? [['Role', me.user.staffRole] as [string, string]] : [])]} />
      </Card>
      {t && me?.user.role !== 'student' && (
        <Card title="Subscription">
          <KV items={[['Status', t.state], ['Expires on', formatDate(t.expiresAt)], ['Days left', Math.max(0, t.daysLeft)]]} />
          <View style={{ marginTop: 10 }}><Body>To renew, contact the PG Manager team and make your payment. If it expires, you, your staff and your students cannot log in until it's renewed. Your data stays safe.</Body></View>
        </Card>
      )}
      <Card title="Change password">
        <Form
          fields={[
            { name: 'currentPassword', label: 'Current password', type: 'password', hint: me?.user.role === 'student' ? 'Leave blank if you have never set one' : undefined },
            { name: 'newPassword', label: 'New password', type: 'password', required: true, hint: 'At least 8 characters' },
          ]}
          submit={(v) => api.post('/auth/change-password', { newPassword: v.newPassword, currentPassword: v.currentPassword ?? undefined })}
          submitLabel="Change password"
          success="Password changed"
        />
      </Card>
      <Btn title="Log out" kind="danger" onPress={() => void signOut()} />
    </Screen>
  );
}
