'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2 } from 'lucide-react';
import { api } from '../../client/api.ts';
import { AuthShell, GoogleIcon } from '../../client/components/AuthShell.tsx';

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || '/';
  const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
  const oauthError = searchParams.get('error');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(
    oauthError ? decodeURIComponent(oauthError) : null
  );

  useEffect(() => {
    api
      .getAuthProviders()
      .then((res) => setGoogleEnabled(res.google))
      .catch(() => setGoogleEnabled(false));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await api.login({ email: email.trim(), password });
      if (typeof window !== 'undefined') {
        window.location.replace(safeNext);
      } else {
        router.replace(safeNext);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="SIGN IN"
      subtitle="Access your private GlidePath goals, SIP plans, and CAMS portfolio."
      footer={
        <p>
          New to GlidePath?{' '}
          <Link href="/register" className="font-bold underline hover:text-[var(--vermilion)]">
            Create an account
          </Link>
        </p>
      }
    >
      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 bg-[var(--yellow)] border-[3px] border-[var(--ink)] p-3 font-mono text-xs"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {googleEnabled && (
        <div className="mb-5">
          <a
            href={`/api/auth/google?next=${encodeURIComponent(safeNext)}`}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2.5 bg-white text-[var(--ink)] border-[3px] border-[var(--ink)] hover:bg-[var(--lime)] font-mono text-xs font-extrabold uppercase tracking-wider transition-colors"
          >
            <GoogleIcon className="w-4 h-4" />
            Continue with Google
          </a>
          <div className="my-5 flex items-center gap-3">
            <div className="h-[2px] flex-1 bg-[var(--ink)]/25" />
            <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--ink)]/60">
              OR EMAIL
            </span>
            <div className="h-[2px] flex-1 bg-[var(--ink)]/25" />
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="login-email"
            className="block font-mono text-[11px] font-bold uppercase tracking-wider mb-1.5"
          >
            Email Address
          </label>
          <input
            id="login-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="w-full min-h-[46px] px-3.5 bg-white border-[3px] border-[var(--ink)] font-mono text-base sm:text-sm focus:outline-none focus:bg-[var(--mint)]/30"
          />
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label
              htmlFor="login-password"
              className="font-mono text-[11px] font-bold uppercase tracking-wider"
            >
              Password
            </label>
            <Link
              href="/forgot-password"
              className="font-mono text-[11px] underline hover:text-[var(--vermilion)]"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className="w-full min-h-[46px] pl-3.5 pr-12 bg-white border-[3px] border-[var(--ink)] font-mono text-base sm:text-sm focus:outline-none focus:bg-[var(--mint)]/30"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-0 top-0 bottom-0 w-11 inline-flex items-center justify-center text-[var(--ink)]/70 hover:text-[var(--ink)]"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full min-h-[48px] poster-btn-primary inline-flex items-center justify-center gap-2 text-sm uppercase tracking-wider disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Signing In...
            </>
          ) : (
            <>
              Sign In
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </form>

      {!googleEnabled && (
        <div className="mt-5 pt-4 border-t-2 border-[var(--ink)]/15 font-mono text-[11px] text-[var(--ink)]/65">
          Google Sign-In activates automatically when <code>GOOGLE_CLIENT_ID</code> and{' '}
          <code>GOOGLE_CLIENT_SECRET</code> are configured.
        </div>
      )}
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[var(--paper)] flex items-center justify-center font-mono text-xs uppercase">
          Loading sign in...
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
