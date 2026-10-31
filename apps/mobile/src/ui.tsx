import {
  ApiError,
  COMPLAINT_STATUS_LABELS,
  formatINR,
  INVOICE_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  STUDENT_STATUS_LABELS,
  SUBSCRIPTION_LABELS,
  toPaise,
  toRupees,
} from '@pg/shared';
import { useMutation, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { authHeaders, downloadAndShare, fileUrl, pickAndUpload } from './api';
import { useAuth } from './auth';

export const c = {
  bg: '#f4f6f4', surface: '#ffffff', surface2: '#eef2ef', ink: '#15211e', muted: '#5c6b66', line: '#dfe5e1',
  accent: '#0f5c50', accentSoft: '#e0efeb', green: '#1a7f4e', greenSoft: '#e1f3e9', amber: '#a15c00', amberSoft: '#fbefd9',
  red: '#b3261e', redSoft: '#fbe6e4', blue: '#1d5fa8', blueSoft: '#e3edf8', grey: '#eaeeeb',
};

export const inr = (paise?: number | null) => formatINR(paise ?? 0);

export function notifyUser(title: string, message?: string) {
  if (Platform.OS === 'web') window.alert(message ? `${title}\n${message}` : title);
  else Alert.alert(title, message);
}

export function confirmAction(title: string, message: string, label: string, onYes: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n${message}`)) onYes();
    return;
  }
  Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: label, style: 'destructive', onPress: onYes }]);
}

export function useAction<T = void>(fn: (input: T) => Promise<any>, opts: { success?: string; onDone?: (result: any) => void } = {}) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (result) => {
      void client.invalidateQueries();
      if (opts.success) notifyUser(opts.success);
      opts.onDone?.(result);
    },
    onError: (error: Error) => notifyUser('That did not work', error.message),
  });
}

// --- Layout ---------------------------------------------------------------------------------------

export function Screen({ children, query, padded = true }: { children: ReactNode; query?: { refetch: () => any; isRefetching: boolean }; padded?: boolean }) {
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={[padded && { padding: 14 }, { paddingBottom: 40, gap: 12 }]}
      keyboardShouldPersistTaps="handled"
      refreshControl={query ? <RefreshControl refreshing={query.isRefetching} onRefresh={() => query.refetch()} /> : undefined}
    >
      {children}
    </ScrollView>
  );
}

export function Card({ title, children, right, style }: { title?: string; children?: ReactNode; right?: ReactNode; style?: any }) {
  return (
    <View style={[s.card, style]}>
      {(title || right) && (
        <View style={[s.rowBetween, { marginBottom: 8 }]}>
          {title ? <Text style={s.h2}>{title}</Text> : <View />}
          {right}
        </View>
      )}
      {children}
    </View>
  );
}

export function Tile({ label, value, note, tone, onPress }: { label: string; value: ReactNode; note?: string; tone?: 'warn' | 'bad' | 'good'; onPress?: () => void }) {
  const color = tone === 'bad' ? c.red : tone === 'warn' ? c.amber : tone === 'good' ? c.green : c.ink;
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={s.tile} accessibilityRole={onPress ? 'button' : undefined}>
      <Text style={s.tileLabel}>{label}</Text>
      <Text style={[s.tileValue, { color }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      {note && <Text style={s.small}>{note}</Text>}
    </Pressable>
  );
}
export const Tiles = ({ children }: { children: ReactNode }) => <View style={s.tiles}>{children}</View>;

export function Btn({ title, onPress, kind = 'default', disabled, small }: { title: string; onPress: () => void; kind?: 'default' | 'primary' | 'danger'; disabled?: boolean; small?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [s.btn, small && s.btnSmall, kind === 'primary' && s.btnPrimary, kind === 'danger' && s.btnDanger, (pressed || disabled) && { opacity: 0.6 }]}
    >
      <Text style={[s.btnText, small && { fontSize: 13 }, kind === 'primary' && { color: '#fff' }, kind === 'danger' && { color: c.red }]}>{title}</Text>
    </Pressable>
  );
}
export const Row = ({ children, between, style }: { children: ReactNode; between?: boolean; style?: any }) => <View style={[between ? s.rowBetween : s.row, style]}>{children}</View>;

export function ListRow({ title, sub, right, onPress, badge }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; onPress?: () => void; badge?: ReactNode }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [s.listRow, pressed && { backgroundColor: c.surface2 }]} accessibilityRole={onPress ? 'button' : undefined}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.rowTitle}>{title}</Text>
        {sub ? <Text style={s.small}>{sub}</Text> : null}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 3 }}>
        {right ? <Text style={s.num}>{right}</Text> : null}
        {badge}
      </View>
    </Pressable>
  );
}

export function KV({ items }: { items: [string, ReactNode][] }) {
  return (
    <View style={{ gap: 7 }}>
      {items.map(([k, v]) => (
        <View key={k} style={{ flexDirection: 'row', gap: 10 }}>
          <Text style={[s.small, { width: '40%' }]}>{k}</Text>
          {typeof v === 'object' && v !== null ? <View style={{ flex: 1 }}>{v}</View> : <Text style={{ flex: 1, color: c.ink }}>{v === null || v === undefined || v === '' ? '—' : String(v)}</Text>}
        </View>
      ))}
    </View>
  );
}

export const H = ({ children }: { children: ReactNode }) => <Text style={s.h1}>{children}</Text>;
export const Muted = ({ children }: { children: ReactNode }) => <Text style={s.small}>{children}</Text>;
export const Body = ({ children }: { children: ReactNode }) => <Text style={{ color: c.ink }}>{children}</Text>;

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' | 'bad' | 'good' }) {
  const bg = tone === 'warn' ? c.amberSoft : tone === 'bad' ? c.redSoft : tone === 'good' ? c.greenSoft : c.blueSoft;
  return <View style={{ backgroundColor: bg, padding: 11, borderRadius: 8 }}><Text style={{ color: c.ink, fontSize: 13.5 }}>{children}</Text></View>;
}

export const Empty = ({ title }: { title: string }) => <Text style={{ textAlign: 'center', color: c.muted, paddingVertical: 22 }}>{title}</Text>;

export function Load<T>({ query, children }: { query: UseQueryResult<T, any>; children: (data: T) => ReactNode }) {
  if (query.isLoading) return <View style={{ padding: 40 }}><ActivityIndicator color={c.accent} /></View>;
  if (query.error) {
    return (
      <View style={{ padding: 14, gap: 10 }}>
        <Notice tone="bad">{(query.error as Error).message}</Notice>
        <Btn title="Try again" onPress={() => query.refetch()} />
      </View>
    );
  }
  if (query.data === undefined) return null;
  return <>{children(query.data)}</>;
}

const tones: Record<string, [string, string]> = {
  good: [c.greenSoft, c.green], warn: [c.amberSoft, c.amber], bad: [c.redSoft, c.red], info: [c.blueSoft, c.blue], none: [c.grey, '#3f4d48'],
};
const toneOf: Record<string, string> = {
  paid: 'good', approved: 'good', active: 'good', resolved: 'good', vacant: 'good', trial: 'info', profile_completed: 'info', invitation_sent: 'info', assigned: 'info', in_progress: 'info', occupied: 'info',
  unpaid: 'warn', pending_verification: 'warn', partial: 'warn', partially_paid: 'warn', invitation_pending: 'warn', profile_incomplete: 'warn', open: 'warn', pending: 'warn', maintenance: 'warn',
  overdue: 'bad', rejected: 'bad', expired: 'bad', inactive: 'bad', reversed: 'bad',
};
const statusLabels: Record<string, string> = {
  ...STUDENT_STATUS_LABELS, ...INVOICE_STATUS_LABELS, ...PAYMENT_STATUS_LABELS, ...COMPLAINT_STATUS_LABELS, ...SUBSCRIPTION_LABELS,
  vacant: 'Vacant', occupied: 'Occupied', maintenance: 'Maintenance', pending: 'Pending approval',
};

export function Status({ value, label }: { value: string; label?: string }) {
  const [bg, fg] = tones[toneOf[value] ?? 'none'];
  return <View style={{ backgroundColor: bg, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 99, alignSelf: 'flex-start' }}><Text style={{ color: fg, fontSize: 11.5, fontWeight: '600' }}>{label ?? statusLabels[value] ?? value}</Text></View>;
}

export function Chips({ options, value, onChange, multi }: { options: [string, string][]; value: string | string[]; onChange: (v: any) => void; multi?: boolean }) {
  const selected = (v: string) => (multi ? (value as string[]).includes(v) : value === v);
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {options.map(([v, label]) => (
        <Pressable
          key={v}
          onPress={() => (multi ? onChange(selected(v) ? (value as string[]).filter((x) => x !== v) : [...(value as string[]), v]) : onChange(v))}
          style={[s.chip, selected(v) && s.chipOn]}
          accessibilityRole="radio"
          accessibilityState={{ selected: selected(v) }}
        >
          <Text style={[{ fontSize: 13, color: c.ink }, selected(v) && { color: '#fff', fontWeight: '600' }]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Shows only for someone with more than one PG. */
export function PropertyPicker() {
  const { me, propertyId, setPropertyId } = useAuth();
  if (!me || me.properties.length < 2) return null;
  return <Chips value={propertyId} onChange={setPropertyId} options={[['', 'All PGs'], ...me.properties.map((p) => [p.id, p.name] as [string, string])]} />;
}

export function Input(props: TextInputProps & { label?: string; error?: string; hint?: string }) {
  const { label, error, hint, style, ...rest } = props;
  return (
    <View style={{ gap: 4 }}>
      {label ? <Text style={s.label}>{label}</Text> : null}
      <TextInput placeholderTextColor="#8a9792" {...rest} style={[s.input, rest.multiline && { minHeight: 76, textAlignVertical: 'top' }, style]} />
      {hint && !error ? <Text style={s.small}>{hint}</Text> : null}
      {error ? <Text style={{ color: c.red, fontSize: 12.5 }}>{error}</Text> : null}
    </View>
  );
}

export function FilePick({ label, onUploaded, visibility, required }: { label: string; onUploaded: (id: string | null) => void; visibility?: 'private' | 'tenant'; required?: boolean }) {
  const [state, setState] = useState<{ uri?: string; busy?: boolean }>({});
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}{required ? '' : ' (optional)'}</Text>
      <Row>
        <Btn
          small
          title={state.busy ? 'Uploading…' : state.uri ? 'Change photo' : 'Choose photo'}
          disabled={state.busy}
          onPress={async () => {
            setState((old) => ({ ...old, busy: true }));
            try {
              const uploaded = await pickAndUpload(visibility);
              if (uploaded) onUploaded(uploaded.id);
              setState((old) => ({ uri: uploaded?.uri ?? old.uri }));
            } catch (error) {
              setState({});
              onUploaded(null);
              notifyUser('Upload failed', (error as Error).message);
            }
          }}
        />
        {state.uri && <Image source={{ uri: state.uri }} style={{ width: 44, height: 44, borderRadius: 6 }} />}
      </Row>
    </View>
  );
}

export function SecureImage({ id, height = 260 }: { id: string; height?: number }) {
  return <Image source={{ uri: fileUrl(id), headers: authHeaders() }} style={{ width: '100%', height, borderRadius: 8, backgroundColor: c.surface2 }} resizeMode="contain" accessibilityLabel="Uploaded file" />;
}

export function ShareBtn({ path, filename, label, query, small = true }: { path: string; filename: string; label: string; query?: any; small?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <Btn
      small={small}
      title={busy ? 'Preparing…' : label}
      disabled={busy}
      onPress={async () => {
        setBusy(true);
        try {
          await downloadAndShare(path, filename, query);
        } catch (error) {
          notifyUser('Could not download', (error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

// --- Forms ----------------------------------------------------------------------------------------

export interface FieldSpec {
  name: string;
  label: string;
  type?: 'text' | 'tel' | 'email' | 'date' | 'month' | 'password' | 'number' | 'money' | 'textarea' | 'select' | 'switch' | 'tags';
  options?: [string, string][];
  required?: boolean;
  hint?: string;
}

/** Field-list form. Money is typed in rupees and submitted as paise, and API field errors appear inline. */
export function Form({ fields, initial, submit, submitLabel = 'Save', onDone, success, children, onCancel }: {
  fields: FieldSpec[];
  initial?: Record<string, any>;
  submit: (values: any) => Promise<any>;
  submitLabel?: string;
  onDone?: (result: any) => void;
  success?: string;
  children?: ReactNode;
  onCancel?: () => void;
}) {
  const [values, setValues] = useState<Record<string, any>>(() => {
    const start: Record<string, any> = {};
    for (const f of fields) {
      const v = initial?.[f.name];
      if (f.type === 'money') start[f.name] = v === undefined || v === null ? '' : String(toRupees(v));
      else if (f.type === 'switch') start[f.name] = !!v;
      else if (f.type === 'tags') start[f.name] = Array.isArray(v) ? v.join(', ') : '';
      else if (f.type === 'number') start[f.name] = v === undefined || v === null ? '' : String(v);
      else start[f.name] = v ?? (f.type === 'select' && f.required && f.options?.length ? f.options[0][0] : '');
    }
    return start;
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const client = useQueryClient();

  const handle = async () => {
    setErrors({});
    setFormError('');
    const out: Record<string, any> = {};
    for (const f of fields) {
      const raw = values[f.name];
      if (f.type === 'money') {
        out[f.name] = raw === '' ? (f.required ? undefined : undefined) : toPaise(raw);
        if (f.required && (raw === '' || Number.isNaN(out[f.name]))) {
          setErrors({ [f.name]: `${f.label} is required` });
          return;
        }
      } else if (f.type === 'number') out[f.name] = raw === '' ? undefined : Number(raw);
      else if (f.type === 'tags') out[f.name] = String(raw).split(',').map((x) => x.trim()).filter(Boolean);
      else out[f.name] = raw === '' && !f.required ? null : raw;
    }
    setBusy(true);
    try {
      const result = await submit(out);
      await client.invalidateQueries();
      if (success) notifyUser(success);
      onDone?.(result);
    } catch (error) {
      if (error instanceof ApiError && error.fields && Object.keys(error.fields).some((k) => fields.some((f) => f.name === k))) setErrors(error.fields);
      else setFormError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 12 }}>
      {fields.map((f) => {
        const set = (v: any) => setValues((old) => ({ ...old, [f.name]: v }));
        const label = f.required ? f.label : `${f.label} (optional)`;
        if (f.type === 'switch') {
          return (
            <View key={f.name} style={{ gap: 2 }}>
              <Row between><Text style={[s.label, { flex: 1 }]}>{f.label}</Text><Switch value={values[f.name]} onValueChange={set} trackColor={{ true: c.accent }} accessibilityLabel={f.label} /></Row>
              {f.hint ? <Text style={s.small}>{f.hint}</Text> : null}
            </View>
          );
        }
        if (f.type === 'select') {
          return (
            <View key={f.name} style={{ gap: 5 }}>
              <Text style={s.label}>{label}</Text>
              <Chips value={values[f.name]} onChange={set} options={f.options ?? []} />
              {errors[f.name] ? <Text style={{ color: c.red, fontSize: 12.5 }}>{errors[f.name]}</Text> : null}
              {f.hint ? <Text style={s.small}>{f.hint}</Text> : null}
            </View>
          );
        }
        const keyboard = f.type === 'money' ? 'decimal-pad' : f.type === 'number' || f.type === 'tel' ? 'number-pad' : f.type === 'email' ? 'email-address' : 'default';
        return (
          <Input
            key={f.name}
            label={label}
            value={values[f.name]}
            onChangeText={set}
            error={errors[f.name]}
            hint={f.hint ?? (f.type === 'date' ? 'Format: YYYY-MM-DD' : f.type === 'month' ? 'Format: YYYY-MM' : undefined)}
            keyboardType={keyboard}
            autoCapitalize={f.type === 'email' || f.type === 'password' ? 'none' : undefined}
            secureTextEntry={f.type === 'password'}
            multiline={f.type === 'textarea'}
            placeholder={f.type === 'money' ? '₹' : f.type === 'date' ? 'YYYY-MM-DD' : undefined}
          />
        );
      })}
      {children}
      {formError ? <Notice tone="bad">{formError}</Notice> : null}
      <Row style={{ justifyContent: 'flex-end' }}>
        {onCancel && <Btn title="Cancel" onPress={onCancel} />}
        <Btn title={busy ? 'Saving…' : submitLabel} kind="primary" disabled={busy} onPress={handle} />
      </Row>
    </View>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.surface }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.rowBetween, { padding: 14, paddingTop: Math.max(14, Platform.OS === 'ios' ? 14 : insets.top + 8), borderBottomWidth: 1, borderBottomColor: c.line }]}>
          <Text style={[s.h2, { flex: 1 }]}>{title}</Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10}><Text style={{ fontSize: 22, color: c.muted }}>×</Text></Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 40, gap: 12 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function FormSheet(props: Parameters<typeof Form>[0] & { title: string; onClose: () => void; intro?: ReactNode }) {
  const { title, onClose, onDone, intro, ...rest } = props;
  return (
    <Sheet title={title} onClose={onClose}>
      {intro}
      <Form {...rest} onCancel={onClose} onDone={(r) => { onClose(); onDone?.(r); }} />
    </Sheet>
  );
}

export const s = StyleSheet.create({
  card: { backgroundColor: c.surface, borderRadius: 10, borderWidth: 1, borderColor: c.line, padding: 13 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: 10, padding: 11, flexGrow: 1, flexBasis: '46%', minWidth: 140 },
  tileLabel: { color: c.muted, fontSize: 12, fontWeight: '500' },
  tileValue: { fontSize: 19, fontWeight: '700', marginTop: 2 },
  h1: { fontSize: 21, fontWeight: '700', color: c.ink },
  h2: { fontSize: 15.5, fontWeight: '700', color: c.ink },
  small: { fontSize: 12.5, color: c.muted },
  label: { fontSize: 13, fontWeight: '600', color: c.ink },
  num: { color: c.ink, fontVariant: ['tabular-nums'], fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
  rowTitle: { color: c.ink, fontWeight: '600' },
  btn: { borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  btnSmall: { paddingHorizontal: 10, paddingVertical: 6 },
  btnPrimary: { backgroundColor: c.accent, borderColor: c.accent },
  btnDanger: { borderColor: '#eec4c0' },
  btnText: { fontWeight: '600', color: c.ink, fontSize: 14 },
  input: { borderWidth: 1, borderColor: '#c7d1cc', borderRadius: 8, paddingHorizontal: 11, paddingVertical: 10, backgroundColor: '#fff', color: c.ink, fontSize: 15 },
  chip: { borderWidth: 1, borderColor: '#c7d1cc', borderRadius: 99, paddingHorizontal: 11, paddingVertical: 6, backgroundColor: '#fff' },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
});
