import type { User } from '@firebase/auth';
import { ApiError, apiClientOptions, createApiClient } from '@/api/client';
import type { GrantDetail } from '@/types/grant';
import type { MatchEligibilityItem, SectionComparisonItem } from '@/types/workspace';

export type ConnectedGrantComparison = {
  score: number;
  computedScore: number | null;
  profileComplete: boolean;
  projectName: string | null;
  sectionComparisons: SectionComparisonItem[];
  eligibilityGates: MatchEligibilityItem[];
};

export type ConnectedGrant = GrantDetail & {
  category?: string;
  stage?: string;
  participation?: string;
  teamSize?: string;
  eligibilityCriteria?: string[];
  saved?: boolean;
  profileComplete?: boolean;
  comparison?: ConnectedGrantComparison;
};

export type OpportunityInput = {
  id: string;
  title: string;
  funder: string;
  deadline: string;
  amount: string;
  region: string;
  category: string;
  stage?: string;
  participation?: string;
  teamSize?: string;
  summary: string;
  requirements: string[];
  eligibilityCriteria?: string[];
};

export type Role = 'owner' | 'editor' | 'reviewer' | 'viewer';
export type WorkStatus = 'drafting' | 'review' | 'ready' | 'submitted' | 'awarded' | 'declined';
export const workStatusLabels: Record<WorkStatus, string> = {
  drafting: 'In Drafting',
  review: 'In Review',
  ready: 'Ready',
  submitted: 'Submitted',
  awarded: 'Awarded',
  declined: 'Declined',
};
export type Format = 'markdown' | 'notebook' | 'word' | 'pdf';
export type OutputKind = 'application' | 'pitch-deck' | 'document';
export type Section = {
  name: string;
  text: string;
  id?: string;
  description?: string;
  evidence?: string;
  isCustom?: boolean;
};
export type BudgetLine = {
  name: string;
  amountMinor: number;
  currency: 'USD' | 'EUR' | 'KZT' | 'GBP';
};
export type AccountPreferences = {
  readNotificationIds?: string[];
  supportPromptDismissedAt?: string | null;
  activeProjectId?: string | null;
  activeChosenApplicationId?: string | null;
};
export type Session = {
  id: string;
  displayName: string;
  staff: boolean;
  isOnboarded: boolean;
  profileCompleted: boolean;
  analyticsAvailable: boolean;
  analyticsOptIn: boolean;
  digestEnabled?: boolean;
  preferences?: AccountPreferences;
};
export type StarterProject = { name: string; projectType: string; projectRole: string };
export type OnboardingInput = { displayName?: string; project: StarterProject };
type OnboardingPresets = { projectTypes: string[]; projectRoles: string[] };
export type ProjectDossier = {
  mission?: string;
  problem?: string;
  solution?: string;
  beneficiaries?: string;
  budget?: string;
  region?: string;
  entityType?: string;
  teamLead?: string;
  vaultDocs?: string[];
};
export type ProfileAuditFieldResult = {
  key: string;
  label: string;
  score: number;
  status: 'needs-detail' | 'review-required' | 'audited';
  note: string;
};
export type ProjectProfileAudit = {
  score: number;
  contentSignature: string;
  auditedAt: string;
  fields: ProfileAuditFieldResult[];
  recommendations: string[];
  fieldFingerprints: Record<string, string>;
};
export type ProjectAuditPayload = ProjectProfileAudit & { version: number };
export type ProjectInput = {
  name: string;
  description: string;
  region: string;
  legalEntity: string;
  projectType?: string | null;
  dossier?: ProjectDossier;
};
export type Project = ProjectInput & {
  id: string;
  archived: boolean;
  archivedAt?: string | null;
  version: number;
  role: Role;
  projectType: string | null;
  projectRole: string | null;
  profileComplete?: boolean;
  profileAudit?: ProjectProfileAudit | null;
};
export type ProjectRevision = {
  version: number;
  actorId?: string;
  summary: string;
  name: string;
  description?: string;
  region: string;
  legalEntity: string;
  dossier?: ProjectDossier;
  archived: boolean;
  createdAt: string;
};
export type Member = { id: string; displayName: string; role: Role };
export type DocumentInfo = { id: string; name: string; size: number; checksum: string };
export type WorkbenchMeta = {
  pitchSlides?: { id: string; title: string; bulletPoints: string }[];
  requirementMappings?: {
    id: string;
    requirement: string;
    sourceUrl?: string;
    sectionId?: string;
    evidenceUrl?: string;
    owner?: string;
    reviewStatus?: 'drafting' | 'in-review' | 'approved';
  }[];
  budgetConfig?: {
    fundingCap?: string;
    overheadPctCap?: string;
    overheadAmount?: string;
    items?: { id: string; description: string; quantity: string; unitRate: string }[];
  };
  preflight?: Record<string, unknown>;
  activityLog?: Record<string, unknown>[];
  exportedFormats?: string[];
  auditedSignature?: string | null;
  submittedDestination?: string | null;
  awardMeta?: Record<string, unknown>;
};
export type Attempt = {
  id: string;
  projectId: string;
  grantId: string | null;
  grantTitle: string;
  title: string;
  role: Role;
  version: number;
  profileVersion: number | null;
  status: WorkStatus;
  templateKind?: string;
  templateApplied?: boolean;
  removedCatalogSections?: string[];
  workbenchMeta?: WorkbenchMeta;
  requirements: string[];
  funderRequirements?: string[];
  missingFunderRequirements?: string[];
  sections: Section[];
  budget: BudgetLine[];
  outputs: OutputKind[];
  exportNarrative: string;
  completionPct: number;
  workingOutlineCompletionPct?: number;
  budgetHealthy?: boolean;
  budgetIssue?: string | null;
  auditScore?: number | null;
  auditPassed?: boolean;
  updatedAt: string;
  receipt: string | null;
  decisionReference: string | null;
};
export type Audit = {
  id: string;
  version: number;
  score: number;
  missing: string[];
  current: boolean;
  createdAt: string;
};
export type Revision = {
  version: number;
  status: WorkStatus;
  createdAt: string;
  summary?: string;
  authorName?: string;
  snapshot?: Record<string, unknown>;
};
export type WorkplanTaskStatus = 'open' | 'verified' | 'marked_done';
export type WorkplanTask = {
  key: string;
  title: string;
  targetTab: 'Drafting' | 'Audit' | 'Budget' | 'Export' | 'Progress Tracking';
  autoCompletionPct: number;
  status: WorkplanTaskStatus;
  updatedBy: string | null;
  updatedByRole: Role | null;
  updatedAt: string | null;
};
export type Notice = {
  id: string;
  message: string;
  read: boolean;
  createdAt: string;
  destination?: string | null;
};
export type BountyStatus = 'draft' | 'pending' | 'approved' | 'rejected' | 'changes_requested';
export type Bounty = {
  id: string;
  title: string;
  url: string;
  region: string;
  prizePool: string;
  mission: string;
  note: string;
  status: BountyStatus;
  reviewNote: string | null;
  version: number;
  linkConfirmed?: boolean;
  priorityTag?: string;
  createdAt?: string;
  submittedAt?: string | null;
};
export type ExportFile = {
  name: string;
  mime: string;
  base64: string;
  checksum: string;
  version: number;
};
export type DashboardStage = 'Discovery' | 'Saved' | 'Draft' | 'Audit' | 'Ready' | 'Awarded';
export type Dashboard = {
  greetingName: string;
  pipeline: { label: DashboardStage | string; count: number }[];
  profileCompletionPct: number;
  activeDraft: {
    attemptId: string;
    grantId: string | null;
    title: string;
    grantTitle?: string;
    completionPct: number;
  } | null;
};

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalid(): never {
  throw new ApiError('Grantum returned an unexpected response.', 0, 'INVALID_RESPONSE');
}

