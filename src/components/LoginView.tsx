import React, { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { api, ApiError } from '../api';
import type { AuthUser } from '../types';

interface LoginViewProps {
  onAuthenticated: (token: string, user: AuthUser) => void;
}

const DEMO_DIRECTORY = [
  { email: 'asha@acme.example', label: 'asha@acme.example', role: 'employee · Engineering' },
  { email: 'farid@acme.example', label: 'farid@acme.example', role: 'agent · Support' },
  { email: 'sunita@acme.example', label: 'sunita@acme.example', role: 'employee · Finance' },
  { email: 'admin@acme.example', label: 'admin@acme.example', role: 'admin · IT' },
  { email: 'bob@globex.example', label: 'bob@globex.example', role: 'employee · Globex Org' },
];

export const LoginView: React.FC<LoginViewProps> = ({ onAuthenticated }) => {
  const [needsSetup, setNeedsSetup] = useState(false);
  const [checkingBootstrap, setCheckingBootstrap] = useState(true);
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');

  const [email, setEmail] = useState('asha@acme.example');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .bootstrapStatus()
      .then((res) => {
        if (active) setNeedsSetup(res.needs_setup);
      })
      .catch(() => {
        if (active) setNeedsSetup(false);
      })
      .finally(() => {
        if (active) setCheckingBootstrap(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleClaimPasscode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (setupPassword.length < 8) {
      setError('Workspace passcode must be at least 8 characters.');
      return;
    }
    if (setupPassword !== setupConfirm) {
      setError('Passcodes do not match.');
      return;
    }
    setLoading(true);
    try {
      await api.claimPasscode(setupPassword);
      setNeedsSetup(false);
      setPassword(setupPassword);
      setSetupPassword('');
      setSetupConfirm('');
      setNotice('Workspace passcode set. Sign in below.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to initialize workspace passcode.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await api.login(email.trim(), password);
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#f4f6f8] flex flex-col">
      {/* Top Bar matching PolicyDesk front page */}
      <header className="h-14 bg-[#0F4C68] text-white px-6 flex items-center justify-between">
        <span className="text-lg font-bold tracking-tight whitespace-nowrap">PolicyDesk</span>
        <span className="text-xs text-slate-200 whitespace-nowrap">Company Policy Assistant</span>
      </header>

      {/* Main Centered Auth Card */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 py-10">
        <div className="w-full max-w-md space-y-5">
          <div className="bg-white border border-slate-200 rounded-md p-6">
            {checkingBootstrap ? (
              <p className="text-sm text-slate-600 py-4 text-center">
                Checking workspace status...
              </p>
            ) : needsSetup ? (
              <div>
                <h1 className="text-lg font-bold text-slate-900">
                  Initialize workspace passcode
                </h1>
                <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                  Set an initial password (minimum 8 characters) to activate the seeded accounts.
                </p>

                {error && (
                  <div
                    className="mt-4 flex items-start gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                    role="alert"
                  >
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleClaimPasscode} className="mt-4 space-y-4">
                  <div>
                    <label htmlFor="setup-pass" className="block text-sm font-semibold text-slate-800">
                      New workspace passcode
                    </label>
                    <input
                      id="setup-pass"
                      type="password"
                      required
                      minLength={8}
                      value={setupPassword}
                      onChange={(e) => setSetupPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="mt-1.5 w-full rounded border border-slate-400 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C68]"
                    />
                  </div>
                  <div>
                    <label htmlFor="setup-confirm" className="block text-sm font-semibold text-slate-800">
                      Confirm passcode
                    </label>
                    <input
                      id="setup-confirm"
                      type="password"
                      required
                      minLength={8}
                      value={setupConfirm}
                      onChange={(e) => setSetupConfirm(e.target.value)}
                      placeholder="Re-enter passcode"
                      className="mt-1.5 w-full rounded border border-slate-400 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C68]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="min-h-[40px] rounded bg-[#0F4C68] px-4 py-2 text-sm font-medium text-white hover:bg-[#0B3B52] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {loading ? 'Saving...' : 'Set passcode'}
                  </button>
                </form>
              </div>
            ) : (
              <div>
                <h1 className="text-lg font-bold text-slate-900">Sign in to PolicyDesk</h1>
                <p className="mt-1 text-xs text-slate-600">
                  Enter your company email and password to view policies and submit tickets.
                </p>

                {notice && (
                  <div className="mt-4 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                    {notice}
                  </div>
                )}

                {error && (
                  <div
                    className="mt-4 flex items-start gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                    role="alert"
                  >
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleLogin} className="mt-4 space-y-4">
                  <div>
                    <label htmlFor="login-email" className="block text-sm font-semibold text-slate-800">
                      Email
                    </label>
                    <input
                      id="login-email"
                      type="email"
                      required
                      autoComplete="username"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="mt-1.5 w-full rounded border border-slate-400 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C68]"
                    />
                  </div>
                  <div>
                    <label htmlFor="login-password" className="block text-sm font-semibold text-slate-800">
                      Password
                    </label>
                    <input
                      id="login-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="mt-1.5 w-full rounded border border-slate-400 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C68]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="min-h-[40px] rounded bg-[#0F4C68] px-5 py-2 text-sm font-medium text-white hover:bg-[#0B3B52] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {loading ? 'Signing in...' : 'Sign in'}
                  </button>
                </form>
              </div>
            )}
          </div>

          {!checkingBootstrap && !needsSetup && (
            <div className="bg-white border border-slate-200 rounded-md p-5">
              <h2 className="text-sm font-bold text-slate-900">Demo accounts</h2>
              <p className="mt-1 text-xs text-slate-500">
                Select an account to fill the email field and test role or organization access.
              </p>
              <div className="mt-3 divide-y divide-slate-100 border border-slate-200 rounded">
                {DEMO_DIRECTORY.map((acct) => (
                  <button
                    key={acct.email}
                    type="button"
                    onClick={() => setEmail(acct.email)}
                    className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                      email === acct.email
                        ? 'bg-slate-100 font-semibold text-[#0F4C68]'
                        : 'bg-white hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span className="truncate">{acct.label}</span>
                    <span className="text-slate-500 shrink-0">{acct.role}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>

      <footer className="py-5 text-center text-xs text-slate-500">
        Demonstration product with fictional company data.
      </footer>
    </div>
  );
};
