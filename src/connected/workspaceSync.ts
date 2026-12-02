import type { QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import { useBudgetStore } from '@/store/useBudgetStore';
import { useDraftStore } from '@/store/useDraftStore';
import { useEligibilityPreflightStore } from '@/store/useEligibilityPreflightStore';
import { useProgressStore } from '@/store/useProgressStore';
import { useSourceSuggestionStore } from '@/store/useSourceSuggestionStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import type {
  ApplicationBundle,
  CoWorkRole,
  OutputKind,
  ProfileRevision,
  ProjectKind,
  ProjectProfile,
  ProjectProfileAuditFieldResult,
  ProjectProfileAuditRecord,
} from '@/types/workspace';
import type { WorkSlotBudgetRecord } from '@/utils/budget';
import { parseNonNegativeAmount, parsePositiveQuantity } from '@/utils/budget';
import { emptyWorkbench, type DraftWorkbench } from '@/utils/drafting';
import type { GrantPreflightRecord } from '@/utils/eligibilityPreflight';
import { parseVaultDocs, PROFILE_FIELD_DEFINITIONS } from '@/utils/profileAudit';
import type {
  SlotActivityEvent,
  WorkplanTaskOverride,
  WorkSlotProgressRecord,
} from '@/utils/progressTracking';
import {
  classifySourceUrlPriority,
  formatBountyLocation,
  type BountyFormInput,
  type SourceLinkVerificationResult,
  type SourceModerationStatus,
  type SourceSuggestion,
} from '@/utils/sourceSuggestions';
import { applicationWorkKey, workSlotKey, type Workspace } from '@/utils/workspace';
import type {
  AccountPreferences,
  Attempt,
  Audit,
  Bounty,
  ConnectedClient,
  ConnectedGrant,
  Notice,
  Project,
  ProjectDossier,
  ProjectProfileAudit,
  ProjectRevision,
  Revision,
  Session,
  WorkplanTask,
  WorkStatus,
} from './api';
import {
  createRequestUuid,
  enqueueAttemptMutation,
  getAttemptVersion,
  getBountyVersion,
  getProjectVersion,
  setAttemptVersion,
  setBountyVersion,
  setProjectVersion,
  STANDALONE_GRANT_ID,
} from './serverVersions';

async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

export function normalizeProjectKind(raw?: string | null): ProjectKind {
  switch (raw) {
    case 'Startup':
    case 'startup':
      return 'startup';
    case 'NGO':
    case 'social':
      return 'social';
    case 'R&D':
    case 'rd':
      return 'rd';
    case 'grant':
    case 'invention':
    case 'other':
      return raw;
    default:
      return 'startup';
  }
}

export function encodeProjectRevisionId(projectId: string, version: number): string {
  return `rev-${projectId}-v${version}`;
}

export function parseProjectRevisionVersion(revisionId?: string | null): number | null {
  if (!revisionId) return null;
  const match = /-v(\d+)$/.exec(revisionId);
  return match ? Number(match[1]) : null;
}

export function projectDossierToFields(
  project: Pick<Project, 'description' | 'region' | 'legalEntity' | 'dossier'>,
  revision?: ProjectRevision
): Record<string, string> {
  const dossier = revision?.dossier ?? project.dossier ?? {};
  const region = dossier.region ?? revision?.region ?? project.region ?? '';
  const entityType = dossier.entityType ?? revision?.legalEntity ?? project.legalEntity ?? '';
  const mission = dossier.mission ?? revision?.description ?? project.description ?? '';
  const vaultDocs = Array.isArray(dossier.vaultDocs) ? dossier.vaultDocs.join('\n') : '';
  return {
    mission,
    problem: dossier.problem ?? '',
    solution: dossier.solution ?? '',
    beneficiaries: dossier.beneficiaries ?? '',
    budget: dossier.budget ?? '',
    region,
    entityType,
    teamLead: dossier.teamLead ?? '',
    vaultDocs,
  };
}

export function fieldsToProjectDossier(fields: Record<string, string>): ProjectDossier {
  return {
    mission: fields.mission?.trim() ?? '',
    problem: fields.problem?.trim() ?? '',
    solution: fields.solution?.trim() ?? '',
    beneficiaries: fields.beneficiaries?.trim() ?? '',
    budget: fields.budget?.trim() ?? '',
    region: fields.region?.trim() ?? '',
    entityType: fields.entityType?.trim() ?? '',
    teamLead: fields.teamLead?.trim() ?? '',
    vaultDocs: parseVaultDocs(fields.vaultDocs),
  };
}

function mapProfileAuditFromBackend(
  projectId: string,
  revisionId: string,
  actorName: string,
  audit?: ProjectProfileAudit | null
): ProjectProfileAuditRecord | undefined {
  if (!audit) return undefined;
  const fieldResults: Record<string, ProjectProfileAuditFieldResult> = {};
  let passedCount = 0;
  for (const field of audit.fields ?? []) {
    const passed = field.status === 'audited';
    if (passed) passedCount += 1;
    fieldResults[field.key] = { passed, message: field.note ?? '' };
  }
  const totalCount = Math.max(audit.fields?.length ?? 0, PROFILE_FIELD_DEFINITIONS.length);
  return {
    projectId,
    revisionId,
    contentSignature: audit.contentSignature,
    fieldFingerprints: audit.fieldFingerprints ?? {},
    auditedAt: audit.auditedAt,
    actor: actorName,
    score: audit.score,
    passedCount,
    totalCount,
    allPassed: passedCount >= totalCount && audit.score >= 85,
    fieldResults,
    recommendations: audit.recommendations ?? [],
  };
}

function mapProfileAuditToPayload(record: ProjectProfileAuditRecord, version: number) {
  return {
    version,
    score: record.score,
    contentSignature: record.contentSignature,
    auditedAt: record.auditedAt,
    fields: Object.entries(record.fieldResults).map(([key, item]) => ({
      key,
      label: PROFILE_FIELD_DEFINITIONS.find((def) => def.key === key)?.label ?? key,
      score: item.passed ? 100 : 40,
      status: (item.passed ? 'audited' : 'needs-detail') as
        'needs-detail' | 'review-required' | 'audited',
      note: item.message,
    })),
    recommendations: [...record.recommendations],
    fieldFingerprints: { ...record.fieldFingerprints },
  };
}

