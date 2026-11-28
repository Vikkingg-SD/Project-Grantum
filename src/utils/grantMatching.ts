import type { Grant } from '../types/grant';
import type {
  ComparisonAlignmentStatus,
  MatchEligibilityItem,
  ProfileComparisonReport,
  ProfileRevision,
  ProjectProfile,
  ProjectProfileAuditRecord,
  SectionComparisonItem,
} from '../types/workspace';
import { computeProfileReadiness, parseProfileRegions } from './profileAudit';

const STOP_WORDS = new Set([
  'about',
  'across',
  'after',
  'against',
  'among',
  'and',
  'are',
  'based',
  'between',
  'build',
  'deliver',
  'during',
  'for',
  'from',
  'grants',
  'grant',
  'into',
  'more',
  'over',
  'plan',
  'project',
  'public',
  'that',
  'their',
  'them',
  'this',
  'through',
  'with',
  'your',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .map((word) => word.trim())
    .filter((word) => word.length >= 4 && !STOP_WORDS.has(word));
}

function lexicalOverlapScore(grantText: string, projectText: string, maxPoints: number): number {
  const grantTokens = Array.from(new Set(tokenize(grantText)));
  const projectSet = new Set(tokenize(projectText));
  if (grantTokens.length === 0 || projectSet.size === 0) return 0;
  let hits = 0;
  for (const token of grantTokens) {
    if (projectSet.has(token)) {
      hits += 1;
    } else if (
      Array.from(projectSet).some(
        (cand) => cand.startsWith(token.slice(0, 5)) || token.startsWith(cand.slice(0, 5))
      )
    ) {
      hits += 0.65;
    }
  }
  const ratio = Math.min(1, hits / Math.max(2, Math.min(grantTokens.length, 6)));
  return Math.round(ratio * maxPoints);
}

export function parseDollarRange(text: string): { min: number; max: number } | null {
  const matches = Array.from(text.matchAll(/\$\s*(\d+(?:[.,]\d+)?)\s*([km])?/gi));
  if (matches.length === 0) return null;
  const amounts = matches
    .map((match) => {
      const base = Number(match[1].replaceAll(',', ''));
      if (!Number.isFinite(base)) return NaN;
      const suffix = (match[2] ?? '').toLowerCase();
      if (suffix === 'k') return base * 1_000;
      if (suffix === 'm') return base * 1_000_000;
      return base;
    })
    .filter((num) => Number.isFinite(num) && num > 0);
  if (amounts.length === 0) return null;
  if (amounts.length === 1) return { min: amounts[0], max: amounts[0] };
  return { min: Math.min(amounts[0], amounts[1]), max: Math.max(amounts[0], amounts[1]) };
}

function parsePrimaryProjectBudget(budgetText: string): number | null {
  const range = parseDollarRange(budgetText);
  if (!range) return null;
  const matches = Array.from(budgetText.matchAll(/\$\s*(\d+(?:[.,]\d+)?)\s*([km])?/gi));
  if (matches.length === 0) return null;
  const first = matches[0];
  const base = Number(first[1].replaceAll(',', ''));
  const suffix = (first[2] ?? '').toLowerCase();
  if (!Number.isFinite(base)) return null;
  if (suffix === 'k') return base * 1_000;
  if (suffix === 'm') return base * 1_000_000;
  return base;
}

function grantRegionLabel(grantRegion: string): string {
  return grantRegion.split('·')[0]?.trim() || grantRegion.trim();
}

function evaluateRegionAlignment(
  grantRegion: string,
  projectRegionRaw: string
): {
  points: number;
  hardGateFailed: boolean;
  status: ComparisonAlignmentStatus;
  detail: string;
} {
  const target = grantRegionLabel(grantRegion);
  const projectRegions = parseProfileRegions(projectRegionRaw);
  if (projectRegions.length === 0) {
    return {
      points: 0,
      hardGateFailed: false,
      status: 'missing',
      detail: 'Set Eligible Jurisdiction in Project Profile for regional review.',
    };
  }
  const normalizedTarget = target.toLowerCase();
  const normalizedProject = projectRegions.map((item) => item.toLowerCase());
  if (normalizedTarget === 'global' || normalizedProject.includes(normalizedTarget)) {
    return {
      points: 20,
      hardGateFailed: false,
      status: 'aligned',
      detail: `Project regions (${projectRegions.join(', ')}) align with grant region "${target}".`,
    };
  }
  if (normalizedProject.includes('global')) {
    return {
      points: 12,
      hardGateFailed: false,
      status: 'review',
      detail: `Project lists "Global", while this call specifies "${target}". Confirm local entity eligibility.`,
    };
  }
  return {
    points: 0,
    hardGateFailed: true,
    status: 'mismatch',
    detail: `Project registered in "${projectRegions.join(', ')}" does not include required grant region "${target}".`,
  };
}

function evaluateBudgetAlignment(
  grantAmount: string,
  projectBudgetRaw: string
): {
  points: number;
  hardGateFailed: boolean;
  status: ComparisonAlignmentStatus;
  detail: string;
} {
  const cleanBudget = projectBudgetRaw.trim();
  if (!cleanBudget) {
    return {
      points: 0,
      hardGateFailed: false,
      status: 'missing',
      detail: 'Add Budget Envelope in Project Profile for cost-share and cap review.',
    };
  }
  const grantRange = parseDollarRange(grantAmount);
  const requested = parsePrimaryProjectBudget(cleanBudget);
  if (!grantRange || requested === null) {
    return {
      points: 9,
      hardGateFailed: false,
      status: 'review',
      detail: `Profile budget ("${cleanBudget}") recorded for ${grantAmount} window.`,
    };
  }
  if (requested >= grantRange.min * 0.5 && requested <= grantRange.max * 1.15) {
    return {
      points: 15,
      hardGateFailed: false,
      status: 'aligned',
      detail: `Requested budget fits within grant funding window (${grantAmount}).`,
    };
  }
  if (requested > grantRange.max * 1.5) {
    return {
      points: 0,
      hardGateFailed: true,
      status: 'mismatch',
      detail: `Primary budget figure exceeds the grant ceiling (${grantAmount}); scope or co-funding adjustment required.`,
    };
  }
  return {
    points: 8,
    hardGateFailed: false,
    status: 'review',
    detail: `Budget lies near the edge of the ${grantAmount} window; review cost-share breakdown.`,
  };
}

function evaluateEntityAlignment(
  grant: Grant,
  entityTypeRaw: string
): {
  points: number;
  hardGateFailed: boolean;
  status: ComparisonAlignmentStatus;
  detail: string;
} {
  const cleanEntity = entityTypeRaw.trim();
  if (!cleanEntity) {
    return {
      points: 0,
      hardGateFailed: false,
      status: 'missing',
      detail: 'Specify Legal Entity status in Project Profile before final compliance check.',
    };
  }
  const criteriaText = (grant.eligibilityCriteria ?? []).join(' ').toLowerCase();
  const entityLower = cleanEntity.toLowerCase();
  const isForProfit = entityLower.includes('for-profit') || entityLower.includes('startup');
  const isNonprofit = entityLower.includes('nonprofit') || entityLower.includes('foundation');
  if (
    criteriaText.includes('nonprofit') &&
    !criteriaText.includes('startup') &&
    !criteriaText.includes('c-corp') &&
    isForProfit
  ) {
    return {
      points: 0,
      hardGateFailed: true,
      status: 'mismatch',
      detail: `Entity "${cleanEntity}" conflicts with nonprofit/NGO eligibility criteria.`,
    };
  }
  if (
    (criteriaText.includes('c-corp') || criteriaText.includes('startup')) &&
    !criteriaText.includes('ngo') &&
    !criteriaText.includes('nonprofit') &&
    isNonprofit
  ) {
    return {
      points: 0,
      hardGateFailed: true,
      status: 'mismatch',
      detail: `Entity "${cleanEntity}" may not satisfy commercial startup/consortium criteria.`,
    };
  }
  return {
    points: 10,
    hardGateFailed: false,
    status: 'aligned',
    detail: `Entity classification: ${cleanEntity}.`,
  };
}

export function evaluateGrantMatch(
  grant: Grant,
  project: ProjectProfile | undefined,
  revision: ProfileRevision | undefined,
  auditRecord?: ProjectProfileAuditRecord,
  requirements: readonly string[] = []
): ProfileComparisonReport {
  const fields = revision?.fields ?? {};
  const readiness =
    project && revision ? computeProfileReadiness(project, revision, auditRecord) : null;
  const profileComplete = Boolean(project && !project.archivedAt && readiness?.score === 100);

  const missionText = (fields.mission ?? '').trim();
  const solutionText = (fields.solution ?? '').trim();
  const problemText = (fields.problem ?? '').trim();
  const beneficiariesText = (fields.beneficiaries ?? '').trim();
  const budgetText = (fields.budget ?? '').trim();
  const regionText = (fields.region ?? '').trim();
  const entityText = (fields.entityType ?? '').trim();

  const profileFacts: { clause: string; profileFact: string }[] = [];
  const missingAreas: { gap: string; targetAction: string }[] = [];

  if (missionText) {
    profileFacts.push({
      clause: `${grant.funder} thematic scope (${grant.title})`,
      profileFact: `Mission (${revision?.id ?? 'draft'}): ${missionText}`,
    });
  } else {
    missingAreas.push({
      gap: 'Core Mission & Value Thesis is missing in Project Profile',
      targetAction: 'Add Mission statement in Project Profile Dossier for thematic review.',
    });
  }

  if (solutionText) {
    profileFacts.push({
      clause: 'Technical & delivery execution capability',
      profileFact: `Approach (${revision?.id ?? 'draft'}): ${solutionText}`,
    });
  } else {
    missingAreas.push({
      gap: 'Technical / Program Approach is missing',
      targetAction: 'Document technical methodology and delivery milestones in Project Profile.',
    });
  }

  if (budgetText) {
    profileFacts.push({
      clause: `Funding envelope alignment (${grant.amount})`,
      profileFact: `Budget plan (${revision?.id ?? 'draft'}): ${budgetText}`,
    });
  } else {
    missingAreas.push({
      gap: `No budget breakdown to compare against ${grant.amount} ceiling`,
      targetAction: 'Enter Budget Envelope & Co-Funding details in Project Profile.',
    });
  }

  for (const req of requirements.slice(0, 3)) {
    const hasMatch =
      problemText.toLowerCase().includes(req.toLowerCase().slice(0, 6)) ||
      solutionText.toLowerCase().includes(req.toLowerCase().slice(0, 6));
    if (hasMatch) {
      profileFacts.push({
        clause: `Grant requirement: ${req}`,
        profileFact: `Text overlap in ${project?.name ?? 'Project'} revision ${revision?.id ?? 'draft'}; review required`,
      });
    } else {
      missingAreas.push({
        gap: `Track requirement needs explicit evidence: "${req}"`,
        targetAction: `Sync "${req}" into Drafting Studio and attach an https:// source link.`,
      });
    }
  }

  const missionPoints = lexicalOverlapScore(
    `${grant.title} ${grant.summary} ${grant.region}`,
    `${missionText} ${beneficiariesText}`,
    30
  );
  const deliveryPoints = lexicalOverlapScore(
    `${grant.summary} ${requirements.join(' ')} ${(grant.eligibilityCriteria ?? []).join(' ')}`,
    `${solutionText} ${problemText}`,
    25
  );
  const regionCheck = evaluateRegionAlignment(grant.region, regionText);
  const budgetCheck = evaluateBudgetAlignment(grant.amount, budgetText);
  const entityCheck = evaluateEntityAlignment(grant, entityText);

  const hardGateFailed =
    regionCheck.hardGateFailed || budgetCheck.hardGateFailed || entityCheck.hardGateFailed;

  const rawScore = Math.max(
    0,
    Math.min(
      100,
      missionPoints + deliveryPoints + regionCheck.points + budgetCheck.points + entityCheck.points
    )
  );
  const cappedScore = hardGateFailed ? Math.min(39, rawScore) : rawScore;
  const computedScore = profileComplete ? cappedScore : null;

  const missionStatus: ComparisonAlignmentStatus = !missionText
    ? 'missing'
    : missionPoints >= 14
      ? 'aligned'
      : 'review';
  const approachStatus: ComparisonAlignmentStatus = !solutionText
    ? 'missing'
    : deliveryPoints >= 12
      ? 'aligned'
      : 'review';

  const sectionComparisons: SectionComparisonItem[] = [
    {
      sectionTitle: 'Mission & thematic scope',
      grantLabel: `${grant.funder} mission (${grant.title})`,
      grantText: grant.summary,
      projectLabel: `Your project mission (${project?.name ?? 'No project'})`,
      projectText: missionText || 'Not completed in Project Profile.',
      status: missionStatus,
    },
    {
      sectionTitle: 'Technical & delivery approach',
      grantLabel: `Grant delivery scope (${[grant.stage, grant.participation, grant.teamSize].filter(Boolean).join(' · ') || 'Open format'})`,
      grantText:
        requirements.length > 0 ? `Required sections: ${requirements.join(', ')}` : grant.summary,
      projectLabel: 'Your approach & problem evidence',
      projectText:
        [solutionText, problemText].filter(Boolean).join(' — ') ||
        'Not completed in Project Profile.',
      status: approachStatus,
    },
    {
      sectionTitle: 'Funding envelope vs. budget',
      grantLabel: 'Grant funding envelope',
      grantText: grant.amount,
      projectLabel: 'Your budget plan',
      projectText: budgetText || 'Not completed in Project Profile.',
      status: budgetCheck.status,
    },
    {
      sectionTitle: 'Jurisdiction, entity & beneficiaries',
      grantLabel: 'Grant region & eligibility rules',
      grantText: [grant.region, ...(grant.eligibilityCriteria ?? [])].filter(Boolean).join(' · '),
      projectLabel: 'Your region, legal entity & beneficiaries',
      projectText:
        [regionText, entityText, beneficiariesText].filter(Boolean).join(' · ') ||
        'Not completed in Project Profile.',
      status:
        regionCheck.status === 'mismatch' || entityCheck.status === 'mismatch'
          ? 'mismatch'
          : !regionText || !entityText
            ? 'missing'
            : regionCheck.status === 'aligned' && entityCheck.status === 'aligned'
              ? 'aligned'
              : 'review',
    },
  ];

  const eligibilityGates: MatchEligibilityItem[] = [
    {
      rule: `Geographic Jurisdiction (${grant.region})`,
      status: regionText ? 'review' : 'unknown',
      detail: regionCheck.detail,
    },
    {
      rule: `Award Ceiling (${grant.amount})`,
      status: budgetText ? 'review' : 'unknown',
      detail: budgetCheck.detail,
    },
    {
      rule: `Submission Window (${grant.deadline})`,
      status: 'review',
      detail: `Active solicitation window (${grant.deadline}) listed in the catalog; current deadline has not been checked.`,
    },
    {
      rule: 'Applicant Legal Entity Type',
      status: entityText ? 'review' : 'unknown',
      detail: entityCheck.detail,
    },
  ];

  return {
    score: computedScore ?? 0,
    computedScore,
    profileComplete,
    hardGateFailed,
    profileRevisionId: revision?.id ?? 'unassigned',
    projectName: project?.name ?? 'Project Profile',
    referenceUrl: null,
    profileUpdatedAt: revision?.createdAt.slice(0, 10) ?? 'Unset',
    sectionComparisons,
    profileFacts,
    missingAreas,
    eligibilityGates,
  };
}
