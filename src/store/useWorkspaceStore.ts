import { create } from 'zustand';
import { createDevicePersistence, type PersistenceStatus } from './devicePersistence';
import { getDeviceStorage } from './deviceStorage';
import { DEFAULT_REQUIRED_SECTIONS } from '@/config/constants';
import { ENV } from '@/config/env';
import { isWorkSlotReadyToFinish } from '@/utils/drafting';
import { acknowledgeNotificationId, isNotificationReadIdList } from '@/utils/notifications';
import type { VisitedGrantRecord } from '@/utils/dashboardStats';
import { useWorkbenchStore } from './useWorkbenchStore';
import {
  buildInitialWorkspace,
  INITIAL_ADMIN_QUEUE,
  isStringIdList,
  isVisitedGrantMap,
  sanitizeProjectRoles,
  VALID_ROLES,
  type PersistedSlice,
} from './workspaceSeeds';
import type {
  AdminAuditEntry,
  AdminQueueItem,
  ApplicationBundle,
  CoWorkRole,
  OutputKind,
  ProjectKind,
  ProjectProfileAuditRecord,
} from '@/types/workspace';
import {
  addApplication,
  createDraftApplication,
  archiveProject,
  auditProjectProfile,
  canRolePerform,
  isProfileAuditMap,
  pullProfileRevision,
  saveProject,
  selectProfileRevision,
  applicationWorkKey,
  type Workspace,
} from '@/utils/workspace';

const STORAGE_KEY = 'grantum.workspace.v1';

const persistence = createDevicePersistence<PersistedSlice>(
  STORAGE_KEY,
  getDeviceStorage(),
  (value): value is PersistedSlice => {
    const data = value as PersistedSlice | null;
    return Boolean(
      data &&
      Array.isArray(data.workspace?.projects) &&
      data.workspace.projects.length &&
      Array.isArray(data.workspace.revisions) &&
      Array.isArray(data.workspace.applications) &&
      typeof data.activeProjectId === 'string' &&
      typeof data.nickname === 'string' &&
      typeof data.digestEnabled === 'boolean' &&
      VALID_ROLES.has(data.activeRole)
    );
  }
);

export interface WorkspaceStoreState {
  workspace: Workspace;
  activeProjectId: string;
  activeRole: CoWorkRole;
  projectRoles: Record<string, CoWorkRole>;
  userId: string;
  nickname: string;
  digestEnabled: boolean;
  launchTourCompleted: boolean;
  supportPromptDismissedAt: string | null;
  supportPromptSeenInSession: boolean;
  readNotificationIds: string[];
  persistenceStatus: PersistenceStatus;
  hydrated: boolean;
  adminQueue: AdminQueueItem[];
  adminAuditLog: AdminAuditEntry[];
  profileAudits: Record<string, ProjectProfileAuditRecord>;
  savedGrantIds: string[];
  visitedGrants: Record<string, VisitedGrantRecord>;
  userStartedApplicationIds: string[];
  activeChosenApplicationId: string | null;
  awardedApplicationIds: string[];
  hasUserWorkspaceAction: boolean;
  toggleSavedGrant: (grantId: string) => void;
  recordGrantVisit: (grantId: string, matchPct: number) => void;
  selectActiveApplication: (applicationId: string) => void;
  markWorkSlotAwarded: (applicationId: string) => void;
  setActiveProject: (projectId: string) => void;
  saveProjectProfile: (input: {
    projectId: string;
    name: string;
    kind: ProjectKind;
    summary: string;
    fields: Record<string, string>;
  }) => void;
  runProfileAudit: (input: {
    projectId: string;
    name: string;
    kind: ProjectKind;
    fields: Record<string, string>;
  }) => ProjectProfileAuditRecord;
  toggleArchiveProject: (projectId: string) => void;
  ensureWorkSlot: (projectId: string, grantId: string, outputs?: OutputKind[]) => ApplicationBundle;
  createWorkAttempt: (projectId: string, grantId: string) => ApplicationBundle;
  pullWorkSlotProfile: (applicationId: string) => void;
  setWorkSlotProfileRevision: (applicationId: string, revisionId: string) => void;
  markWorkSlotSubmitted: (applicationId: string, receiptReference: string) => void;
  setWorkSlotReviewStatus: (
    applicationId: string,
    status: 'drafting' | 'review' | 'ready',
    requiredSections?: readonly string[]
  ) => void;
  setRole: (role: CoWorkRole) => void;
  setProjectRole: (projectId: string, role: CoWorkRole) => void;
  setPersonalSettings: (nickname: string, digestEnabled: boolean) => void;
  completeLaunchTour: () => void;
  setLaunchTourEnabled: (enabled: boolean) => void;
  markSupportPromptSeenInSession: () => void;
  resetSupportPromptSession: () => void;
  dismissSupportPrompt: (nowIso?: string) => void;
  restoreSupportPrompt: () => void;
  acknowledgeNotification: (eventId: string) => void;
  resolveAdminQueueItem: (id: string, status: 'approved' | 'rejected' | 'retried') => void;
}