function validate<T>(value: T, shape: (item: T) => boolean): T {
  if (!value || !shape(value)) invalid();
  return value;
}

function checkAttempt(value: Attempt) {
  return (
    typeof value.id === 'string' &&
    (value.grantId === null || typeof value.grantId === 'string') &&
    typeof value.title === 'string' &&
    Number.isInteger(value.version) &&
    Array.isArray(value.sections) &&
    value.sections.every(
      (entry) => entry && typeof entry.name === 'string' && typeof entry.text === 'string'
    ) &&
    Array.isArray(value.requirements) &&
    Array.isArray(value.budget) &&
    Array.isArray(value.outputs) &&
    typeof value.exportNarrative === 'string'
  );
}

function checkSession(row: Session) {
  return (
    typeof row.id === 'string' &&
    typeof row.staff === 'boolean' &&
    typeof row.displayName === 'string' &&
    typeof row.isOnboarded === 'boolean' &&
    typeof row.profileCompleted === 'boolean'
  );
}

function checkOptions(values: string[]) {
  return (
    Array.isArray(values) &&
    values.length > 0 &&
    values.every((value) => typeof value === 'string' && value.trim().length > 0)
  );
}

export function connectedApi(user?: User) {
  const options = apiClientOptions();
  const trimmedBase = options.baseUrl.trim().replace(/\/+$/, '');
  const local = __DEV__ && /^http:\/\/(127\.0\.0\.1|localhost|10\.0\.2\.2):5050$/.test(trimmedBase);
  const request = createApiClient({
    ...options,
    baseUrl: /^https:\/\//i.test(trimmedBase) || local ? trimmedBase : '',
    getToken: () => user?.getIdToken() ?? null,
  });
  return {
    get: <T>(route: string) => request<T>('/api/v1' + route),
    post: <T>(route: string, body?: unknown) =>
      request<T>('/api/v1' + route, { method: 'POST', body }),
    patch: <T>(route: string, body: unknown) =>
      request<T>('/api/v1' + route, { method: 'PATCH', body }),
    remove: (route: string) => request<void>('/api/v1' + route, { method: 'DELETE' }),
    session: async () =>
      validate(await request<Session>('/api/v1/auth/session', { method: 'POST' }), checkSession),
    onboardingPresets: async () =>
      validate(
        await request<OnboardingPresets>('/api/v1/auth/onboarding/presets', { public: true }),
        (row) => checkOptions(row.projectTypes) && checkOptions(row.projectRoles)
      ),
    saveNickname: async (displayName: string) =>
      validate(
        await request<Session>('/api/v1/auth/me', { method: 'PATCH', body: { displayName } }),
        checkSession
      ),
    saveAccountSettings: async (body: {
      displayName: string;
      analyticsOptIn?: boolean;
      digestEnabled?: boolean;
      preferences?: AccountPreferences;
    }) =>
      validate(await request<Session>('/api/v1/auth/me', { method: 'PATCH', body }), checkSession),
    auditProject: (projectId: string, body: ProjectAuditPayload) =>
      request<Project>('/api/v1/projects/' + encodeURIComponent(projectId) + '/audit', {
        method: 'POST',
        body,
      }),
    createStandaloneAttempt: async (body: {
      projectId: string;
      requestKey: string;
      title: string;
      templateKind?: string;
      sections?: Section[];
    }) =>
      validate(
        await request<Attempt>('/api/v1/attempts', {
          method: 'POST',
          body: { ...body, grantId: null },
        }),
        checkAttempt
      ),
    finishOnboarding: async (input: OnboardingInput) =>
      validate(
        await request<Session>('/api/v1/auth/onboarding', { method: 'POST', body: input }),
        checkSession
      ),
    attempt: async (id: string) =>
      validate(await request<Attempt>('/api/v1/attempts/' + encodeURIComponent(id)), checkAttempt),
    attemptsPage: async (cursor: string | null) => {
      const search = new URLSearchParams({ limit: '100' });
      if (cursor) search.set('cursor', cursor);
      let nextCursor: string | null = null;
      const records = await request<Attempt[]>('/api/v1/attempts?' + search.toString(), {
        readHeaders: (headers) => {
          nextCursor = headers.get('X-Next-Cursor');
        },
      });
      return { records, nextCursor };
    },
    grants: (
      term: string,
      filters?: {
        regions?: string[];
        categories?: string[];
        stages?: string[];
        participations?: string[];
        teamSizes?: string[];
        savedOnly?: boolean;
        projectId?: string;
      }
    ) => {
      const search = new URLSearchParams();
      if (term) search.set('q', term);
      for (const region of filters?.regions ?? []) search.append('region', region);
      for (const category of filters?.categories ?? []) search.append('category', category);
      for (const stage of filters?.stages ?? []) search.append('stage', stage);
      for (const participation of filters?.participations ?? [])
        search.append('participation', participation);
      for (const teamSize of filters?.teamSizes ?? []) search.append('teamSize', teamSize);
      if (filters?.savedOnly) search.set('saved', 'true');
      if (filters?.projectId) search.set('projectId', filters.projectId);
      const query = search.toString();
      return request<ConnectedGrant[]>('/api/v1/grants' + (query ? '?' + query : ''), {
        public: !user,
      });
    },
    staffCreateGrant: (body: OpportunityInput) =>
      request<ConnectedGrant>('/api/v1/staff/grants', { method: 'POST', body }),
    staffUpdateGrant: (id: string, body: Omit<OpportunityInput, 'id'>) =>
      request<ConnectedGrant>('/api/v1/staff/grants/' + encodeURIComponent(id), {
        method: 'PATCH',
        body,
      }),
    staffDeleteGrant: (id: string) =>
      request<void>('/api/v1/staff/grants/' + encodeURIComponent(id), { method: 'DELETE' }),
    grantDetail: (id: string, projectId?: string) => {
      const query = projectId ? '?projectId=' + encodeURIComponent(projectId) : '';
      return request<ConnectedGrant>('/api/v1/grants/' + encodeURIComponent(id) + query, {
        public: !user,
      });
    },
    exportAccount: () => request<Record<string, unknown>>('/api/v1/auth/me/export'),
    deleteAccount: () => request<{ deleted: boolean }>('/api/v1/auth/me', { method: 'DELETE' }),
    saveGrant: (id: string) =>
      request<{ grantId: string; saved: boolean }>(
        '/api/v1/grants/' + encodeURIComponent(id) + '/save',
        { method: 'POST' }
      ),
    unsaveGrant: (id: string) =>
      request<{ grantId: string; saved: boolean }>(
        '/api/v1/grants/' + encodeURIComponent(id) + '/save',
        { method: 'DELETE' }
      ),
    visitGrant: (id: string, matchPct = 0) =>
      request<{ grantId: string; visited: boolean; matchPct: number }>(
        '/api/v1/grants/' + encodeURIComponent(id) + '/visit',
        { method: 'POST', body: { matchPct } }
      ),
  };
}

export type ConnectedClient = ReturnType<typeof connectedApi>;