function mapAttemptStatusToBundle(status: WorkStatus): ApplicationBundle['status'] {
  if (status === 'awarded' || status === 'declined') return 'submitted';
  return status;
}

export function mapBackendAttemptToBundle(attempt: Attempt): ApplicationBundle {
  const profileRevNum = attempt.profileVersion ?? 1;
  const profileRevisionId = encodeProjectRevisionId(attempt.projectId, profileRevNum);
  const outputs: OutputKind[] = attempt.outputs.length > 0 ? attempt.outputs : ['application'];
  return {
    id: attempt.id,
    projectId: attempt.projectId,
    grantId: attempt.grantId ?? STANDALONE_GRANT_ID,
    fundingRoundId: null,
    profileRevisionId,
    template: {
      id: `tpl-${normalizeProjectKind(attempt.templateKind)}`,
      version: `v${attempt.version}`,
    },
    status: mapAttemptStatusToBundle(attempt.status),
    artifacts: outputs.map((kind, idx) => ({
      id: `${attempt.id}-art-${idx + 1}`,
      kind,
      title: attempt.title,
      revisionId: `${attempt.id}-rev-${attempt.version}`,
    })),
    updatedAt: attempt.updatedAt,
    submittedSnapshot: attempt.receipt
      ? {
          profileRevisionId,
          artifactRevisionIds: [`${attempt.id}-rev-${attempt.version}`],
          submittedAt: attempt.updatedAt,
          receiptReference: attempt.receipt,
        }
      : null,
  };
}

export function mapBackendAttemptToWorkbench(
  attempt: Attempt,
  revisions: Revision[],
  audits: Audit[]
): DraftWorkbench {
  const base = emptyWorkbench();
  const outputs: OutputKind[] = attempt.outputs.length > 0 ? attempt.outputs : ['application'];
  const meta = attempt.workbenchMeta ?? {};
  const mappedSections = attempt.sections.map((section, idx) => ({
    id: section.id ?? `sec-${idx + 1}`,
    title: section.name,
    text: section.text,
    evidence: section.evidence ?? '',
    description: section.description,
    isCustom: section.isCustom,
  }));
  const versions = revisions.map((rev) => {
    const snapSections = Array.isArray(
      (rev.snapshot as { sections?: { name: string; text: string; id?: string }[] } | undefined)
        ?.sections
    )
      ? (
          rev.snapshot as {
            sections: {
              id?: string;
              name: string;
              text: string;
              evidence?: string;
              description?: string;
              isCustom?: boolean;
            }[];
          }
        ).sections.map((sec, idx) => ({
          id: sec.id ?? `rev-${rev.version}-sec-${idx + 1}`,
          title: sec.name,
          text: sec.text,
          evidence: sec.evidence ?? '',
          description: sec.description,
          isCustom: sec.isCustom,
        }))
      : mappedSections;
    return {
      id: `${attempt.id}-rev-${rev.version}`,
      createdAt: rev.createdAt,
      summary: rev.summary || `Revision v${rev.version} (${rev.status})`,
      author: rev.authorName || 'Team member',
      sections: snapSections,
      outputs,
    };
  });
  const auditHistory = audits.map((audit, index) => {
    const passed = audit.missing.length === 0 && audit.score >= 85;
    return {
      id: audit.id,
      turn: audits.length - index,
      timestamp: audit.createdAt,
      status: (passed ? 'passed' : 'failed') as 'passed' | 'failed',
      statusLabel: (passed ? 'Checklist check passed' : 'Action required') as
        'Checklist check passed' | 'Action required',
      confidenceScore: audit.score,
      missingSections: audit.missing,
      message: passed
        ? `Checklist verified at ${audit.score}%.`
        : `Missing sections: ${audit.missing.join(', ') || 'Incomplete content'}`,
      signature: meta.auditedSignature ?? '',
      profileRevisionId: encodeProjectRevisionId(attempt.projectId, attempt.profileVersion ?? 1),
      sectionVersionId: `${attempt.id}-rev-${audit.version}`,
    };
  });
  return {
    ...base,
    kind: normalizeProjectKind(attempt.templateKind),
    outputs,
    templateApplied: Boolean(attempt.templateApplied),
    removedCatalogSections: attempt.removedCatalogSections ?? [],
    sections: mappedSections.length > 0 ? mappedSections : base.sections,
    pitchSlides: meta.pitchSlides ?? base.pitchSlides,
    requirementMappings: (meta.requirementMappings ?? []).map((item) => ({
      id: item.id,
      requirement: item.requirement,
      sourceUrl: item.sourceUrl ?? '',
      sectionId: item.sectionId ?? '',
      evidenceUrl: item.evidenceUrl ?? '',
      owner: item.owner ?? '',
      reviewStatus: item.reviewStatus ?? 'drafting',
    })),
    versions,
    auditHistory,
    auditedSignature: meta.auditedSignature ?? (audits[0]?.current ? `v${attempt.version}` : null),
    submissions: attempt.receipt
      ? [
          {
            id: `${attempt.id}-sub-${attempt.version}`,
            recordedAt: attempt.updatedAt,
            receipt: attempt.receipt,
            destination: meta.submittedDestination ?? 'Funder portal',
            version: versions[0] ?? {
              id: `${attempt.id}-rev-${attempt.version}`,
              createdAt: attempt.updatedAt,
              summary: 'Submitted application',
              author: 'Team member',
              sections: mappedSections,
              outputs,
            },
          },
        ]
      : [],
  };
}

function mapBountyStatus(status: Bounty['status']): SourceModerationStatus {
  switch (status) {
    case 'approved':
      return 'accepted';
    case 'rejected':
      return 'declined';
    case 'changes_requested':
      return 'changes-requested';
    case 'pending':
      return 'pending-review';
    case 'draft':
    default:
      return 'draft';
  }
}

