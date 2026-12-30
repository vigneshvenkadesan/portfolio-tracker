'use client';

import React from 'react';
import Link from 'next/link';
import { Lock, ShieldCheck, TrendingUp } from 'lucide-react';

interface AuthShellProps {
  title: string;
  subtitle: string;
  badge?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function GoogleIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

export function AuthShell({ title, subtitle, badge = 'PRIVATE WORKSPACE', children, footer }: AuthShellProps) {
  return (
    <div className="min-h-screen w-full bg-[var(--paper)] text-[var(--ink)] flex flex-col lg:grid lg:grid-cols-12">
      {/* Left Brand Poster Panel (compact 1-row bar on mobile so Sign In sits immediately above the fold) */}
      <aside className="lg:col-span-5 xl:col-span-6 bg-[var(--hero)] text-[var(--ink)] border-b-[3px] lg:border-b-0 lg:border-r-[3px] border-[var(--ink)] px-4 py-3 lg:p-14 flex flex-row lg:flex-col items-center lg:items-stretch justify-between gap-3 lg:gap-8">
        <div>
          <Link
            href="/login"
            className="inline-flex items-center gap-2 poster-display text-xl sm:text-2xl lg:text-3xl uppercase tracking-tight text-[var(--ink)]"
          >
            <span className="inline-flex h-8 w-8 lg:h-9 lg:w-9 items-center justify-center bg-[var(--ink)] text-[var(--lime)] border-2 border-[var(--ink)]">
              <TrendingUp className="w-4 h-4 lg:w-5 lg:h-5" />
            </span>
            GLIDEPATH
          </Link>
        </div>

        <span className="lg:hidden inline-block bg-[var(--ink)] text-[var(--lime)] font-mono text-[10px] uppercase tracking-widest px-2.5 py-1 border-2 border-[var(--ink)] whitespace-nowrap">
          {badge}
        </span>

        <div className="hidden lg:block space-y-5 max-w-xl">
          <span className="inline-block bg-[var(--ink)] text-[var(--lime)] font-mono text-[11px] uppercase tracking-widest px-3 py-1.5 border-2 border-[var(--ink)]">
            {badge}
          </span>
          <h1 className="poster-display text-4xl sm:text-5xl xl:text-6xl uppercase leading-[0.95] tracking-tight">
            GOAL-BASED WEALTH, BUILT TO STAY PRIVATE.
          </h1>
          <p className="font-mono text-xs sm:text-sm leading-relaxed text-[var(--ink)]/90 max-w-md">
            Track segregated goals, automated SIP step-ups, equity-to-debt glide paths, and CAMS statement reconciliations inside your own isolated ledger.
          </p>
        </div>

        <div className="hidden lg:grid grid-cols-2 gap-3 pt-4 border-t-[3px] border-[var(--ink)]">
          <div className="bg-[var(--paper)] border-[3px] border-[var(--ink)] p-4">
            <div className="flex items-center gap-2 font-mono text-[11px] uppercase font-bold">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              USER-ISOLATED DATA
            </div>
            <p className="mt-1.5 font-mono text-[11px] text-[var(--ink)]/75">
              Every goal, holding, SIP schedule, and CAMS import is strictly scoped to your verified session.
            </p>
          </div>
          <div className="bg-[var(--mint)] border-[3px] border-[var(--ink)] p-4">
            <div className="flex items-center gap-2 font-mono text-[11px] uppercase font-bold">
              <Lock className="w-4 h-4 shrink-0" />
              HTTP-ONLY SESSIONS
            </div>
            <p className="mt-1.5 font-mono text-[11px] text-[var(--ink)]/75">
              Hashed passwords with scrypt, rate-limited logins, and instant server-side session revocation.
            </p>
          </div>
        </div>
      </aside>

      {/* Right Auth Form Panel */}
      <main className="lg:col-span-7 xl:col-span-6 flex-1 flex flex-col justify-start lg:justify-center items-center p-4 pt-6 sm:p-10 lg:p-14">
        <div className="w-full max-w-md">
          <div className="bg-[var(--paper)] border-[3px] border-[var(--ink)] shadow-[4px_4px_0px_0px_var(--ink)] lg:shadow-[6px_6px_0px_0px_var(--ink)] p-5 sm:p-8">
            <div className="mb-4 pb-3 lg:mb-6 lg:pb-4 border-b-[3px] border-[var(--ink)]">
              <h2 className="poster-display text-2xl sm:text-3xl uppercase tracking-tight">
                {title}
              </h2>
              <p className="mt-1 font-mono text-[11px] sm:text-xs text-[var(--ink)]/75">{subtitle}</p>
            </div>

            {children}
          </div>

          {footer && <div className="mt-4 lg:mt-5 text-center font-mono text-xs">{footer}</div>}
        </div>
      </main>
    </div>
  );
}
