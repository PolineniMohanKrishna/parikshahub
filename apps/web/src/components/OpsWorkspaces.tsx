import React, { useEffect, useState } from 'react';
import { apiRequest, AuthUser } from '../api';
import { Exam } from './AdminPortal';

export function DepartmentWorkspace({ user, token }: { user: AuthUser; token: string }) {
  const deptId = user.departmentId || 'DEPT-PWD';
  const [deliveries, setDeliveries] = useState<any[]>([]);
  const [simDeliveries, setSimDeliveries] = useState<any[]>([]);
  const [isDown, setIsDown] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function refresh() {
    const [dRes, sRes, fRes] = await Promise.all([
      apiRequest<{ deliveries: any[] }>(`/notifications/departments/${deptId}/deliveries`, { token }),
      apiRequest<{ deliveries: any[] }>(`/sim/departments/${deptId}/deliveries`, { token }),
      apiRequest<{ faults: any }>('/sim/faults', { token }),
    ]);
    if (dRes.data?.deliveries) setDeliveries(dRes.data.deliveries);
    if (sRes.data?.deliveries) setSimDeliveries(sRes.data.deliveries);
    if (fRes.data?.faults?.departments?.[deptId]) {
      setIsDown(Boolean(fRes.data.faults.departments[deptId].down));
    }
  }

  useEffect(() => {
    void refresh();
  }, [token, deptId]);

  async function toggleOutage(down: boolean) {
    setMsg(null);
    await apiRequest('/sim/faults', {
      method: 'POST',
      token,
      body: { departments: { [deptId]: { down } } },
    });
    setIsDown(down);
    setMsg(down ? `Simulated ${deptId} 503 outage enabled` : `${deptId} endpoint restored — retrying queued webhooks`);
    setTimeout(() => void refresh(), 300);
  }

  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {msg && <div className="success">{msg}</div>}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h2 className="card-title" style={{ margin: 0, border: 'none' }}>
              Recruiting Department Portal — {deptId}
            </h2>
            <p className="subtitle">Receives HMAC-SHA256 signed result &amp; revision selection lists with outage retry.</p>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <button
              type="button"
              className={`btn btn-sm ${isDown ? 'btn-accent' : 'btn-secondary'}`}
              onClick={() => void toggleOutage(!isDown)}
            >
              {isDown ? 'Restore Endpoint (Stop 503 Outage)' : 'Simulate 24h Endpoint Outage (503)'}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refresh()}>
              Refresh
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <h2 className="card-title">Signed Webhook Deliveries ({deliveries.length})</h2>
        {deliveries.length === 0 ? (
          <p className="subtitle">No selection webhook deliveries queued yet.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Event</th>
                <th>Exam / Revision</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>Last Error</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((d) => (
                <tr key={d.id}>
                  <td><code>{d.eventType}</code></td>
                  <td>{d.examId.slice(0, 8)} · Rev {d.revision}</td>
                  <td><span className={`badge ${d.status === 'DELIVERED' ? 'badge-ok' : 'badge-warn'}`}>{d.status}</span></td>
                  <td>{d.attemptCount}</td>
                  <td>{d.lastError || 'Verified HMAC'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {simDeliveries.length > 0 && (
        <div className="card">
          <h2 className="card-title">Department Receiver Inbox — HMAC Verified ({simDeliveries.length})</h2>
          {simDeliveries.map((s) => (
            <div key={s.deliveryId} className="subtitle" style={{ marginBottom: '6px' }}>
              <span className="badge badge-ok">HMAC VERIFIED</span> <strong>{s.eventType}</strong> · Signature:{' '}
              <code>{s.signature.slice(0, 16)}...</code> · Received: {new Date(s.receivedAt).toLocaleString()}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CandidateNotificationsPanel({ token }: { token: string }) {
  const [items, setItems] = useState<any[]>([]);

  async function refresh() {
    const res = await apiRequest<{ notifications: any[] }>('/notifications/mine', { token });
    if (res.data?.notifications) setItems(res.data.notifications);
  }

  useEffect(() => {
    void refresh();
  }, [token]);

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
        <h2 className="card-title" style={{ margin: 0, border: 'none' }}>
          Dispatched Notifications ({items.length})
        </h2>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => void refresh()}>
          Refresh
        </button>
      </div>
      {items.length === 0 ? (
        <p className="subtitle">No SMS or WhatsApp notifications dispatched yet.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Channel</th>
              <th>Status</th>
              <th>Message</th>
            </tr>
          </thead>
          <tbody>
            {items.map((n) => (
              <tr key={n.id}>
                <td><span className="badge">{n.channel}</span></td>
                <td><span className={`badge ${n.status === 'DELIVERED' ? 'badge-ok' : 'badge-warn'}`}>{n.status}</span></td>
                <td>{n.body}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function AdminOpsTools({ token, exams }: { token: string; exams: Exam[] }) {
  const [traceId, setTraceId] = useState('');
  const [traceEvents, setTraceEvents] = useState<any[] | null>(null);
  const [rebuildExamId, setRebuildExamId] = useState(exams[0]?.id || '');
  const [rebuildResult, setRebuildResult] = useState<any | null>(null);

  useEffect(() => {
    if (!rebuildExamId && exams[0]?.id) setRebuildExamId(exams[0].id);
  }, [exams]);

  async function handleTraceLookup(e: React.FormEvent) {
    e.preventDefault();
    if (!traceId.trim()) return;
    const res = await apiRequest<{ events: any[] }>(`/read/trace/${encodeURIComponent(traceId.trim())}`, { token });
    if (res.data?.events) setTraceEvents(res.data.events);
  }

  async function handleRebuildMerit() {
    if (!rebuildExamId) return;
    const res = await apiRequest<any>(`/read/merit/${rebuildExamId}/rebuild`, { method: 'POST', token });
    if (res.data) setRebuildResult(res.data);
  }

  return (
    <div className="grid-2" style={{ marginTop: '16px' }}>
      <div className="card">
        <h2 className="card-title">Distributed Trace Lookup</h2>
        <form onSubmit={handleTraceLookup} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <input
            type="text"
            placeholder="Paste traceId (e.g. trc_...)"
            value={traceId}
            onChange={(e) => setTraceId(e.target.value)}
            style={{ flex: 1, minWidth: '200px', padding: '7px 10px' }}
          />
          <button className="btn btn-sm" type="submit">Trace Events</button>
        </form>
        {traceEvents && (
          <div style={{ marginTop: '10px', maxHeight: '180px', overflowY: 'auto' }}>
            {traceEvents.length === 0 ? (
              <p className="subtitle">No events logged for traceId.</p>
            ) : (
              traceEvents.map((ev) => (
                <div key={ev.eventId} className="subtitle" style={{ marginBottom: '4px' }}>
                  <code>{ev.producer}</code> → <strong>{ev.eventType}</strong> (v{ev.version})
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="card-title">Read-Model Merit Rebuild (Scenario 18)</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <select
            value={rebuildExamId}
            onChange={(e) => setRebuildExamId(e.target.value)}
            style={{ width: '100%', minWidth: 0, padding: '8px 10px' }}
          >
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>{ex.title}</option>
            ))}
          </select>
          <button
            className="btn btn-secondary btn-sm"
            type="button"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => void handleRebuildMerit()}
          >
            Rebuild From Event History
          </button>
        </div>
        {rebuildResult && (
          <div className="subtitle" style={{ marginTop: '10px' }}>
            Replayed <strong>{rebuildResult.replayedEvents}</strong> event(s) · Checksum:{' '}
            <code>{rebuildResult.checksum || 'N/A'}</code>
          </div>
        )}
      </div>
    </div>
  );
}