const initialLoad = { slice: persistence.initial };
const seedWorkspace = initialLoad.slice?.workspace ?? buildInitialWorkspace();

export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => {
  const persistState = (next: Partial<PersistedSlice>) => {
    const current = get();
    const merged: PersistedSlice = {
      workspace: next.workspace ?? current.workspace,
      activeProjectId: next.activeProjectId ?? current.activeProjectId,
      activeRole: next.activeRole ?? current.activeRole,
      projectRoles: next.projectRoles ?? current.projectRoles,
      nickname: next.nickname ?? current.nickname,
      digestEnabled: next.digestEnabled ?? current.digestEnabled,
      launchTourCompleted: next.launchTourCompleted ?? current.launchTourCompleted,
      supportPromptDismissedAt:
        next.supportPromptDismissedAt !== undefined
          ? next.supportPromptDismissedAt
          : current.supportPromptDismissedAt,
      readNotificationIds: next.readNotificationIds ?? current.readNotificationIds,
      adminQueue: next.adminQueue ?? current.adminQueue,
      adminAuditLog: next.adminAuditLog ?? current.adminAuditLog,
      profileAudits: next.profileAudits ?? current.profileAudits,
      savedGrantIds: next.savedGrantIds ?? current.savedGrantIds,
      visitedGrants: next.visitedGrants ?? current.visitedGrants,
      userStartedApplicationIds:
        next.userStartedApplicationIds ?? current.userStartedApplicationIds,
      activeChosenApplicationId:
        next.activeChosenApplicationId !== undefined
          ? next.activeChosenApplicationId
          : current.activeChosenApplicationId,
      awardedApplicationIds: next.awardedApplicationIds ?? current.awardedApplicationIds,
      hasUserWorkspaceAction: next.hasUserWorkspaceAction ?? current.hasUserWorkspaceAction,
    };
    return persistence.save(merged, (persistenceStatus) => set({ persistenceStatus }));
  };

  const createAttempt = (projectId: string, grantId: string, outputs: OutputKind[]) => {
    const state = get();
    const project = state.workspace.projects.find(
      (item) => item.id === projectId && !item.archivedAt
    );
    if (!project) throw new Error('Choose an active project.');
    const newApp = createDraftApplication({
      id: `app-${project.id}-g${grantId}-${state.workspace.applications.length + 1}`,
      grantId,
      project,
      outputs,
      updatedAt: new Date().toISOString(),
    });
    const nextWorkspace = addApplication(state.workspace, newApp);
    const nextStarted = state.userStartedApplicationIds.includes(newApp.id)
      ? state.userStartedApplicationIds
      : [...state.userStartedApplicationIds, newApp.id];
    const persistenceStatus = persistState({
      workspace: nextWorkspace,
      userStartedApplicationIds: nextStarted,
      activeChosenApplicationId: newApp.id,
      hasUserWorkspaceAction: true,
    });
    set({
      workspace: nextWorkspace,
      userStartedApplicationIds: nextStarted,
      activeChosenApplicationId: newApp.id,
      hasUserWorkspaceAction: true,
      persistenceStatus,
    });
    return newApp;
  };

  return {
    workspace: seedWorkspace,
    activeProjectId: initialLoad.slice?.activeProjectId ?? 'project-1',
    activeRole: initialLoad.slice?.activeRole ?? 'owner',
    projectRoles: sanitizeProjectRoles(
      initialLoad.slice?.projectRoles,
      seedWorkspace.projects,
      initialLoad.slice?.activeRole ?? 'owner'
    ),
    userId: 'usr_94f8a2c1',
    nickname: initialLoad.slice?.nickname ?? 'Founder Lead',
    digestEnabled: initialLoad.slice?.digestEnabled ?? true,
    launchTourCompleted: initialLoad.slice?.launchTourCompleted === true,
    supportPromptDismissedAt: initialLoad.slice?.supportPromptDismissedAt ?? null,
    supportPromptSeenInSession: false,
    readNotificationIds: isNotificationReadIdList(initialLoad.slice?.readNotificationIds)
      ? initialLoad.slice.readNotificationIds
      : [],
    persistenceStatus: persistence.status,
    hydrated: persistence.hydrated,
    adminQueue:
      ENV.DATA_SOURCE === 'mock' ? (initialLoad.slice?.adminQueue ?? INITIAL_ADMIN_QUEUE) : [],
    adminAuditLog:
      ENV.DATA_SOURCE === 'mock'
        ? (initialLoad.slice?.adminAuditLog ?? [
            {
              id: 'audit-init',
              timestamp: '2026-11-12T08:00:00Z',
              actor: 'Operations staff',
              action: 'Loaded staff queue',
              targetTitle: 'System Queue',
            },
          ])
        : [],
    profileAudits: isProfileAuditMap(initialLoad.slice?.profileAudits)
      ? initialLoad.slice.profileAudits
      : {},
    savedGrantIds: isStringIdList(initialLoad.slice?.savedGrantIds)
      ? initialLoad.slice.savedGrantIds
      : [],
    visitedGrants: isVisitedGrantMap(initialLoad.slice?.visitedGrants)
      ? initialLoad.slice.visitedGrants
      : {},
    userStartedApplicationIds: isStringIdList(initialLoad.slice?.userStartedApplicationIds)
      ? initialLoad.slice.userStartedApplicationIds
      : [],
    activeChosenApplicationId:
      typeof initialLoad.slice?.activeChosenApplicationId === 'string'
        ? initialLoad.slice.activeChosenApplicationId
        : null,
    awardedApplicationIds: isStringIdList(initialLoad.slice?.awardedApplicationIds)
      ? initialLoad.slice.awardedApplicationIds
      : [],
    hasUserWorkspaceAction: initialLoad.slice?.hasUserWorkspaceAction === true,

    toggleSavedGrant: (grantId) =>
      set((state) => {
        const cleanId = grantId.trim();
        if (!cleanId) return state;
        const nextSaved = state.savedGrantIds.includes(cleanId)
          ? state.savedGrantIds.filter((id) => id !== cleanId)
          : [...state.savedGrantIds, cleanId];
        const persistenceStatus = persistState({
          savedGrantIds: nextSaved,
          hasUserWorkspaceAction: true,
        });
        return { savedGrantIds: nextSaved, hasUserWorkspaceAction: true, persistenceStatus };
      }),

    recordGrantVisit: (grantId, matchPct) =>
      set((state) => {
        const cleanId = grantId.trim();
        if (!cleanId) return state;
        const normalizedPct = Number.isFinite(matchPct)
          ? Math.max(0, Math.min(100, Math.round(matchPct)))
          : 0;
        const prev = state.visitedGrants[cleanId];
        const nextVisited = {
          ...state.visitedGrants,
          [cleanId]: {
            matchPct: prev ? Math.max(prev.matchPct, normalizedPct) : normalizedPct,
            visitedAt: new Date().toISOString(),
          },
        };
        const persistenceStatus = persistState({ visitedGrants: nextVisited });
        return { visitedGrants: nextVisited, persistenceStatus };
      }),

    selectActiveApplication: (applicationId) =>
      set((state) => {
        const cleanId = applicationId.trim();
        if (!cleanId || !state.workspace.applications.some((app) => app.id === cleanId)) {
          return state;
        }
        const nextStarted = state.userStartedApplicationIds.includes(cleanId)
          ? state.userStartedApplicationIds
          : [...state.userStartedApplicationIds, cleanId];
        if (
          state.activeChosenApplicationId === cleanId &&
          nextStarted === state.userStartedApplicationIds &&
          state.hasUserWorkspaceAction
        ) {
          return state;
        }
        const persistenceStatus = persistState({
          activeChosenApplicationId: cleanId,
          userStartedApplicationIds: nextStarted,
          hasUserWorkspaceAction: true,
        });
        return {
          activeChosenApplicationId: cleanId,
          userStartedApplicationIds: nextStarted,
          hasUserWorkspaceAction: true,
          persistenceStatus,
        };
      }),

    markWorkSlotAwarded: (applicationId) =>
      set((state) => {
        const cleanId = applicationId.trim();
        if (!cleanId || state.awardedApplicationIds.includes(cleanId)) return state;
        const nextAwarded = [...state.awardedApplicationIds, cleanId];
        const persistenceStatus = persistState({
          awardedApplicationIds: nextAwarded,
          hasUserWorkspaceAction: true,
        });
        return {
          awardedApplicationIds: nextAwarded,
          hasUserWorkspaceAction: true,
          persistenceStatus,
        };
      }),

    setActiveProject: (projectId) =>
      set((state) => {
        const cleanId = projectId.trim();
        if (!state.workspace.projects.some((project) => project.id === cleanId)) return state;
        const activeRole = state.projectRoles[cleanId] ?? 'owner';
        const persistenceStatus = persistState({
          activeProjectId: cleanId,
          activeRole,
          hasUserWorkspaceAction: true,
        });
        return {
          activeProjectId: cleanId,
          activeRole,
          hasUserWorkspaceAction: true,
          persistenceStatus,
        };
      }),

    saveProjectProfile: (input) =>
      set((state) => {
        const projectId = input.projectId.trim();
        if (!projectId) throw new Error('Project ID is required.');
        const existing = state.workspace.projects.some((p) => p.id === projectId);
        const targetRole = existing ? (state.projectRoles[projectId] ?? 'owner') : state.activeRole;
        const requiredAction = existing ? 'edit' : 'manage-project';
        if (!canRolePerform(targetRole, requiredAction)) {
          throw new Error(
            existing
              ? 'Your project role cannot edit this project profile.'
              : 'Only a project owner can create new project slots.'
          );
        }
        const revCount =
          state.workspace.revisions.filter((r) => r.projectId === projectId).length + 1;
        const revisionId = `rev-${projectId}-v${revCount}`;
        const nextWorkspace = saveProject(state.workspace, {
          projectId,
          revisionId,
          name: input.name,
          kind: input.kind,
          authorId: state.nickname || 'Founder Lead',
          createdAt: new Date().toISOString(),
          summary: input.summary,
          fields: input.fields,
        });
        if (nextWorkspace === state.workspace) return state;
        const nextProjectRoles = existing
          ? state.projectRoles
          : { ...state.projectRoles, [projectId]: 'owner' as CoWorkRole };
        const nextRole = nextProjectRoles[projectId] ?? 'owner';
        const persistenceStatus = persistState({
          workspace: nextWorkspace,
          activeProjectId: projectId,
          activeRole: nextRole,
          projectRoles: nextProjectRoles,
          hasUserWorkspaceAction: true,
        });
        return {
          workspace: nextWorkspace,
          activeProjectId: projectId,
          activeRole: nextRole,
          projectRoles: nextProjectRoles,
          hasUserWorkspaceAction: true,
          persistenceStatus,
        };
      }),

    runProfileAudit: (input) => {
      const state = get();
      const projectId = input.projectId.trim();
      if (!projectId) throw new Error('Project ID is required.');
      const existing = state.workspace.projects.find((p) => p.id === projectId);
      if (!existing) throw new Error('Save the project before auditing this profile.');
      if (existing.archivedAt) {
        throw new Error('Restore the project before auditing this profile.');
      }
      const targetRole = state.projectRoles[projectId] ?? 'owner';
      if (!canRolePerform(targetRole, 'review')) {
        throw new Error('Your project role cannot audit this project profile.');
      }
      const record = auditProjectProfile({
        projectId,
        revisionId: existing.currentRevisionId,
        name: input.name,
        kind: input.kind,
        fields: input.fields,
        actor: state.nickname || 'Founder Lead',
        auditedAt: new Date().toISOString(),
      });
      const nextAudits: Record<string, ProjectProfileAuditRecord> = {
        ...state.profileAudits,
        [projectId]: record,
      };
      const keys = Object.keys(nextAudits);
      if (keys.length > 100) {
        const dropKeys = keys
          .filter((key) => key !== projectId)
          .sort((a, b) =>
            (nextAudits[a].auditedAt || '').localeCompare(nextAudits[b].auditedAt || '')
          )
          .slice(0, keys.length - 100);
        for (const key of dropKeys) delete nextAudits[key];
      }
      const persistenceStatus = persistState({
        profileAudits: nextAudits,
        hasUserWorkspaceAction: true,
      });
      set({ profileAudits: nextAudits, hasUserWorkspaceAction: true, persistenceStatus });
      return record;
    },

    toggleArchiveProject: (projectId) =>
      set((state) => {
        const cleanId = projectId.trim();
        const project = state.workspace.projects.find((p) => p.id === cleanId);
        if (!project) return state;
        if (!canRolePerform(state.projectRoles[cleanId] ?? 'owner', 'manage-project')) {
          throw new Error('Only a project owner can archive or restore project slots.');
        }
        const nextArchived = project.archivedAt ? null : new Date().toISOString();
        const nextWorkspace = archiveProject(state.workspace, cleanId, nextArchived);
        const activeCandidates = nextWorkspace.projects.filter((p) => !p.archivedAt);
        const nextActive =
          state.activeProjectId === cleanId && nextArchived
            ? (activeCandidates[0]?.id ?? state.activeProjectId)
            : state.activeProjectId;
        const persistenceStatus = persistState({
          workspace: nextWorkspace,
          activeProjectId: nextActive,
          activeRole: state.projectRoles[nextActive] ?? 'owner',
        });
        return {
          workspace: nextWorkspace,
          activeProjectId: nextActive,
          activeRole: state.projectRoles[nextActive] ?? 'owner',
          persistenceStatus,
        };
      }),

    ensureWorkSlot: (projectId, grantId, outputs = ['application', 'pitch-deck']) => {
      const state = get();
      const existing = state.workspace.applications.find(
        (app) => app.projectId === projectId && app.grantId === grantId
      );
      if (existing) return existing;
      const targetProject =
        state.workspace.projects.find(
          (project) => project.id === projectId && !project.archivedAt
        ) ?? state.workspace.projects.find((project) => !project.archivedAt);
      if (!targetProject) throw new Error('Restore a project before starting an application.');
      const targetAttempt = state.workspace.applications.find(
        (app) => app.projectId === targetProject.id && app.grantId === grantId
      );
      return targetAttempt ?? createAttempt(targetProject.id, grantId, outputs);
    },

    createWorkAttempt: (projectId, grantId) => {
      if (ENV.DATA_SOURCE !== 'mock') {
        throw new Error('Additional applications require a connected application service.');
      }
      if (!canRolePerform(get().projectRoles[projectId] ?? 'owner', 'edit')) {
        throw new Error('Your project role cannot start an application.');
      }
      return createAttempt(projectId, grantId, ['application', 'pitch-deck']);
    },

    pullWorkSlotProfile: (applicationId) =>
      set((state) => {
        const target = state.workspace.applications.find((app) => app.id === applicationId);
        if (target && !canRolePerform(state.projectRoles[target.projectId] ?? 'owner', 'edit')) {
          throw new Error('Your project role cannot sync profile revisions into this work slot.');
        }
        const nextWorkspace = pullProfileRevision(
          state.workspace,
          applicationId,
          new Date().toISOString()
        );
        const persistenceStatus = persistState({
          workspace: nextWorkspace,
          hasUserWorkspaceAction: true,
        });
        return { workspace: nextWorkspace, hasUserWorkspaceAction: true, persistenceStatus };
      }),

    setWorkSlotProfileRevision: (applicationId, revisionId) =>
      set((state) => {
        const target = state.workspace.applications.find((app) => app.id === applicationId);
        if (target && !canRolePerform(state.projectRoles[target.projectId] ?? 'owner', 'edit')) {
          throw new Error('Your project role cannot select profile revisions in this work slot.');
        }
        const nextWorkspace = selectProfileRevision(
          state.workspace,
          applicationId,
          revisionId,
          new Date().toISOString()
        );
        if (nextWorkspace === state.workspace) return state;
        const persistenceStatus = persistState({
          workspace: nextWorkspace,
          hasUserWorkspaceAction: true,
        });
        return { workspace: nextWorkspace, hasUserWorkspaceAction: true, persistenceStatus };
      }),

    markWorkSlotSubmitted: (applicationId, receiptReference) =>
      set((state) => {
        const target = state.workspace.applications.find((app) => app.id === applicationId);
        if (!target) throw new Error('Application work slot not found.');
        if (target.submittedSnapshot || target.status === 'submitted') {
          throw new Error('A receipt is already recorded for this application.');
        }
        if (target.status === 'archived')
          throw new Error('Archived applications cannot record a receipt.');
        if (!canRolePerform(state.projectRoles[target.projectId] ?? 'owner', 'submit')) {
          throw new Error('Only the project owner can record a submission receipt.');
        }
        const receipt = receiptReference.trim();
        if (!receipt) throw new Error('Enter a submission receipt reference.');
        const now = new Date().toISOString();
        const nextWorkspace: Workspace = {
          ...state.workspace,
          applications: state.workspace.applications.map((app) =>
            app.id === applicationId
              ? {
                  ...app,
                  status: 'submitted',
                  updatedAt: now,
                  submittedSnapshot: {
                    profileRevisionId: app.profileRevisionId,
                    artifactRevisionIds: app.artifacts.map((a) => a.revisionId),
                    submittedAt: now,
                    receiptReference: receipt,
                  },
                }
              : app
          ),
        };
        const persistenceStatus = persistState({
          workspace: nextWorkspace,
          hasUserWorkspaceAction: true,
        });
        return { workspace: nextWorkspace, hasUserWorkspaceAction: true, persistenceStatus };
      }),

    setWorkSlotReviewStatus: (applicationId, nextStatus, requiredSections) =>
      set((state) => {
        if (!['drafting', 'review', 'ready'].includes(nextStatus)) {
          throw new Error('Unsupported review status.');
        }
        const target = state.workspace.applications.find((app) => app.id === applicationId);
        if (!target) throw new Error('Application work slot not found.');
        if (target.status === 'submitted' || target.submittedSnapshot !== null) {
          throw new Error('Submitted applications are locked to their receipt snapshot.');
        }
        if (target.status === 'archived') {
          throw new Error('Archived applications cannot change review status.');
        }
        const action = nextStatus === 'drafting' ? 'edit' : 'review';
        if (!canRolePerform(state.projectRoles[target.projectId] ?? 'owner', action)) {
          throw new Error('Your project role cannot change this review status.');
        }
        if (nextStatus === 'ready') {
          const slot = applicationWorkKey(state.workspace, target);
          const work = useWorkbenchStore.getState().work[slot];
          const expectedRequired =
            requiredSections && requiredSections.length > 0
              ? requiredSections
              : DEFAULT_REQUIRED_SECTIONS;
          if (!isWorkSlotReadyToFinish(work, expectedRequired)) {
            throw new Error('Write each draft section before marking the application ready.');
          }
        }
        if (target.status === nextStatus) return state;
        const now = new Date().toISOString();
        const nextWorkspace: Workspace = {
          ...state.workspace,
          applications: state.workspace.applications.map((app) =>
            app.id === applicationId ? { ...app, status: nextStatus, updatedAt: now } : app
          ),
        };
        const persistenceStatus = persistState({
          workspace: nextWorkspace,
          hasUserWorkspaceAction: true,
        });
        return { workspace: nextWorkspace, hasUserWorkspaceAction: true, persistenceStatus };
      }),

    setRole: (role) => get().setProjectRole(get().activeProjectId, role),
    setProjectRole: (projectId, role) =>
      set((state) => {
        if (ENV.DATA_SOURCE !== 'mock')
          throw new Error('Role changes require a connected team service.');
        const cleanId = projectId.trim();
        if (!state.workspace.projects.some((project) => project.id === cleanId))
          throw new Error('Project not found');
        if (!VALID_ROLES.has(role)) throw new Error('Invalid project role');
        const projectRoles = { ...state.projectRoles, [cleanId]: role };
        const activeRole = cleanId === state.activeProjectId ? role : state.activeRole;
        const persistenceStatus = persistState({ projectRoles, activeRole });
        return { projectRoles, activeRole, persistenceStatus };
      }),

    setPersonalSettings: (nickname, digestEnabled) =>
      set(() => {
        const cleanName = nickname.trim() || 'Founder Lead';
        const persistenceStatus = persistState({ nickname: cleanName, digestEnabled });
        return { nickname: cleanName, digestEnabled, persistenceStatus };
      }),

    completeLaunchTour: () =>
      set((state) => {
        if (state.launchTourCompleted) return state;
        const persistenceStatus = persistState({ launchTourCompleted: true });
        return { launchTourCompleted: true, persistenceStatus };
      }),

    setLaunchTourEnabled: (enabled) =>
      set((state) => {
        const launchTourCompleted = !enabled;
        if (state.launchTourCompleted === launchTourCompleted) return state;
        const persistenceStatus = persistState({ launchTourCompleted });
        return { launchTourCompleted, persistenceStatus };
      }),

    markSupportPromptSeenInSession: () =>
      set((state) =>
        state.supportPromptSeenInSession ? state : { supportPromptSeenInSession: true }
      ),

    resetSupportPromptSession: () => set({ supportPromptSeenInSession: false }),

    dismissSupportPrompt: (nowIso = new Date().toISOString()) =>
      set(() => {
        const persistenceStatus = persistState({ supportPromptDismissedAt: nowIso });
        return {
          supportPromptDismissedAt: nowIso,
          supportPromptSeenInSession: true,
          persistenceStatus,
        };
      }),

    restoreSupportPrompt: () =>
      set(() => {
        const persistenceStatus = persistState({ supportPromptDismissedAt: null });
        return {
          supportPromptDismissedAt: null,
          supportPromptSeenInSession: false,
          persistenceStatus,
        };
      }),

    acknowledgeNotification: (eventId) =>
      set((state) => {
        const clean = eventId.trim();
        if (!clean || state.readNotificationIds.includes(clean)) return state;
        const nextIds = acknowledgeNotificationId(state.readNotificationIds, clean);
        const persistenceStatus = persistState({ readNotificationIds: nextIds });
        return { readNotificationIds: nextIds, persistenceStatus };
      }),

    resolveAdminQueueItem: (id, status) =>
      set((state) => {
        if (ENV.DATA_SOURCE !== 'mock')
          throw new Error('Staff actions require an authenticated staff service.');
        const target = state.adminQueue.find((item) => item.id === id);
        if (!target || target.status !== 'pending') return state;
        if (
          target.category === 'failed-job'
            ? status !== 'retried'
            : !['approved', 'rejected'].includes(status)
        ) {
          throw new Error('This action is not available for the selected queue item.');
        }
        const now = new Date().toISOString();
        const nextQueue = state.adminQueue.map((item) =>
          item.id === id ? { ...item, status, updatedAt: now, actor: state.nickname } : item
        );
        const entry: AdminAuditEntry = {
          id: `audit-${state.adminAuditLog.length + 1}`,
          timestamp: now,
          actor: `${state.nickname} (staff)`,
          action: `Marked queue item as ${status.toUpperCase()}`,
          targetTitle: target.title,
        };
        const persistenceStatus = persistState({
          adminQueue: nextQueue,
          adminAuditLog: [entry, ...state.adminAuditLog],
        });
        return {
          adminQueue: nextQueue,
          adminAuditLog: [entry, ...state.adminAuditLog],
          persistenceStatus,
        };
      }),
  };
});

