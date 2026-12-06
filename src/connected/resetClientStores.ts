import { ENV } from '@/config/env';
import { usePendingSyncStore } from './pendingDrafts';
import { resetConnectedServerVersions } from './serverVersions';
import { emptyWorkspace } from '@/utils/workspace';
import { useBudgetStore } from '@/store/useBudgetStore';
import { useDiscoveryFilterStore } from '@/store/useDiscoveryFilterStore';
import { useDraftStore } from '@/store/useDraftStore';
import { useEligibilityPreflightStore } from '@/store/useEligibilityPreflightStore';
import { useProgressStore } from '@/store/useProgressStore';
import { useSourceSuggestionStore } from '@/store/useSourceSuggestionStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';

const CONNECTED_STORAGE_KEYS = [
  'grantum.workspace.v1',
  'grantum.workbench.v1',
  'grantum.budget.v1',
  'grantum.progress.v1',
  'grantum.eligibilityPreflight.v1',
  'grantum.sourceSuggestions.v1',
] as const;

export function resetConnectedClientStores(uid?: string) {
  if (ENV.DATA_SOURCE !== 'api') return;

  const storeUserId = useWorkspaceStore.getState().userId;
  const activePendingUid = usePendingSyncStore.getState().activeUid;

  useWorkspaceStore.setState({
    workspace: emptyWorkspace(),
    activeProjectId: '',
    activeRole: 'owner',
    projectRoles: {},
    userId: '',
    nickname: '',
    digestEnabled: true,
    supportPromptDismissedAt: null,
    supportPromptSeenInSession: false,
    readNotificationIds: [],
    adminQueue: [],
    adminAuditLog: [],
    profileAudits: {},
    savedGrantIds: [],
    visitedGrants: {},
    userStartedApplicationIds: [],
    activeChosenApplicationId: null,
    awardedApplicationIds: [],
    hasUserWorkspaceAction: false,
  });
  useWorkbenchStore.setState({ work: {} });
  useBudgetStore.setState({ records: {}, hasSaved: false });
  useProgressStore.setState({ records: {}, hasSaved: false });
  useEligibilityPreflightStore.setState({ records: {}, chatSessions: {} });
  useSourceSuggestionStore.setState({ entries: [], submitting: false });
  useDiscoveryFilterStore.getState().reset();
  useDraftStore.setState({ drafts: {}, lastGrantId: null });
  const pendingStore = usePendingSyncStore.getState();
  for (const id of new Set([storeUserId, activePendingUid, uid].filter(Boolean) as string[])) {
    pendingStore.clearAllForUser(id);
  }
  resetConnectedServerVersions();

  if (typeof window !== 'undefined') {
    try {
      for (const key of CONNECTED_STORAGE_KEYS) {
        window.localStorage?.removeItem(key);
      }
    } catch {
      // Ignore storage quota/privacy restrictions when clearing cached slots.
    }
  }
}
