'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2 } from 'lucide-react';
import { api } from '../../client/api.ts';
import { AuthShell, GoogleIcon } from '../../client/components/AuthShell.tsx';

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await api.register({ name: name.trim(), email: email.trim(), password });
      if (typeof window !== 'undefined') {
        window.location.replace('/');
      } else {
        router.replace('/');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account');
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="CREATE ACCOUNT"
      subtitle="Start your own private, goal-based wealth workspace."
      badge="NEW WORKSPACE"
      footer={
        <p>
          Already have an account?{' '}
          <Link href="/login" className="font-bold underline hover:text-[var(--vermilion)]">
            Sign in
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
            href="/api/auth/google?next=/"
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2.5 bg-white text-[var(--ink)] border-[3px] border-[var(--ink)] hover:bg-[var(--lime)] font-mono text-xs font-extrabold uppercase tracking-wider transition-colors"
          >
            <GoogleIcon className="w-4 h-4" />
            Sign up with Google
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
            htmlFor="reg-name"
            className="block font-mono text-[11px] font-bold uppercase tracking-wider mb-1.5"
          >
            Full Name
          </label>
          <input
            id="reg-name"
            type="text"
            required
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your full name"
            className="w-full min-h-[46px] px-3.5 bg-white border-[3px] border-[var(--ink)] font-mono text-base sm:text-sm focus:outline-none focus:bg-[var(--mint)]/30"
          />
        </div>

        <div>
          <label
            htmlFor="reg-email"
            className="block font-mono text-[11px] font-bold uppercase tracking-wider mb-1.5"
          >
            Email Address
          </label>
          <input
            id="reg-email"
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
          <label
            htmlFor="reg-password"
            className="block font-mono text-[11px] font-bold uppercase tracking-wider mb-1.5"
          >
            Password
          </label>
          <div className="relative">
            <input
              id="reg-password"
              type={showPassword ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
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

        <div>
          <label
            htmlFor="reg-confirm"
            className="block font-mono text-[11px] font-bold uppercase tracking-wider mb-1.5"
          >
            Confirm Password
          </label>
          <input
            id="reg-confirm"
            type={showPassword ? 'text' : 'password'}
            required
            minLength={8}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter your password"
            className="w-full min-h-[46px] px-3.5 bg-white border-[3px] border-[var(--ink)] font-mono text-base sm:text-sm focus:outline-none focus:bg-[var(--mint)]/30"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full min-h-[48px] poster-btn-primary inline-flex items-center justify-center gap-2 text-sm uppercase tracking-wider disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Creating Account...
            </>
          ) : (
            <>
              Create Account
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </form>
    </AuthShell>
  );
}
