import type { FunnelStage } from '@/types/api';
import type { Grant } from '@/types/grant';
import type { ProjectProfile, ProfileRevision, ProjectProfileAuditRecord } from '@/types/workspace';
import type { DraftWorkbench } from './drafting';
import { normalizeSectionTitle } from './sectionCatalog';
import { applicationWorkKey, computeProfileReadiness, type Workspace } from './workspace';

export const DASHBOARD_STAGE_LABELS = [
  'Discovery',
  'Saved',
  'Draft',
  'Audit',
  'Ready',
  'Awarded',
] as const;

export interface VisitedGrantRecord {
  matchPct: number;
  visitedAt: string;
}

export function computeWorkbenchCompletionPct(
  work: Pick<DraftWorkbench, 'sections' | 'templateApplied' | 'removedCatalogSections'> | undefined,
  requiredSections: readonly string[] = []
): number {
  if (!work) return 0;
  const removedSet = new Set((work.removedCatalogSections ?? []).map(normalizeSectionTitle));
  const seen = new Set<string>();
  const activeTitles: string[] = [];

  if (!work.templateApplied) {
    for (const title of requiredSections) {
      const clean = title.trim();
      const norm = normalizeSectionTitle(clean);
      if (!clean || removedSet.has(norm) || seen.has(norm)) continue;
      seen.add(norm);
      activeTitles.push(clean);
    }
  }
  for (const section of work.sections) {
    const clean = section.title.trim();
    const norm = normalizeSectionTitle(clean);
    if (!clean || seen.has(norm)) continue;
    seen.add(norm);
    activeTitles.push(clean);
  }
  if (activeTitles.length === 0) return 0;

  const byNorm = new Map(
    work.sections.map((section) => [normalizeSectionTitle(section.title), section])
  );
  const filledCount = activeTitles.filter((title) => {
    const section = byNorm.get(normalizeSectionTitle(title));
    return Boolean(section && section.text.trim().length > 0);
  }).length;
  return Math.round((filledCount / activeTitles.length) * 100);
}

export function isCompleteProjectProfile(
  project: ProjectProfile,
  revision: ProfileRevision | undefined,
  auditRecord?: ProjectProfileAuditRecord
): boolean {
  if (project.archivedAt || !revision) return false;
  return computeProfileReadiness(project, revision, auditRecord).score === 100;
}

export function getCompleteProjectProfiles(
  workspace: Pick<Workspace, 'projects' | 'revisions'>,
  profileAudits: Readonly<Record<string, ProjectProfileAuditRecord>> = {}
): ProjectProfile[] {
  return workspace.projects.filter((project) => {
    const revision = workspace.revisions.find((rev) => rev.id === project.currentRevisionId);
    return isCompleteProjectProfile(project, revision, profileAudits[project.id]);
  });
}

export interface DeriveDashboardPipelineInput {
  workspace: Workspace;
  workbenchMap: Readonly<Record<string, DraftWorkbench>>;
  savedGrantIds: readonly string[];
  visitedGrants: Readonly<Record<string, VisitedGrantRecord>>;
  userStartedApplicationIds: readonly string[];
  awardedApplicationIds: readonly string[];
}

export function deriveDashboardPipeline(input: DeriveDashboardPipelineInput): FunnelStage[] {
  const discoveryCount = Object.values(input.visitedGrants).filter(
    (entry) => entry && Number.isFinite(entry.matchPct) && entry.matchPct > 75
  ).length;
  const savedCount = new Set(input.savedGrantIds).size;

  const startedIds = new Set(input.userStartedApplicationIds);
  const startedApps = input.workspace.applications.filter((app) => {
    if (startedIds.has(app.id)) return true;
    const key = applicationWorkKey(input.workspace, app);
    const work = input.workbenchMap[key];
    return Boolean(
      work &&
      (work.sections.some((section) => section.text.trim().length > 0) ||
        (work.auditHistory?.length ?? 0) > 0 ||
        work.submissions.length > 0)
    );
  });

  const draftCount = startedApps.length;
  const auditCount = startedApps.filter((app) => {
    const key = applicationWorkKey(input.workspace, app);
    const work = input.workbenchMap[key];
    if (!work) return false;
    return work.auditHistory?.at(-1)?.status === 'passed' || Boolean(work.auditedSignature);
  }).length;
  const readyCount = startedApps.filter(
    (app) => app.status === 'ready' || app.status === 'submitted' || app.submittedSnapshot !== null
  ).length;
  const awardedCount = new Set(input.awardedApplicationIds).size;

  return [
    { label: 'Discovery', count: discoveryCount },
    { label: 'Saved', count: savedCount },
    { label: 'Draft', count: draftCount },
    { label: 'Audit', count: auditCount },
    { label: 'Ready', count: readyCount },
    { label: 'Awarded', count: awardedCount },
  ];
}

export function hasAnyPipelineProgress(stages: readonly FunnelStage[]): boolean {
  return stages.some((stage) => stage.count > 0);
}

export interface ResolveActiveDashboardDraftInput {
  workspace: Workspace;
  workbenchMap: Readonly<Record<string, DraftWorkbench>>;
  activeChosenApplicationId: string | null;
  grants: readonly Grant[];
  defaultRequiredSections: readonly string[];
}

export interface ActiveDashboardDraft {
  applicationId: string;
  grantId: string;
  title: string;
  completionPct: number;
}

export function resolveActiveDashboardDraft(
  input: ResolveActiveDashboardDraftInput
): ActiveDashboardDraft | null {
  if (!input.activeChosenApplicationId) return null;
  const app = input.workspace.applications.find(
    (item) => item.id === input.activeChosenApplicationId
  );
  if (!app || !['drafting', 'review'].includes(app.status)) return null;
  const grant = input.grants.find((item) => item.id === app.grantId);
  const title = grant?.title ?? `Opportunity #${app.grantId}`;
  const key = applicationWorkKey(input.workspace, app);
  const work = input.workbenchMap[key];
  const completionPct = computeWorkbenchCompletionPct(work, input.defaultRequiredSections);
  return {
    applicationId: app.id,
    grantId: app.grantId,
    title,
    completionPct,
  };
}