export function mapBackendBountyToSourceSuggestion(bounty: Bounty): SourceSuggestion {
  const priorityTag =
    bounty.priorityTag === '#higher-priority' ? '#higher-priority' : '#medium-priority';
  return {
    id: bounty.id,
    title: bounty.title,
    url: bounty.url,
    region: bounty.region,
    prizePool: bounty.prizePool,
    mission: bounty.mission,
    note: bounty.note,
    createdAt: bounty.createdAt ?? new Date().toISOString(),
    submittedAt: bounty.submittedAt ?? undefined,
    updatedAt: bounty.submittedAt ?? bounty.createdAt ?? undefined,
    linkConfirmed: Boolean(bounty.linkConfirmed),
    priorityTag,
    moderationStatus: mapBountyStatus(bounty.status),
    moderationNote: bounty.reviewNote ?? undefined,
    submissionId: bounty.id,
    bountyEligible: bounty.status === 'pending' || bounty.status === 'approved',
    rewardGranted: bounty.status === 'approved',
  };
}

function mapTasksToProgressRecord(
  slotKey: string,
  attempt: Attempt,
  tasks: WorkplanTask[]
): WorkSlotProgressRecord {
  const overrides: Record<string, WorkplanTaskOverride> = {};
  for (const task of tasks) {
    if (task.status === 'open') continue;
    overrides[task.key] = {
      status: task.status === 'marked_done' ? 'marked-done' : 'verified',
      updatedAt: task.updatedAt ?? attempt.updatedAt,
      updatedBy: task.updatedBy ?? 'Team member',
      updatedByRole: task.updatedByRole ?? attempt.role,
      autoPctAtUpdate: task.autoCompletionPct,
    };
  }
  const meta = attempt.workbenchMeta;
  const activityLog: SlotActivityEvent[] = Array.isArray(meta?.activityLog)
    ? (meta.activityLog as unknown as SlotActivityEvent[])
    : [];
  const exportedFormats = Array.isArray(meta?.exportedFormats)
    ? meta.exportedFormats.filter((fmt): fmt is 'txt' | 'md' => fmt === 'txt' || fmt === 'md')
    : [];
  return {
    slotKey,
    taskOverrides: overrides,
    activityLog,
    exportedFormats,
    updatedAt: attempt.updatedAt,
  };
}

