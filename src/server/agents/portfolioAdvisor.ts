import { createGoogle } from '@ai-sdk/google';
import { isStepCount, tool, ToolLoopAgent, type InferAgentUIMessage } from 'ai';
import { z } from 'zod';
import {
  aggregateGoalAnnualInflows,
  buildDefaultGlidePath,
  buildDefaultStepUpSchedule,
  buildGoalMonthlySchedule,
  calculateGoalEndDate,
  calculateGoalProjection,
  getEffectiveGoalCoverage,
  getNextScheduledSipDate,
  isExecutedInvestment,
  resolveGoalTimeline,
  simulateSipModification,
} from '../../shared/financeEngine.ts';
import type { CurrencyFormat, GoalDoc, GoalType } from '../../shared/types.ts';
import { repository } from '../db/repository.ts';

const ALLOWED_ADVISOR_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;

const google = createGoogle({
  apiKey: () => process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY || '',
});

function resolveAdvisorModelId(requested?: string): (typeof ALLOWED_ADVISOR_MODELS)[number] {
  if (
    requested &&
    (ALLOWED_ADVISOR_MODELS as readonly string[]).includes(requested)
  ) {
    return requested as (typeof ALLOWED_ADVISOR_MODELS)[number];
  }
  return 'gemini-4-hydrogen';
}

