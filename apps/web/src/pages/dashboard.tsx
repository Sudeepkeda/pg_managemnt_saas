import { formatDate, formatPeriod } from '@pg/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Empty, inr, Load, PageHead, Status, Tile } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function OwnerDashboard() {
  const { propertyId, can, me } = useAuth();
  const query = useQuery({ queryKey: ['dashboard', propertyId], queryFn: () => api.get('/dashboard', { propertyId }) });
  const actions: [string, string, boolean][] = [
    ['Add student', '/students?new=1', can('students')],
    ['Add room', '/rooms', can('rooms')],
    ['Allocate bed', '/rooms', can('rooms')],
    ['Generate rent', '/invoices?generate=1', can('rent')],
    ['Record payment', '/payments?record=1', can('payments')],
    ['Verify payment', '/payments?status=pending_verification', can('payments')],
    ['Add expense', '/expenses?new=1', can('expenses')],
    ['View reports', '/reports', can('reports')],
  ];
  const propertyName = me?.properties.find((p) => p.id === propertyId)?.name;
  return (
    <>
      <PageHead title="Dashboard" sub={propertyName ?? (me && me.properties.length > 1 ? 'All your PGs' : undefined)} />
      <div className="row mb">
        {actions.filter(([, , allowed]) => allowed).map(([label, to]) => <Link key={label} className="btn sm" to={to}>{label}</Link>)}
      </div>
      <Load query={query}>
        {(d: any) => (
          <div className="stack">
            {d.awaitingApproval.count > 0 && can('payments') && (
              <div className="notice warn row between">
                <span><strong>{d.awaitingApproval.count} payment{d.awaitingApproval.count > 1 ? 's' : ''}</strong> worth {inr(d.awaitingApproval.amount)} waiting for you to verify against your bank statement.</span>
                <Link className="btn sm" to="/payments?status=pending_verification">Verify now</Link>
              </div>
            )}
            <div className="tiles">
              <Tile label="Total students" value={d.totalStudents} to="/students" />
              <Tile label="Active students" value={d.activeStudents} to="/students?status=active" />
              <Tile label="Vacant beds" value={d.vacantBeds} tone={d.vacantBeds ? 'good' : undefined} to="/rooms" note={d.maintenanceBeds ? `${d.maintenanceBeds} under maintenance` : undefined} />
              <Tile label="Occupied beds" value={d.occupiedBeds} to="/rooms" />
              <Tile label={`Rent generated, ${formatPeriod(d.period)}`} value={inr(d.rentGenerated)} to="/invoices" />
              <Tile label="Rent collected this month" value={inr(d.rentCollected)} tone="good" to="/payments" />
              <Tile label="Pending payments" value={inr(d.pendingPayments)} tone={d.pendingPayments ? 'warn' : undefined} to="/invoices?status=open" />
              <Tile label="Overdue payments" value={inr(d.overduePayments)} tone={d.overduePayments ? 'bad' : undefined} note={d.overdueCount ? `${d.overdueCount} invoice${d.overdueCount === 1 ? '' : 's'}` : undefined} to="/invoices?status=overdue" />
              <Tile label="Awaiting approval" value={d.awaitingApproval.count} tone={d.awaitingApproval.count ? 'warn' : undefined} to="/payments?status=pending_verification" />
              <Tile label="Expenses this month" value={inr(d.monthlyExpenses)} to="/expenses" />
              <Tile label="Pending complaints" value={d.pendingComplaintsCount} tone={d.pendingComplaintsCount ? 'warn' : undefined} to="/complaints" />
            </div>

            <div>
              <h2 className="mb">Money held for students</h2>
              <p className="small muted mb">Kept apart from rent. It counts as rent only when applied to an invoice.</p>
              <div className="grid-2">
                <div className="card">
                  <div className="card-head">
                    <div><h3>Advance payments</h3><div className="tile-value">{inr(d.advances.total)}</div></div>
                    <Link className="btn sm" to="/payments?tab=advance">View all</Link>
                  </div>
                  {d.advances.list.length === 0 && <p className="small muted">No advance balances right now.</p>}
                  {d.advances.list.map((a: any) => (
                    <div className="list-row" key={a.studentId}><Link to={`/students/${a.studentId}`}>{a.studentName}</Link><span className="num">{inr(a.balance)}</span></div>
                  ))}
                </div>
                <div className="card">
                  <div className="card-head">
                    <div><h3>Security deposits received</h3><div className="tile-value">{inr(d.depositsReceived)}</div></div>
                    <Link className="btn sm" to="/deposits">View all</Link>
                  </div>
                  <p className="small muted">From students currently staying.</p>
                </div>
              </div>
            </div>

            <div className="grid-3">
              <div className="card">
                <h2 className="mb">Recent admissions</h2>
                {d.recentAdmissions.length === 0 && <Empty title="No students yet" />}
                {d.recentAdmissions.map((s: any) => (
                  <div className="list-row" key={s.id}>
                    <div className="grow"><Link to={`/students/${s.id}`}>{s.name}</Link><div className="small muted">Room {s.roomNumber ?? '—'} · {formatDate(s.joiningDate)}</div></div>
                    <Status value={s.status} />
                  </div>
                ))}
              </div>
              <div className="card">
                <h2 className="mb">Upcoming checkouts</h2>
                {d.upcomingCheckouts.length === 0 && <Empty title="None in the next 30 days" />}
                {d.upcomingCheckouts.map((s: any) => (
                  <div className="list-row" key={s.id}>
                    <div className="grow"><Link to={`/students/${s.id}`}>{s.name}</Link><div className="small muted">Room {s.roomNumber ?? '—'}</div></div>
                    <span className="small nowrap">{formatDate(s.expectedCheckoutDate)}</span>
                  </div>
                ))}
              </div>
              <div className="card">
                <h2 className="mb">Pending complaints</h2>
                {d.pendingComplaints.length === 0 && <Empty title="All clear" />}
                {d.pendingComplaints.map((c: any) => (
                  <div className="list-row" key={c.id}>
                    <div className="grow"><Link to={`/complaints/${c.id}`}>{c.category}</Link><div className="small muted">{c.studentName}</div></div>
                    <Status value={c.status} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Load>
    </>
  );
}
