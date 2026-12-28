'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, Loader2 } from 'lucide-react';
import { api } from '../../client/api.ts';
import { AuthShell } from '../../client/components/AuthShell.tsx';

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (!token) {
      setError('Reset token is missing. Please request a new reset link.');
      return;
    }
    if (password.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await api.resetPassword({ token, newPassword: password });
      setSuccess(true);
      setTimeout(() => {
        router.replace('/login');
      }, 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password');
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="RESET PASSWORD"
      subtitle="Set a new password for your GlidePath account. Existing sessions will be signed out."
      badge="SINGLE-USE TOKEN"
      footer={
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 font-bold underline hover:text-[var(--vermilion)]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Sign In
        </Link>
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

      {success ? (
        <div className="bg-[var(--mint)] border-[3px] border-[var(--ink)] p-4 font-mono text-xs space-y-2">
          <div className="flex items-center gap-2 font-bold">
            <CheckCircle2 className="w-4 h-4" />
            Password updated successfully!
          </div>
          <p>Redirecting you to sign in with your new password...</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {!token && (
            <div className="bg-[var(--yellow)] border-[3px] border-[var(--ink)] p-3 font-mono text-xs">
              No reset token found in the URL.{' '}
              <Link href="/forgot-password" className="underline font-bold">
                Request a new link
              </Link>
              .
            </div>
          )}

          <div>
            <label
              htmlFor="reset-password"
              className="block font-mono text-[11px] font-bold uppercase tracking-wider mb-1.5"
            >
              New Password
            </label>
            <div className="relative">
              <input
                id="reset-password"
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
              htmlFor="reset-confirm"
              className="block font-mono text-[11px] font-bold uppercase tracking-wider mb-1.5"
            >
              Confirm New Password
            </label>
            <input
              id="reset-confirm"
              type={showPassword ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your new password"
              className="w-full min-h-[46px] px-3.5 bg-white border-[3px] border-[var(--ink)] font-mono text-base sm:text-sm focus:outline-none focus:bg-[var(--mint)]/30"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !token}
            className="w-full min-h-[48px] poster-btn-primary inline-flex items-center justify-center gap-2 text-sm uppercase tracking-wider disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Updating...
              </>
            ) : (
              <>
                <KeyRound className="w-4 h-4" />
                Update Password
              </>
            )}
          </button>
        </form>
      )}
    </AuthShell>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[var(--paper)] flex items-center justify-center font-mono text-xs uppercase">
          Loading reset form...
        </div>
      }
    >
      <ResetPasswordForm />
    </Suspense>
  );
}