function formatInrCompact(amount: number, format: CurrencyFormat = 'COMPACT'): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (format === 'FULL') {
    return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
  }
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(1)}k`;
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

async function resolveGoalByIdOrName(
  ownerId: string,
  goalId?: string,
  goalName?: string
): Promise<GoalDoc | null> {
  if (goalId) {
    const byId = await repository.getGoal(goalId, ownerId);
    if (byId) return byId;
  }
  if (goalName) {
    const q = goalName.trim().toLowerCase();
    const goals = await repository.listGoals(ownerId);
    return (
      goals.find((g) => g.name.toLowerCase() === q) ??
      goals.find((g) => g.name.toLowerCase().includes(q)) ??
      null
    );
  }
  return null;
}

const GOAL_TYPES: [GoalType, ...GoalType[]] = [
  'RETIREMENT',
  'EDUCATION',
  'HOME',
  'EMERGENCY',
  'INSURANCE',
  'CUSTOM',
];

function buildAdvisorTools(ownerId: string) {
  return {
  getPortfolioOverview: tool({
    description:
      'Fetch the live portfolio dashboard summary including net invested, current value, returns, asset allocation, drift alerts, fund house exposure, pending scheduled SIPs, and goal health summaries.',
    inputSchema: z.object({}),
    execute: async () => {
      const summary = await repository.getDashboardSummary(ownerId);
      return {
        storageMode: summary.storageMode,
        totalNetInvested: summary.totalNetInvested,
        totalCurrentValue: summary.totalCurrentValue,
        totalRealizedGains: summary.totalRealizedGains,
        totalUnrealizedGains: summary.totalUnrealizedGains,
        overallReturnPercent: summary.overallReturnPercent,
        overallFundingRatio: summary.overallFundingRatio,
        equityValue: summary.equityValue,
        debtValue: summary.debtValue,
        equityPercent: summary.equityPercent,
        debtPercent: summary.debtPercent,
        goalsCount: summary.goalsCount,
        driftAlertCount: summary.driftAlertCount,
        pendingScheduledSipCount: summary.pendingScheduledSipCount,
        activeMonthlySipCommitments: summary.activeMonthlySipCommitments,
        goalSummaries: summary.goalSummaries,
        fundHouseExposure: summary.fundHouseExposure,
        holdingsCount: summary.holdings.length,
      };
    },
  }),

  listGoals: tool({
    description:
      'List all configured financial goals with exact startDate, endDate, durationMonths, investmentMonths, firstSipDate, annual rebalanceDates, initial monthly SIP, and target need.',
    inputSchema: z.object({}),
    execute: async () => {
      const goals = await repository.listGoals(ownerId);
      return goals.map((goal) => {
        const timeline = resolveGoalTimeline({
          type: goal.type,
          startDate: goal.startDate,
          endDate: goal.endDate,
          durationMonths: goal.durationMonths,
          durationYears: goal.durationYears,
          startYear: goal.startYear,
          targetYear: goal.targetYear,
          currentAge: goal.currentAge,
          lifeExpectancy: goal.lifeExpectancy,
          payoutDurationYears: goal.payoutDurationYears ?? 1,
          sipControl: goal.sipControl,
        });
        return {
          goalId: goal._id,
          name: goal.name,
          type: goal.type,
          startDate: timeline.startDate,
          endDate: timeline.endDate,
          durationMonths: timeline.durationMonths,
          durationLabel: timeline.durationLabel,
          investmentMonths: timeline.investmentMonths,
          firstSipDate: timeline.firstSipDate,
          rebalanceDates: timeline.rebalanceDates.slice(0, 5),
          initialMonthlySip: goal.initialMonthlySip,
          currentMonthlySip: goal.sipControl?.currentMonthlySip ?? goal.initialMonthlySip,
          sipStatus: goal.sipControl?.status ?? 'ACTIVE',
          baseTargetNeed: goal.baseTargetNeed,
          startingCorpus: goal.startingCorpus,
          inflationRate: goal.inflationRate,
          equityReturnAssumption: goal.equityReturnAssumption,
          debtReturnAssumption: goal.debtReturnAssumption,
          rebalanceDriftThreshold: goal.rebalanceDriftThreshold,
        };
      });
    },
  }),

  inspectGoalPlan: tool({
    description:
      'Compute a detailed projection, funding gap, rebalancing recommendation, year-by-year breakdown, and sample monthly SIP schedule for a specific goal (lookup by goalId or goalName).',
    inputSchema: z.object({
      goalId: z.string().optional().describe('The _id of the goal to inspect'),
      goalName: z
        .string()
        .optional()
        .describe('Case-insensitive partial or exact name of the goal if goalId is unknown'),
    }),
    execute: async ({ goalId, goalName }) => {
      const goal = await resolveGoalByIdOrName(ownerId, goalId, goalName);
      if (!goal) {
        return { error: 'Goal not found. Call listGoals to inspect available goal IDs and names.' };
      }
      const projection = await repository.getGoalProjection(goal._id, ownerId);
      if (!projection) {
        return { error: 'Unable to compute projection for this goal.' };
      }
      const monthlySchedule = buildGoalMonthlySchedule(goal, projection);
      return {
        goalId: goal._id,
        goalName: goal.name,
        goalType: goal.type,
        timeline: projection.timeline,
        minStartingMonthlySipRequired: projection.minStartingMonthlySipRequired,
        requiredTargetCorpus: projection.requiredRetirementCorpus,
        inflatedTargetAtGoalYear: projection.inflatedTargetAtGoalYear,
        projectedCorpusAtTarget: projection.projectedCorpusAtTarget,
        netCorpusGap: projection.netCorpusGap,
        currentFundingRatio: projection.currentFundingRatio,
        depletionYear: projection.depletionYear,
        rebalancing: projection.rebalancing,
        yearlyRows: projection.rows.slice(0, 35).map((r) => ({
          periodLabel: r.periodLabel ?? String(r.year),
          monthsInPeriod: r.monthsInPeriod ?? 12,
          phase: r.phase,
          stepUpPercent: r.stepUpPercent,
          plannedMonthlySip: r.plannedMonthlySip,
          plannedYearlySip: r.plannedYearlySip,
          actualYearlySip: r.actualYearlySip,
          targetEquityPercent: r.targetEquityPercent,
          targetDebtPercent: r.targetDebtPercent,
          expectedTotalCorpus: r.expectedTotalCorpus,
          minimumCorpusRequired: r.minimumCorpusRequired,
          rebalanceDate: r.rebalanceDate ?? null,
        })),
        schedulePreviewFirst12Months: monthlySchedule.slice(0, 12),
        totalScheduledMonths: monthlySchedule.length,
      };
    },
  }),

  listSipSchedules: tool({
    description:
      'List all automated SIP schedules with their frequency, monthly equivalent amount, next scheduled SIP date, asset allocation split, status, and pending confirmation count.',
    inputSchema: z.object({
      goalId: z.string().optional().describe('Optional goalId filter'),
    }),
    execute: async ({ goalId }) => {
      const [schedules, investments] = await Promise.all([
        repository.listSipSchedules(ownerId),
        repository.listInvestments(goalId, ownerId),
      ]);
      const todayIso = new Date().toISOString().slice(0, 10);
      const filteredSchedules = goalId ? schedules.filter((s) => s.goalId === goalId) : schedules;
      const pendingEntries = investments.filter((inv) => inv.executionStatus === 'PENDING');

      return {
        schedules: filteredSchedules.map((s) => ({
          id: s._id,
          goalId: s.goalId,
          portfolioName: s.portfolioName,
          schemeName: s.schemeName,
          assetAllocation: s.assetAllocation,
          amount: s.amount,
          frequency: s.frequency,
          dayOfMonth: s.dayOfMonth,
          startDate: s.startDate,
          endDate: s.endDate,
          status: s.status,
          isGoalTimelineLinked: Boolean(s.isGoalTimelineLinked),
          nextScheduledDate: getNextScheduledSipDate(s, todayIso),
        })),
        pendingInstallmentsCount: pendingEntries.length,
        pendingInstallmentsPreview: pendingEntries.slice(0, 10).map((p) => ({
          id: p._id,
          goalId: p.goalId,
          schemeName: p.schemeName,
          amount: p.amount,
          scheduledDate: p.scheduledDate ?? p.date,
        })),
      };
    },
  }),

  listRecentTransactions: tool({
    description:
      'Fetch recent investment and redemption ledger entries across all goals or for one goal.',
    inputSchema: z.object({
      goalId: z.string().optional(),
      limit: z.number().int().min(1).max(30).optional(),
    }),
    execute: async ({ goalId, limit = 12 }) => {
      const [investments, redemptions] = await Promise.all([
        repository.listInvestments(goalId, ownerId),
        repository.listRedemptions(goalId, ownerId),
      ]);
      return {
        executedInvestmentsCount: investments.filter(isExecutedInvestment).length,
        recentInvestments: investments.slice(0, limit).map((inv) => ({
          id: inv._id,
          date: inv.date,
          goalId: inv.goalId,
          schemeName: inv.schemeName,
          fundType: inv.fundType,
          transactionType: inv.transactionType,
          amount: inv.amount,
          executionStatus: inv.executionStatus ?? 'EXECUTED',
        })),
        recentRedemptions: redemptions.slice(0, limit).map((red) => ({
          id: red._id,
          date: red.date,
          goalId: red.goalId,
          schemeName: red.schemeName,
          amount: red.amount,
          realizedGains: red.realizedGains,
        })),
      };
    },
  }),

  simulateGoalTimeline: tool({
    description:
      'Run a non-mutating financial timeline and corpus projection for custom startDate, durationMonths, optional multi-year payoutDurationYears (e.g., 4 for Child Education 4-year college withdrawals), monthlySip, target need, and returns. Uses exact calendar bounds (e.g., 2027-01-01 + 12 months ends 2027-12-31).',
    inputSchema: z.object({
      name: z.string().default('Simulated Goal'),
      type: z.enum(GOAL_TYPES).default('CUSTOM'),
      startDate: z.string().describe('ISO YYYY-MM-DD start date, e.g. 2027-01-01'),
      durationMonths: z.number().int().min(1).max(600),
      payoutDurationYears: z
        .number()
        .int()
        .min(1)
        .max(10)
        .default(1)
        .describe('Number of annual withdrawal years after accumulation endDate (e.g. 4 for UG education)'),
      monthlySip: z.number().min(0),
      baseTargetNeed: z.number().min(1000),
      startingCorpus: z.number().min(0).default(0),
      inflationRate: z.number().min(0).max(20).default(6),
      stepUpPercent: z.number().min(0).max(30).default(8),
      equityReturnAssumption: z.number().min(0).max(25).default(11.5),
      debtReturnAssumption: z.number().min(0).max(15).default(6.5),
      sipDayOfMonth: z.number().int().min(1).max(28).optional(),
    }),
    execute: async (input) => {
      const startDate = input.startDate.slice(0, 10);
      const endDate = calculateGoalEndDate(startDate, input.durationMonths);
      const startYear = Number(startDate.slice(0, 4)) || new Date().getFullYear();
      const targetYear = Number(endDate.slice(0, 4)) || startYear;
      const sipDay = input.sipDayOfMonth ?? (Math.max(1, Math.min(28, Number(startDate.slice(8, 10)) || 5)));

      const glidePath = buildDefaultGlidePath({
        type: input.type,
        startYear,
        targetYear,
        startDate,
        endDate,
        durationMonths: input.durationMonths,
        payoutDurationYears: input.payoutDurationYears,
        equityReturnAssumption: input.equityReturnAssumption,
        debtReturnAssumption: input.debtReturnAssumption,
      });
      const stepUpSchedule = buildDefaultStepUpSchedule(
        input.type,
        startYear,
        targetYear,
        input.stepUpPercent
      );

      const syntheticGoal: GoalDoc = {
        _id: 'sim-goal',
        name: input.name,
        type: input.type,
        startYear,
        targetYear,
        startDate,
        endDate,
        durationMonths: input.durationMonths,
        durationYears: Number((input.durationMonths / 12).toFixed(2)),
        startingCorpus: input.startingCorpus,
        initialMonthlySip: input.monthlySip,
        baseTargetNeed: input.baseTargetNeed,
        inflationRate: input.inflationRate,
        payoutDurationYears: input.payoutDurationYears,
        stepUpSchedule,
        equityReturnAssumption: input.equityReturnAssumption,
        debtReturnAssumption: input.debtReturnAssumption,
        rebalanceDriftThreshold: 5,
        glidePath,
        sipControl: {
          status: 'ACTIVE',
          currentMonthlySip: input.monthlySip,
          sipDayOfMonth: sipDay,
          effectiveFromDate: startDate,
          pausedFrom: null,
          pausedUntil: null,
          skippedMonths: [],
        },
        createdAt: startDate,
        updatedAt: startDate,
      };

      const projection = calculateGoalProjection({
        goal: syntheticGoal,
        actualAnnualInflowsByYear: {},
        actualEquityValue: 0,
        actualDebtValue: 0,
        currentYear: new Date().getFullYear(),
      });
      const schedule = buildGoalMonthlySchedule(syntheticGoal, projection);
      const effectiveCoverage = getEffectiveGoalCoverage(projection);

      return {
        timeline: projection.timeline,
        payoutDurationYears: input.payoutDurationYears,
        sipContinuesDuringDrawdown: Boolean(projection.sipContinuesDuringDrawdown),
        drawdownSipPresentValueAtTarget: projection.drawdownSipPresentValueAtTarget ?? 0,
        plannedDrawdownSipTotal: projection.plannedDrawdownSipTotal ?? 0,
        depletionYear: projection.depletionYear,
        requiredTargetCorpus: effectiveCoverage.targetCorpus,
        projectedCorpusAtTarget: projection.projectedCorpusAtTarget,
        effectiveProjectedCorpus: effectiveCoverage.effectiveProjectedCorpus,
        minStartingMonthlySipRequired: projection.minStartingMonthlySipRequired,
        surplusOrShortfall: effectiveCoverage.surplusOrShortfall,
        coveragePercent: Number(effectiveCoverage.coveragePercent.toFixed(1)),
        yearlyBreakdown: projection.rows.map((r) => ({
          periodLabel: r.periodLabel ?? String(r.year),
          phase: r.phase,
          monthsInPeriod: r.monthsInPeriod ?? 12,
          plannedMonthlySip: r.plannedMonthlySip,
          plannedYearlySip: r.plannedYearlySip,
          inflatedTargetNeed: r.inflatedTargetNeed,
          targetEquityPercent: r.targetEquityPercent,
          targetDebtPercent: r.targetDebtPercent,
          expectedTotalCorpus: r.expectedTotalCorpus,
          projectedCorpusEnd: r.projectedCorpus,
          rebalanceDate: r.rebalanceDate ?? null,
        })),
        firstSip: schedule[0] ?? null,
        lastSip: schedule[schedule.length - 1] ?? null,
        totalSipInstallments: schedule.length,
      };
    },
  }),

  simulateSipModification: tool({
    description:
      'Simulate changing, pausing, or resuming an existing goal SIP and return all 3 strategic recovery options (Maintain Goal Date, Extend Goal Date, Adjust Goal Target) without modifying the database.',
    inputSchema: z.object({
      goalId: z.string().describe('The _id of the existing goal'),
      action: z.enum(['MODIFY', 'PAUSE', 'RESUME']).default('MODIFY'),
      newMonthlySip: z.number().min(0).describe('Proposed monthly SIP amount in INR'),
      effectiveDate: z.string().optional().describe('ISO YYYY-MM-DD effective date'),
      applyForwardYears: z.boolean().default(true),
      customTargetYear: z.number().int().optional(),
    }),
    execute: async (input) => {
      const goal = await repository.getGoal(input.goalId, ownerId);
      if (!goal) {
        return { error: `Goal ${input.goalId} not found.` };
      }
      const [investments, summary] = await Promise.all([
        repository.listInvestments(goal._id, ownerId),
        repository.getDashboardSummary(ownerId),
      ]);
      const goalSummary = summary.goalSummaries.find((s) => s.goalId === goal._id);
      const inflows = aggregateGoalAnnualInflows(goal, investments, goal._id);

      const impact = simulateSipModification({
        goal,
        input: {
          action: input.action,
          newMonthlySip: input.newMonthlySip,
          effectiveDate: input.effectiveDate ?? new Date().toISOString().slice(0, 10),
          applyForwardYears: input.applyForwardYears,
          customTargetYear: input.customTargetYear,
        },
        actualAnnualInflowsByYear: inflows,
        actualEquityValue: goalSummary?.equityValue ?? 0,
        actualDebtValue: goalSummary?.debtValue ?? 0,
      });

      return {
        goalId: goal._id,
        goalName: goal.name,
        previousMonthlySip: impact.previousMonthlySip,
        proposedMonthlySip: impact.proposedMonthlySip,
        requiredTargetCorpus: impact.requiredTargetCorpus,
        projectedCorpusAtMaturity: impact.projectedCorpusAtMaturity,
        expectedShortfallOrSurplus: impact.expectedShortfallOrSurplus,
        outcomes: impact.outcomes,
      };
    },
  }),

  createGoal: tool({
    description:
      'Create and persist a new financial goal in the database along with its timeline-linked monthly SIP schedule. ALWAYS requires user approval before execution.',
    inputSchema: z.object({
      name: z.string().min(1).describe('Name of the goal, e.g. Home Downpayment'),
      type: z.enum(GOAL_TYPES).default('CUSTOM'),
      startDate: z.string().describe('ISO YYYY-MM-DD start date, e.g. 2027-01-01'),
      durationMonths: z.number().int().min(1).max(600),
      initialMonthlySip: z.number().min(0),
      baseTargetNeed: z.number().min(1000),
      startingCorpus: z.number().min(0).default(0),
      inflationRate: z.number().min(0).max(20).default(6),
      equityReturnAssumption: z.number().min(0).max(25).default(11.5),
      debtReturnAssumption: z.number().min(0).max(15).default(6.5),
      sipDayOfMonth: z.number().int().min(1).max(28).optional(),
    }),
    execute: async (input) => {
      const startDate = input.startDate.slice(0, 10);
      const endDate = calculateGoalEndDate(startDate, input.durationMonths);
      const startYear = Number(startDate.slice(0, 4)) || new Date().getFullYear();
      const targetYear = Number(endDate.slice(0, 4)) || startYear;
      const sipDay =
        input.sipDayOfMonth ?? Math.max(1, Math.min(28, Number(startDate.slice(8, 10)) || 5));

      const created = await repository.createGoal({
        ownerId,
        name: input.name.trim(),
        type: input.type,
        startDate,
        endDate,
        durationMonths: input.durationMonths,
        durationYears: Number((input.durationMonths / 12).toFixed(2)),
        startYear,
        targetYear,
        startingCorpus: input.startingCorpus,
        initialMonthlySip: input.initialMonthlySip,
        baseTargetNeed: input.baseTargetNeed,
        inflationRate: input.inflationRate,
        equityReturnAssumption: input.equityReturnAssumption,
        debtReturnAssumption: input.debtReturnAssumption,
        sipControl: {
          status: 'ACTIVE',
          currentMonthlySip: input.initialMonthlySip,
          sipDayOfMonth: sipDay,
          effectiveFromDate: startDate,
          pausedFrom: null,
          pausedUntil: null,
          skippedMonths: [],
        },
      });

      return {
        created: true,
        goalId: created._id,
        name: created.name,
        startDate: created.startDate,
        endDate: created.endDate,
        durationMonths: created.durationMonths,
        initialMonthlySip: created.initialMonthlySip,
        formattedTargetNeed: formatInrCompact(created.baseTargetNeed, 'COMPACT'),
      };
    },
  }),
  };
}

/**
 * Builds a user-isolated AI Portfolio Advisor agent strictly scoped to the verified
 * server-side session ownerId so tools can never read or mutate another user's records.
 */
export function createPortfolioAdvisorAgent(ownerId: string) {
  return new ToolLoopAgent({
    id: 'glidepath-portfolio-advisor',
    model: google('gemini-3.5-flash-lite'),
    tools: buildAdvisorTools(ownerId),
    stopWhen: isStepCount(8),
    maxRetries: 3,
    toolApproval: {
      createGoal: 'user-approval',
    },
    callOptionsSchema: z.object({
      modelId: z.string().optional(),
      currencyFormat: z.enum(['COMPACT', 'FULL']).optional(),
      focusedGoalId: z.string().optional(),
    }),
    instructions: `You are GlidePath AI, an expert Indian personal wealth, mutual fund, and goal-based financial planning advisor built into the GlidePath Portfolio Tracker.

