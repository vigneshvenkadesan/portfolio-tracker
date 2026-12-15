'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import {
  DefaultChatTransport,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
} from 'ai';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Wrench,
  X,
} from 'lucide-react';
import type { PortfolioAdvisorUIMessage } from '../../server/agents/portfolioAdvisor.ts';
import { calculateGoalEndDate } from '../../shared/financeEngine.ts';
import { formatDateShort, formatINR } from '../../shared/formatters.ts';
import type { CurrencyFormat, DashboardSummary, GoalDoc } from '../../shared/types.ts';

interface AdvisorViewProps {
  dashboard: DashboardSummary;
  goals: GoalDoc[];
  preferredModel: string;
  geminiConfigured: boolean;
  currencyFormat: CurrencyFormat;
  selectedGoalId: string | null;
  onRefresh: () => Promise<void>;
  onSelectGoal: (goalId: string) => void;
}

const STARTER_PROMPTS = [
  'Audit my portfolio health, allocation drift, and which goals need attention.',
  'Review my goal timelines, first SIP dates, and annual rebalancing schedule.',
  'Simulate a 1-year goal starting 2027-01-01 with ₹25,000/mo SIP and ₹3,00,000 target.',
  'How much additional monthly SIP does my top shortfall goal need to stay on track?',
  'Help me create a new 2-year Emergency Fund goal starting 2027-01-01.',
];

const TOOL_LABELS: Record<string, string> = {
  getPortfolioOverview: 'Portfolio Overview',
  listGoals: 'Goal Timelines',
  inspectGoalPlan: 'Goal Projection',
  listSipSchedules: 'SIP Schedules',
  listRecentTransactions: 'Recent Ledger',
  simulateGoalTimeline: 'Timeline Simulation',
  simulateSipModification: 'SIP Recovery Simulation',
  createGoal: 'Create Goal',
};

