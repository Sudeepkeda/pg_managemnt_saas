import { BED_STATUS_LABELS, BED_STATUSES, PROPERTY_TYPE_LABELS, PROPERTY_TYPES, PRORATION_LABELS, PRORATION_RULES } from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Dialog, Empty, FilePick, Form, FormDialog, inr, KV, Load, PageHead, SecureImage, Status, Tile, useAction, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function PropertiesPage() {
  const query = useQuery({ queryKey: ['properties'], queryFn: () => api.get('/properties') });
  const { me } = useAuth();
  return (
    <>
      <PageHead title="Properties" sub="Your PG profiles and their settings" actions={me?.user.role === 'owner' && <Link className="btn primary" to="/properties/new">Add property</Link>} />
      <Load query={query}>
        {(d: any) => (
          <div className="grid-2">
            {d.properties.map((p: any) => (
              <div className="card" key={p.id}>
                <div className="card-head"><h2>{p.name}</h2><span className="badge">{PROPERTY_TYPE_LABELS[p.type]}</span></div>
                <p className="muted small mb">{p.address}</p>
                <KV items={[['Phone', p.phone], ['Floors', p.floorsCount], ['Food', p.foodAvailable ? 'Available' : 'Not available'], ['Rent due', `Day ${p.rentDueDay} of the month`], ['UPI ID', p.upiId]]} />
                <div className="row" style={{ marginTop: 12 }}>
                  <Link className="btn sm" to={`/properties/${p.id}`}>Edit profile</Link>
                  <Link className="btn sm" to={`/properties/${p.id}/settings`}>Payment & rent settings</Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </Load>
    </>
  );
}

const propertyFields = [
  { name: 'name', label: 'PG name', required: true, span: true },
  { name: 'address', label: 'Property address', type: 'textarea' as const, required: true },
  { name: 'city', label: 'City' },
  { name: 'phone', label: 'Contact number', type: 'tel' as const, required: true },
  { name: 'email', label: 'Property email', type: 'email' as const },
  { name: 'type', label: 'Property type', type: 'select' as const, required: true, options: PROPERTY_TYPES.map((t) => [t, PROPERTY_TYPE_LABELS[t]] as [string, string]) },
  { name: 'floorsCount', label: 'Number of floors', type: 'number' as const, required: true },
  { name: 'facilities', label: 'Facilities', type: 'tags' as const, hint: 'Separate with commas: Wi-Fi, Laundry, CCTV', span: true },
  { name: 'foodAvailable', label: 'Food is available', type: 'checkbox' as const, span: true },
  { name: 'foodDetails', label: 'Food details and timings', type: 'textarea' as const },
  { name: 'rules', label: 'PG rules and regulations', type: 'textarea' as const },
  { name: 'checkinPolicy', label: 'Check-in policy', type: 'textarea' as const },
  { name: 'checkoutPolicy', label: 'Checkout policy', type: 'textarea' as const },
  { name: 'ownerDetails', label: 'Owner details', type: 'textarea' as const },
];

export function PropertyForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { refresh, me } = useAuth();
  const query = useQuery({ queryKey: ['property', id], queryFn: () => api.get(`/properties/${id}`), enabled: !!id });
  const [photos, setPhotos] = useState<string[] | null>(null);
  const firstProperty = !id && me?.properties.length === 0;

  const render = (property?: any) => {
    const currentPhotos = photos ?? property?.photoFileIds ?? [];
    return (
      <div className="card" style={{ maxWidth: 760 }}>
        <Form
          initial={property ?? { type: 'boys', floorsCount: 1, facilities: [], ownerDetails: me?.user.name }}
          fields={propertyFields}
          submit={(v) => {
            const body = { ...v, facilities: v.facilities ?? [], floorsCount: v.floorsCount ?? 1, foodAvailable: !!v.foodAvailable, photoFileIds: currentPhotos };
            return id ? api.patch(`/properties/${id}`, body) : api.post('/properties', body);
          }}
          onDone={async (result) => {
            await refresh();
            navigate(id ? '/properties' : `/rooms?property=${result.property.id}`);
          }}
          success={id ? 'Property saved' : 'Property added. Now add your rooms.'}
          submitLabel={id ? 'Save changes' : 'Create property'}
        >
          <div style={{ marginTop: 12 }}>
            <FilePick label="Add a property photo" accept="image/*" visibility="tenant" onUploaded={(fileId) => fileId && setPhotos([...currentPhotos, fileId])} />
            {currentPhotos.length > 0 && (
              <div className="thumbs" style={{ marginTop: 8 }}>
                {currentPhotos.map((fileId: string) => <SecureImage key={fileId} id={fileId} alt="Property" />)}
              </div>
            )}
          </div>
        </Form>
      </div>
    );
  };

  return (
    <>
      <PageHead title={id ? 'Edit property' : firstProperty ? 'Welcome! Set up your first PG' : 'Add property'} sub={firstProperty ? 'Add the details students will see. You can change them later.' : undefined} />
      {id ? <Load query={query}>{(d: any) => render(d.property)}</Load> : render()}
    </>
  );
}

export function PropertySettings() {
  const { id } = useParams();
  const query = useQuery({ queryKey: ['property', id], queryFn: () => api.get(`/properties/${id}`) });
  const [qr, setQr] = useState<string | null | undefined>(undefined);
  return (
    <Load query={query}>
      {(d: any) => {
        const p = d.property;
        const qrId = qr === undefined ? p.upiQrFileId : qr;
        return (
          <>
            <PageHead title="Payment & rent settings" sub={p.name} />
            <div className="card" style={{ maxWidth: 760 }}>
              <div className="notice mb">Students pay you directly by UPI. No payment gateway is involved, so money only counts as collected after you verify it against your bank statement.</div>
              <Form
                initial={p}
                fields={[
                  { name: 'upiId', label: 'UPI ID', placeholder: 'yourname@bank' },
                  { name: 'upiAccountHolder', label: 'Account holder name' },
                  { name: 'paymentInstructions', label: 'Payment instructions', type: 'textarea' },
                  { name: 'paymentSubmissionsEnabled', label: 'Let students submit UPI payments for verification', type: 'checkbox', span: true },
                  { name: 'rentDueDay', label: 'Rent due day of the month', type: 'number', required: true, hint: '1 to 31. Shorter months use their last day.' },
                  { name: 'invoiceDay', label: 'Generate invoices on day', type: 'number', required: true, hint: '1 to 28' },
                  { name: 'autoGenerateInvoices', label: 'Generate monthly invoices automatically', type: 'checkbox', span: true },
                  { name: 'prorationRule', label: 'Mid-month joining and checkout rent', type: 'select', required: true, span: true, options: PRORATION_RULES.map((r) => [r, PRORATION_LABELS[r]] as [string, string]) },
                  { name: 'lateFeeAmount', label: 'Late fee', type: 'money', hint: 'Added once per invoice. Leave at 0 for none.' },
                  { name: 'lateFeeAfterDays', label: 'Days after the due date', type: 'number' },
                  { name: 'autoApplyLateFee', label: 'Apply late fees automatically', type: 'checkbox', span: true },
                  { name: 'requireIdProof', label: 'Students must enter an identity number', type: 'checkbox', span: true, hint: 'Aadhaar or another ID. Numbers are encrypted and shown masked.' },
                  { name: 'expenseApprovalEnabled', label: 'Staff expenses need owner approval', type: 'checkbox', span: true },
                ]}
                submit={(v) => api.patch(`/properties/${id}/settings`, { ...v, upiQrFileId: qrId, lateFeeAmount: v.lateFeeAmount ?? 0, upiId: v.upiId ?? '' })}
                success="Settings saved"
              >
                <div style={{ marginTop: 12 }} className="stack-sm">
                  <FilePick label="UPI QR code" accept="image/*" visibility="tenant" fileId={qrId} onUploaded={(fileId) => fileId && setQr(fileId)} />
                  {qrId && <SecureImage id={qrId} className="qr" alt="UPI QR code" />}
                </div>
              </Form>
            </div>
          </>
        );
      }}
    </Load>
  );
}

export function RoomsPage() {
  const { propertyId, me, can } = useAuth();
  const initial = new URLSearchParams(window.location.search).get('property');
  const selected = propertyId || initial || me?.properties[0]?.id || '';
  const [picked, setPicked] = useState(selected);
  const active = propertyId || picked;
  const query = useQuery({ queryKey: ['structure', active], queryFn: () => api.get('/structure', { propertyId: active }), enabled: !!active });
  const [dialog, setDialog] = useState<any>(null);
  const toast = useToast();
  const removeRoom = useAction((id: string) => api.delete(`/rooms/${id}`), { success: 'Room deleted' });
  const canEdit = can('rooms');

  return (
    <>
      <PageHead
        title="Rooms & beds"
        sub="Tap a bed to allocate a student, change its rent or mark it for maintenance"
        actions={canEdit && <button className="btn primary" onClick={() => setDialog({ type: 'building' })}>Add building</button>}
      />
      {!propertyId && me && me.properties.length > 1 && (
        <div className="filters">
          <select className="input" value={picked} onChange={(e) => setPicked(e.target.value)} aria-label="Choose PG">
            {me.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      )}
      <Load query={query}>
        {(d: any) => (
          <div className="stack">
            <div className="tiles">
              <Tile label="Rooms" value={d.summary.rooms} />
              <Tile label="Total beds" value={d.summary.beds} />
              <Tile label="Occupied" value={d.summary.occupied} note={d.summary.beds ? `${Math.round((d.summary.occupied / d.summary.beds) * 100)}% occupancy` : undefined} />
              <Tile label="Vacant" value={d.summary.vacant} tone="good" />
              <Tile label="Maintenance" value={d.summary.maintenance} tone={d.summary.maintenance ? 'warn' : undefined} />
            </div>
            {d.buildings.length === 0 && <div className="card"><Empty title="No buildings yet"><p>Add a building, then its floors and rooms.</p></Empty></div>}
            {d.buildings.map((b: any) => (
              <div className="card" key={b.id}>
                <div className="card-head">
                  <h2>{b.name}</h2>
                  {canEdit && <button className="btn sm" onClick={() => setDialog({ type: 'floor', buildingId: b.id })}>Add floor</button>}
                </div>
                {b.floors.length === 0 && <p className="small muted">No floors yet.</p>}
                {b.floors.map((f: any) => (
                  <div key={f.id} style={{ marginBottom: 12 }}>
                    <div className="row between">
                      <h3>{f.name}</h3>
                      {canEdit && <button className="btn sm" onClick={() => setDialog({ type: 'room', floorId: f.id })}>Add room</button>}
                    </div>
                    {f.rooms.map((room: any) => {
                      const used = room.beds.filter((bed: any) => bed.status === 'occupied').length;
                      return (
                        <div className="room" key={room.id}>
                          <div className="row between" style={{ marginBottom: 8 }}>
                            <div><strong>Room {room.number}</strong> <span className="small muted">{used} of {room.beds.length} beds occupied</span></div>
                            {canEdit && (
                              <div className="row">
                                <button className="btn sm" onClick={() => setDialog({ type: 'addBed', room })}>Add bed</button>
                                <button className="btn sm danger" onClick={() => { if (window.confirm(`Delete room ${room.number} and its beds?`)) removeRoom.mutate(room.id); }}>Delete</button>
                              </div>
                            )}
                          </div>
                          <div className="bed-grid">
                            {room.beds.map((bed: any) => (
                              <button key={bed.id} className={`bed ${bed.status}`} onClick={() => (canEdit ? setDialog({ type: 'bed', bed, room }) : toast('You do not have permission to change beds', true))}>
                                <div className="row between"><strong>Bed {bed.number}</strong><span className="small muted">{inr(bed.rent)}</span></div>
                                <div className="small">{bed.student ? bed.student.name : BED_STATUS_LABELS[bed.status as keyof typeof BED_STATUS_LABELS]}</div>
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </Load>
      {dialog?.type === 'building' && <FormDialog title="Add building" onClose={() => setDialog(null)} fields={[{ name: 'name', label: 'Building name', required: true, span: true }]} initial={{ name: 'Main block' }} submit={(v) => api.post('/buildings', { ...v, propertyId: active })} success="Building added" />}
      {dialog?.type === 'floor' && <FormDialog title="Add floor" onClose={() => setDialog(null)} fields={[{ name: 'name', label: 'Floor name', required: true, span: true, placeholder: 'Ground floor' }]} submit={(v) => api.post('/floors', { ...v, buildingId: dialog.buildingId })} success="Floor added" />}
      {dialog?.type === 'room' && (
        <FormDialog
          title="Add room"
          onClose={() => setDialog(null)}
          fields={[
            { name: 'number', label: 'Room number', required: true },
            { name: 'capacity', label: 'Capacity (beds)', type: 'number', required: true },
            { name: 'defaultRent', label: 'Rent per bed', type: 'money', required: true, span: true, hint: 'You can change this for individual beds later.' },
          ]}
          initial={{ capacity: 2 }}
          submit={(v) => api.post('/rooms', { ...v, floorId: dialog.floorId })}
          success="Room added with its beds"
        />
      )}
      {dialog?.type === 'addBed' && <FormDialog title={`Add a bed to room ${dialog.room.number}`} onClose={() => setDialog(null)} initial={{ rent: dialog.room.defaultRent }} fields={[{ name: 'number', label: 'Bed number', required: true }, { name: 'rent', label: 'Rent', type: 'money', required: true }]} submit={(v) => api.post(`/rooms/${dialog.room.id}/beds`, v)} success="Bed added" />}
      {dialog?.type === 'bed' && <BedDialog bed={dialog.bed} room={dialog.room} propertyId={active} onClose={() => setDialog(null)} />}
    </>
  );
}

function BedDialog({ bed, room, propertyId, onClose }: { bed: any; room: any; propertyId: string; onClose: () => void }) {
  const waiting = useQuery({
    queryKey: ['students', 'unallocatable', propertyId],
    queryFn: () => api.get('/students', { propertyId, limit: 300 }),
    enabled: bed.status === 'vacant',
  });
  const navigate = useNavigate();
  const [studentId, setStudentId] = useState('');
  const allocate = useAction(() => api.post(`/students/${studentId}/allocate`, { bedId: bed.id }), { success: 'Student moved to this bed', onDone: onClose });
  return (
    <Dialog title={`Room ${room.number}, bed ${bed.number}`} onClose={onClose}>
      <div className="stack">
        <div className="row"><Status value={bed.status} />{bed.student && <Link to={`/students/${bed.student.id}`}>{bed.student.name}</Link>}</div>
        <Form
          initial={bed}
          fields={[
            { name: 'number', label: 'Bed number', required: true },
            { name: 'rent', label: 'Bed rent', type: 'money', required: true },
            ...(bed.status === 'occupied' ? [] : [{ name: 'status', label: 'Status', type: 'select' as const, required: true, options: BED_STATUSES.filter((s) => s !== 'occupied').map((s) => [s, BED_STATUS_LABELS[s]] as [string, string]) }]),
          ]}
          submit={(v) => api.patch(`/beds/${bed.id}`, v)}
          success="Bed updated"
          onDone={onClose}
        />
        {bed.status === 'vacant' && (
          <div className="card" style={{ background: 'var(--surface-2)' }}>
            <h3 className="mb">Allocate this bed</h3>
            <div className="row">
              <button className="btn primary sm" onClick={() => navigate(`/students?new=1&bed=${bed.id}&property=${propertyId}&rent=${bed.rent}`)}>Add a new student</button>
              <span className="small muted">or move a current student:</span>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <select className="input grow" value={studentId} onChange={(e) => setStudentId(e.target.value)} aria-label="Student to move">
                <option value="">Select student…</option>
                {waiting.data?.students.map((s: any) => <option key={s.id} value={s.id}>{s.name}{s.roomNumber ? ` (room ${s.roomNumber}/${s.bedNumber})` : ' (no bed)'}</option>)}
              </select>
              <button className="btn sm" disabled={!studentId || allocate.isPending} onClick={() => allocate.mutate(undefined)}>Move here</button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
