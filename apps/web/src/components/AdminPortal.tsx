import React, { useEffect, useState } from 'react';
import { apiRequest } from '../api';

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

type AdminTab = 'overview' | 'exams';

export function AdminPortal({ token }: { token: string }) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [exams, setExams] = useState<Exam[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [examTitle, setExamTitle] = useState('');
  const [feeAmount, setFeeAmount] = useState('500');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const [examRes, distRes] = await Promise.all([
      apiRequest<{ exams: Exam[] }>('/exams', { token }),
      apiRequest<{ districts: District[] }>('/exams/districts', { token }),
    ]);
    if (examRes.data?.exams) setExams(examRes.data.exams);
    if (distRes.data?.districts) setDistricts(distRes.data.districts);
  }

  useEffect(() => {
    void refresh();
  }, [token]);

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
    setMessage(`Examination "${res.data.exam.title}" published (Fee: ₹${res.data.exam.feeAmount}).`);
    setExamTitle('');
    setFeeAmount('500');
    await refresh();
  }

  return (
    <div>
      <div className="tabs" style={{ maxWidth: '420px' }}>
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
      ) : (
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
      )}
    </div>
  );
}