async function fetchAllAttempts(api: ConnectedClient): Promise<Attempt[]> {
  const collected: Attempt[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 20; page += 1) {
    const res = await api.attemptsPage(cursor);
    collected.push(...res.records);
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return collected;
}

export async function hydrateConnectedWorkspace(
  api: ConnectedClient,
  session: Session,
  queryClient: QueryClient
): Promise<void> {
  const [projectsList, attemptsList, grantsList, ownBounties, staffBounties, notices] =
    await Promise.all([
      api.get<Project[]>('/projects'),
      fetchAllAttempts(api),
      api.grants(''),
      api.get<Bounty[]>('/bounties'),
      session.staff
        ? api.get<Bounty[]>('/staff/bounties').catch(() => [] as Bounty[])
        : Promise.resolve([] as Bounty[]),
      api.get<Notice[]>('/notifications').catch(() => [] as Notice[]),
    ]);

  const projectRevisionsMap = new Map<string, ProjectRevision[]>();
  await mapConcurrent(projectsList, 4, async (proj) => {
    setProjectVersion(proj.id, proj.version);
    const revs = await api.get<ProjectRevision[]>(
      `/projects/${encodeURIComponent(proj.id)}/revisions`
    );
    projectRevisionsMap.set(proj.id, revs);
  });

  const mappedProjects: ProjectProfile[] = [];
  const mappedRevisions: ProfileRevision[] = [];
  const projectRoles: Record<string, CoWorkRole> = {};
  const profileAudits: Record<string, ProjectProfileAuditRecord> = {};

  for (const proj of projectsList) {
    const revId = encodeProjectRevisionId(proj.id, proj.version);
    mappedProjects.push({
      id: proj.id,
      name: proj.name,
      kind: normalizeProjectKind(proj.projectType),
      currentRevisionId: revId,
      archivedAt: proj.archivedAt ?? (proj.archived ? new Date().toISOString() : null),
    });
    projectRoles[proj.id] = proj.role;
    const revs = projectRevisionsMap.get(proj.id) ?? [];
    if (revs.length > 0) {
      revs.forEach((rev, index) => {
        const revVerId = encodeProjectRevisionId(proj.id, rev.version);
        const parent = revs[index + 1]
          ? encodeProjectRevisionId(proj.id, revs[index + 1].version)
          : null;
        mappedRevisions.push({
          id: revVerId,
          projectId: proj.id,
          parentRevisionId: parent,
          authorId: rev.actorId ?? session.id,
          createdAt: rev.createdAt,
          summary: rev.summary || `Revision v${rev.version}`,
          fields: projectDossierToFields(proj, rev),
        });
      });
    } else {
      mappedRevisions.push({
        id: revId,
        projectId: proj.id,
        parentRevisionId: null,
        authorId: session.id,
        createdAt: new Date().toISOString(),
        summary: 'Current project profile',
        fields: projectDossierToFields(proj),
      });
    }
    const mappedAudit = mapProfileAuditFromBackend(
      proj.id,
      revId,
      session.displayName || 'Founder',
      proj.profileAudit
    );
    if (mappedAudit) {
      profileAudits[proj.id] = mappedAudit;
    }
  }

  const bundles: ApplicationBundle[] = attemptsList.map(mapBackendAttemptToBundle);
  const workspace: Workspace = {
    projects: mappedProjects,
    revisions: mappedRevisions,
    applications: bundles,
  };

  const workMap: Record<string, DraftWorkbench> = {};
  const budgetRecords: Record<string, WorkSlotBudgetRecord> = {};
  const progressRecords: Record<string, WorkSlotProgressRecord> = {};
  const preflightRecords: Record<string, GrantPreflightRecord> = {};
  const awardedApplicationIds: string[] = [];

  await mapConcurrent(attemptsList, 4, async (attempt) => {
    setAttemptVersion(attempt.id, attempt.version);
    const [revs, audits, tasks] = await Promise.all([
      api.get<Revision[]>(`/attempts/${encodeURIComponent(attempt.id)}/revisions`),
      api.get<Audit[]>(`/attempts/${encodeURIComponent(attempt.id)}/audits`),
      api.get<WorkplanTask[]>(`/attempts/${encodeURIComponent(attempt.id)}/tasks`),
    ]);
    const bundle = mapBackendAttemptToBundle(attempt);
    const slotKey = applicationWorkKey(workspace, bundle);
    workMap[slotKey] = mapBackendAttemptToWorkbench(attempt, revs, audits);
    progressRecords[slotKey] = mapTasksToProgressRecord(slotKey, attempt, tasks);
    if (attempt.workbenchMeta?.budgetConfig) {
      const cfg = attempt.workbenchMeta.budgetConfig;
      budgetRecords[slotKey] = {
        slotKey,
        fundingCap: cfg.fundingCap ?? '',
        overheadPctCap: cfg.overheadPctCap ?? '',
        overheadAmount: cfg.overheadAmount ?? '',
        items: cfg.items ?? [],
        updatedAt: attempt.updatedAt,
      };
    }
    const rawPreflight = attempt.workbenchMeta?.preflight as GrantPreflightRecord | undefined;
    if (rawPreflight?.scopeKey) {
      preflightRecords[rawPreflight.scopeKey] = rawPreflight;
    }
    if (attempt.status === 'awarded') {
      awardedApplicationIds.push(attempt.id);
    }
  });

  for (const bounty of [...ownBounties, ...staffBounties]) {
    setBountyVersion(bounty.id, bounty.version);
  }
  const sourceEntries = ownBounties.map(mapBackendBountyToSourceSuggestion);
  const staffBountyEntries = staffBounties.map(mapBackendBountyToSourceSuggestion);

  const savedGrantIds = grantsList.filter((grant) => grant.saved).map((grant) => grant.id);
  const prefs = session.preferences ?? {};
  const firstActiveProject =
    (prefs.activeProjectId &&
      mappedProjects.find((item) => item.id === prefs.activeProjectId && !item.archivedAt)?.id) ||
    mappedProjects.find((item) => !item.archivedAt)?.id ||
    mappedProjects[0]?.id ||
    '';
  const validChosenApp =
    prefs.activeChosenApplicationId &&
    bundles.some((bundle) => bundle.id === prefs.activeChosenApplicationId)
      ? prefs.activeChosenApplicationId
      : null;

  useWorkspaceStore.setState({
    workspace,
    activeProjectId: firstActiveProject,
    activeRole: projectRoles[firstActiveProject] ?? 'owner',
    projectRoles,
    userId: session.id,
    nickname: session.displayName || 'Grantum member',
    digestEnabled: session.digestEnabled ?? true,
    supportPromptDismissedAt: prefs.supportPromptDismissedAt ?? null,
    readNotificationIds: prefs.readNotificationIds ?? [],
    adminQueue: [],
    adminAuditLog: [],
    profileAudits,
    savedGrantIds,
    userStartedApplicationIds: bundles.map((bundle) => bundle.id),
    activeChosenApplicationId: validChosenApp,
    awardedApplicationIds,
    hasUserWorkspaceAction: bundles.length > 0,
    hydrated: true,
    persistenceStatus: 'device-saved',
  });
  useWorkbenchStore.setState({
    work: workMap,
    hydrated: true,
    persistenceStatus: 'device-saved',
  });
  useBudgetStore.setState({
    records: budgetRecords,
    hasSaved: Object.keys(budgetRecords).length > 0,
    hydrated: true,
    status: 'device-saved',
  });
  useProgressStore.setState({
    records: progressRecords,
    hasSaved: Object.keys(progressRecords).length > 0,
    hydrated: true,
    status: 'device-saved',
  });
  useEligibilityPreflightStore.setState({
    records: preflightRecords,
    hydrated: true,
    status: 'device-saved',
  });
  useSourceSuggestionStore.setState({
    entries: sourceEntries,
    hydrated: true,
    status: 'device-saved',
    submitting: false,
  });
  useDraftStore.setState({
    lastGrantId: validChosenApp
      ? (bundles.find((b) => b.id === validChosenApp)?.grantId ?? null)
      : null,
  });

  queryClient.setQueryData(['connected', 'notices'], notices);
  queryClient.setQueryData(['connected', 'staff-bounties'], staffBountyEntries);
  queryClient.setQueryData<ConnectedGrant[]>(['connected', 'raw-grants'], grantsList);
}

export async function saveConnectedPersonalSettings(
  api: ConnectedClient,
  session: Session,
  input: {
    displayName: string;
    digestEnabled: boolean;
    analyticsOptIn?: boolean;
    preferences?: AccountPreferences;
  },
  saveSession: (uid: string, next: Session) => Promise<void>,
  uid: string
): Promise<Session> {
  const updated = await api.saveAccountSettings({
    displayName: input.displayName.trim(),
    digestEnabled: input.digestEnabled,
    analyticsOptIn: input.analyticsOptIn ?? session.analyticsOptIn,
    preferences: input.preferences ?? session.preferences,
  });
  useWorkspaceStore.setState({
    nickname: updated.displayName,
    digestEnabled: updated.digestEnabled ?? input.digestEnabled,
  });
  await saveSession(uid, updated);
  return updated;
}

export async function persistConnectedPreferences(
  api: ConnectedClient,
  session: Session,
  patch: Partial<AccountPreferences>,
  saveSession: (uid: string, next: Session) => Promise<void>,
  uid: string
): Promise<Session> {
  const merged: AccountPreferences = {
    ...(session.preferences ?? {}),
    ...patch,
  };
  const displayName = (
    useWorkspaceStore.getState().nickname ||
    session.displayName ||
    'Grantum member'
  ).trim();
  const updated = await api.saveAccountSettings({
    displayName,
    digestEnabled: useWorkspaceStore.getState().digestEnabled,
    analyticsOptIn: session.analyticsOptIn,
    preferences: merged,
  });
  await saveSession(uid, updated);
  return updated;
}

function mergeProjectIntoWorkspace(
  proj: Project,
  revs: ProjectRevision[],
  fallbackActorId: string,
  actorName: string
): void {
  setProjectVersion(proj.id, proj.version);
  const revId = encodeProjectRevisionId(proj.id, proj.version);
  const mappedProfile: ProjectProfile = {
    id: proj.id,
    name: proj.name,
    kind: normalizeProjectKind(proj.projectType),
    currentRevisionId: revId,
    archivedAt: proj.archivedAt ?? (proj.archived ? new Date().toISOString() : null),
  };
  const newRevisions: ProfileRevision[] = revs.map((rev, idx) => ({
    id: encodeProjectRevisionId(proj.id, rev.version),
    projectId: proj.id,
    parentRevisionId: revs[idx + 1]
      ? encodeProjectRevisionId(proj.id, revs[idx + 1].version)
      : null,
    authorId: rev.actorId ?? fallbackActorId,
    createdAt: rev.createdAt,
    summary: rev.summary || `Revision v${rev.version}`,
    fields: projectDossierToFields(proj, rev),
  }));
  useWorkspaceStore.setState((state) => {
    const exists = state.workspace.projects.some((item) => item.id === proj.id);
    const nextProjects = exists
      ? state.workspace.projects.map((item) => (item.id === proj.id ? mappedProfile : item))
      : [...state.workspace.projects, mappedProfile];
    const otherRevs = state.workspace.revisions.filter((item) => item.projectId !== proj.id);
    const nextAudits = { ...state.profileAudits };
    const mappedAudit = mapProfileAuditFromBackend(proj.id, revId, actorName, proj.profileAudit);
    if (mappedAudit) {
      nextAudits[proj.id] = mappedAudit;
    }
    return {
      workspace: {
        ...state.workspace,
        projects: nextProjects,
        revisions: [...newRevisions, ...otherRevs],
      },
      activeProjectId: proj.id,
      activeRole: proj.role,
      projectRoles: { ...state.projectRoles, [proj.id]: proj.role },
      profileAudits: nextAudits,
      hasUserWorkspaceAction: true,
    };
  });
}

async function fetchProjectById(api: ConnectedClient, projectId: string): Promise<Project> {
  const list = await api.get<Project[]>('/projects');
  const match = list.find((item) => item.id === projectId);
  if (!match) throw new Error('Project not found.');
  return match;
}

export async function saveConnectedProject(
  api: ConnectedClient,
  session: Session,
  queryClient: QueryClient,
  input: {
    projectId?: string;
    isNew?: boolean;
    name: string;
    kind: ProjectKind;
    summary: string;
    fields: Record<string, string>;
  }
): Promise<Project> {
  const dossier = fieldsToProjectDossier(input.fields);
  const body = {
    name: input.name.trim(),
    description: dossier.mission ?? '',
    region: dossier.region ?? '',
    legalEntity: dossier.entityType ?? '',
    projectType: input.kind,
    dossier,
  };
  let saved: Project;
  if (input.isNew || !input.projectId) {
    saved = await api.post<Project>('/projects', {
      ...body,
      requestKey: createRequestUuid(),
    });
  } else {
    let version = getProjectVersion(input.projectId);
    if (!version) {
      const current = await fetchProjectById(api, input.projectId);
      version = current.version;
    }
    saved = await api.patch<Project>(`/projects/${encodeURIComponent(input.projectId)}`, {
      ...body,
      version,
      archived: false,
      changeSummary: input.summary.trim() || 'Update project profile',
    });
  }
  const revs = await api.get<ProjectRevision[]>(
    `/projects/${encodeURIComponent(saved.id)}/revisions`
  );
  mergeProjectIntoWorkspace(saved, revs, session.id, session.displayName || 'Founder');
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
    queryClient.invalidateQueries({ queryKey: ['grants'] }),
  ]);
  return saved;
}