export async function hydrateWorkspace() {
  await persistence.hydrate((slice) => {
    useWorkspaceStore.setState({
      workspace: slice.workspace,
      activeProjectId: slice.activeProjectId,
      activeRole: slice.activeRole,
      nickname: slice.nickname,
      digestEnabled: slice.digestEnabled,
      launchTourCompleted: slice.launchTourCompleted === true,
      supportPromptDismissedAt: slice.supportPromptDismissedAt ?? null,
      readNotificationIds: isNotificationReadIdList(slice.readNotificationIds)
        ? slice.readNotificationIds
        : [],
      adminQueue:
        ENV.DATA_SOURCE === 'mock'
          ? (slice.adminQueue ?? useWorkspaceStore.getState().adminQueue)
          : [],
      adminAuditLog:
        ENV.DATA_SOURCE === 'mock'
          ? (slice.adminAuditLog ?? useWorkspaceStore.getState().adminAuditLog)
          : [],
      projectRoles: sanitizeProjectRoles(
        slice.projectRoles,
        slice.workspace.projects,
        slice.activeRole
      ),
      profileAudits: isProfileAuditMap(slice.profileAudits) ? slice.profileAudits : {},
      savedGrantIds: isStringIdList(slice.savedGrantIds) ? slice.savedGrantIds : [],
      visitedGrants: isVisitedGrantMap(slice.visitedGrants) ? slice.visitedGrants : {},
      userStartedApplicationIds: isStringIdList(slice.userStartedApplicationIds)
        ? slice.userStartedApplicationIds
        : [],
      activeChosenApplicationId:
        typeof slice.activeChosenApplicationId === 'string'
          ? slice.activeChosenApplicationId
          : null,
      awardedApplicationIds: isStringIdList(slice.awardedApplicationIds)
        ? slice.awardedApplicationIds
        : [],
      hasUserWorkspaceAction: slice.hasUserWorkspaceAction === true,
    });
  });
  useWorkspaceStore.setState({ hydrated: true, persistenceStatus: persistence.status });
}
