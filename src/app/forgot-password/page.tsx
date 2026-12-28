'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, Mail } from 'lucide-react';
import { api } from '../../client/api.ts';
import { AuthShell } from '../../client/components/AuthShell.tsx';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [devResetUrl, setDevResetUrl] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setMessage(null);
    setDevResetUrl(null);
    setSubmitting(true);
    try {
      const res = await api.forgotPassword(email.trim());
      setMessage(res.message);
      if (res.devResetUrl) {
        setDevResetUrl(res.devResetUrl);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send reset link');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="FORGOT PASSWORD"
      subtitle="Enter your email and we will generate a single-use password reset link."
      badge="ACCOUNT RECOVERY"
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

      {message && (
        <div className="mb-4 space-y-2.5 bg-[var(--mint)] border-[3px] border-[var(--ink)] p-3.5 font-mono text-xs">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{message}</span>
          </div>
          {devResetUrl && (
            <div className="pt-2 border-t border-[var(--ink)]/25 break-all">
              <div className="font-bold uppercase text-[10px] mb-1">Dev Mode Reset Link:</div>
              <Link href={devResetUrl} className="underline font-bold">
                {devResetUrl}
              </Link>
            </div>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="forgot-email"
            className="block font-mono text-[11px] font-bold uppercase tracking-wider mb-1.5"
          >
            Account Email
          </label>
          <input
            id="forgot-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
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
              Sending Link...
            </>
          ) : (
            <>
              <Mail className="w-4 h-4" />
              Send Reset Link
            </>
          )}
        </button>
      </form>
    </AuthShell>
  );
}