export async function auditConnectedProject(
  api: ConnectedClient,
  session: Session,
  queryClient: QueryClient,
  projectId: string,
  audit: ProjectProfileAuditRecord
): Promise<Project> {
  let version = getProjectVersion(projectId);
  if (!version) {
    const current = await fetchProjectById(api, projectId);
    version = current.version;
  }
  const updated = await api.auditProject(projectId, mapProfileAuditToPayload(audit, version));
  const revs = await api.get<ProjectRevision[]>(
    `/projects/${encodeURIComponent(updated.id)}/revisions`
  );
  mergeProjectIntoWorkspace(updated, revs, session.id, session.displayName || 'Founder');
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
    queryClient.invalidateQueries({ queryKey: ['grants'] }),
  ]);
  return updated;
}

export async function toggleConnectedArchiveProject(
  api: ConnectedClient,
  session: Session,
  queryClient: QueryClient,
  projectId: string,
  archived: boolean
): Promise<Project> {
  const current = await fetchProjectById(api, projectId);
  const version = getProjectVersion(projectId) ?? current.version;
  const updated = await api.patch<Project>(`/projects/${encodeURIComponent(projectId)}`, {
    name: current.name,
    description: current.description,
    region: current.region,
    legalEntity: current.legalEntity,
    projectType: current.projectType ?? 'startup',
    dossier: current.dossier,
    version,
    archived,
    changeSummary: archived ? 'Archived project' : 'Restored project',
  });
  setProjectVersion(updated.id, updated.version);
  const revs = await api.get<ProjectRevision[]>(
    `/projects/${encodeURIComponent(updated.id)}/revisions`
  );
  mergeProjectIntoWorkspace(updated, revs, session.id, session.displayName || 'Founder');
  await queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
  return updated;
}

