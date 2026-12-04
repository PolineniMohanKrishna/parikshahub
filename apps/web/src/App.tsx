import React, { useEffect, useState } from 'react';
import { apiRequest, AuthUser, UserRole } from './api';

const TOKEN_KEY = 'parikshahub_token';

interface AuthResponse {
  token: string;
  user: AuthUser;
}

export function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loadingMe, setLoadingMe] = useState<boolean>(Boolean(token));
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [error, setError] = useState<string | null>(null);
  const [lastTraceId, setLastTraceId] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);

  // Form fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [dob, setDob] = useState('2000-01-01');
  const [role, setRole] = useState<UserRole>('CANDIDATE');
  const [departmentId, setDepartmentId] = useState('');
  const [hubId, setHubId] = useState('');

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
        localStorage.removeItem(TOKEN_KEY);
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
    localStorage.setItem(TOKEN_KEY, res.data.token);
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
    localStorage.setItem(TOKEN_KEY, res.data.token);
    setToken(res.data.token);
    setUser(res.data.user);
  }

  async function handleLogout() {
    let traceId: string | undefined;
    if (token) {
      const res = await apiRequest('/auth/logout', { method: 'POST', token });
      traceId = res.traceId;
    }
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setError(null);
    setPassword('');
    setMode('login');
    setLastTraceId(traceId);
  }

  if (loadingMe) {
    return (
      <div className="page">
        <div className="card auth-card">Loading session...</div>
      </div>
    );
  }

  return (
    <div className="page">
      <header className="header">
        <div>
          <h1>ParikshaHub</h1>
          <p className="subtitle">Saptagiri State Recruitment Board — Examination Platform</p>
        </div>
        {user && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span className="badge">{user.role}</span>
            <button className="btn btn-secondary" onClick={handleLogout}>
              Sign out
            </button>
          </div>
        )}
      </header>

      {!user ? (
        <div className="card auth-card">
          <div className="tabs">
            <button
              type="button"
              className={`tab ${mode === 'login' ? 'active' : ''}`}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
            >
              Login
            </button>
            <button
              type="button"
              className={`tab ${mode === 'register' ? 'active' : ''}`}
              onClick={() => {
                setMode('register');
                setError(null);
              }}
            >
              Register
            </button>
          </div>

          {error && <div className="error">{error}</div>}

          {mode === 'login' ? (
            <form onSubmit={handleLogin}>
              <div className="field">
                <label htmlFor="login-email">Email</label>
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="candidate@example.com"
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
                <label htmlFor="reg-name">Full Name</label>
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
                <label htmlFor="reg-email">Email</label>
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
                <label htmlFor="reg-password">Password (min 6 chars)</label>
                <input
                  id="reg-password"
                  type="password"
                  minLength={6}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="reg-phone">Phone</label>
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
              <div className="field">
                <label htmlFor="reg-role">Role</label>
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
                {submitting ? 'Creating account...' : 'Create account'}
              </button>
            </form>
          )}

          {lastTraceId && <div className="trace-note">traceId: {lastTraceId}</div>}
        </div>
      ) : (
        <div>
          <div className="card">
            <h2 style={{ marginTop: 0 }}>Signed-in Account</h2>
            <div className="meta-row">
              <div className="meta-item">
                <div className="meta-label">Name</div>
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

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Workspace: {user.role}</h3>
            <p className="subtitle">
              Authentication and role session are active. Exam application, fee payment,
              centre allocation, admit card verification, and result modules will appear here.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
