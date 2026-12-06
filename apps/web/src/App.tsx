import React, { useEffect, useState } from 'react';
import { apiRequest, AuthUser, UserRole } from './api';
import { AdminPortal } from './components/AdminPortal';
import { CandidatePortal } from './components/CandidatePortal';
import { HubWorkspace, ReviewerWorkspace, ExpertWorkspace } from './components/ScoringWorkspaces';
import { DepartmentWorkspace } from './components/OpsWorkspaces';

const TOKEN_KEY = 'parikshahub_token';

interface AuthResponse {
  token: string;
  user: AuthUser;
}

interface QrVerifyResult {
  valid: boolean;
  status: string;
  reason?: string;
  version?: number;
  examId?: string;
  centreName?: string;
  district?: string;
  shiftLabel?: string;
  seatNumber?: number;
  isGroundFloor?: boolean;
  hasScribe?: boolean;
  invalidatedReason?: string | null;
  issuedAt?: string | null;
}

interface PublicExamSummary {
  id: string;
  title: string;
  feeAmount: number;
}

const DEMO_ACCOUNTS: Array<{ label: string; email: string }> = [
  { label: 'Candidate', email: 'candidate@pariksha.gov' },
  { label: 'Admin', email: 'admin@pariksha.gov' },
  { label: 'Hub', email: 'hub01@pariksha.gov' },
  { label: 'Reviewer', email: 'reviewer@pariksha.gov' },
  { label: 'Expert', email: 'expert@pariksha.gov' },
  { label: 'Department', email: 'dept.pwd@pariksha.gov' },
];

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'U';
}