export async function toggleConnectedSavedGrant(
  api: ConnectedClient,
  queryClient: QueryClient,
  grantId: string,
  currentlySaved: boolean
): Promise<boolean> {
  if (currentlySaved) {
    await api.unsaveGrant(grantId);
  } else {
    await api.saveGrant(grantId);
  }
  useWorkspaceStore.setState((state) => {
    const exists = state.savedGrantIds.includes(grantId);
    const savedGrantIds = currentlySaved
      ? state.savedGrantIds.filter((id) => id !== grantId)
      : exists
        ? state.savedGrantIds
        : [...state.savedGrantIds, grantId];
    return { savedGrantIds, hasUserWorkspaceAction: true };
  });
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
    queryClient.invalidateQueries({ queryKey: ['grants'] }),
  ]);
  return !currentlySaved;
}

export async function recordConnectedGrantVisit(
  api: ConnectedClient,
  queryClient: QueryClient,
  grantId: string,
  matchPct: number
): Promise<void> {
  if (!grantId || grantId === STANDALONE_GRANT_ID) return;
  await api.visitGrant(grantId, Math.max(0, Math.min(100, Math.round(matchPct))));
  useWorkspaceStore.setState((state) => ({
    visitedGrants: {
      ...state.visitedGrants,
      [grantId]: { matchPct, visitedAt: new Date().toISOString() },
    },
    hasUserWorkspaceAction: true,
  }));
  await queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
}

export async function createOrSelectConnectedAttempt(
  api: ConnectedClient,
  session: Session,
  queryClient: QueryClient,
  saveSession: (uid: string, next: Session) => Promise<void>,
  uid: string,
  input: {
    projectId: string;
    grantId: string;
    title?: string;
    templateKind?: ProjectKind;
    forceNew?: boolean;
  }
): Promise<{ application: ApplicationBundle; slotKey: string }> {
  const normalizedGrantId = input.grantId || STANDALONE_GRANT_ID;
  const state = useWorkspaceStore.getState();
  const targetProjectId = input.projectId || state.activeProjectId;
  if (!targetProjectId) {
    throw new ApiError(
      'Create a project profile before starting an application.',
      400,
      'VALIDATION'
    );
  }
  if (!input.forceNew) {
    const existing = state.workspace.applications.find(
      (app) => app.projectId === targetProjectId && app.grantId === normalizedGrantId
    );
    if (existing) {
      const slotKey = applicationWorkKey(state.workspace, existing);
      useWorkspaceStore.setState({
        activeChosenApplicationId: existing.id,
        hasUserWorkspaceAction: true,
      });
      useDraftStore.getState().setLastGrantId(normalizedGrantId);
      await persistConnectedPreferences(
        api,
        session,
        { activeProjectId: targetProjectId, activeChosenApplicationId: existing.id },
        saveSession,
        uid
      );
      return { application: existing, slotKey };
    }
  }
  const templateKind = input.templateKind ?? 'grant';
  const title =
    input.title?.trim() ||
    (normalizedGrantId === STANDALONE_GRANT_ID
      ? 'Standalone preparation draft'
      : `Application · ${normalizedGrantId}`);
  const created = await api.post<Attempt>('/attempts', {
    projectId: targetProjectId,
    grantId: normalizedGrantId === STANDALONE_GRANT_ID ? null : normalizedGrantId,
    requestKey: createRequestUuid(),
    title,
    templateKind,
  });
  setAttemptVersion(created.id, created.version);
  const bundle = mapBackendAttemptToBundle(created);
  let computedSlotKey = '';
  useWorkspaceStore.setState((prev) => {
    const nextApps = prev.workspace.applications.some((item) => item.id === bundle.id)
      ? prev.workspace.applications.map((item) => (item.id === bundle.id ? bundle : item))
      : [...prev.workspace.applications, bundle];
    const nextWorkspace: Workspace = { ...prev.workspace, applications: nextApps };
    computedSlotKey = applicationWorkKey(nextWorkspace, bundle);
    return {
      workspace: nextWorkspace,
      activeChosenApplicationId: bundle.id,
      userStartedApplicationIds: prev.userStartedApplicationIds.includes(bundle.id)
        ? prev.userStartedApplicationIds
        : [...prev.userStartedApplicationIds, bundle.id],
      hasUserWorkspaceAction: true,
    };
  });
  const workbench = mapBackendAttemptToWorkbench(created, [], []);
  useWorkbenchStore.setState((prev) => ({
    work: { ...prev.work, [computedSlotKey]: workbench },
  }));
  useDraftStore.getState().setLastGrantId(normalizedGrantId);
  await persistConnectedPreferences(
    api,
    session,
    { activeProjectId: targetProjectId, activeChosenApplicationId: bundle.id },
    saveSession,
    uid
  );
  await queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
  return { application: bundle, slotKey: computedSlotKey };
}

export async function syncConnectedAttemptProfile(
  api: ConnectedClient,
  queryClient: QueryClient,
  attemptId: string,
  profileVersion: number
): Promise<Attempt> {
  return enqueueAttemptMutation(attemptId, async () => {
    let version = getAttemptVersion(attemptId);
    const current = await api.attempt(attemptId);
    version = version ?? current.version;
    const updated = await api.patch<Attempt>(`/attempts/${encodeURIComponent(attemptId)}`, {
      version,
      title: current.title,
      sections: current.sections,
      budget: current.budget,
      outputs: current.outputs,
      exportNarrative: current.exportNarrative,
      profileVersion,
      commitSummary: `Pull project profile v${profileVersion}`,
    });
    setAttemptVersion(updated.id, updated.version);
    const bundle = mapBackendAttemptToBundle(updated);
    useWorkspaceStore.setState((prev) => ({
      workspace: {
        ...prev.workspace,
        applications: prev.workspace.applications.map((item) =>
          item.id === bundle.id ? bundle : item
        ),
      },
    }));
    await queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    return updated;
  });
}

