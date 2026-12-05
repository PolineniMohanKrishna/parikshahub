import React, { useEffect, useState } from 'react';
import { apiRequest, AuthUser, UserRole } from './api';
import { AdminPortal } from './components/AdminPortal';
import { CandidatePortal } from './components/CandidatePortal';

const TOKEN_KEY = 'parikshahub_token';

interface AuthResponse {
  token: string;
  user: AuthUser;
}

export function App() {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loadingMe, setLoadingMe] = useState<boolean>(Boolean(token));
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [view, setView] = useState<'portal' | 'profile'>('portal');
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
    setView('portal');
    setLastTraceId(traceId);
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

      {user && (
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
              className={`nav-item ${view === 'profile' ? 'active' : ''}`}
              onClick={() => setView('profile')}
            >
              My Account &amp; Session
            </button>
          </div>
        </nav>
      )}

      <main className="page">
        {loadingMe ? (
          <div className="card">Verifying active session...</div>
        ) : !user ? (
          <div className="grid-2">
            <div className="card">
              <h2 className="card-title">Important Instructions for Applicants</h2>
              <ul className="notice-list">
                <li>
                  <strong>One Application Per Examination:</strong> Candidates may submit one application
                  per notified recruitment examination using their registered email.
                </li>
                <li>
                  <strong>District Preferences:</strong> Select 3 distinct districts across the 30 districts
                  of Saptagiri State in priority order.
                </li>
                <li>
                  <strong>Accessibility Support:</strong> Ground-floor seating and scribe assistance
                  must be declared during application submission.
                </li>
                <li>
                  <strong>Examination Fee:</strong> ₹500 per application (full fee waiver available for
                  eligible applicants).
                </li>
                <li>
                  <strong>Photograph:</strong> Upload a clear recent passport photograph. Updating your
                  photograph later automatically supersedes older admit cards.
                </li>
              </ul>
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
                    />
                  </div>
                  <button className="btn" type="submit" disabled={submitting} style={{ width: '100%' }}>
                    {submitting ? 'Signing in...' : 'Sign in'}
                  </button>
                </form>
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

              {lastTraceId && <div className="trace-note">traceId: {lastTraceId}</div>}
            </div>
          </div>
        ) : view === 'profile' ? (
          <div className="card">
            <h2 className="card-title">Account &amp; Session Details</h2>
            <div className="meta-row">
              <div className="meta-item">
                <div className="meta-label">Full Name</div>
                <div className="meta-value">{user.fullName}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Email</div>
                <div className="meta-value">{user.email}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Role</div>
                <div className="meta-value">{user.role}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">User ID</div>
                <div className="meta-value">{user.id}</div>
              </div>
            </div>
            {lastTraceId && <div className="trace-note">traceId: {lastTraceId}</div>}
          </div>
        ) : user.role === 'ADMIN' && token ? (
          <AdminPortal token={token} />
        ) : user.role === 'CANDIDATE' && token ? (
          <CandidatePortal user={user} token={token} />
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
