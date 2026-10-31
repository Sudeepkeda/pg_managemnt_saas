import { ERROR_CODES } from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorNote, Field, Form, Loading } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

function AuthCard({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand"><span className="brand-mark">PG</span> PG Manager</div>
        <h1 style={{ fontSize: '1.3rem' }}>{title}</h1>
        {sub && <p className="muted" style={{ margin: '3px 0 14px' }}>{sub}</p>}
        <div style={{ marginTop: sub ? 0 : 14 }}>{children}</div>
      </div>
    </div>
  );
}

function BlockedNotice() {
  const { blocked } = useAuth();
  if (!blocked) return null;
  return <div className="notice bad mb">{blocked.message}</div>;
}

export function LoginPage() {
  const { signIn, blocked, clearBlocked } = useAuth();
  const [mode, setMode] = useState<'password' | 'otp'>('password');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<{ devCode?: string } | null>(null);
  const [error, setError] = useState<{ message: string; locked: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    clearBlocked();
    try {
      await fn();
    } catch (e: any) {
      setError({ message: e.message, locked: [ERROR_CODES.SUBSCRIPTION_EXPIRED, ERROR_CODES.ACCOUNT_INACTIVE].includes(e.code) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Log in" sub="For PG owners, staff and students">
      <BlockedNotice />
      {error && !blocked && <div className={`notice ${error.locked ? 'bad' : 'warn'} mb`}>{error.message}</div>}
      {mode === 'password' ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => signIn(await api.post('/auth/login', { identifier, password }))); }}>
          <Field label="Phone number or email"><input className="input" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required /></Field>
          <Field label="Password"><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
          <button className="btn primary" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
          <div className="row between small">
            <button type="button" className="btn link" onClick={() => { setMode('otp'); setError(null); }}>Student? Log in with OTP</button>
            <Link to="/forgot-password">Forgot password?</Link>
          </div>
        </form>
      ) : (
        <div className="stack">
          {!sent ? (
            <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => setSent(await api.post('/auth/otp/request', { phone }))); }}>
              <Field label="Your mobile number"><input className="input" type="tel" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} required /></Field>
              <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button>
            </form>
          ) : (
            <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => signIn(await api.post('/auth/otp/verify', { phone, code }))); }}>
              <p className="small muted">If {phone} is registered with a PG, we've sent it a 6-digit code.</p>
              {sent.devCode && <div className="notice small">Development mode, no SMS is sent. Your code is <strong>{sent.devCode}</strong>.</div>}
              <Field label="6-digit code"><input className="input" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" required /></Field>
              <button className="btn primary" disabled={busy}>{busy ? 'Checking…' : 'Verify and log in'}</button>
            </form>
          )}
          <button className="btn link small" onClick={() => { setMode('password'); setSent(null); setError(null); }}>Log in with a password instead</button>
        </div>
      )}
      <p className="small muted" style={{ marginTop: 16 }}>New PG owner? <Link to="/register">Start a free trial</Link></p>
    </AuthCard>
  );
}

export function RegisterPage() {
  const { signIn } = useAuth();
  return (
    <AuthCard title="Start your free trial" sub="Set up your PG in a few minutes">
      <Form
        fields={[
          { name: 'businessName', label: 'Business or PG name', required: true, span: true },
          { name: 'ownerName', label: 'Your name', required: true, span: true },
          { name: 'phone', label: 'Mobile number', type: 'tel', required: true, span: true },
          { name: 'email', label: 'Email', type: 'email', required: true, span: true },
          { name: 'password', label: 'Password', type: 'password', required: true, span: true, hint: 'At least 8 characters' },
        ]}
        submit={(v) => api.post('/auth/register-owner', v)}
        onDone={signIn}
        submitLabel="Create account"
      />
      <p className="small muted" style={{ marginTop: 10 }}>Already registered? <Link to="/">Log in</Link></p>
    </AuthCard>
  );
}

export function ForgotPassword() {
  const [sent, setSent] = useState<{ phone: string; devCode?: string } | null>(null);
  const [done, setDone] = useState(false);
  const navigate = useNavigate();
  if (done) {
    return (
      <AuthCard title="Password changed">
        <button className="btn primary" onClick={() => navigate('/')}>Back to log in</button>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Reset your password">
      {!sent ? (
        <Form
          fields={[{ name: 'phone', label: 'Mobile number', type: 'tel', required: true, span: true }]}
          submit={async (v) => ({ phone: v.phone, ...(await api.post('/auth/password/forgot', v)) })}
          onDone={setSent}
          submitLabel="Send code"
        />
      ) : (
        <>
          {sent.devCode && <div className="notice small mb">Development mode, no SMS is sent. Your code is <strong>{sent.devCode}</strong>.</div>}
          <Form
            fields={[
              { name: 'code', label: '6-digit code', required: true, span: true },
              { name: 'newPassword', label: 'New password', type: 'password', required: true, span: true, hint: 'At least 8 characters' },
            ]}
            submit={(v) => api.post('/auth/password/reset', { ...v, phone: sent.phone })}
            onDone={() => setDone(true)}
            submitLabel="Change password"
          />
        </>
      )}
      <p className="small" style={{ marginTop: 10 }}><Link to="/">Back to log in</Link></p>
    </AuthCard>
  );
}

export function InvitePage() {
  const { token } = useParams();
  const { signIn, me } = useAuth();
  const navigate = useNavigate();
  const invite = useQuery({ queryKey: ['invite', token], queryFn: () => api.get(`/auth/invite/${token}`) });
  const [sent, setSent] = useState<{ devCode?: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (invite.isLoading) return <Loading />;
  if (invite.error) {
    return (
      <AuthCard title="This invitation can't be used">
        <ErrorNote error={invite.error} />
        <p className="small muted" style={{ marginTop: 10 }}>Ask your PG to send a new invitation.</p>
      </AuthCard>
    );
  }
  const data = invite.data;
  if (me?.user.role === 'student') {
    return <AuthCard title="You're already logged in"><button className="btn primary" onClick={() => navigate('/portal/profile')}>Go to my profile</button></AuthCard>;
  }
  const act = async (fn: () => Promise<void>) => {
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
  return (
    <AuthCard title={`Welcome, ${data.studentName}`} sub={`${data.pgName} has invited you to complete your registration.`}>
      {error && <div className="notice bad mb">{error}</div>}
      {!sent ? (
        <div className="stack">
          <p>We'll send a verification code to your number ending in <strong>{data.phoneMasked.slice(-4)}</strong>.</p>
          <button className="btn primary" disabled={busy} onClick={() => void act(async () => setSent(await api.post(`/auth/invite/${token}/otp`)))}>{busy ? 'Sending…' : 'Send code'}</button>
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void act(async () => { signIn(await api.post(`/auth/invite/${token}/verify`, { code })); navigate('/portal/profile'); }); }}>
          {sent.devCode && <div className="notice small">Development mode, no SMS is sent. Your code is <strong>{sent.devCode}</strong>.</div>}
          <Field label="6-digit code"><input className="input" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" required /></Field>
          <button className="btn primary" disabled={busy}>{busy ? 'Checking…' : 'Verify my number'}</button>
        </form>
      )}
    </AuthCard>
  );
}