export async function transitionConnectedAttemptStatus(
  api: ConnectedClient,
  queryClient: QueryClient,
  attemptId: string,
  status: WorkStatus,
  reference?: string
): Promise<Attempt> {
  return enqueueAttemptMutation(attemptId, async () => {
    const current = await api.attempt(attemptId);
    const version = getAttemptVersion(attemptId) ?? current.version;
    const updated = await api.post<Attempt>(`/attempts/${encodeURIComponent(attemptId)}/status`, {
      version,
      status,
      ...(reference ? { reference } : {}),
    });
    setAttemptVersion(updated.id, updated.version);
    const bundle = mapBackendAttemptToBundle(updated);
    useWorkspaceStore.setState((prev) => ({
      workspace: {
        ...prev.workspace,
        applications: prev.workspace.applications.map((item) =>
          item.id === bundle.id ? bundle : item
        ),
      },
      awardedApplicationIds:
        updated.status === 'awarded' && !prev.awardedApplicationIds.includes(updated.id)
          ? [...prev.awardedApplicationIds, updated.id]
          : prev.awardedApplicationIds,
    }));
    await queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    return updated;
  });
}

export function resolveAttemptIdForSlot(slotKey: string): string | null {
  const { workspace } = useWorkspaceStore.getState();
  const matched = workspace.applications.find(
    (app) =>
      applicationWorkKey(workspace, app) === slotKey ||
      workSlotKey(app.projectId, app.grantId) === slotKey
  );
  return matched?.id ?? null;
}

export async function syncConnectedAttemptWorkbench(
  api: ConnectedClient,
  queryClient: QueryClient,
  attemptId: string,
  slotKey: string,
  commitSummary = ''
): Promise<Attempt> {
  return enqueueAttemptMutation(attemptId, async () => {
    const { workspace } = useWorkspaceStore.getState();
    const bundle = workspace.applications.find((item) => item.id === attemptId);
    const work = useWorkbenchStore.getState().work[slotKey];
    const budgetRecord = useBudgetStore.getState().records[slotKey];
    const progressRecord = useProgressStore.getState().records[slotKey];
    const draftState = useDraftStore.getState().drafts[slotKey];
    const preflightRecords = useEligibilityPreflightStore.getState().records;

    const current = await api.attempt(attemptId);
    const version = getAttemptVersion(attemptId) ?? current.version;

    const mappedSections =
      work && work.sections.length > 0
        ? work.sections.map((section) => ({
            id: section.id,
            name: section.title,
            text: section.text,
            evidence: section.evidence,
            description: section.description,
            isCustom: section.isCustom,
          }))
        : current.sections;

    const outputs: OutputKind[] = work && work.outputs.length > 0 ? work.outputs : current.outputs;

    const budgetLines =
      budgetRecord && budgetRecord.items.length > 0
        ? budgetRecord.items
            .map((item) => {
              const qty = parsePositiveQuantity(item.quantity);
              const rate = parseNonNegativeAmount(item.unitRate);
              const amountMinor = qty !== null && rate !== null ? Math.round(qty * rate * 100) : 0;
              return {
                name: item.description.trim() || 'Budget item',
                amountMinor,
                currency: 'USD' as const,
              };
            })
            .filter((item) => item.name.length > 0)
        : current.budget;

    const matchingPreflight = bundle
      ? Object.values(preflightRecords)
          .filter((rec) => rec.projectId === bundle.projectId && rec.grantId === bundle.grantId)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
      : undefined;

    const workbenchMeta = {
      ...(current.workbenchMeta ?? {}),
      ...(work?.pitchSlides ? { pitchSlides: work.pitchSlides } : {}),
      ...(work?.requirementMappings ? { requirementMappings: work.requirementMappings } : {}),
      ...(budgetRecord
        ? {
            budgetConfig: {
              fundingCap: budgetRecord.fundingCap,
              overheadPctCap: budgetRecord.overheadPctCap,
              overheadAmount: budgetRecord.overheadAmount,
              items: budgetRecord.items,
            },
          }
        : {}),
      ...(matchingPreflight
        ? { preflight: matchingPreflight as unknown as Record<string, unknown> }
        : {}),
      ...(progressRecord
        ? {
            activityLog: progressRecord.activityLog as unknown as Record<string, unknown>[],
            exportedFormats: progressRecord.exportedFormats,
          }
        : {}),
      ...(draftState?.auditedSignature || work?.auditedSignature
        ? { auditedSignature: draftState?.auditedSignature ?? work?.auditedSignature ?? null }
        : {}),
    };

    const updated = await api.patch<Attempt>(`/attempts/${encodeURIComponent(attemptId)}`, {
      version,
      title: current.title,
      sections: mappedSections,
      budget: budgetLines,
      outputs,
      exportNarrative: draftState?.exportDocument ?? current.exportNarrative,
      templateKind: work?.kind ?? current.templateKind,
      templateApplied: work ? Boolean(work.templateApplied) : current.templateApplied,
      removedCatalogSections: work?.removedCatalogSections ?? current.removedCatalogSections,
      workbenchMeta,
      commitSummary,
    });
    setAttemptVersion(updated.id, updated.version);

    const nextBundle = mapBackendAttemptToBundle(updated);
    useWorkspaceStore.setState((prev) => ({
      workspace: {
        ...prev.workspace,
        applications: prev.workspace.applications.map((item) =>
          item.id === nextBundle.id ? nextBundle : item
        ),
      },
    }));

    if (commitSummary) {
      const [revs, audits] = await Promise.all([
        api.get<Revision[]>(`/attempts/${encodeURIComponent(attemptId)}/revisions`),
        api.get<Audit[]>(`/attempts/${encodeURIComponent(attemptId)}/audits`),
      ]);
      const refreshedWorkbench = mapBackendAttemptToWorkbench(updated, revs, audits);
      useWorkbenchStore.setState((prev) => ({
        work: {
          ...prev.work,
          [slotKey]: refreshedWorkbench,
        },
      }));
    }

    const grantKey = updated.grantId ?? STANDALONE_GRANT_ID;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
      queryClient.invalidateQueries({ queryKey: queryKeys.draft(grantKey) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.audit(grantKey, slotKey) }),
    ]);
    return updated;
  });
}

