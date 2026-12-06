import type { ApplicationBundle } from '@/types/workspace';

export type EditableReviewStatus = 'drafting' | 'review' | 'ready';

export interface FinishCheckItem {
  id: 'sections' | 'requirements' | 'profile-sync' | 'audit' | 'budget';
  label: string;
  detail: string;
  met: boolean;
}

export interface FinishReviewSummary {
  status: ApplicationBundle['status'];
  checks: FinishCheckItem[];
  passedCount: number;
  totalCount: number;
  allChecksMet: boolean;
  blockers: string[];
  canTransition: boolean;
  reversibilityTitle: string;
  reversibilityNote: string;
}

export const FINISH_REVERSIBILITY_TITLE = 'Why finishing is reversible';
export const FINISH_REVERSIBILITY_NOTE =
  'Finishing marks this application READY for export or team review. You can reopen it to DRAFTING at any time to continue editing. Nothing is sent to an external funder.';

export function evaluateFinishReview(input: {
  status: ApplicationBundle['status'];
  filledSections: number;
  totalSections: number;
  approvedRequirements: number;
  totalRequirements: number;
  syncLag: number;
  missingFunderRequirements?: readonly string[];
  auditPassed?: boolean | null;
  budgetHealthy?: boolean;
  budgetIssue?: string | null;
}): FinishReviewSummary {
  const missingFunder = input.missingFunderRequirements ?? [];
  const checks: FinishCheckItem[] = [
    {
      id: 'sections',
      label: 'Working outline & funder sections',
      detail:
        missingFunder.length > 0
          ? `Missing funder requirements: ${missingFunder.join(', ')}`
          : input.totalSections > 0
            ? `${input.filledSections}/${input.totalSections} sections drafted`
            : 'Apply a template to initialize sections',
      met:
        input.totalSections > 0 &&
        input.filledSections === input.totalSections &&
        missingFunder.length === 0,
    },
    {
      id: 'requirements',
      label: 'Requirements reviewed & approved',
      detail:
        input.totalRequirements > 0
          ? `${input.approvedRequirements}/${input.totalRequirements} requirements approved`
          : 'No imported requirements yet',
      met: input.totalRequirements === 0 || input.approvedRequirements === input.totalRequirements,
    },
    {
      id: 'profile-sync',
      label: 'Work slot synced with Project Profile',
      detail:
        input.syncLag === 0
          ? 'Pinned to latest profile revision'
          : `${input.syncLag} profile commit(s) ahead`,
      met: input.syncLag === 0,
    },
  ];

  if (input.auditPassed !== undefined && input.auditPassed !== null) {
    checks.push({
      id: 'audit',
      label: 'Revision audit passed (85%+)',
      detail: input.auditPassed
        ? 'Current revision passed audit check'
        : 'Run Audit on the latest revision before marking ready',
      met: input.auditPassed,
    });
  }

  if (input.budgetHealthy !== undefined) {
    checks.push({
      id: 'budget',
      label: 'Budget & indirect cap compliance',
      detail: input.budgetHealthy
        ? 'Within configured funding & overhead caps'
        : input.budgetIssue || 'Resolve budget cap or unresolved line errors before marking ready',
      met: input.budgetHealthy,
    });
  }

  const blockers = checks.filter((item) => !item.met).map((item) => item.detail);

  return {
    status: input.status,
    checks,
    passedCount: checks.filter((item) => item.met).length,
    totalCount: checks.length,
    allChecksMet: blockers.length === 0,
    blockers,
    canTransition: input.status !== 'submitted' && input.status !== 'archived',
    reversibilityTitle: FINISH_REVERSIBILITY_TITLE,
    reversibilityNote: FINISH_REVERSIBILITY_NOTE,
  };
}