export function App() {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loadingMe, setLoadingMe] = useState<boolean>(Boolean(token));
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [view, setView] = useState<'portal' | 'profile' | 'verify-qr'>('portal');
  const [publicQrMode, setPublicQrMode] = useState(false);
  const [publicExams, setPublicExams] = useState<PublicExamSummary[]>([]);
  const [qrInput, setQrInput] = useState('');
  const [qrResult, setQrResult] = useState<QrVerifyResult | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastTraceId, setLastTraceId] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);

  // Auth form fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [dob, setDob] = useState('');
  const [role, setRole] = useState<UserRole>('CANDIDATE');
  const [departmentId, setDepartmentId] = useState('');
  const [hubId, setHubId] = useState('');

  function clearAuthForm() {
    setEmail('');
    setPassword('');
    setFullName('');
    setPhone('');
    setDob('');
    setRole('CANDIDATE');
    setDepartmentId('');
    setHubId('');
  }

  useEffect(() => {
    apiRequest<{ exams: PublicExamSummary[] }>('/exams').then((res) => {
      if (res.data?.exams) setPublicExams(res.data.exams);
    });
  }, []);

  useEffect(() => {
    if (!token) {
      setUser(null);
      setLoadingMe(false);
      return;
    }
    let cancelled = false;
    setLoadingMe(true);
    apiRequest<{ user: AuthUser }>('/auth/me', { token }).then((res) => {
      if (cancelled) return;
      if (res.data?.user) {
        setUser(res.data.user);
        setLastTraceId(res.traceId);
      } else {
        sessionStorage.removeItem(TOKEN_KEY);
        setToken(null);
        setUser(null);
      }
      setLoadingMe(false);
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const res = await apiRequest<AuthResponse>('/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    setSubmitting(false);
    setLastTraceId(res.traceId);
    if (res.error || !res.data) {
      setError(res.error || 'Login failed');
      return;
    }
    sessionStorage.setItem(TOKEN_KEY, res.data.token);
    clearAuthForm();
    setPublicQrMode(false);
    setView('portal');
    setToken(res.data.token);
    setUser(res.data.user);
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const res = await apiRequest<AuthResponse>('/auth/register', {
      method: 'POST',
      body: {
        email,
        password,
        fullName,
        phone,
        dob,
        role,
        ...(role === 'DEPARTMENT' && departmentId ? { departmentId } : {}),
        ...(role === 'HUB' && hubId ? { hubId } : {}),
      },
    });
    setSubmitting(false);
    setLastTraceId(res.traceId);
    if (res.error || !res.data) {
      setError(res.error || 'Registration failed');
      return;
    }
    sessionStorage.setItem(TOKEN_KEY, res.data.token);
    clearAuthForm();
    setPublicQrMode(false);
    setView('portal');
    setToken(res.data.token);
    setUser(res.data.user);
  }

  async function handleLogout() {
    let traceId: string | undefined;
    if (token) {
      const res = await apiRequest('/auth/logout', { method: 'POST', token });
      traceId = res.traceId;
    }
    sessionStorage.removeItem(TOKEN_KEY);
    clearAuthForm();
    setToken(null);
    setUser(null);
    setError(null);
    setMode('login');
    setPublicQrMode(false);
    setView('portal');
    setLastTraceId(traceId);
  }

  async function handlePublicVerifyQr(e: React.FormEvent) {
    e.preventDefault();
    setQrError(null);
    setQrResult(null);
    const trimmed = qrInput.trim();
    if (!trimmed) return;
    setQrLoading(true);
    const res = await apiRequest<QrVerifyResult>(`/admit-cards/verify/${encodeURIComponent(trimmed)}`);
    setQrLoading(false);
    if (res.data) {
      setQrResult(res.data);
    } else if (res.error) {
      setQrError(res.error);
    }
  }

  return (
    <div>
      <div className="gov-topbar">
        <div className="gov-topbar-inner">
          <span>Government of Saptagiri · Official Recruitment &amp; Examination Portal</span>
          <span>Helpline: 1800-425-3200 · Support: helpdesk@saptagiri.gov</span>
        </div>
      </div>

      <header className="gov-masthead">
        <div className="gov-masthead-inner">
          <div className="brand">
            <div className="emblem">SSRB</div>
            <div>
              <h1>ParikshaHub</h1>
              <p>Saptagiri State Recruitment Board — Direct Recruitment Examination Portal</p>
            </div>
          </div>

          {user && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>{user.fullName}</div>
                <span className="badge">{user.role}</span>
              </div>
              <button className="btn btn-secondary" onClick={handleLogout}>
                Sign out
              </button>
            </div>
          )}
        </div>
      </header>

      {user ? (
        <nav className="nav-bar">
          <div className="nav-bar-inner">
            <button
              type="button"
              className={`nav-item ${view === 'portal' ? 'active' : ''}`}
              onClick={() => setView('portal')}
            >
              {user.role === 'ADMIN'
                ? 'Controller Console'
                : user.role === 'CANDIDATE'
                  ? 'Candidate Portal'
                  : `${user.role} Workspace`}
            </button>
            <button
              type="button"
              className={`nav-item ${view === 'verify-qr' ? 'active' : ''}`}
              onClick={() => setView('verify-qr')}
            >
              Verify Admit Card QR
            </button>
            <button
              type="button"
              className={`nav-item ${view === 'profile' ? 'active' : ''}`}
              onClick={() => setView('profile')}
            >
              My Account
            </button>
          </div>
        </nav>
      ) : (
        <nav className="nav-bar">
          <div className="nav-bar-inner">
            <button
              type="button"
              className={`nav-item ${!publicQrMode ? 'active' : ''}`}
              onClick={() => setPublicQrMode(false)}
            >
              Portal Sign In / Register
            </button>
            <button
              type="button"
              className={`nav-item ${publicQrMode ? 'active' : ''}`}
              onClick={() => setPublicQrMode(true)}
            >
              Verify Admit Card QR
            </button>
          </div>
        </nav>
      )}

      <main className="page">
        {loadingMe ? (
          <div className="card">Verifying active session...</div>
        ) : (!user && publicQrMode) || (user && view === 'verify-qr') ? (
          <div className="card">
            <h2 className="card-title">Public Gate Admit Card QR Verification</h2>
            <p className="subtitle" style={{ marginBottom: '14px' }}>
              Unauthenticated gate check. Confirms whether a printed or digital admit card QR token is currently{' '}
              <code>ISSUED</code> or <code>INVALIDATED</code> without exposing personal candidate details.
            </p>
            <form onSubmit={handlePublicVerifyQr} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <input
                type="text"
                placeholder="Paste QR token (e.g. qr_...)"
                value={qrInput}
                onChange={(e) => setQrInput(e.target.value)}
                style={{ flex: 1, minWidth: '260px', padding: '8px 10px', border: '1px solid #94a3b8', borderRadius: '4px' }}
              />
              <button className="btn" type="submit" disabled={qrLoading}>
                {qrLoading ? 'Verifying...' : 'Verify QR Token'}
              </button>
            </form>
            {qrError && <div className="error" style={{ marginTop: '12px' }}>{qrError}</div>}
            {qrResult && (
              <div style={{ marginTop: '14px', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '12px', background: '#f8fafc' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                  <span className={`badge ${qrResult.valid ? 'badge-ok' : 'badge-warn'}`}>
                    {qrResult.valid ? 'VALID' : 'INVALID'} ({qrResult.status})
                  </span>
                  {qrResult.invalidatedReason && <span className="subtitle">Reason: {qrResult.invalidatedReason}</span>}
                  {qrResult.reason && <span className="subtitle">Reason: {qrResult.reason}</span>}
                </div>
                {qrResult.centreName && (
                  <div className="subtitle">
                    <strong>Version:</strong> v{qrResult.version} · <strong>Centre:</strong> {qrResult.centreName} ({qrResult.district}) ·{' '}
                    <strong>Shift:</strong> {qrResult.shiftLabel} · <strong>Seat:</strong> #{qrResult.seatNumber}
                    {qrResult.isGroundFloor ? ' · Ground Floor' : ''}
                    {qrResult.hasScribe ? ' · Scribe' : ''}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : !user ? (
          <>
            <section className="hero-banner">
              <span className="hero-eyebrow">Official Recruitment Cycle 2026</span>
              <h2 className="hero-title">Saptagiri Direct Recruitment &amp; Examination Portal</h2>
              <p className="hero-desc">
                Unified candidate application, fee settlement, deterministic district-centre allocation,
                tamper-evident QR admit cards, and transparent normalised merit results.
              </p>
              <div className="hero-stats">
                <span className="hero-stat-pill">{publicExams.length || 3} Open Examinations</span>
                <span className="hero-stat-pill">30 Notified Districts</span>
                <span className="hero-stat-pill">3 Shifts · 2 Examination Days</span>
                <span className="hero-stat-pill">Verified Gate QR &amp; Audit Results</span>
              </div>
            </section>

            <div className="grid-2">
              <div style={{ display: 'grid', gap: '16px' }}>
                <div className="card" style={{ marginBottom: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                    <h2 className="card-title" style={{ margin: 0, border: 'none', paddingBottom: 0 }}>
                      Active Recruitment Notifications
                    </h2>
                    <span className="badge badge-ok">LIVE</span>
                  </div>
                  {publicExams.length === 0 ? (
                    <p className="subtitle">Sign in or register to view notified recruitment examinations.</p>
                  ) : (
                    publicExams.map((ex) => (
                      <div key={ex.id} className="exam-item">
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '0.93rem', color: '#0f172a' }}>{ex.title}</div>
                          <div className="subtitle" style={{ fontSize: '0.8rem' }}>
                            Exam Fee: ₹{ex.feeAmount} (waiver available for eligible applicants)
                          </div>
                        </div>
                        <span className="badge">OPEN</span>
                      </div>
                    ))
                  )}
                </div>

                <div className="card" style={{ marginBottom: 0 }}>
                  <h2 className="card-title">Examination Process &amp; Guidelines</h2>
                  <div className="step-list">
                    <div className="step-row">
                      <span className="step-num">1</span>
                      <div>
                        <strong style={{ fontSize: '0.9rem' }}>Apply &amp; Pay Securely</strong>
                        <div className="subtitle" style={{ fontSize: '0.83rem' }}>
                          Select 3 distinct district preferences, declare ground-floor/scribe needs, and upload a recent photograph.
                        </div>
                      </div>
                    </div>
                    <div className="step-row">
                      <span className="step-num">2</span>
                      <div>
                        <strong style={{ fontSize: '0.9rem' }}>Download QR Admit Card</strong>
                        <div className="subtitle" style={{ fontSize: '0.83rem' }}>
                          Receive deterministic centre &amp; shift seating. Updating your photo automatically prioritises a new card.
                        </div>
                      </div>
                    </div>
                    <div className="step-row">
                      <span className="step-num">3</span>
                      <div>
                        <strong style={{ fontSize: '0.9rem' }}>Provisional Keys, Objections &amp; Merit</strong>
                        <div className="subtitle" style={{ fontSize: '0.83rem' }}>
                          Challenge questions (₹100, automatically refunded once if upheld) and track normalised merit revisions.
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="card">
                <div className="tabs">
                  <button
                    type="button"
                    className={`tab ${mode === 'login' ? 'active' : ''}`}
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      clearAuthForm();
                    }}
                  >
                    Portal Sign In
                  </button>
                  <button
                    type="button"
                    className={`tab ${mode === 'register' ? 'active' : ''}`}
                    onClick={() => {
                      setMode('register');
                      setError(null);
                      clearAuthForm();
                    }}
                  >
                    New Registration
                  </button>
                </div>

                {error && <div className="error">{error}</div>}

                {mode === 'login' ? (
                  <>
                    <form onSubmit={handleLogin}>
                      <div className="field">
                        <label htmlFor="login-email">Registered Email</label>
                        <input
                          id="login-email"
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="candidate@pariksha.gov"
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="login-password">Password</label>
                        <input
                          id="login-password"
                          type="password"
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter your password"
                        />
                      </div>
                      <button className="btn" type="submit" disabled={submitting} style={{ width: '100%' }}>
                        {submitting ? 'Signing in...' : 'Sign In to Portal'}
                      </button>
                    </form>

                    <div style={{ marginTop: '16px', paddingTop: '14px', borderTop: '1px solid #e2e8f0' }}>
                      <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>
                        Quick Fill Demo Accounts
                      </div>
                      <div className="demo-pills">
                        {DEMO_ACCOUNTS.map((acc) => (
                          <button
                            key={acc.email}
                            type="button"
                            className="demo-pill"
                            onClick={() => {
                              setEmail(acc.email);
                              setPassword('Password123!');
                              setError(null);
                            }}
                          >
                            {acc.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <form onSubmit={handleRegister}>
                    <div className="field">
                      <label htmlFor="reg-name">Full Name (as per official ID)</label>
                      <input
                        id="reg-name"
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Asha Devi"
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="reg-email">Email Address</label>
                      <input
                        id="reg-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="asha@example.com"
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="reg-password">Password (min 6 characters)</label>
                      <input
                        id="reg-password"
                        type="password"
                        minLength={6}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </div>
                    <div className="meta-row" style={{ marginBottom: '0' }}>
                      <div className="field">
                        <label htmlFor="reg-phone">Mobile Number</label>
                        <input
                          id="reg-phone"
                          type="text"
                          minLength={8}
                          required
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="9876543210"
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="reg-dob">Date of Birth</label>
                        <input
                          id="reg-dob"
                          type="date"
                          required
                          value={dob}
                          onChange={(e) => setDob(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label htmlFor="reg-role">Portal Role</label>
                      <select
                        id="reg-role"
                        value={role}
                        onChange={(e) => setRole(e.target.value as UserRole)}
                      >
                        <option value="CANDIDATE">Candidate</option>
                        <option value="ADMIN">Admin / Controller</option>
                        <option value="SUBJECT_EXPERT">Subject Expert</option>
                        <option value="REVIEWER">Human Reviewer</option>
                        <option value="DEPARTMENT">Recruiting Department</option>
                        <option value="HUB">Scanning Hub</option>
                      </select>
                    </div>
                    {role === 'DEPARTMENT' && (
                      <div className="field">
                        <label htmlFor="reg-dept">Department ID</label>
                        <input
                          id="reg-dept"
                          type="text"
                          value={departmentId}
                          onChange={(e) => setDepartmentId(e.target.value)}
                          placeholder="DEPT-PWD"
                        />
                      </div>
                    )}
                    {role === 'HUB' && (
                      <div className="field">
                        <label htmlFor="reg-hub">Hub ID</label>
                        <input
                          id="reg-hub"
                          type="text"
                          value={hubId}
                          onChange={(e) => setHubId(e.target.value)}
                          placeholder="HUB-01"
                        />
                      </div>
                    )}
                    <button className="btn" type="submit" disabled={submitting} style={{ width: '100%' }}>
                      {submitting ? 'Registering...' : 'Complete Registration'}
                    </button>
                  </form>
                )}
              </div>
            </div>
          </>
        ) : view === 'profile' ? (
          <div className="card">
            <div className="profile-header">
              <div className="profile-avatar">{getInitials(user.fullName)}</div>
              <div>
                <h2 style={{ margin: 0, fontSize: '1.2rem', color: '#0f2942' }}>{user.fullName}</h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                  <span className="badge">{user.role}</span>
                  <span className="badge badge-ok">Verified Account</span>
                </div>
              </div>
            </div>
            <div className="meta-row">
              <div className="meta-item">
                <div className="meta-label">Registered Email</div>
                <div className="meta-value">{user.email}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Mobile Number</div>
                <div className="meta-value">{user.phone || 'Not provided'}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Date of Birth</div>
                <div className="meta-value">{user.dob || 'Not provided'}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Portal Role</div>
                <div className="meta-value">
                  {user.role}
                  {user.departmentId ? ` · ${user.departmentId}` : ''}
                  {user.hubId ? ` · ${user.hubId}` : ''}
                </div>
              </div>
            </div>
            {user.role === 'ADMIN' && lastTraceId && (
              <details style={{ marginTop: '16px', fontSize: '0.82rem', color: '#64748b' }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Admin Session Diagnostics</summary>
                <div className="trace-note" style={{ marginTop: '6px' }}>
                  Account Ref: {user.id} · Last Request Trace: {lastTraceId}
                </div>
              </details>
            )}
          </div>
        ) : user.role === 'ADMIN' && token ? (
          <AdminPortal token={token} />
        ) : user.role === 'CANDIDATE' && token ? (
          <CandidatePortal user={user} token={token} />
        ) : user.role === 'HUB' && token ? (
          <HubWorkspace token={token} />
        ) : user.role === 'REVIEWER' && token ? (
          <ReviewerWorkspace token={token} />
        ) : user.role === 'SUBJECT_EXPERT' && token ? (
          <ExpertWorkspace token={token} />
        ) : user.role === 'DEPARTMENT' && token ? (
          <DepartmentWorkspace user={user} token={token} />
        ) : (
          <div className="card">
            <h2 className="card-title">{user.role} Workspace</h2>
            <p className="subtitle">
              Signed in as {user.fullName} ({user.email}). Role-specific operational tools for{' '}
              <strong>{user.role}</strong> will be enabled here as those modules are added.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