export async function restoreConnectedAttemptVersion(
  api: ConnectedClient,
  queryClient: QueryClient,
  attemptId: string,
  slotKey: string,
  revisionNumber: number
): Promise<Attempt> {
  return enqueueAttemptMutation(attemptId, async () => {
    const current = await api.attempt(attemptId);
    const version = getAttemptVersion(attemptId) ?? current.version;
    const restored = await api.post<Attempt>(
      `/attempts/${encodeURIComponent(attemptId)}/revisions/${revisionNumber}/restore`,
      { version }
    );
    setAttemptVersion(restored.id, restored.version);

    const [revs, audits] = await Promise.all([
      api.get<Revision[]>(`/attempts/${encodeURIComponent(attemptId)}/revisions`),
      api.get<Audit[]>(`/attempts/${encodeURIComponent(attemptId)}/audits`),
    ]);
    const refreshedWorkbench = mapBackendAttemptToWorkbench(restored, revs, audits);
    const nextBundle = mapBackendAttemptToBundle(restored);
    useWorkspaceStore.setState((prev) => ({
      workspace: {
        ...prev.workspace,
        applications: prev.workspace.applications.map((item) =>
          item.id === nextBundle.id ? nextBundle : item
        ),
      },
    }));
    useWorkbenchStore.setState((prev) => ({
      work: { ...prev.work, [slotKey]: refreshedWorkbench },
    }));

    const grantKey = restored.grantId ?? STANDALONE_GRANT_ID;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
      queryClient.invalidateQueries({ queryKey: queryKeys.draft(grantKey) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.audit(grantKey, slotKey) }),
    ]);
    return restored;
  });
}

export async function updateConnectedWorkplanTask(
  api: ConnectedClient,
  attemptId: string,
  slotKey: string,
  taskKey: 'sections' | 'audit' | 'budget' | 'export' | 'submission',
  status: 'open' | 'verified' | 'marked_done'
): Promise<WorkplanTask[]> {
  const tasks = await api.post<WorkplanTask[]>(
    `/attempts/${encodeURIComponent(attemptId)}/tasks/${encodeURIComponent(taskKey)}`,
    { status }
  );
  const attempt = await api.attempt(attemptId);
  const record = mapTasksToProgressRecord(slotKey, attempt, tasks);
  useProgressStore.setState((prev) => ({
    records: {
      ...prev.records,
      [slotKey]: {
        ...(prev.records[slotKey] ?? record),
        taskOverrides: record.taskOverrides,
        updatedAt: new Date().toISOString(),
      },
    },
    hasSaved: true,
  }));
  return tasks;
}

export async function verifyConnectedBountyLink(
  api: ConnectedClient,
  url: string
): Promise<SourceLinkVerificationResult> {
  const res = await api.post<{
    status: 'confirmed' | 'unconfirmed' | 'blocked';
    confirmed: boolean;
    normalizedUrl: string | null;
    priority: 'medium' | 'higher';
    priorityTag: '#medium-priority' | '#higher-priority';
    badgeLabel: string;
    message: string;
  }>('/bounties/verify-link', { url });
  return {
    status:
      res.status === 'confirmed'
        ? 'confirmed'
        : res.status === 'unconfirmed'
          ? 'format-valid'
          : 'invalid-syntax',
    normalizedUrl: res.normalizedUrl ?? undefined,
    priority: res.priority,
    priorityTag: res.priorityTag,
    badgeLabel: res.badgeLabel,
    message: res.message,
  };
}

export async function saveConnectedBounty(
  api: ConnectedClient,
  input: BountyFormInput,
  mode: 'draft' | 'submit',
  existingId?: string
): Promise<{ entry: SourceSuggestion }> {
  const formattedLocation =
    input.regionChoice !== undefined
      ? formatBountyLocation(input.regionChoice, input.cityStateChoice, input.locationReasoning)
      : input.region.trim();
  const cleanUrl = input.url.trim();
  const { priorityTag } = classifySourceUrlPriority(cleanUrl);
  const payloadBase = {
    title: input.title.trim(),
    url: cleanUrl,
    region: formattedLocation,
    prizePool: input.prizePool.trim(),
    mission: input.mission.trim(),
    note: input.note.trim(),
    linkConfirmed: Boolean(input.linkConfirmed),
    priorityTag,
  };
  let saved: Bounty;
  if (existingId) {
    let version = getBountyVersion(existingId);
    if (!version) {
      const list = await api.get<Bounty[]>('/bounties');
      version = list.find((item) => item.id === existingId)?.version ?? 1;
    }
    saved = await api.patch<Bounty>(`/bounties/${encodeURIComponent(existingId)}`, {
      ...payloadBase,
      version,
      submit: mode === 'submit',
    });
  } else {
    saved = await api.post<Bounty>('/bounties', {
      ...payloadBase,
      requestKey: createRequestUuid(),
      mode,
    });
  }
  setBountyVersion(saved.id, saved.version);
  const entry = mapBackendBountyToSourceSuggestion(saved);
  useSourceSuggestionStore.setState((prev) => {
    const exists = prev.entries.some((item) => item.id === entry.id);
    return {
      entries: exists
        ? prev.entries.map((item) => (item.id === entry.id ? entry : item))
        : [entry, ...prev.entries],
    };
  });
  return { entry };
}

export async function moderateConnectedBounty(
  api: ConnectedClient,
  bountyId: string,
  decision: 'accepted' | 'changes-requested' | 'declined',
  note: string
): Promise<SourceSuggestion> {
  const statusMap = {
    accepted: 'approved',
    declined: 'rejected',
    'changes-requested': 'changes_requested',
  } as const;
  let version = getBountyVersion(bountyId);
  if (!version) {
    const queue = await api.get<Bounty[]>('/staff/bounties');
    version = queue.find((item) => item.id === bountyId)?.version ?? 1;
  }
  const updated = await api.post<Bounty>(`/staff/bounties/${encodeURIComponent(bountyId)}/review`, {
    version,
    status: statusMap[decision],
    note: note.trim() || 'Reviewed by staff',
  });
  setBountyVersion(updated.id, updated.version);
  const entry = mapBackendBountyToSourceSuggestion(updated);
  useSourceSuggestionStore.setState((prev) => ({
    entries: prev.entries.map((item) => (item.id === entry.id ? entry : item)),
  }));
  return entry;
}
