import React, { useEffect, useState } from 'react';
import { apiRequest } from '../api';
import { AdminScoringTab } from './ScoringWorkspaces';
import { AdminOpsTools } from './OpsWorkspaces';

export interface Exam {
  id: string;
  title: string;
  feeAmount: number;
  status: string;
  createdAt: string;
}

export interface District {
  code: string;
  name: string;
}

type AdminTab = 'overview' | 'exams' | 'allocation' | 'scoring' | 'controls';

interface CentreItem {
  id: string;
  name: string;
  district: string;
  totalCapacity: number;
  groundFloorCapacity: number;
  active: boolean;
  _count?: { allocations: number };
}

interface AllocationItem {
  id: string;
  applicationId: string;
  userId: string;
  candidateName?: string;
  centreId: string;
  shiftId: string;
  seatNumber: number;
  isGroundFloor: boolean;
  hasScribe: boolean;
  allocationVersion: number;
  centre?: { name: string; district: string };
  shift?: { label: string };
}

interface AllocationRunItem {
  id: string;
  examId: string;
  status: string;
  totalAllocated: number;
  checksum?: string | null;
  createdAt: string;
}

interface ClockState {
  mode: string;
  now: string;
}

interface PaymentFaults {
  timeoutOnCallback: boolean;
  duplicateCallbackCount: number;
  lateCallbackDelayMs: number;
  callbackMismatchFail: boolean;
}

