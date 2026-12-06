import React, { useEffect, useState } from 'react';
import { apiRequest } from '../api';
import { Exam } from './AdminPortal';

function default150(): string[] {
  const pat = ['A', 'B', 'C', 'D'];
  return Array.from({ length: 150 }, (_, i) => pat[i % 4]);
}

export function AdminScoringTab({ token, exams }: { token: string; exams: Exam[] }) {
  const [examId, setExamId] = useState(exams[0]?.id || '');
  const [subTab, setSubTab] = useState<'keys' | 'publish' | 'revisions'>('keys');
  const [sheets, setSheets] = useState<any[]>([]);
  const [shifts, setShifts] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [keys, setKeys] = useState<any[]>([]);
  const [revisions, setRevisions] = useState<any[]>([]);
  const [keyKind, setKeyKind] = useState<'PROVISIONAL' | 'FINAL'>('PROVISIONAL');
  const [showKeyOverride, setShowKeyOverride] = useState(false);
  const [updQ, setUpdQ] = useState(1);
  const [updOpts, setUpdOpts] = useState('A,D');
  const [updDropped, setUpdDropped] = useState(false);
  const [showAdvPublish, setShowAdvPublish] = useState(false);
  const [publishAt, setPublishAt] = useState('');
  const [faultyShiftId, setFaultyShiftId] = useState('');
  const [faultyOffset, setFaultyOffset] = useState(0);
  const [corrReason, setCorrReason] = useState('Corrected shift normalisation formula');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!examId && exams[0]?.id) setExamId(exams[0].id);
  }, [exams]);

  async function refresh() {
    if (!examId) return;
    const [sRes, shRes, aRes, kRes, rRes] = await Promise.all([
      apiRequest<{ sheets: any[] }>(`/scoring/sheets?examId=${examId}`, { token }),
      apiRequest<{ shifts: any[] }>(`/allocation/shifts?examId=${examId}`, { token }),
      apiRequest<{ alerts: any[] }>(`/scoring/alerts?examId=${examId}`, { token }),
      apiRequest<{ keys: any[] }>(`/scoring/keys?examId=${examId}`, { token }),
      apiRequest<{ revisions: any[] }>(`/scoring/results/revisions/${examId}`, { token }),
    ]);
    if (sRes.data?.sheets) setSheets(sRes.data.sheets);
    if (shRes.data?.shifts) setShifts(shRes.data.shifts);
    if (aRes.data?.alerts) setAlerts(aRes.data.alerts);
    if (kRes.data?.keys) setKeys(kRes.data.keys);
    if (rRes.data?.revisions) setRevisions(rRes.data.revisions);
  }

  useEffect(() => {
    void refresh();
  }, [examId, token]);

  async function handlePublishKey(withUpdate: boolean) {
    setErr(null);
    setMsg(null);
    const body: Record<string, unknown> = { examId, kind: keyKind };
    if (withUpdate) {
      const opts = updOpts
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter((s) => ['A', 'B', 'C', 'D'].includes(s));
      body.questionUpdates = [{ q: updQ, correctOptions: opts.length ? opts : ['A'], dropped: updDropped }];
    }
    const res = await apiRequest<any>('/scoring/keys', { method: 'POST', token, body });
    if (res.error) setErr(res.error);
    else {
      setMsg(`Published ${keyKind} Answer Key v${res.data.version} across ${res.data.shiftsUpdated} shift(s)`);
      await refresh();
    }
  }

  async function handlePublishResult() {
    setErr(null);
    setMsg(null);
    const res = await apiRequest<any>('/scoring/results/publish', {
      method: 'POST',
      token,
      body: {
        examId,
        ...(publishAt.trim() ? { publishAt: publishAt.trim() } : {}),
        ...(faultyShiftId.trim() && faultyOffset !== 0 ? { faultyShiftId: faultyShiftId.trim(), faultyOffset } : {}),
      },
    });
    if (res.error) setErr(res.error);
    else {
      setMsg(`Result Revision ${res.data.revision.revision} (${res.data.revision.status}) created for ${res.data.rankedCount} candidates`);
      await refresh();
    }
  }

  async function handleCorrectResult() {
    setErr(null);
    setMsg(null);
    const res = await apiRequest<any>('/scoring/results/correct', {
      method: 'POST',
      token,
      body: { examId, reason: corrReason },
    });
    if (res.error) setErr(res.error);
    else {
      setMsg(`Published Correction Revision ${res.data.revision.revision}`);
      await refresh();
    }
  }

  const counts = {
    SCORED: sheets.filter((s) => s.status === 'SCORED').length,
    NEEDS_REVIEW: sheets.filter((s) => s.status === 'NEEDS_REVIEW').length,
    CORRUPT: sheets.filter((s) => s.status === 'CORRUPT').length,
    ABSENT: sheets.filter((s) => s.status === 'FLAGGED_ABSENT').length,
  };
  const shiftMap = new Map(shifts.map((s) => [s.id, s.label]));

  return (
    <div style={{ display: 'grid', gap: '14px' }}>
      <div className="card" style={{ padding: '14px 18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <label htmlFor="scoring-exam" style={{ fontWeight: 700, fontSize: '0.9rem' }}>
              Active Exam:
            </label>
            <select
              id="scoring-exam"
              value={examId}
              onChange={(e) => setExamId(e.target.value)}
              style={{ minWidth: '280px', padding: '7px 10px', border: '1px solid #94a3b8', borderRadius: '4px' }}
            >
              {exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.title}
                </option>
              ))}
            </select>
            <button className="btn btn-secondary btn-sm" type="button" onClick={() => void refresh()}>
              Refresh
            </button>
          </div>
          <div className="subtitle">
            Sheets: <strong>{sheets.length}</strong> · Scored: <strong>{counts.SCORED}</strong> · Review:{' '}
            <strong>{counts.NEEDS_REVIEW}</strong> · Corrupt: <strong>{counts.CORRUPT}</strong> · Absent:{' '}
            <strong>{counts.ABSENT}</strong>
          </div>
        </div>
      </div>

      {err && <div className="error">{err}</div>}
      {msg && <div className="success">{msg}</div>}

      <div className="tabs" style={{ maxWidth: '580px', marginBottom: 0 }}>
        <button
          type="button"
          className={`tab ${subTab === 'keys' ? 'active' : ''}`}
          onClick={() => setSubTab('keys')}
        >
          Answer Keys ({keys.length})
        </button>
        <button
          type="button"
          className={`tab ${subTab === 'publish' ? 'active' : ''}`}
          onClick={() => setSubTab('publish')}
        >
          Publish &amp; Corrections{alerts.length > 0 ? ` (${alerts.length} alerts)` : ''}
        </button>
        <button
          type="button"
          className={`tab ${subTab === 'revisions' ? 'active' : ''}`}
          onClick={() => setSubTab('revisions')}
        >
          Merit Revisions ({revisions.length})
        </button>
      </div>

      {subTab === 'keys' ? (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
            <h2 className="card-title" style={{ margin: 0, border: 'none' }}>Publish Answer Key</h2>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowKeyOverride((v) => !v)}
            >
              {showKeyOverride ? 'Hide Q# Override' : '+ Include Q# Override / Drop'}
            </button>
          </div>

          <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: showKeyOverride ? '12px' : 0 }}>
            <div className="field" style={{ marginBottom: 0, minWidth: '180px' }}>
              <label>Key Type</label>
              <select value={keyKind} onChange={(e) => setKeyKind(e.target.value as 'PROVISIONAL' | 'FINAL')}>
                <option value="PROVISIONAL">PROVISIONAL</option>
                <option value="FINAL">FINAL</option>
              </select>
            </div>
            <button className="btn btn-sm" type="button" onClick={() => void handlePublishKey(showKeyOverride)}>
              {showKeyOverride ? `Publish ${keyKind} Key (With Q${updQ} Update)` : `Publish Standard ${keyKind} Key`}
            </button>
          </div>

          {showKeyOverride && (
            <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '12px', marginTop: '10px' }}>
              <div className="meta-row" style={{ marginBottom: '8px' }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Question # (1-150)</label>
                  <input type="number" min={1} max={150} value={updQ} onChange={(e) => setUpdQ(Number(e.target.value))} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Accepted Options (e.g. A,D)</label>
                  <input type="text" value={updOpts} onChange={(e) => setUpdOpts(e.target.value)} />
                </div>
              </div>
              <label style={{ fontSize: '0.86rem' }}>
                <input type="checkbox" checked={updDropped} onChange={(e) => setUpdDropped(e.target.checked)} /> Drop question (+1 to all candidates)
              </label>
            </div>
          )}

          {keys.length > 0 && (
            <table className="table" style={{ marginTop: '14px' }}>
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Kind</th>
                  <th>Shift</th>
                  <th>Published</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td><strong>v{k.version}</strong></td>
                    <td><span className={`badge ${k.kind === 'FINAL' ? 'badge-ok' : ''}`}>{k.kind}</span></td>
                    <td>{shiftMap.get(k.shiftId) || k.shiftId}</td>
                    <td>{new Date(k.publishedAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : subTab === 'publish' ? (
        <div style={{ display: 'grid', gap: '14px' }}>
          <div className="grid-2">
            <div className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <h2 className="card-title" style={{ margin: 0, border: 'none' }}>Publish Final Results</h2>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowAdvPublish((v) => !v)}
                >
                  {showAdvPublish ? 'Hide Options' : 'Schedule / Fault Options'}
                </button>
              </div>
              <p className="subtitle" style={{ marginBottom: '12px' }}>
                Scores eligible sheets against the latest <code>FINAL</code> key, applies cross-shift normalisation, and creates a numbered revision.
              </p>

              {showAdvPublish && (
                <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '10px', marginBottom: '12px' }}>
                  <div className="field">
                    <label>Scheduled Publish Time (ISO optional — blank = immediate)</label>
                    <input
                      type="text"
                      placeholder="e.g. 2026-12-05T15:00:00.000Z"
                      value={publishAt}
                      onChange={(e) => setPublishAt(e.target.value)}
                    />
                  </div>
                  <div className="meta-row" style={{ marginBottom: 0 }}>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>Fault Sim Shift (optional)</label>
                      <select value={faultyShiftId} onChange={(e) => setFaultyShiftId(e.target.value)}>
                        <option value="">None (Normal scoring)</option>
                        {shifts.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>Fault Offset</label>
                      <input type="number" value={faultyOffset} onChange={(e) => setFaultyOffset(Number(e.target.value))} />
                    </div>
                  </div>
                </div>
              )}

              <button className="btn btn-accent" type="button" onClick={() => void handlePublishResult()}>
                Publish Final Results
              </button>
            </div>

            <div className="card">
              <h2 className="card-title">Normalisation Correction (Rev + 1)</h2>
              <p className="subtitle" style={{ marginBottom: '10px' }}>
                Recomputes clean normalisation without mutating prior revisions and emits a correction audit trail.
              </p>
              <div className="field">
                <label>Correction Reason</label>
                <input type="text" value={corrReason} onChange={(e) => setCorrReason(e.target.value)} />
              </div>
              <button className="btn btn-secondary" type="button" onClick={() => void handleCorrectResult()}>
                Publish Correction Revision (Rev + 1)
              </button>
            </div>
          </div>

          {alerts.length > 0 && (
            <div className="card">
              <h2 className="card-title">Ingestion &amp; Scoring Alerts ({alerts.length})</h2>
              {alerts.map((a) => (
                <div key={a.id} className="subtitle" style={{ marginBottom: '6px' }}>
                  <span className="badge badge-warn">{a.type}</span> {a.message}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="card">
          <h2 className="card-title">Published &amp; Scheduled Merit Revisions ({revisions.length})</h2>
          {revisions.length === 0 ? (
            <p className="subtitle">No result revisions created yet for this exam.</p>
          ) : (
            revisions.map((rev) => (
              <div key={rev.id} style={{ border: '1px solid #cbd5e1', borderRadius: '6px', padding: '10px', marginBottom: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <strong>
                    Revision {rev.revision} ({rev.keySummary}, Norm v{rev.normalisationVersion}) — {rev.reason}
                  </strong>
                  <span className={`badge ${rev.status === 'PUBLISHED' ? 'badge-ok' : 'badge-warn'}`}>
                    {rev.status} · Publish: {new Date(rev.publishAt).toLocaleString()}
                  </span>
                </div>
                {rev.meritEntries?.length > 0 && (
                  <table className="table" style={{ marginTop: '8px' }}>
                    <thead>
                      <tr>
                        <th>Rank</th>
                        <th>App ID</th>
                        <th>Shift</th>
                        <th>Raw</th>
                        <th>Normalised</th>
                        <th>Prev Norm / Rank</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rev.meritEntries.slice(0, 10).map((m: any) => (
                        <tr key={m.id}>
                          <td>#{m.rank}</td>
                          <td><code>{m.applicationId.slice(0, 8)}</code></td>
                          <td>{shiftMap.get(m.shiftId) || m.shiftId}</td>
                          <td>{m.rawMarks}</td>
                          <td><strong>{m.normalisedMarks}</strong></td>
                          <td>{m.previousMarks !== null && m.previousMarks !== undefined ? `${m.previousMarks} (#${m.previousRank})` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function CandidateScoringTab({
  token,
  applications,
  exams,
  section = 'both',
}: {
  token: string;
  applications: Array<{ id: string; examId: string; status: string; exam?: { title: string } }>;
  exams: Exam[];
  section?: 'results' | 'objections' | 'both';
}) {
  const [results, setResults] = useState<any[]>([]);
  const [objections, setObjections] = useState<any[]>([]);
  const [allocations, setAllocations] = useState<any[]>([]);
  const [shifts, setShifts] = useState<any[]>([]);
  const [appId, setAppId] = useState(applications[0]?.id || '');
  const [shiftId, setShiftId] = useState('');
  const [questionNo, setQuestionNo] = useState(1);
  const [reasonText, setReasonText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const examMap = new Map(exams.map((e) => [e.id, e.title]));

  async function refresh() {
    const [rRes, oRes, aRes] = await Promise.all([
      apiRequest<{ results: any[] }>('/scoring/results/mine', { token }),
      apiRequest<{ objections: any[] }>('/scoring/objections/mine', { token }),
      apiRequest<{ allocations: any[] }>('/allocation/mine', { token }),
    ]);
    if (rRes.data?.results) setResults(rRes.data.results);
    if (oRes.data?.objections) setObjections(oRes.data.objections);
    if (aRes.data?.allocations) setAllocations(aRes.data.allocations);
  }

  useEffect(() => {
    void refresh();
  }, [token]);

  useEffect(() => {
    const selectedApp = applications.find((a) => a.id === appId) || applications[0];
    if (!selectedApp) return;
    if (!appId) setAppId(selectedApp.id);

    apiRequest<{ shifts: any[] }>(`/allocation/shifts?examId=${selectedApp.examId}`, { token }).then((res) => {
      const list = res.data?.shifts || [];
      setShifts(list);
      const alloc = allocations.find((al) => al.applicationId === selectedApp.id);
      if (alloc?.shiftId) setShiftId(alloc.shiftId);
      else if (list[0]?.id) setShiftId(list[0].id);
      else setShiftId(`${selectedApp.examId}-S1`);
    });
  }, [appId, applications, allocations]);

  async function handleFileObjection(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const app = applications.find((a) => a.id === appId);
    if (!app) {
      setErr('Select an application first');
      return;
    }
    const objRes = await apiRequest<{ objection: any }>('/scoring/objections', {
      method: 'POST',
      token,
      body: {
        examId: app.examId,
        shiftId: shiftId || `${app.examId}-S1`,
        applicationId: app.id,
        questionNo,
        reasonText,
      },
    });
    if (objRes.error || !objRes.data) {
      setErr(objRes.error || 'Failed to file objection');
      return;
    }

    const payInit = await apiRequest<{ payment: any }>('/payments/initiate', {
      method: 'POST',
      token,
      body: {
        purpose: 'OBJECTION_FEE',
        referenceId: objRes.data.objection.id,
        amount: 100,
      },
    });
    if (payInit.error || !payInit.data) {
      setErr(payInit.error || 'Failed to initiate ₹100 objection fee');
      return;
    }

    await apiRequest(`/sim/payment-gateway/orders/${payInit.data.payment.gatewayOrderId}/pay`, {
      method: 'POST',
      token,
      body: {},
    });
    setReasonText('');
    setMsg('Objection filed and ₹100 fee confirmed!');
    setTimeout(() => void refresh(), 400);
  }

  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {err && <div className="error">{err}</div>}
      {msg && <div className="success">{msg}</div>}

      {(section === 'results' || section === 'both') && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h2 className="card-title" style={{ margin: 0, border: 'none', paddingBottom: 0 }}>
                My Examination Results
              </h2>
              <p className="subtitle" style={{ fontSize: '0.82rem', marginTop: '2px' }}>
                Official normalised merit scores, rank, and revision audit trail.
              </p>
            </div>
            <button className="btn btn-secondary btn-sm" type="button" onClick={() => void refresh()}>
              Refresh
            </button>
          </div>
          {results.length === 0 ? (
            <p className="subtitle" style={{ marginTop: '12px' }}>
              No published results available yet. Check back after final answer key publication.
            </p>
          ) : (
            results.map((r) => (
              <div
                key={r.examId}
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  padding: '16px',
                  marginTop: '14px',
                  background: '#ffffff',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <strong style={{ fontSize: '1.02rem', color: '#0f2942' }}>{examMap.get(r.examId) || r.examId}</strong>
                  <span className={`badge ${r.published ? 'badge-ok' : 'badge-warn'}`}>
                    {r.published ? `Result Published · Rev ${r.revision}` : 'Embargoed Until Release'}
                  </span>
                </div>
                {!r.published ? (
                  <p className="subtitle" style={{ marginTop: '8px' }}>{r.message}</p>
                ) : (
                  <div style={{ marginTop: '12px' }}>
                    <div className="meta-row">
                      <div className="meta-item">
                        <div className="meta-label">Merit Rank</div>
                        <div className="meta-value" style={{ fontSize: '1.2rem', color: '#0f2942' }}>
                          {r.rank ? `#${r.rank}` : 'Excluded (Absent)'}
                        </div>
                        <div className="subtitle" style={{ fontSize: '0.75rem' }}>Statewide position</div>
                      </div>
                      <div className="meta-item">
                        <div className="meta-label">Normalised Score</div>
                        <div className="meta-value" style={{ fontSize: '1.2rem', color: '#0f2942' }}>
                          {r.normalisedMarks}
                        </div>
                        <div className="subtitle" style={{ fontSize: '0.75rem' }}>Cross-shift adjusted marks</div>
                      </div>
                      <div className="meta-item">
                        <div className="meta-label">Raw Score (Provisional → Final)</div>
                        <div className="meta-value" style={{ fontSize: '1.2rem', color: '#0f2942' }}>
                          {r.provisionalMarks ?? r.rawMarks} → {r.rawMarks}
                        </div>
                        <div className="subtitle" style={{ fontSize: '0.75rem' }}>Before &amp; after final key</div>
                      </div>
                    </div>

                    {r.revisionHistory?.length > 1 && (
                      <div style={{ marginTop: '12px', padding: '10px 12px', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                        <div style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase', color: '#475569', marginBottom: '6px' }}>
                          Score Revisions
                        </div>
                        {r.revisionHistory.map((h: any) => (
                          <div key={h.revision} className="subtitle" style={{ fontSize: '0.84rem', marginBottom: '3px' }}>
                            <strong>Rev {h.revision}:</strong> {h.normalisedMarks} marks (Rank #{h.rank}) — {h.reason}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="subtitle" style={{ marginTop: '10px', fontSize: '0.82rem', color: '#64748b' }}>
                      Verified against OMR Sheet · Answer Key v{r.traceability.keyVersion} · Normalisation v{r.traceability.normalisationVersion}
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {(section === 'objections' || section === 'both') && (
        <div className="card">
          <h2 className="card-title" style={{ marginBottom: '6px' }}>Challenge an Answer Key Question</h2>
          <p className="subtitle" style={{ marginBottom: '14px' }}>
            Submit a formal objection for ₹100 per question. If upheld by a Subject Expert, your ₹100 fee is refunded automatically once.
          </p>
        <form onSubmit={handleFileObjection} style={{ marginBottom: '14px' }}>
          <div className="meta-row">
            <div className="field">
              <label>Application</label>
              <select value={appId} onChange={(e) => setAppId(e.target.value)}>
                {applications.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.exam?.title || 'Recruitment Examination'}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Shift</label>
              <select value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
                {shifts.length === 0 ? (
                  <option value={shiftId}>{shiftId || 'Default Shift'}</option>
                ) : (
                  shifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="field">
              <label>Question # (1-150)</label>
              <input type="number" min={1} max={150} value={questionNo} onChange={(e) => setQuestionNo(Number(e.target.value))} />
            </div>
          </div>
          <div className="field">
            <label>Justification</label>
            <input
              type="text"
              required
              placeholder="Explain why answer key needs revision"
              value={reasonText}
              onChange={(e) => setReasonText(e.target.value)}
            />
          </div>
          <button className="btn" type="submit">
            Submit Objection &amp; Pay ₹100
          </button>
        </form>

        {objections.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>Q#</th>
                <th>Status</th>
                <th>Payment</th>
                <th>Expert Note</th>
              </tr>
            </thead>
            <tbody>
              {objections.map((o) => {
                const shiftName = shifts.find((s) => s.id === o.shiftId)?.label || 'Exam Shift';
                return (
                  <tr key={o.id}>
                    <td>Q{o.questionNo} · {shiftName}</td>
                    <td><span className="badge">{o.status}</span></td>
                    <td><span className={`badge ${o.paymentStatus === 'REFUNDED' ? 'badge-ok' : ''}`}>{o.paymentStatus}</span></td>
                    <td>{o.expertNote || o.reasonText}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      )}
    </div>
  );
}

export function HubWorkspace({ token }: { token: string }) {
  const [exams, setExams] = useState<Exam[]>([]);
  const [examId, setExamId] = useState('');
  const [shifts, setShifts] = useState<any[]>([]);
  const [roster, setRoster] = useState<any[]>([]);
  const [uploadedSet, setUploadedSet] = useState<Set<string>>(new Set());
  const [selectedAppIds, setSelectedAppIds] = useState<string[]>([]);
  const [shiftOverride, setShiftOverride] = useState('AUTO');
  const [extraAppIds, setExtraAppIds] = useState('');
  const [batchId, setBatchId] = useState(`batch-HUB01-${Date.now()}`);
  const [duplicateUpload, setDuplicateUpload] = useState(false);
  const [unreadableFirst, setUnreadableFirst] = useState(false);
  const [corruptFirst, setCorruptFirst] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ exams: Exam[] }>('/exams', { token }).then((res) => {
      if (res.data?.exams) {
        setExams(res.data.exams);
        setExamId(res.data.exams[0]?.id || '');
      }
    });
  }, [token]);

  async function loadExamRoster(targetExamId: string) {
    if (!targetExamId) return;
    const [rRes, sRes] = await Promise.all([
      apiRequest<{ roster: any[]; shifts: any[] }>(`/scoring/roster?examId=${targetExamId}`, { token }),
      apiRequest<{ sheets: any[] }>(`/scoring/sheets?examId=${targetExamId}`, { token }),
    ]);
    const list = rRes.data?.roster || [];
    const shiftList = rRes.data?.shifts || [];
    const uploaded = new Set((sRes.data?.sheets || []).map((sh: any) => sh.applicationId));
    setRoster(list);
    setShifts(shiftList);
    setUploadedSet(uploaded);
    // Auto-select pending sheets that are not yet uploaded so Hub operator just clicks Upload
    const pending = list.filter((c) => !uploaded.has(c.applicationId)).map((c) => c.applicationId);
    setSelectedAppIds(pending.length > 0 ? pending : list.map((c) => c.applicationId));
  }

  useEffect(() => {
    void loadExamRoster(examId);
  }, [examId, token]);

  function toggleApp(id: string) {
    setSelectedAppIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const manualIds = extraAppIds
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const ids = [...new Set([...selectedAppIds, ...manualIds])];
    if (ids.length === 0) {
      setErr('Select at least one candidate sheet from the roster (or enter an Application ID)');
      return;
    }

    const rosterMap = new Map(roster.map((r) => [r.applicationId, r]));
    const fallbackShiftId = shifts[0]?.id || `${examId}-S1`;
    const entries = ids.map((id) => {
      const r = rosterMap.get(id);
      const resolvedShift =
        shiftOverride !== 'AUTO' ? shiftOverride : r?.shiftId || fallbackShiftId;
      return {
        applicationId: id,
        shiftId: resolvedShift,
        responses: default150(),
      };
    });

    const activeBatchId = batchId.trim() || `batch-HUB01-${Date.now()}`;
    const res = await apiRequest<any>('/sim/scanning-hub/upload-batch', {
      method: 'POST',
      token,
      body: {
        examId,
        hubId: 'HUB-01',
        batchId: activeBatchId,
        entries,
        duplicateUpload,
        unreadableIndices: unreadableFirst ? [0] : [],
        corruptIndices: corruptFirst ? [0] : [],
      },
    });
    if (res.error) setErr(res.error);
    else {
      setMsg(
        `Batch ${activeBatchId} uploaded: ${res.data.ingest.acceptedCount} new, ${res.data.ingest.deduplicatedCount} deduplicated`
      );
      setBatchId(`batch-HUB01-${Date.now()}`);
      await loadExamRoster(examId);
    }
  }

  const shiftLabelMap = new Map(shifts.map((s) => [s.id, s.label]));

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
        <h2 className="card-title" style={{ margin: 0, border: 'none' }}>
          Scanning Hub Operations Console
        </h2>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => void loadExamRoster(examId)}>
          Refresh Roster
        </button>
      </div>
      {err && <div className="error">{err}</div>}
      {msg && <div className="success">{msg}</div>}
      <form onSubmit={handleUpload}>
        <div className="meta-row">
          <div className="field">
            <label>Examination</label>
            <select value={examId} onChange={(e) => setExamId(e.target.value)}>
              {exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.title}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Shift Selection</label>
            <select value={shiftOverride} onChange={(e) => setShiftOverride(e.target.value)}>
              <option value="AUTO">Auto (use each candidate&apos;s allocated shift)</option>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Batch ID (Auto-generated)</label>
            <input type="text" value={batchId} onChange={(e) => setBatchId(e.target.value)} />
          </div>
        </div>

        <div className="field">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
            <label style={{ margin: 0 }}>
              Exam Sheet Roster ({selectedAppIds.length} / {roster.length} selected)
            </label>
            {roster.length > 0 && (
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setSelectedAppIds(roster.map((r) => r.applicationId))}
                >
                  Select All
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedAppIds([])}>
                  Clear
                </button>
              </div>
            )}
          </div>
          {roster.length === 0 ? (
            <p className="subtitle">
              No allocated/eligible sheets synced for this exam yet (run seat allocation first or paste IDs below).
            </p>
          ) : (
            <div style={{ maxHeight: '200px', overflowY: 'auto', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '8px' }}>
              {roster.map((r) => {
                const already = uploadedSet.has(r.applicationId);
                return (
                  <label
                    key={r.applicationId}
                    style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0', fontSize: '0.86rem' }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedAppIds.includes(r.applicationId)}
                      onChange={() => toggleApp(r.applicationId)}
                    />
                    <code>{r.applicationId.slice(0, 8)}</code>
                    <span>
                      · {r.centreId || 'Unallocated'} · {r.shiftId ? shiftLabelMap.get(r.shiftId) || r.shiftId : 'Pending shift'}
                      {r.seatNumber ? ` · Seat #${r.seatNumber}` : ''}
                    </span>
                    {already && <span className="badge badge-ok">UPLOADED</span>}
                  </label>
                );
              })}
            </div>
          )}
        </div>

        <div className="field">
          <label>Optional Manual Application IDs (comma-separated)</label>
          <input
            type="text"
            placeholder="Only needed if testing external IDs"
            value={extraAppIds}
            onChange={(e) => setExtraAppIds(e.target.value)}
          />
        </div>
        <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '12px' }}>
          <label><input type="checkbox" checked={duplicateUpload} onChange={(e) => setDuplicateUpload(e.target.checked)} /> Replay duplicate upload</label>
          <label><input type="checkbox" checked={unreadableFirst} onChange={(e) => setUnreadableFirst(e.target.checked)} /> Mark #1 unreadable (manual review)</label>
          <label><input type="checkbox" checked={corruptFirst} onChange={(e) => setCorruptFirst(e.target.checked)} /> Mark #1 corrupt image</label>
        </div>
        <button className="btn" type="submit">
          Upload OMR Batch via Hub Simulator
        </button>
      </form>
    </div>
  );
}

export function ReviewerWorkspace({ token }: { token: string }) {
  const [sheets, setSheets] = useState<any[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function refresh() {
    const res = await apiRequest<{ sheets: any[] }>('/scoring/reviews', { token });
    if (res.data?.sheets) setSheets(res.data.sheets);
  }

  useEffect(() => {
    void refresh();
  }, [token]);

  async function handleResolve(sheetId: string) {
    setErr(null);
    setMsg(null);
    const res = await apiRequest(`/scoring/reviews/${sheetId}`, {
      method: 'POST',
      token,
      body: { responses: default150() },
    });
    if (res.error) setErr(res.error);
    else {
      setMsg(`Sheet ${sheetId.slice(0, 8)} resolved & queued for scoring`);
      await refresh();
    }
  }

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
        <h2 className="card-title" style={{ margin: 0, border: 'none' }}>
          Human Review Queue ({sheets.length} sheets)
        </h2>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => void refresh()}>
          Refresh
        </button>
      </div>
      {err && <div className="error">{err}</div>}
      {msg && <div className="success">{msg}</div>}
      {sheets.length === 0 ? (
        <p className="subtitle">No unreadable answer sheets awaiting manual review.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Sheet ID</th>
              <th>Application</th>
              <th>Shift</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {sheets.map((s) => (
              <tr key={s.id}>
                <td><code>{s.id.slice(0, 8)}</code></td>
                <td><code>{s.applicationId.slice(0, 8)}</code></td>
                <td>{s.shiftId}</td>
                <td>
                  <button className="btn btn-sm" type="button" onClick={() => void handleResolve(s.id)}>
                    Verify &amp; Submit Responses
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function ExpertWorkspace({ token }: { token: string }) {
  const [objections, setObjections] = useState<any[]>([]);
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function refresh() {
    const res = await apiRequest<{ objections: any[] }>('/scoring/objections', { token });
    if (res.data?.objections) setObjections(res.data.objections);
  }

  useEffect(() => {
    void refresh();
  }, [token]);

  async function handleResolve(objectionId: string, decision: 'UPHELD' | 'REJECTED') {
    setErr(null);
    setMsg(null);
    const note = noteById[objectionId] || (decision === 'UPHELD' ? 'Upheld per textbook authority' : 'Key verified correct');
    const res = await apiRequest(`/scoring/objections/${objectionId}/resolve`, {
      method: 'POST',
      token,
      body: { decision, expertNote: note },
    });
    if (res.error) setErr(res.error);
    else {
      setMsg(`Objection ${decision}${decision === 'UPHELD' ? ' — ₹100 refund triggered automatically' : ''}`);
      await refresh();
    }
  }

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
        <h2 className="card-title" style={{ margin: 0, border: 'none' }}>
          Subject Expert — Answer Key Objections ({objections.length})
        </h2>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => void refresh()}>
          Refresh
        </button>
      </div>
      {err && <div className="error">{err}</div>}
      {msg && <div className="success">{msg}</div>}
      {objections.length === 0 ? (
        <p className="subtitle">No answer key objections filed yet.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Question</th>
              <th>Candidate Reason</th>
              <th>Status</th>
              <th>Expert Decision</th>
            </tr>
          </thead>
          <tbody>
            {objections.map((o) => (
              <tr key={o.id}>
                <td>Q{o.questionNo} ({o.shiftId})</td>
                <td>{o.reasonText}</td>
                <td><span className="badge">{o.status} ({o.paymentStatus})</span></td>
                <td>
                  {o.status === 'OPEN' ? (
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                      <input
                        type="text"
                        placeholder="Expert note"
                        value={noteById[o.id] || ''}
                        onChange={(e) => setNoteById({ ...noteById, [o.id]: e.target.value })}
                        style={{ padding: '4px 8px', width: '160px' }}
                      />
                      <button className="btn btn-sm" type="button" onClick={() => void handleResolve(o.id, 'UPHELD')}>
                        Uphold (Refund ₹100)
                      </button>
                      <button className="btn btn-secondary btn-sm" type="button" onClick={() => void handleResolve(o.id, 'REJECTED')}>
                        Reject
                      </button>
                    </div>
                  ) : (
                    <span>{o.expertNote || '—'}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
