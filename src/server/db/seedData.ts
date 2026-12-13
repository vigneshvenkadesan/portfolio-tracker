import type {
  FolioGoalMappingDoc,
  GoalDoc,
  HoldingDoc,
  InvestmentDoc,
  PortfolioSnapshotDoc,
  RedemptionDoc,
  SipScheduleDoc,
  UserSettingsDoc,
} from '../../shared/types.ts';

export interface FullStoreState {
  goals: GoalDoc[];
  investments: InvestmentDoc[];
  redemptions: RedemptionDoc[];
  holdings: HoldingDoc[];
  folioGoalMappings: FolioGoalMappingDoc[];
  portfolioSnapshots: PortfolioSnapshotDoc[];
  sipSchedules: SipScheduleDoc[];
  userSettings: UserSettingsDoc;
}

export function createEmptyState(): FullStoreState {
  return {
    goals: [],
    investments: [],
    redemptions: [],
    holdings: [],
    folioGoalMappings: [],
    portfolioSnapshots: [],
    sipSchedules: [],
    userSettings: {
      _id: 'default-settings',
      ownerId: 'primary-owner',
      currencyFormat: 'COMPACT',
      defaultDriftThreshold: 5,
      preferredModel: 'gemini-4-hydrogen',
      theme: 'light',
      updatedAt: new Date().toISOString(),
    },
  };
}
