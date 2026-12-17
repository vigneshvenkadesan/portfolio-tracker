'use client';

import React from 'react';
import { ArrowRight, BookOpen, Compass, ExternalLink, Heart, ShieldCheck, TrendingUp } from 'lucide-react';

interface ThanksViewProps {
  onNavigateOverview: () => void;
  onNavigateGoals: () => void;
}

const THREE_LINE_BIO = [
  'Dr. M. Pattabiraman ("Pattu") is an Associate Professor of Physics at IIT Madras and Young Faculty Recognition Award recipient who mastered evidence-based investing to secure his family\'s financial independence.',
  'In May 2012, he founded Freefincal (freefincal.com) and later co-founded Fee-only India, sharing unbiased mutual fund research, DIY calculators, and his flagship Robo Advisory Goal Planning Template without product commissions.',
  'Author of You Can Be Rich Too With Goal-Based Investing and Gamechanger, his discipline around multi-year goal payouts, equity-to-debt glide paths, real returns, and annual rebalancing directly inspired GlidePath.',
];

const INSPIRED_PILLARS = [
  {
    icon: Compass,
    title: 'GOAL-FIRST ARCHITECTURE',
    detail:
      'Every investment maps to a concrete goal timeline (Retirement, Education, Emergency Fund, Custom) rather than chasing 1-year fund rankings.',
  },
  {
    icon: TrendingUp,
    title: 'GLIDE PATH & REBALANCING',
    detail:
      'Automated Equity-to-Debt step-downs as goals approach maturity protect accumulated wealth from sequence-of-returns crashes.',
  },
  {
    icon: ShieldCheck,
    title: 'INFLATION & MULTI-YEAR PAYOUTS',
    detail:
      'Post-retirement real-return buckets and 4-year staggered education withdrawals replace naive single-date lump-sum assumptions.',
  },
  {
    icon: BookOpen,
    title: 'DISCIPLINED ANNUAL REVIEWS',
    detail:
      'Measuring progress against yearly benchmark plans and adjusting next-year SIPs beats impulsive buying and selling.',
  },
];

export function ThanksView({ onNavigateOverview, onNavigateGoals }: ThanksViewProps) {
  return (
    <div className="w-full">
      {/* BAND 1: VERMILION TRIBUTE HERO */}
      <section className="poster-band bg-[var(--vermilion)] text-[var(--ink)]">
        <div className="max-w-6xl mx-auto flex flex-col md:flex-row items-start md:items-center gap-6 md:gap-10">
          <div className="shrink-0">
            <div className="w-36 h-36 sm:w-44 sm:h-44 border-[3px] border-[var(--ink)] bg-[var(--paper)] overflow-hidden shadow-[6px_6px_0_var(--ink)]">
              <img
                src="/images/pattu.png"
                alt="Dr. M. Pattabiraman (Pattu), Founder of Freefincal"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="mt-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 border-2 border-[var(--ink)] bg-[var(--lime)] font-mono text-[11px] font-extrabold uppercase">
              <Heart className="w-3.5 h-3.5 fill-current" />
              FREEFINCAL FOUNDER
            </div>
          </div>

          <div className="flex-1 min-w-0">
            <p className="font-mono text-xs uppercase tracking-wider font-bold">
              SPECIAL ACKNOWLEDGEMENT · INSPIRATION BEHIND GLIDEPATH
            </p>
            <h1 className="mt-1 poster-display text-4xl sm:text-5xl uppercase leading-none">
              THANK YOU, DR. M. PATTABIRAMAN
            </h1>
            <p className="mt-1.5 font-mono text-xs sm:text-sm font-extrabold uppercase">
              &ldquo;PATTU&rdquo; · IIT MADRAS PROFESSOR · FREEFINCAL · FEE-ONLY INDIA
            </p>

            {/* Exactly 3 crisp researched lines */}
            <div className="mt-5 border-[3px] border-[var(--ink)] bg-[var(--paper)] p-4 sm:p-5 space-y-2.5">
              {THREE_LINE_BIO.map((line, index) => (
                <p
                  key={index}
                  className="text-sm sm:text-[15px] leading-relaxed font-medium text-[var(--ink)] flex items-start gap-2.5"
                >
                  <span className="font-mono text-xs font-extrabold px-1.5 py-0.5 bg-[var(--yellow)] border border-[var(--ink)] shrink-0 mt-0.5">
                    0{index + 1}
                  </span>
                  <span>{line}</span>
                </p>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* BAND 2: INK TRIBUTE QUOTE & REFERENCES */}
      <section className="on-ink poster-band bg-[var(--ink)] text-[var(--paper)]">
        <div className="max-w-6xl mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-3xl">
            <p className="font-mono text-xs uppercase tracking-wider text-[var(--lime)]">
              WHY WE BUILT THIS WORKSPACE
            </p>
            <h2 className="poster-section-title text-[var(--paper)]">
              TAKING GOAL-BASED DIY INVESTING FROM SPREADSHEETS TO LIVE EXECUTION
            </h2>
            <p className="font-mono text-xs text-[var(--paper)]/85 leading-relaxed">
              Thank you, Pattu Sir, for making quantitative Indian personal finance open, honest,
              and approachable for everyday DIY investors.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <a
              href="https://freefincal.com"
              target="_blank"
              rel="noreferrer"
              className="px-4 py-2.5 border-2 border-[var(--lime)] text-[var(--lime)] hover:bg-[var(--lime)] hover:text-[var(--ink)] font-mono text-xs font-extrabold uppercase inline-flex items-center gap-1.5 transition-colors"
            >
              FREEFINCAL.COM
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <a
              href="https://mpattabiraman.com"
              target="_blank"
              rel="noreferrer"
              className="px-4 py-2.5 border-2 border-[var(--paper)] text-[var(--paper)] hover:border-[var(--lime)] hover:text-[var(--lime)] font-mono text-xs font-extrabold uppercase inline-flex items-center gap-1.5 transition-colors"
            >
              MPATTABIRAMAN.COM
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </section>

      {/* BAND 3: MINT — CORE IDEAS ADOPTED */}
      <section className="poster-band bg-[var(--mint)] text-[var(--ink)]">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <h2 className="poster-section-title">CORE IDEAS THAT SHAPED GLIDEPATH</h2>
              <p className="mt-1 font-mono text-xs uppercase">
                PRACTICAL FRAMEWORKS ADAPTED FROM FREEFINCAL&apos;S GOAL PLANNING METHODOLOGY
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onNavigateGoals}
                className="poster-btn-primary inline-flex items-center gap-1.5 px-4 text-xs uppercase"
              >
                EXPLORE GOALS
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onNavigateOverview}
                className="poster-btn-secondary inline-flex items-center gap-1.5 px-4 text-xs uppercase"
              >
                BACK TO OVERVIEW
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 border-t-[3px] border-l-[3px] border-[var(--ink)]">
            {INSPIRED_PILLARS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="p-5 sm:p-6 bg-[var(--paper)] border-r-[3px] border-b-[3px] border-[var(--ink)] space-y-2"
                >
                  <div className="flex items-center gap-2 font-mono text-xs font-extrabold uppercase">
                    <span className="w-7 h-7 bg-[var(--yellow)] border-2 border-[var(--ink)] inline-flex items-center justify-center">
                      <Icon className="w-4 h-4" />
                    </span>
                    <span>{item.title}</span>
                  </div>
                  <p className="text-sm leading-relaxed text-[var(--ink)]">{item.detail}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
