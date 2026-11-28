import { MOCK_AWARD_APPLICATION_ID } from '@/mock/seeds';
import type { VisitedGrantRecord } from '@/utils/dashboardStats';
import type {
  AdminAuditEntry,
  AdminQueueItem,
  ApplicationBundle,
  CoWorkRole,
  ProjectProfileAuditRecord,
} from '@/types/workspace';
import { addApplication, emptyWorkspace, saveProject, type Workspace } from '@/utils/workspace';

export interface PersistedSlice {
  workspace: Workspace;
  activeProjectId: string;
  activeRole: CoWorkRole;
  projectRoles?: Record<string, CoWorkRole>;
  nickname: string;
  digestEnabled: boolean;
  launchTourCompleted?: boolean;
  supportPromptDismissedAt?: string | null;
  readNotificationIds?: string[];
  adminQueue?: AdminQueueItem[];
  adminAuditLog?: AdminAuditEntry[];
  profileAudits?: Record<string, ProjectProfileAuditRecord>;
  savedGrantIds?: string[];
  visitedGrants?: Record<string, VisitedGrantRecord>;
  userStartedApplicationIds?: string[];
  activeChosenApplicationId?: string | null;
  awardedApplicationIds?: string[];
  hasUserWorkspaceAction?: boolean;
}

export function buildInitialWorkspace(): Workspace {
  let ws = emptyWorkspace();
  ws = saveProject(ws, {
    projectId: 'project-1',
    revisionId: 'rev-p1-v1',
    name: 'CleanWater AI Infrastructure',
    kind: 'startup',
    authorId: 'Founder Lead',
    createdAt: '2026-11-10T09:00:00Z',
    summary: 'Initial project profile dossier v1',
    fields: {
      mission:
        'Deploy low-power acoustic leak telemetry across aging municipal water grids so utilities detect underground pipe ruptures within minutes, cut treated-water loss by over half, and stabilize resilient regional water service.',
      problem:
        'Aging municipal distribution pipes lose 28% of treated drinking water before reaching households, causing $420M in annual utility waste, frequent pressure drops across underserved wards, and delayed emergency leak isolation crews.',
      solution:
        'Install battery-powered edge-AI hydrophone sensor nodes along primary feeder mains, correlate transient acoustic signatures in real time, and trigger automated district-meter pressure-valve isolation with utility dispatch telemetry.',
      region: 'Global, East Europe',
      beneficiaries: '',
      budget: '',
      entityType: '',
      teamLead: '',
    },
  });
  ws = saveProject(ws, {
    projectId: 'project-1',
    revisionId: 'rev-p1-v2',
    name: 'CleanWater AI Infrastructure',
    kind: 'startup',
    authorId: 'Founder Lead',
    createdAt: '2026-11-11T14:30:00Z',
    summary: 'Add co-funding budget envelope and entity registration details (v2)',
    fields: {
      mission:
        'Deploy low-power acoustic leak telemetry across aging municipal water grids so utilities detect underground pipe ruptures within minutes, cut treated-water loss by over half, and stabilize resilient regional water service.',
      problem:
        'Aging municipal distribution pipes lose 28% of treated drinking water before reaching households, causing $420M in annual utility waste, frequent pressure drops across underserved wards, and delayed emergency leak isolation crews.',
      solution:
        'Install battery-powered edge-AI hydrophone sensor nodes along primary feeder mains, correlate transient acoustic signatures in real time, and trigger automated district-meter pressure-valve isolation with utility dispatch telemetry.',
      region: 'Global, East Europe',
      beneficiaries:
        'Twelve municipal water utilities serving 1.4M residential and institutional residents across high-loss coastal and inland districts, prioritizing public clinics and low-income neighborhoods.',
      budget:
        '$240,000 direct R&D hardware and calibration engineering plus $60,000 confirmed municipal utility co-funding and field maintenance match.',
      entityType: 'For-profit Startup (C-Corp / LLC)',
      teamLead: '',
    },
  });
  ws = saveProject(ws, {
    projectId: 'project-2',
    revisionId: 'rev-p2-v1',
    name: 'Community Health & STEM Lab',
    kind: 'social',
    authorId: 'Program Director',
    createdAt: '2026-11-11T10:15:00Z',
    summary: 'Initial regional STEM & rural clinic resilience profile v1',
    fields: {
      mission:
        'Equip underserved rural clinics and technical secondary schools with modular solar diagnostics, cold-chain monitoring, and hands-on STEM training labs so local practitioners sustain independent preventive care year-round.',
      problem:
        'Over 60% of regional rural clinics face weekly grid outages that compromise vaccine cold storage, force costly patient referrals across 80km corridors, and leave vocational students without accredited diagnostic lab instrumentation.',
      solution:
        'Deploy pre-wired solar micro-labs with low-voltage cold-chain telemetry, point-of-care diagnostic benches, and accredited curriculum modules enabling local clinical staff and instructors to maintain hardware without external contractors.',
      region: 'East Europe, CIS',
      beneficiaries:
        'Forty-five rural primary care clinics, 3,200 vocational health and engineering students, and 180,000 residents across remote agricultural municipalities.',
      budget:
        '$150,000 program grant request covering solar micro-lab kits, regional training workshops, and 12-month calibration support.',
      entityType: 'Nonprofit / 501(c)(3) Foundation',
      teamLead:
        'Dr. Elena Rostova, Principal Program Lead — 12 years leading rural clinical grants',
    },
  });

  const app1: ApplicationBundle = {
    id: MOCK_AWARD_APPLICATION_ID,
    projectId: 'project-1',
    grantId: '1',
    fundingRoundId: 'round-2026-q4',
    profileRevisionId: 'rev-p1-v1',
    template: { id: 'tpl-startup', version: '1.0' },
    status: 'drafting',
    artifacts: [
      { id: 'art-1', kind: 'application', title: 'Application Narrative', revisionId: 'draft-v1' },
      {
        id: 'art-2',
        kind: 'pitch-deck',
        title: 'Investor & Funder Pitch Deck',
        revisionId: 'deck-v1',
      },
    ],
    updatedAt: '2026-11-11T11:00:00Z',
    submittedSnapshot: null,
  };

  const app2: ApplicationBundle = {
    id: 'app-p2-g1',
    projectId: 'project-2',
    grantId: '1',
    fundingRoundId: 'round-2026-q4',
    profileRevisionId: 'rev-p2-v1',
    template: { id: 'tpl-social', version: '1.0' },
    status: 'review',
    artifacts: [
      {
        id: 'art-3',
        kind: 'application',
        title: 'Community Grant Narrative',
        revisionId: 'draft-v1',
      },
      { id: 'art-4', kind: 'document', title: 'Clinic MoU & Budget Annex', revisionId: 'doc-v1' },
    ],
    updatedAt: '2026-11-11T16:20:00Z',
    submittedSnapshot: null,
  };

  ws = addApplication(ws, app1);
  ws = {
    ...ws,
    applications: [...ws.applications, app2],
  };
  return ws;
}