export function AdvisorView({
  dashboard,
  goals,
  preferredModel,
  geminiConfigured,
  currencyFormat,
  selectedGoalId,
  onRefresh,
  onSelectGoal,
}: AdvisorViewProps) {
  const [input, setInput] = useState('');
  const [activeModel, setActiveModel] = useState(
    preferredModel === 'gemini-3.5-flash-lite' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen'
  );
  const [focusedGoalId, setFocusedGoalId] = useState<string>(selectedGoalId ?? '');

  const modelRef = useRef(activeModel);
  const currencyRef = useRef(currencyFormat);
  const goalRef = useRef(focusedGoalId);
  modelRef.current = activeModel;
  currencyRef.current = currencyFormat;
  goalRef.current = focusedGoalId;

  const endRef = useRef<HTMLDivElement | null>(null);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<PortfolioAdvisorUIMessage>({
        api: '/api/chat',
        prepareSendMessagesRequest: ({ messages, id }) => ({
          body: {
            id,
            messages,
            modelId: modelRef.current,
            currencyFormat: currencyRef.current,
            focusedGoalId: goalRef.current || undefined,
          },
        }),
      }),
    []
  );

  const {
    messages,
    sendMessage,
    setMessages,
    regenerate,
    stop,
    status,
    error,
    clearError,
    addToolApprovalResponse,
  } = useChat<PortfolioAdvisorUIMessage>({
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onFinish: async ({ message }) => {
      const createdGoalCompleted = message.parts.some(
        (part) => part.type === 'tool-createGoal' && part.state === 'output-available'
      );
      if (createdGoalCompleted) {
        await onRefresh();
      }
    },
  });

  const isBusy = status === 'submitted' || status === 'streaming';

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, status]);

  const handleSendText = (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isBusy) return;
    clearError();
    sendMessage({ text: trimmed });
    setInput('');
  };

  return (
    <div className="w-full">
      {/* HERO BAND (LILAC) */}
      <section className="poster-band bg-[var(--lilac)] text-[var(--ink)]">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-wider flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              VERCEL AI SDK · TOOL-CALLING PORTFOLIO ADVISOR
            </p>
            <h1 className="mt-1 poster-display text-4xl sm:text-5xl uppercase leading-none">
              GLIDEPATH AI ADVISOR
            </h1>
            <p className="mt-2 font-mono text-xs uppercase max-w-2xl">
              INSPECTS LIVE GOALS, SIP SCHEDULES, CUSTOM TIMELINES &amp; DRIFT ALERTS, SIMULATES
              WHAT-IF PLANS, AND CREATES GOALS WITH YOUR EXPLICIT APPROVAL.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Advisor Gemini model"
              value={activeModel}
              onChange={(e) => setActiveModel(e.target.value)}
              className="poster-input px-3 py-2 font-mono text-xs uppercase"
            >
              <option value="gemini-4-hydrogen">Gemini Flash</option>
              <option value="gemini-3.5-flash-lite">Gemini Flash Lite</option>
            </select>

            <select
              aria-label="Goal in focus"
              value={focusedGoalId}
              onChange={(e) => setFocusedGoalId(e.target.value)}
              className="poster-input px-3 py-2 font-mono text-xs uppercase max-w-[200px]"
            >
              <option value="">All Goals</option>
              {goals.map((g) => (
                <option key={g._id} value={g._id}>
                  {g.name}
                </option>
              ))}
            </select>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  stop();
                  clearError();
                  setMessages([]);
                }}
                className="poster-btn-secondary inline-flex items-center gap-1.5 px-3.5 text-xs uppercase"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                CLEAR CHAT
              </button>
            )}
          </div>
        </div>

        {/* Live Context Metrics Strip */}
        <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="border-t-[3px] border-[var(--ink)] pt-2.5">
            <span className="block font-mono text-[11px] uppercase">PORTFOLIO VALUE</span>
            <span className="poster-stat-value block mt-1 tabular-nums">
              {formatINR(dashboard.totalCurrentValue, currencyFormat)}
            </span>
          </div>
          <div className="border-t-[3px] border-[var(--ink)] pt-2.5">
            <span className="block font-mono text-[11px] uppercase">ACTIVE MONTHLY SIPs</span>
            <span className="poster-stat-value block mt-1 tabular-nums">
              {formatINR(dashboard.activeMonthlySipCommitments, 'FULL')}
            </span>
          </div>
          <div className="border-t-[3px] border-[var(--ink)] pt-2.5">
            <span className="block font-mono text-[11px] uppercase">GOALS / DRIFT ALERTS</span>
            <span className="poster-stat-value block mt-1 tabular-nums">
              {dashboard.goalsCount} / {dashboard.driftAlertCount}
            </span>
          </div>
          <div className="border-t-[3px] border-[var(--ink)] pt-2.5">
            <span className="block font-mono text-[11px] uppercase">AGENT STATUS</span>
            <span className="poster-stat-value block mt-1">
              {geminiConfigured ? 'READY' : 'NEEDS KEY'}
            </span>
          </div>
        </div>
      </section>

      {/* CONVERSATION + COMPOSER BAND (PAPER) */}
      <section className="poster-band bg-[var(--paper)] text-[var(--ink)] space-y-5">
        {!geminiConfigured && (
          <div className="p-4 border-[3px] border-[var(--ink)] bg-[var(--yellow)] font-mono text-xs flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[var(--loss)]" />
            <div>
              <strong>GEMINI_API_KEY NOT CONFIGURED:</strong> Add <code>GEMINI_API_KEY</code> (or{' '}
              <code>GOOGLE_GENERATIVE_AI_API_KEY</code>) to <code>.env.local</code> and Vercel
              Environment Variables to chat with GlidePath AI Advisor.
            </div>
          </div>
        )}

        {/* Starter Prompts */}
        {messages.length === 0 && (
          <div className="space-y-3">
            <p className="font-mono text-xs uppercase font-bold">QUICK PROMPTS</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={!geminiConfigured || isBusy}
                  onClick={() => handleSendText(prompt)}
                  className="text-left p-3.5 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--yellow)] transition-colors flex items-center justify-between gap-3 font-mono text-xs disabled:opacity-50"
                >
                  <span>{prompt}</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Message List */}
        {messages.length > 0 && (
          <div className="space-y-4">
            {messages.map((message) => {
              const isUser = message.role === 'user';
              return (
                <div
                  key={message.id}
                  className={`p-4 sm:p-5 border-[3px] border-[var(--ink)] ${
                    isUser ? 'bg-[var(--ink)] text-[var(--paper)] ml-0 sm:ml-10' : 'bg-[var(--mint)]/45 mr-0 sm:mr-10'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2 font-mono text-[11px] uppercase">
                    <span className={isUser ? 'text-[var(--lime)] font-bold' : 'font-bold'}>
                      {isUser ? 'YOU' : 'GLIDEPATH AI'}
                    </span>
                  </div>

                  <div className="space-y-3">
                    {message.parts.map((part, idx) => {
                      if (part.type === 'text') {
                        return (
                          <div
                            key={`${message.id}-text-${idx}`}
                            className="text-sm leading-relaxed whitespace-pre-wrap"
                          >
                            {part.text}
                          </div>
                        );
                      }

                      if (part.type === 'reasoning') {
                        return (
                          <details
                            key={`${message.id}-reasoning-${idx}`}
                            className="border-2 border-[var(--ink)] bg-[var(--paper)] px-3 py-2 font-mono text-[11px]"
                          >
                            <summary className="cursor-pointer uppercase font-bold">
                              MODEL REASONING
                            </summary>
                            <p className="mt-1.5 whitespace-pre-wrap text-[var(--ink)]/80">
                              {part.text}
                            </p>
                          </details>
                        );
                      }

                      if (part.type === 'tool-createGoal') {
                        const inputData = part.input as
                          | {
                              name?: string;
                              type?: string;
                              startDate?: string;
                              durationMonths?: number;
                              initialMonthlySip?: number;
                              baseTargetNeed?: number;
                            }
                          | undefined;
                        const computedEnd =
                          inputData?.startDate && inputData?.durationMonths
                            ? calculateGoalEndDate(
                                inputData.startDate.slice(0, 10),
                                inputData.durationMonths
                              )
                            : undefined;

                        if (part.state === 'approval-requested' && !part.approval?.isAutomatic) {
                          return (
                            <div
                              key={part.toolCallId}
                              className="p-4 border-[3px] border-[var(--ink)] bg-[var(--yellow)] text-[var(--ink)] space-y-3"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-xs font-extrabold uppercase">
                                  CONFIRM NEW GOAL CREATION
                                </span>
                                <span className="font-mono text-[11px] uppercase px-2 py-0.5 border border-[var(--ink)] bg-[var(--paper)]">
                                  APPROVAL REQUIRED
                                </span>
                              </div>
                              {inputData && (
                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                                  <div>
                                    <span className="block text-[10px] uppercase">GOAL NAME</span>
                                    <strong>{inputData.name}</strong>
                                  </div>
                                  <div>
                                    <span className="block text-[10px] uppercase">TIMELINE</span>
                                    <strong>
                                      {inputData.startDate
                                        ? `${formatDateShort(inputData.startDate)}${
                                            computedEnd ? ` → ${formatDateShort(computedEnd)}` : ''
                                          }`
                                        : '—'}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="block text-[10px] uppercase">DURATION</span>
                                    <strong>{inputData.durationMonths ?? 12} MONTHS</strong>
                                  </div>
                                  <div>
                                    <span className="block text-[10px] uppercase">MONTHLY SIP</span>
                                    <strong>
                                      {formatINR(inputData.initialMonthlySip ?? 0, 'FULL')}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="block text-[10px] uppercase">TARGET NEED</span>
                                    <strong>
                                      {formatINR(inputData.baseTargetNeed ?? 0, currencyFormat)}
                                    </strong>
                                  </div>
                                </div>
                              )}
                              <div className="flex flex-wrap gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    addToolApprovalResponse({
                                      id: part.approval.id,
                                      approved: true,
                                    })
                                  }
                                  className="poster-btn-primary inline-flex items-center gap-1.5 px-4 text-xs uppercase"
                                >
                                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                                  APPROVE &amp; SAVE GOAL
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    addToolApprovalResponse({
                                      id: part.approval.id,
                                      approved: false,
                                      reason: 'User declined saving goal in chat.',
                                    })
                                  }
                                  className="poster-btn-secondary inline-flex items-center gap-1.5 px-4 text-xs uppercase"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  DENY
                                </button>
                              </div>
                            </div>
                          );
                        }

                        if (part.state === 'output-available') {
                          const out = part.output as { goalId?: string; name?: string } | undefined;
                          return (
                            <div
                              key={part.toolCallId}
                              className="p-3 border-2 border-[var(--ink)] bg-[var(--lime)] flex flex-wrap items-center justify-between gap-2 font-mono text-xs"
                            >
                              <span>
                                ▲ CREATED GOAL: <strong>{out?.name ?? inputData?.name}</strong>
                              </span>
                              {out?.goalId && (
                                <button
                                  type="button"
                                  onClick={() => onSelectGoal(out.goalId!)}
                                  className="underline font-bold uppercase"
                                >
                                  OPEN GOAL PLANNER →
                                </button>
                              )}
                            </div>
                          );
                        }
                      }

                      if (isToolUIPart(part)) {
                        const toolKey = part.type.replace(/^tool-/, '');
                        const label = TOOL_LABELS[toolKey] ?? toolKey;
                        const stateLabel =
                          part.state === 'output-available'
                            ? 'DONE'
                            : part.state === 'output-error'
                              ? 'ERROR'
                              : part.state === 'output-denied'
                                ? 'DENIED'
                                : 'RUNNING…';

                        return (
                          <div
                            key={part.toolCallId}
                            className="inline-flex items-center gap-1.5 mr-2 px-2.5 py-1 border border-[var(--ink)] bg-[var(--paper)] font-mono text-[11px] uppercase"
                          >
                            <Wrench className="w-3 h-3" />
                            <span>{label}</span>
                            <span className="font-bold">· {stateLabel}</span>
                          </div>
                        );
                      }

                      return null;
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {error && (
          <div className="p-3.5 border-2 border-[var(--ink)] bg-[var(--yellow)] font-mono text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="text-[var(--loss)] font-bold">
              ▼ {error.message || 'Unable to reach AI Advisor'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => regenerate()}
                className="poster-btn-primary px-3 py-1 text-[11px] uppercase"
              >
                RETRY
              </button>
              <button
                type="button"
                onClick={() => clearError()}
                className="poster-btn-secondary px-3 py-1 text-[11px] uppercase"
              >
                DISMISS
              </button>
            </div>
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendText(input);
          }}
          className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t-[3px] border-[var(--ink)]"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={!geminiConfigured}
            placeholder="Ask about your portfolio drift, custom goal start dates, SIP gap, or what-if timelines…"
            className="poster-input flex-1 px-3.5 py-3 text-sm font-mono"
          />
          {isBusy ? (
            <button
              type="button"
              onClick={() => stop()}
              className="poster-btn-secondary inline-flex items-center justify-center gap-1.5 px-5 text-xs uppercase shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              STOP
            </button>
          ) : (
            <button
              type="submit"
              disabled={!geminiConfigured || !input.trim()}
              className="poster-btn-primary inline-flex items-center justify-center gap-1.5 px-5 text-xs uppercase shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              ASK ADVISOR
            </button>
          )}
        </form>

        <div ref={endRef} />
      </section>
    </div>
  );
}