export function AdminPortal({ token }: { token: string }) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [exams, setExams] = useState<Exam[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [centres, setCentres] = useState<CentreItem[]>([]);
  const [selectedAllocExam, setSelectedAllocExam] = useState('');
  const [allocRuns, setAllocRuns] = useState<AllocationRunItem[]>([]);
  const [allocations, setAllocations] = useState<AllocationItem[]>([]);
  const [filterCentreId, setFilterCentreId] = useState<string>('ALL');
  const [allocSubTab, setAllocSubTab] = useState<'candidates' | 'centres'>('candidates');
  const [showAddCentre, setShowAddCentre] = useState(false);
  const [filterDistrict, setFilterDistrict] = useState<string>('ALL');
  const [newCentreName, setNewCentreName] = useState('');
  const [newCentreDistrict, setNewCentreDistrict] = useState('D01');
  const [newCentreTotal, setNewCentreTotal] = useState('400');
  const [newCentreGf, setNewCentreGf] = useState('80');
  const [clockState, setClockState] = useState<ClockState | null>(null);
  const [faults, setFaults] = useState<PaymentFaults>({
    timeoutOnCallback: false,
    duplicateCallbackCount: 1,
    lateCallbackDelayMs: 0,
    callbackMismatchFail: false,
  });
  const [examTitle, setExamTitle] = useState('');
  const [feeAmount, setFeeAmount] = useState('500');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const [examRes, distRes, clkRes, fltRes, ctrRes] = await Promise.all([
      apiRequest<{ exams: Exam[] }>('/exams', { token }),
      apiRequest<{ districts: District[] }>('/exams/districts', { token }),
      apiRequest<ClockState>('/clock', { token }),
      apiRequest<{ faults: { payment: PaymentFaults } }>('/sim/faults', { token }),
      apiRequest<{ centres: CentreItem[] }>('/allocation/centres', { token }),
    ]);
    if (examRes.data?.exams) {
      setExams(examRes.data.exams);
      const targetId = selectedAllocExam || examRes.data.exams[0]?.id || '';
      if (!selectedAllocExam && targetId) setSelectedAllocExam(targetId);
      if (targetId) {
        const allocRes = await apiRequest<{ allocations: AllocationItem[]; runs: AllocationRunItem[] }>(
          `/allocation/exams/${targetId}`,
          { token }
        );
        if (allocRes.data) {
          setAllocations(allocRes.data.allocations);
          setAllocRuns(allocRes.data.runs);
        }
      }
    }
    if (distRes.data?.districts) setDistricts(distRes.data.districts);
    if (clkRes.data) setClockState(clkRes.data);
    if (fltRes.data?.faults?.payment) setFaults(fltRes.data.faults.payment);
    if (ctrRes.data?.centres) setCentres(ctrRes.data.centres);
  }

  useEffect(() => {
    void refresh();
  }, [token, selectedAllocExam]);

  async function handleCreateExam(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    const res = await apiRequest<{ exam: Exam }>('/exams', {
      method: 'POST',
      token,
      body: { title: examTitle.trim(), feeAmount: Number(feeAmount) },
    });
    setSubmitting(false);
    if (res.error || !res.data) {
      setError(res.error || 'Failed to create examination');
      return;
    }
    const examId = res.data.exam.id;
    const defaultShifts = [
      { id: `${examId}-S1`, examId, label: 'Day 1 - Morning Shift (09:30 AM)', day: 1, shiftOrder: 1 },
      { id: `${examId}-S2`, examId, label: 'Day 1 - Afternoon Shift (02:30 PM)', day: 1, shiftOrder: 2 },
      { id: `${examId}-S3`, examId, label: 'Day 2 - Morning Shift (09:30 AM)', day: 2, shiftOrder: 1 },
    ];
    await Promise.all(
      defaultShifts.map((s) => apiRequest('/allocation/shifts', { method: 'POST', token, body: s }))
    );
    setMessage(`Examination "${res.data.exam.title}" published with 3 shifts (Fee: ₹${res.data.exam.feeAmount}).`);
    setExamTitle('');
    setFeeAmount('500');
    await refresh();
  }

  async function handleAdvanceClock(ms: number) {
    setError(null);
    const res = await apiRequest<ClockState>('/clock/advance', {
      method: 'POST',
      token,
      body: { ms },
    });
    if (res.data) setClockState(res.data);
  }

  async function handleResetClock() {
    setError(null);
    const res = await apiRequest<ClockState>('/clock/reset', { method: 'POST', token });
    if (res.data) setClockState(res.data);
  }

  async function handleCreateCentre(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await apiRequest<{ centre: CentreItem }>('/allocation/centres', {
      method: 'POST',
      token,
      body: {
        name: newCentreName.trim(),
        district: newCentreDistrict,
        totalCapacity: Number(newCentreTotal),
        groundFloorCapacity: Number(newCentreGf),
      },
    });
    if (res.error || !res.data) {
      setError(res.error || 'Failed to add centre');
      return;
    }
    setMessage(`Added centre "${res.data.centre.name}" (${res.data.centre.district}).`);
    setNewCentreName('');
    setNewCentreTotal('400');
    setNewCentreGf('80');
    setShowAddCentre(false);
    await refresh();
  }

  async function handleRunAllocation() {
    if (!selectedAllocExam) return;
    setError(null);
    setMessage(null);
    const res = await apiRequest<{ run?: AllocationRunItem }>('/allocation/run', {
      method: 'POST',
      token,
      body: { examId: selectedAllocExam, resetExisting: false },
    });
    if (res.error) {
      setError(res.error);
      return;
    }
    setMessage('Allocation job queued. Workers will assign seats and issue admit cards.');
    setTimeout(() => void refresh(), 700);
  }

  async function handleCancelCentre(centreId: string) {
    setError(null);
    setMessage(null);
    const res = await apiRequest<{ displacedCount: number; reallocatedCount: number }>(
      `/allocation/centres/${centreId}/cancel`,
      { method: 'POST', token }
    );
    if (res.error || !res.data) {
      setError(res.error || 'Failed to cancel centre');
      return;
    }
    setMessage(
      `Centre ${centreId} cancelled: ${res.data.reallocatedCount} of ${res.data.displacedCount} displaced candidates reallocated with priority card reissue.`
    );
    await refresh();
  }

  async function handleSaveFaults(next: PaymentFaults) {
    setError(null);
    const res = await apiRequest<{ faults: { payment: PaymentFaults } }>('/sim/faults', {
      method: 'POST',
      token,
      body: { payment: next },
    });
    if (res.data?.faults?.payment) {
      setFaults(res.data.faults.payment);
      setMessage('Payment gateway simulator fault settings updated.');
    }
  }

  const selectedExamTitle = exams.find((e) => e.id === selectedAllocExam)?.title || 'Selected Exam';

  return (
    <div>
      <div className="tabs" style={{ maxWidth: '820px' }}>
        <button
          type="button"
          className={`tab ${tab === 'overview' ? 'active' : ''}`}
          onClick={() => setTab('overview')}
        >
          Board Overview
        </button>
        <button
          type="button"
          className={`tab ${tab === 'exams' ? 'active' : ''}`}
          onClick={() => setTab('exams')}
        >
          Manage Examinations ({exams.length})
        </button>
        <button
          type="button"
          className={`tab ${tab === 'allocation' ? 'active' : ''}`}
          onClick={() => setTab('allocation')}
        >
          Centres &amp; Allocation ({centres.length})
        </button>
        <button
          type="button"
          className={`tab ${tab === 'scoring' ? 'active' : ''}`}
          onClick={() => setTab('scoring')}
        >
          Keys, Scoring &amp; Results
        </button>
        <button
          type="button"
          className={`tab ${tab === 'controls' ? 'active' : ''}`}
          onClick={() => setTab('controls')}
        >
          Clock &amp; Simulator Faults
        </button>
      </div>

      {error && <div className="error">{error}</div>}
      {message && <div className="success">{message}</div>}

      {tab === 'overview' ? (
        <div className="grid-2">
          <div className="card">
            <h2 className="card-title">Controller of Examinations Console</h2>
            <p className="subtitle">
              Publish recruitment notifications, configure examination fees, and oversee state-wide
              district allocations across {districts.length || 30} districts of Saptagiri State.
            </p>
            <div className="meta-row" style={{ marginTop: '16px' }}>
              <div className="meta-item">
                <div className="meta-label">Active Exams</div>
                <div className="meta-value">{exams.length}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Notified Districts</div>
                <div className="meta-value">{districts.length}</div>
              </div>
            </div>
            <div style={{ marginTop: '16px' }}>
              <button className="btn" type="button" onClick={() => setTab('exams')}>
                Open Examination Management
              </button>
            </div>
          </div>

          <div className="card">
            <h2 className="card-title">Saptagiri State Districts ({districts.length})</h2>
            <div style={{ maxHeight: '260px', overflowY: 'auto' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>District Name</th>
                  </tr>
                </thead>
                <tbody>
                  {districts.map((d) => (
                    <tr key={d.code}>
                      <td><strong>{d.code}</strong></td>
                      <td>{d.name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : tab === 'exams' ? (
        <div className="grid-2">
          <div className="card">
            <h2 className="card-title">Create New Examination</h2>
            <form onSubmit={handleCreateExam}>
              <div className="field">
                <label htmlFor="exam-title">Examination Title</label>
                <input
                  id="exam-title"
                  type="text"
                  required
                  minLength={3}
                  value={examTitle}
                  onChange={(e) => setExamTitle(e.target.value)}
                  placeholder="e.g. Saptagiri Combined State Services Exam 2026"
                />
              </div>
              <div className="field">
                <label htmlFor="exam-fee">Application Fee (INR)</label>
                <input
                  id="exam-fee"
                  type="number"
                  min={1}
                  required
                  value={feeAmount}
                  onChange={(e) => setFeeAmount(e.target.value)}
                />
              </div>
              <button className="btn" type="submit" disabled={submitting}>
                {submitting ? 'Publishing...' : 'Publish Examination'}
              </button>
            </form>
          </div>

          <div className="card">
            <h2 className="card-title">Published Examinations</h2>
            {exams.length === 0 ? (
              <p className="subtitle">No examinations published yet.</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Fee</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {exams.map((ex) => (
                    <tr key={ex.id}>
                      <td><strong>{ex.title}</strong></td>
                      <td>₹{ex.feeAmount}</td>
                      <td><span className="badge badge-ok">{ex.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : tab === 'allocation' ? (
        <div>
          <div className="card" style={{ padding: '16px 20px' }}>
            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'end' }}>
              <div className="field" style={{ flex: 1, minWidth: '240px', marginBottom: 0 }}>
                <label htmlFor="alloc-exam">Active Examination Context</label>
                <select
                  id="alloc-exam"
                  value={selectedAllocExam}
                  onChange={(e) => {
                    setSelectedAllocExam(e.target.value);
                    setFilterCentreId('ALL');
                  }}
                >
                  {exams.map((ex) => (
                    <option key={ex.id} value={ex.id}>{ex.title}</option>
                  ))}
                </select>
              </div>
              <button className="btn" type="button" onClick={() => void handleRunAllocation()}>
                Run Seat Allocation
              </button>
              <button className="btn btn-secondary" type="button" onClick={() => void refresh()}>
                Refresh
              </button>
            </div>
            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginTop: '12px', fontSize: '0.85rem', color: '#475569' }}>
              <span>Allocated Seats: <strong>{allocations.length}</strong></span>
              <span>Active Centres: <strong>{centres.filter((c) => c.active).length} / {centres.length}</strong></span>
              <span>
                Latest Run: <strong>{allocRuns[0]?.status || 'None'}</strong>
                {allocRuns[0]?.checksum ? ` (${allocRuns[0].checksum.slice(0, 10)}...)` : ''}
              </span>
            </div>
          </div>

          <div className="tabs" style={{ maxWidth: '460px' }}>
            <button
              type="button"
              className={`tab ${allocSubTab === 'candidates' ? 'active' : ''}`}
              onClick={() => setAllocSubTab('candidates')}
            >
              Allocated Candidates ({allocations.length})
            </button>
            <button
              type="button"
              className={`tab ${allocSubTab === 'centres' ? 'active' : ''}`}
              onClick={() => setAllocSubTab('centres')}
            >
              Centres Directory ({centres.length})
            </button>
          </div>

          {allocSubTab === 'candidates' ? (
            <div className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <h2 className="card-title" style={{ margin: 0, borderBottom: 'none', paddingBottom: 0 }}>
                  Allocated Candidates — {selectedExamTitle}
                </h2>
                <select
                  value={filterCentreId}
                  onChange={(e) => setFilterCentreId(e.target.value)}
                  style={{ padding: '6px 10px', borderRadius: '4px', border: '1px solid #94a3b8' }}
                >
                  <option value="ALL">All Centres ({allocations.length})</option>
                  {centres.map((c) => {
                    const count = allocations.filter((a) => a.centreId === c.id).length;
                    return (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.district}) — {count}
                      </option>
                    );
                  })}
                </select>
              </div>
              {allocations.length === 0 ? (
                <p className="subtitle">No candidates allocated yet for this examination. Click &quot;Run Seat Allocation&quot; above.</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Candidate</th>
                      <th>Centre &amp; District</th>
                      <th>Shift</th>
                      <th>Seat</th>
                      <th>Accommodations</th>
                      <th>Version</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allocations
                      .filter((a) => filterCentreId === 'ALL' || a.centreId === filterCentreId)
                      .map((a) => (
                        <tr key={a.id}>
                          <td>
                            <strong>{a.candidateName || a.userId}</strong>
                            <div className="subtitle">App: {a.applicationId.slice(0, 8)}...</div>
                          </td>
                          <td>{a.centre?.name || a.centreId} ({a.centre?.district})</td>
                          <td>{a.shift?.label || a.shiftId}</td>
                          <td><strong>#{a.seatNumber}</strong></td>
                          <td>{a.isGroundFloor ? 'Ground Floor' : 'Standard'}{a.hasScribe ? ' · Scribe' : ''}</td>
                          <td>v{a.allocationVersion}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </div>
          ) : (
            <div className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <h2 className="card-title" style={{ margin: 0, borderBottom: 'none', paddingBottom: 0 }}>
                  Centres Directory — {selectedExamTitle}
                </h2>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <select
                    value={filterDistrict}
                    onChange={(e) => setFilterDistrict(e.target.value)}
                    style={{ padding: '6px 10px', borderRadius: '4px', border: '1px solid #94a3b8' }}
                  >
                    <option value="ALL">All Districts</option>
                    {districts.map((d) => (
                      <option key={d.code} value={d.code}>{d.name} ({d.code})</option>
                    ))}
                  </select>
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() => setShowAddCentre((v) => !v)}
                  >
                    {showAddCentre ? 'Close Form' : '+ Add Centre'}
                  </button>
                </div>
              </div>

              {showAddCentre && (
                <form
                  onSubmit={handleCreateCentre}
                  style={{ background: '#f8fafc', padding: '14px', borderRadius: '6px', border: '1px solid #e2e8f0', marginBottom: '14px' }}
                >
                  <div className="meta-row">
                    <div className="field">
                      <label htmlFor="ctr-name">Centre Name</label>
                      <input
                        id="ctr-name"
                        type="text"
                        required
                        minLength={2}
                        value={newCentreName}
                        onChange={(e) => setNewCentreName(e.target.value)}
                        placeholder="e.g. Govt Degree College Block B"
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="ctr-dist">District</label>
                      <select id="ctr-dist" value={newCentreDistrict} onChange={(e) => setNewCentreDistrict(e.target.value)}>
                        {districts.map((d) => (
                          <option key={d.code} value={d.code}>{d.name} ({d.code})</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="ctr-cap">Total Capacity</label>
                      <input
                        id="ctr-cap"
                        type="number"
                        min={10}
                        max={5000}
                        required
                        value={newCentreTotal}
                        onChange={(e) => setNewCentreTotal(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="ctr-gf">Ground-Floor Seats</label>
                      <input
                        id="ctr-gf"
                        type="number"
                        min={0}
                        max={5000}
                        required
                        value={newCentreGf}
                        onChange={(e) => setNewCentreGf(e.target.value)}
                      />
                    </div>
                  </div>
                  <button className="btn btn-sm" type="submit">Save Centre</button>
                </form>
              )}

              <div style={{ maxHeight: '380px', overflowY: 'auto' }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Centre</th>
                      <th>District</th>
                      <th>Capacity (GF / Total)</th>
                      <th>Exam Seats</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {centres
                      .filter((c) => filterDistrict === 'ALL' || c.district === filterDistrict)
                      .map((c) => {
                        const examSeats = allocations.filter((a) => a.centreId === c.id).length;
                        return (
                          <tr key={c.id}>
                            <td><strong>{c.name}</strong><div className="subtitle">{c.id}</div></td>
                            <td>{c.district}</td>
                            <td>{c.groundFloorCapacity} / {c.totalCapacity}</td>
                            <td>{examSeats}</td>
                            <td>
                              <span className={`badge ${c.active ? 'badge-ok' : 'badge-warn'}`}>
                                {c.active ? 'ACTIVE' : 'CANCELLED'}
                              </span>
                            </td>
                            <td style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                              <button
                                className="btn btn-secondary btn-sm"
                                type="button"
                                onClick={() => {
                                  setFilterCentreId(c.id);
                                  setAllocSubTab('candidates');
                                }}
                              >
                                View ({examSeats})
                              </button>
                              {c.active && (
                                <button
                                  className="btn btn-accent btn-sm"
                                  type="button"
                                  onClick={() => void handleCancelCentre(c.id)}
                                >
                                  Cancel
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : tab === 'scoring' ? (
        <AdminScoringTab token={token} exams={exams} />
      ) : (
        <div>
          <div className="grid-2">
            <div className="card">
              <h2 className="card-title">System Clock Control</h2>
              <p className="subtitle">
                Effective time: <strong>{clockState?.now || 'Loading...'}</strong> ({clockState?.mode || 'REAL'})
              </p>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '14px' }}>
                <button className="btn btn-secondary" type="button" onClick={() => void handleAdvanceClock(3600_000)}>
                  +1 Hour
                </button>
                <button className="btn btn-secondary" type="button" onClick={() => void handleAdvanceClock(86_400_000)}>
                  +1 Day
                </button>
                <button className="btn" type="button" onClick={() => void handleResetClock()}>
                  Reset to Real Time
                </button>
              </div>
            </div>

            <div className="card">
              <h2 className="card-title">Payment Gateway Fault Switches</h2>
              <div style={{ display: 'grid', gap: '10px' }}>
                <label>
                  <input
                    type="checkbox"
                    checked={faults.timeoutOnCallback}
                    onChange={(e) => void handleSaveFaults({ ...faults, timeoutOnCallback: e.target.checked })}
                  />{' '}
                  Timeout on Callback
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={faults.callbackMismatchFail}
                    onChange={(e) => void handleSaveFaults({ ...faults, callbackMismatchFail: e.target.checked })}
                  />{' '}
                  Callback Reports FAILED (while Status Query returns PAID)
                </label>
                <label style={{ fontSize: '0.88rem', fontWeight: 600 }}>
                  Duplicate Callback Count:{' '}
                  <select
                    value={faults.duplicateCallbackCount}
                    onChange={(e) =>
                      void handleSaveFaults({ ...faults, duplicateCallbackCount: Number(e.target.value) })
                    }
                    style={{ width: '72px', marginLeft: '6px' }}
                  >
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                    <option value={3}>3</option>
                    <option value={5}>5</option>
                  </select>
                </label>
              </div>
            </div>
          </div>
          <AdminOpsTools token={token} exams={exams} />
        </div>
      )}
    </div>
  );
}