export const INITIAL_ADMIN_QUEUE: AdminQueueItem[] = [
  {
    id: 'adm-1',
    category: 'failed-job',
    title: 'Export worker timeout: Proposal #104 DOCX bundle',
    detail: 'Worker queue timed out after 15s waiting for annex table serialization.',
    status: 'pending',
    updatedAt: '2026-11-12T07:40:00Z',
    actor: 'system-worker',
    sourceUrl: 'https://ops.grantum.app/jobs/export-104',
    lastCheckedAt: '2026-11-12T07:40:00Z',
    failureContext: 'ETIMEDOUT at annex serializer step 3/4 (15,000ms budget exceeded).',
  },
  {
    id: 'adm-2',
    category: 'stale-catalog',
    title: 'Stale deadline alert: Horizon CleanTech Catalyst (#1)',
    detail: 'Official portal solicitation page updated annex deadline metadata 6 hours ago.',
    status: 'pending',
    updatedAt: '2026-11-12T08:05:00Z',
    actor: 'catalog-monitor',
    sourceUrl: 'https://funding.horizon-cleantech.org/calls/2026',
    lastCheckedAt: '2026-11-12T08:05:00Z',
    failureContext: 'Cached digest differs from source ETag; manual deadline review pending.',
  },
  {
    id: 'adm-3',
    category: 'bounty-suggestion',
    title: 'User bounty: Danube Basin Climate Resilience Fund 2027',
    detail: 'Submitted by usr_94f8a2c1 with official EU cohesion URL reference.',
    status: 'pending',
    updatedAt: '2026-11-12T08:25:00Z',
    actor: 'usr_94f8a2c1',
    sourceUrl: 'https://danube-climate.org/grants/2027',
    lastCheckedAt: '2026-11-12T08:25:00Z',
    failureContext: 'Awaiting staff verification before catalog indexing and bounty eligibility.',
  },
];

export const VALID_ROLES = new Set<CoWorkRole>(['owner', 'editor', 'reviewer', 'viewer']);

export function isStringIdList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === 'string' && item.trim().length > 0 && item.length <= 160)
  );
}

export function isVisitedGrantMap(value: unknown): value is Record<string, VisitedGrantRecord> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value as Record<string, unknown>).every(
    ([grantId, entry]) =>
      Boolean(grantId.trim()) &&
      Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)) &&
      typeof (entry as VisitedGrantRecord).matchPct === 'number' &&
      Number.isFinite((entry as VisitedGrantRecord).matchPct) &&
      typeof (entry as VisitedGrantRecord).visitedAt === 'string'
  );
}

export function sanitizeProjectRoles(
  raw: Record<string, CoWorkRole> | undefined,
  projects: readonly { id: string }[],
  fallbackRole: CoWorkRole
): Record<string, CoWorkRole> {
  const safeFallback: CoWorkRole = VALID_ROLES.has(fallbackRole) ? fallbackRole : 'owner';
  const result: Record<string, CoWorkRole> = {};
  for (const project of projects) {
    const candidate = raw?.[project.id];
    result[project.id] = candidate && VALID_ROLES.has(candidate) ? candidate : safeFallback;
  }
  if (raw) {
    for (const [id, role] of Object.entries(raw)) {
      if (VALID_ROLES.has(role) && !(id in result)) result[id] = role;
    }
  }
  return result;
}
