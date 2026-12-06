import React, { useEffect, useRef, useState } from 'react';
import { apiRequest, AuthUser } from '../api';
import { District, Exam } from './AdminPortal';
import { CandidateScoringTab } from './ScoringWorkspaces';
import { CandidateNotificationsPanel } from './OpsWorkspaces';

interface PaymentRecord {
  id: string;
  status: string;
  amount: number;
  gatewayOrderId?: string | null;
  gatewayPaymentId?: string | null;
}

interface Application {
  id: string;
  examId: string;
  districtPref1: string;
  districtPref2: string;
  districtPref3: string;
  needsGroundFloor: boolean;
  needsScribe: boolean;
  feeWaiver: boolean;
  photoVersion: number;
  status: string;
  appliedAt: string;
  exam?: Exam;
  payments?: PaymentRecord[];
}

interface AdmitCardRecord {
  id: string;
  applicationId: string;
  examId: string;
  version: number;
  qrToken: string;
  centreName: string;
  district: string;
  shiftLabel: string;
  seatNumber: number;
  isGroundFloor: boolean;
  hasScribe: boolean;
  status: 'QUEUED' | 'GENERATING' | 'ISSUED' | 'INVALIDATED';
  invalidatedReason?: string | null;
  issuedAt?: string | null;
}

type CandidateTab = 'notifications' | 'apply' | 'applications' | 'admit-cards' | 'results' | 'objections';

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      resolve(res.includes(',') ? res.split(',')[1] : res);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function ApplicationPhoto({ appId, token, version }: { appId: string; token: string; version: number }) {
  const [src, setSrc] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setBroken(false);
    fetch(`/api/applications/${appId}/photo?v=${version}`, {
      headers: { authorization: `Bearer ${token}` },
    })
      .then(async (r) => {
        if (!r.ok) return null;
        return r.blob();
      })
      .then((blob) => {
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [appId, token, version]);

  if (!src || broken) {
    return (
      <div
        className="photo-thumb"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '0.72rem',
          fontWeight: 600,
          color: '#64748b',
          gap: '4px',
        }}
      >
        <span style={{ fontSize: '1.2rem' }}>ID</span>
        <span>Photo v{version}</span>
      </div>
    );
  }
  return <img className="photo-thumb" src={src} alt="Candidate photograph" onError={() => setBroken(true)} />;
}