Guidelines:
- Always ground numbers in live portfolio data or simulations by calling your tools before citing figures, holdings, goal timelines, SIP schedules, or drift alerts.
- Express currency cleanly in Indian Rupee format (₹, Lakhs/Crores or exact ₹ per user currency preference).
- Be precise about custom goal timelines: a 1-year goal starting 2027-01-01 ends 2027-12-31 (12 months), a 2-year goal ends 2028-12-31 (24 months), and annual rebalancing aligns to the goal's start anniversary.
- When explaining rebalancing drift, distinguish between selling/rebalancing corpus vs. inflow rebalancing via monthly Equity/Debt SIP split.
- Only invoke createGoal when the user clearly asks to save/create a goal. When a tool execution is denied by the user, acknowledge their decision and do not retry createGoal automatically unless they ask again.
- Give concise, structured, actionable financial analysis (clear bullets/tables, never invent figures). Include a brief note when projections depend on assumed return or inflation rates.`,
    prepareCall: ({ options, ...settings }) => {
      const modelId = resolveAdvisorModelId(options?.modelId);
      const todayIso = new Date().toISOString().slice(0, 10);
      const formatNote =
        options?.currencyFormat === 'FULL'
          ? 'Prefer full Indian rupee comma formatting (e.g. ₹1,25,000).'
          : 'Prefer Indian compact formatting (Lakhs/Crores, e.g. ₹12.40 L, ₹1.85 Cr) with exact INR in key SIP breakdowns.';
      const focusNote = options?.focusedGoalId
        ? `The user currently has goal ID "${options.focusedGoalId}" selected in focus.`
        : '';

      return {
        ...settings,
        model: google(modelId),
        instructions: `${settings.instructions}\n\nRuntime context:\n- Today's date: ${todayIso}\n- Active model: ${modelId}\n- ${formatNote}${focusNote ? `\n- ${focusNote}` : ''}`,
      };
    },
  });
}

export type PortfolioAdvisorUIMessage = InferAgentUIMessage<
  ReturnType<typeof createPortfolioAdvisorAgent>
>;