export function CandidatePortal({ user, token }: { user: AuthUser; token: string }) {
  const [tab, setTab] = useState<CandidateTab>('notifications');
  const [exams, setExams] = useState<Exam[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [admitCards, setAdmitCards] = useState<AdmitCardRecord[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Application form state
  const [selectedExamId, setSelectedExamId] = useState('');
  const [pref1, setPref1] = useState('D01');
  const [pref2, setPref2] = useState('D02');
  const [pref3, setPref3] = useState('D03');
  const [needsGroundFloor, setNeedsGroundFloor] = useState(false);
  const [needsScribe, setNeedsScribe] = useState(false);
  const [feeWaiver, setFeeWaiver] = useState(false);
  const [photoBase64, setPhotoBase64] = useState<string | undefined>(undefined);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const applyFileRef = useRef<HTMLInputElement | null>(null);

  const districtMap = new Map(districts.map((d) => [d.code, `${d.name} (${d.code})`]));
  const examMap = new Map(exams.map((e) => [e.id, e.title]));

  async function refresh() {
    const [examRes, distRes, appRes, cardRes] = await Promise.all([
      apiRequest<{ exams: Exam[] }>('/exams', { token }),
      apiRequest<{ districts: District[] }>('/exams/districts', { token }),
      apiRequest<{ applications: Application[] }>('/applications/mine', { token }),
      apiRequest<{ admitCards: AdmitCardRecord[] }>('/admit-cards/mine', { token }),
    ]);
    if (examRes.data?.exams) {
      setExams(examRes.data.exams);
      setSelectedExamId((prev) => prev || examRes.data!.exams[0]?.id || '');
    }
    if (distRes.data?.districts) setDistricts(distRes.data.districts);
    if (appRes.data?.applications) setApplications(appRes.data.applications);
    if (cardRes.data?.admitCards) setAdmitCards(cardRes.data.admitCards);
  }

  useEffect(() => {
    void refresh();
  }, [token]);

  function resetApplyForm() {
    setPref1('D01');
    setPref2('D02');
    setPref3('D03');
    setNeedsGroundFloor(false);
    setNeedsScribe(false);
    setFeeWaiver(false);
    setPhotoBase64(undefined);
    if (photoPreviewUrl) {
      URL.revokeObjectURL(photoPreviewUrl);
      setPhotoPreviewUrl(null);
    }
    if (applyFileRef.current) {
      applyFileRef.current.value = '';
    }
  }

  async function handleApply(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (new Set([pref1, pref2, pref3]).size !== 3) {
      setError('Please select 3 distinct district preferences.');
      return;
    }
    setSubmitting(true);
    const res = await apiRequest<{ application: Application }>('/applications', {
      method: 'POST',
      token,
      body: {
        examId: selectedExamId,
        districtPref1: pref1,
        districtPref2: pref2,
        districtPref3: pref3,
        needsGroundFloor,
        needsScribe,
        feeWaiver,
        photoBase64,
      },
    });
    setSubmitting(false);
    if (res.error || !res.data) {
      setError(res.error || 'Failed to submit application');
      return;
    }
    resetApplyForm();
    setMessage(`Application submitted (${res.data.application.status}).`);
    await refresh();
    setTab('applications');
  }

  async function handlePhotoUpdate(appId: string, file: File, inputEl: HTMLInputElement) {
    setError(null);
    setMessage(null);
    const b64 = await fileToBase64(file);
    const res = await apiRequest<{ application: Application }>(`/applications/${appId}/photo`, {
      method: 'PATCH',
      token,
      body: { photoBase64: b64 },
    });
    inputEl.value = '';
    if (res.error || !res.data) {
      setError(res.error || 'Failed to update photo');
      return;
    }
    setMessage(`Photograph updated to version v${res.data.application.photoVersion}.`);
    await refresh();
  }

  async function handlePayFee(app: Application) {
    setError(null);
    setMessage(null);
    const initRes = await apiRequest<{ alreadyPaid: boolean; payment: PaymentRecord }>(
      '/payments/initiate',
      {
        method: 'POST',
        token,
        body: { purpose: 'EXAM_FEE', referenceId: app.id, applicationId: app.id },
      }
    );
    if (initRes.error || !initRes.data) {
      setError(initRes.error || 'Failed to initiate payment');
      return;
    }
    if (initRes.data.alreadyPaid) {
      setMessage('Exam fee is already paid.');
      await refresh();
      return;
    }

    const orderId = initRes.data.payment.gatewayOrderId;
    if (!orderId) {
      setError('Missing gateway order ID');
      return;
    }

    const payRes = await apiRequest<{ status: string; simulatedTimeout?: boolean }>(
      `/sim/payment-gateway/orders/${orderId}/pay`,
      { method: 'POST', token, body: {} }
    );
    if (payRes.error) {
      setError(payRes.error);
      await refresh();
      return;
    }
    if (payRes.data?.simulatedTimeout) {
      setMessage('Gateway callback timed out — click "Reconcile Payment Status" to sync from gateway.');
    } else {
      setMessage('Exam fee paid and confirmed.');
    }
    await refresh();
  }

  async function handleReconcile(paymentId: string) {
    setError(null);
    setMessage(null);
    const res = await apiRequest<{ reconciled: boolean; payment: PaymentRecord }>(
      `/payments/${paymentId}/reconcile`,
      { method: 'POST', token }
    );
    if (res.error || !res.data) {
      setError(res.error || 'Failed to reconcile payment');
      return;
    }
    setMessage(
      res.data.reconciled
        ? `Payment reconciled: ${res.data.payment.status}`
        : `Current payment status: ${res.data.payment.status}`
    );
    await refresh();
  }

  async function handleDownloadPdf(cardId: string, version: number) {
    setError(null);
    const resp = await fetch(`/api/admit-cards/${cardId}/pdf`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      const errJson = await resp.json().catch(() => ({}));
      setError(errJson.error || `Cannot download PDF (${resp.status})`);
      return;
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `admit-card-v${version}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const appliedExamIds = new Set(applications.map((a) => a.examId));
  const availableExams = exams.filter((ex) => !appliedExamIds.has(ex.id));

  useEffect(() => {
    if (!availableExams.some((ex) => ex.id === selectedExamId)) {
      setSelectedExamId(availableExams[0]?.id || '');
    }
  }, [exams, applications]);

  return (
    <div>
      <div className="tabs" style={{ marginBottom: '18px' }}>
        <button
          type="button"
          className={`tab ${tab === 'notifications' ? 'active' : ''}`}
          onClick={() => {
            setTab('notifications');
            setError(null);
          }}
        >
          Exams ({exams.length})
        </button>
        <button
          type="button"
          className={`tab ${tab === 'apply' ? 'active' : ''}`}
          onClick={() => {
            setTab('apply');
            setError(null);
          }}
        >
          Apply Online
        </button>
        <button
          type="button"
          className={`tab ${tab === 'applications' ? 'active' : ''}`}
          onClick={() => {
            setTab('applications');
            setError(null);
          }}
        >
          My Applications ({applications.length})
        </button>
        <button
          type="button"
          className={`tab ${tab === 'admit-cards' ? 'active' : ''}`}
          onClick={() => {
            setTab('admit-cards');
            setError(null);
            void refresh();
          }}
        >
          Admit Cards ({admitCards.length})
        </button>
        <button
          type="button"
          className={`tab ${tab === 'results' ? 'active' : ''}`}
          onClick={() => {
            setTab('results');
            setError(null);
          }}
        >
          Results
        </button>
        <button
          type="button"
          className={`tab ${tab === 'objections' ? 'active' : ''}`}
          onClick={() => {
            setTab('objections');
            setError(null);
          }}
        >
          Objections
        </button>
      </div>

      {error && <div className="error">{error}</div>}
      {message && <div className="success">{message}</div>}

      {tab === 'notifications' && (
        <div className="card">
          <h2 className="card-title">Active Recruitment Notifications</h2>
          {exams.length === 0 ? (
            <p className="subtitle">No active examinations at this time. Please check back later.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Examination</th>
                  <th>Fee</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {exams.map((ex) => {
                  const alreadyApplied = appliedExamIds.has(ex.id);
                  return (
                    <tr key={ex.id}>
                      <td><strong>{ex.title}</strong></td>
                      <td>₹{ex.feeAmount} (Full waiver for eligible applicants)</td>
                      <td><span className="badge badge-ok">{ex.status}</span></td>
                      <td>
                        {alreadyApplied ? (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => setTab('applications')}
                          >
                            View Application
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn"
                            onClick={() => {
                              setSelectedExamId(ex.id);
                              setTab('apply');
                            }}
                          >
                            Apply Now
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'apply' && (
        <div className="card">
          <h2 className="card-title">Online Examination Application Form</h2>
          {availableExams.length === 0 ? (
            <p className="subtitle">
              {exams.length === 0
                ? 'No open examinations available to apply for.'
                : 'You have already applied to all open examinations. View your applications under My Applications.'}
            </p>
          ) : (
            <form onSubmit={handleApply}>
              <div className="meta-row" style={{ marginBottom: '16px' }}>
                <div className="meta-item">
                  <div className="meta-label">Applicant Name</div>
                  <div className="meta-value">{user.fullName}</div>
                </div>
                <div className="meta-item">
                  <div className="meta-label">Date of Birth</div>
                  <div className="meta-value">{user.dob || '—'}</div>
                </div>
                <div className="meta-item">
                  <div className="meta-label">Registered Email</div>
                  <div className="meta-value">{user.email}</div>
                </div>
              </div>

              <div className="field">
                <label htmlFor="apply-exam">Select Examination</label>
                <select
                  id="apply-exam"
                  value={selectedExamId}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                >
                  {availableExams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.title} — Fee ₹{ex.feeAmount}
                    </option>
                  ))}
                </select>
              </div>

              <div className="meta-row" style={{ marginBottom: '12px' }}>
                <div className="field">
                  <label htmlFor="pref-1">District Preference 1</label>
                  <select id="pref-1" value={pref1} onChange={(e) => setPref1(e.target.value)}>
                    {districts.map((d) => (
                      <option key={d.code} value={d.code}>{d.name} ({d.code})</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="pref-2">District Preference 2</label>
                  <select id="pref-2" value={pref2} onChange={(e) => setPref2(e.target.value)}>
                    {districts.map((d) => (
                      <option key={d.code} value={d.code}>{d.name} ({d.code})</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="pref-3">District Preference 3</label>
                  <select id="pref-3" value={pref3} onChange={(e) => setPref3(e.target.value)}>
                    {districts.map((d) => (
                      <option key={d.code} value={d.code}>{d.name} ({d.code})</option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '18px', flexWrap: 'wrap', marginBottom: '14px' }}>
                <label>
                  <input
                    type="checkbox"
                    checked={needsGroundFloor}
                    onChange={(e) => setNeedsGroundFloor(e.target.checked)}
                  />{' '}
                  Disability Accommodation: Ground-Floor Seat
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={needsScribe}
                    onChange={(e) => setNeedsScribe(e.target.checked)}
                  />{' '}
                  Scribe Required
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={feeWaiver}
                    onChange={(e) => setFeeWaiver(e.target.checked)}
                  />{' '}
                  Claim Full Fee Waiver (Eligible Category)
                </label>
              </div>

              <div className="field">
                <label htmlFor="apply-photo">Passport Photograph (PNG / JPEG)</label>
                <div style={{ display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <input
                    ref={applyFileRef}
                    id="apply-photo"
                    type="file"
                    accept="image/*"
                    style={{ maxWidth: '320px' }}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
                        setPhotoPreviewUrl(URL.createObjectURL(file));
                        setPhotoBase64(await fileToBase64(file));
                      }
                    }}
                  />
                  {photoPreviewUrl && <img className="photo-thumb" src={photoPreviewUrl} alt="Selected preview" />}
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px' }}>
                <button className="btn" type="submit" disabled={submitting}>
                  {submitting ? 'Submitting...' : 'Submit Application'}
                </button>
                <button className="btn btn-secondary" type="button" onClick={resetApplyForm}>
                  Reset Form
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {tab === 'applications' && (
        <div className="card">
          <h2 className="card-title">Submitted Applications</h2>
          {applications.length === 0 ? (
            <p className="subtitle">
              You have not submitted any applications yet.{' '}
              <button type="button" className="btn btn-secondary" onClick={() => setTab('apply')}>
                Apply Online
              </button>
            </p>
          ) : (
            applications.map((a) => (
              <div
                key={a.id}
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: '6px',
                  padding: '14px',
                  marginBottom: '12px',
                  display: 'flex',
                  gap: '16px',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ flex: 1, minWidth: '240px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <strong>{a.exam?.title || a.examId}</strong>
                    <span className={`badge ${a.status === 'SUBMITTED' ? 'badge-ok' : 'badge-warn'}`}>
                      {a.status}
                    </span>
                  </div>
                  <div className="subtitle" style={{ marginTop: '6px' }}>
                    Reference: <strong>#{a.id.slice(0, 8).toUpperCase()}</strong>
                  </div>
                  <div className="subtitle" style={{ marginTop: '4px' }}>
                    <strong>Preferences:</strong>{' '}
                    1) {districtMap.get(a.districtPref1) || a.districtPref1},{' '}
                    2) {districtMap.get(a.districtPref2) || a.districtPref2},{' '}
                    3) {districtMap.get(a.districtPref3) || a.districtPref3}
                  </div>
                  <div className="subtitle" style={{ marginTop: '4px' }}>
                    <strong>Accommodations:</strong>{' '}
                    {a.needsGroundFloor ? 'Ground Floor' : 'Standard'} ·{' '}
                    {a.needsScribe ? 'Scribe Requested' : 'No Scribe'} ·{' '}
                    {a.feeWaiver ? 'Fee Waived' : `Fee ₹${a.exam?.feeAmount ?? 500}`}
                  </div>
                  {!a.feeWaiver && (
                    <div style={{ marginTop: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                      {a.status === 'PENDING_PAYMENT' && (
                        <button className="btn btn-accent" type="button" onClick={() => void handlePayFee(a)}>
                          Pay Exam Fee (₹{a.exam?.feeAmount ?? 500})
                        </button>
                      )}
                      {a.payments?.[0] && a.payments[0].status !== 'PAID' && (
                        <button
                          className="btn btn-secondary"
                          type="button"
                          onClick={() => void handleReconcile(a.payments![0].id)}
                        >
                          Reconcile Payment Status ({a.payments[0].status})
                        </button>
                      )}
                      {a.payments?.[0]?.status === 'PAID' && (
                        <span className="badge badge-ok">
                          Fee Paid · Verified
                        </span>
                      )}
                    </div>
                  )}
                  <div style={{ marginTop: '10px' }}>
                    <label style={{ fontSize: '0.85rem', fontWeight: 600 }}>
                      Replace Photograph (current v{a.photoVersion}):{' '}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handlePhotoUpdate(a.id, file, e.target);
                        }}
                      />
                    </label>
                  </div>
                </div>
                <ApplicationPhoto appId={a.id} token={token} version={a.photoVersion} />
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'admit-cards' && (
        <div>
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <h2 className="card-title" style={{ margin: 0, borderBottom: 'none', paddingBottom: 0 }}>
                My Admit Cards
              </h2>
              <button className="btn btn-secondary" type="button" onClick={() => void refresh()}>
                Refresh Status
              </button>
            </div>
            {admitCards.length === 0 ? (
              <p className="subtitle">No admit cards generated yet. Once seat allocation runs, your card status will appear here.</p>
            ) : (
              admitCards.map((c) => (
                <div
                  key={c.id}
                  style={{
                    border: '1px solid #cbd5e1',
                    borderRadius: '6px',
                    padding: '12px',
                    marginBottom: '10px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <strong>{examMap.get(c.examId) || c.examId} — Admit Card v{c.version}</strong>
                    <span className={`badge ${c.status === 'ISSUED' ? 'badge-ok' : 'badge-warn'}`}>
                      {c.status}{c.invalidatedReason ? ` (${c.invalidatedReason})` : ''}
                    </span>
                  </div>
                  <div className="subtitle" style={{ marginTop: '6px' }}>
                    Centre: {c.centreName} ({c.district}) · Shift: {c.shiftLabel} · Seat #{c.seatNumber}
                    {c.isGroundFloor ? ' · Ground Floor' : ''}
                    {c.hasScribe ? ' · Scribe' : ''}
                  </div>
                  <div className="subtitle" style={{ marginTop: '6px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span>QR Pass: <code>{c.qrToken.slice(0, 14)}…</code></span>
                    <button
                      type="button"
                      className="demo-pill"
                      onClick={() => {
                        void navigator.clipboard?.writeText(c.qrToken);
                        setMessage('Admit card QR token copied to clipboard.');
                      }}
                    >
                      Copy Full QR Token
                    </button>
                  </div>
                  {c.status === 'ISSUED' && (
                    <div style={{ marginTop: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <button className="btn" type="button" onClick={() => void handleDownloadPdf(c.id, c.version)}>
                        Download PDF
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
      {tab === 'results' && (
        <div style={{ display: 'grid', gap: '16px' }}>
          <CandidateScoringTab section="results" token={token} applications={applications} exams={exams} />
          <CandidateNotificationsPanel token={token} />
        </div>
      )}
      {tab === 'objections' && (
        <CandidateScoringTab section="objections" token={token} applications={applications} exams={exams} />
      )}
    </div>
  );
}
