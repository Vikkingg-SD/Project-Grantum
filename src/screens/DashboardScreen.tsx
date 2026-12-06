import { useProfileReadiness } from '@/hooks/useProfileReadiness';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { ScrollView, View, StyleSheet } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import Bell from 'lucide-react-native/icons/bell';
import Filter from 'lucide-react-native/icons/funnel';
import { useConnectedSession } from '@/connected/ConnectedSessionProvider';
import {
  createOrSelectConnectedAttempt,
  persistConnectedPreferences,
  recordConnectedGrantVisit,
  toggleConnectedSavedGrant,
} from '@/connected/workspaceSync';
import { useAppNavigation } from '@/hooks/useAppNavigation';
import { useActiveGrantId } from '@/hooks/useActiveGrantId';
import { useWorkAttempt } from '@/hooks/useWorkAttempt';
import { ScreenContainer } from '@/components/templates/ScreenContainer';
import { EmptyStateLayout } from '@/components/templates/EmptyStateLayout';
import { ModalSheetLayout } from '@/components/templates/ModalSheetLayout';
import { AppText } from '@/components/atoms/AppText';
import { AppButton } from '@/components/atoms/AppButton';
import { AppInput } from '@/components/atoms/AppInput';
import { IconButton } from '@/components/atoms/IconButton';
import { StatusBadge } from '@/components/atoms/StatusBadge';
import { PressableBadge } from '@/components/molecules/PressableBadge';
import { CenteredHeading } from '@/components/molecules/CenteredHeading';
import { HeroContinueCard } from '@/components/molecules/HeroContinueCard';
import { PipelineFunnelBar } from '@/components/organisms/PipelineFunnelBar';
import { GrantDiscoveryGrid } from '@/components/organisms/GrantDiscoveryGrid';
import {
  GrantDetailModalSheet,
  type GrantDetailTab,
} from '@/components/organisms/GrantDetailModalSheet';
import { WorkspaceStudioBar } from '@/components/organisms/WorkspaceStudioBar';
import { DashboardHeader } from '@/components/organisms/DashboardHeader';
import { FeedbackAboutModal } from '@/components/organisms/FeedbackAboutModal';
import { SupportGrantumModal } from '@/components/organisms/SupportGrantumModal';
import { useGrants } from '@/api/hooks/useGrants';
import { useDashboardSummary } from '@/api/hooks/useDashboardSummary';
import { DEFAULT_REQUIRED_SECTIONS } from '@/config/constants';
import { ENV } from '@/config/env';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { useTheme } from '@/hooks/useTheme';
import { SPACING } from '@/config/theme';
import { DASHBOARD_COPY } from '@/config/copy';
import {
  deriveDashboardPipeline,
  hasAnyPipelineProgress,
  resolveActiveDashboardDraft,
} from '@/utils/dashboardStats';
import {
  countUnreadNotifications,
  deriveWorkspaceNotifications,
  formatNotificationBadge,
  isNotificationUnread,
  type WorkspaceNotificationEvent,
} from '@/utils/notifications';
import { matchTier } from '@/utils/scoring';
import { shouldShowSupportPopup } from '@/utils/supportPrompt';
import { evaluateGrantMatch } from '@/utils/grantMatching';
import { getProfileSyncLag } from '@/utils/workspace';
import type { Grant } from '@/types/grant';

export default function DashboardScreen() {
  const navigation = useAppNavigation();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isApiMode, api, session, firebaseUser, saveSession } = useConnectedSession();
  const profileReadiness = useProfileReadiness();
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [activityOpen, setActivityOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [actionError, setActionError] = useState('');
  const [focusNowMs, setFocusNowMs] = useState(() => Date.now());
  const grants = useGrants();
  const summary = useDashboardSummary();
  const workspace = useWorkspaceStore((state) => state.workspace);
  const nickname = useWorkspaceStore((state) => state.nickname);
  const savedGrantIds = useWorkspaceStore((state) => state.savedGrantIds);
  const visitedGrants = useWorkspaceStore((state) => state.visitedGrants);
  const userStartedApplicationIds = useWorkspaceStore((state) => state.userStartedApplicationIds);
  const activeChosenApplicationId = useWorkspaceStore((state) => state.activeChosenApplicationId);
  const awardedApplicationIds = useWorkspaceStore((state) => state.awardedApplicationIds);
  const toggleSavedGrant = useWorkspaceStore((state) => state.toggleSavedGrant);
  const recordGrantVisit = useWorkspaceStore((state) => state.recordGrantVisit);
  const selectActiveApplication = useWorkspaceStore((state) => state.selectActiveApplication);
  const workbenchMap = useWorkbenchStore((state) => state.work);
  const { projectId: activeProjectId, application: activeApplication } =
    useWorkAttempt(useActiveGrantId());
  const ensureWorkSlot = useWorkspaceStore((state) => state.ensureWorkSlot);
  const hydrated = useWorkspaceStore((state) => state.hydrated);
  const supportPromptDismissedAt = useWorkspaceStore((state) => state.supportPromptDismissedAt);
  const supportPromptSeenInSession = useWorkspaceStore((state) => state.supportPromptSeenInSession);
  const markSupportPromptSeenInSession = useWorkspaceStore(
    (state) => state.markSupportPromptSeenInSession
  );
  const dismissSupportPrompt = useWorkspaceStore((state) => state.dismissSupportPrompt);
  const readNotificationIds = useWorkspaceStore((state) => state.readNotificationIds);
  const acknowledgeNotification = useWorkspaceStore((state) => state.acknowledgeNotification);
  const [selectedGrant, setSelectedGrant] = useState<Grant | null>(null);
  const [detailTab, setDetailTab] = useState<GrantDetailTab>('overview');
  const storeActiveProjectId = useWorkspaceStore((state) => state.activeProjectId);
  const profileAudits = useWorkspaceStore((state) => state.profileAudits);
  const outOfSyncCount = useMemo(
    () => workspace.applications.filter((app) => getProfileSyncLag(workspace, app.id) > 0).length,
    [workspace]
  );
  const inboxItems = useMemo(
    () =>
      deriveWorkspaceNotifications({
        activeProjectId,
        outOfSyncCount,
        profileReadinessScore: profileReadiness?.score ?? 0,
        grantCount: grants.data?.length ?? 0,
      }),
    [activeProjectId, grants.data?.length, outOfSyncCount, profileReadiness?.score]
  );
  const unreadNotificationCount = useMemo(
    () => countUnreadNotifications(inboxItems, readNotificationIds),
    [inboxItems, readNotificationIds]
  );
  const notificationBadgeText = formatNotificationBadge(unreadNotificationCount);
  const openNotificationDestination = useCallback(
    (item: WorkspaceNotificationEvent) => {
      setActivityOpen(false);
      acknowledgeNotification(item.id);
      if (isApiMode && api && session && firebaseUser) {
        const nextIds = readNotificationIds.includes(item.id)
          ? readNotificationIds
          : [...readNotificationIds, item.id];
        void persistConnectedPreferences(
          api,
          session,
          { readNotificationIds: nextIds },
          saveSession,
          firebaseUser.uid
        ).catch(() => {});
      }
      if (item.destination === 'my-works') {
        router.push('/my-works');
        return;
      }
      if (item.destination === 'discovery') {
        navigation.navigateTo('discovery');
        return;
      }
      router.push('/project-profile');
    },
    [
      acknowledgeNotification,
      api,
      firebaseUser,
      isApiMode,
      navigation,
      readNotificationIds,
      router,
      saveSession,
      session,
    ]
  );
  useFocusEffect(
    useCallback(() => {
      setFocusNowMs(Date.now());
    }, [])
  );
  const ready =
    hydrated && !summary.isPending && !grants.isPending && !summary.isError && !grants.isError;
  const supportOpen =
    ready &&
    Boolean(summary.data) &&
    !activityOpen &&
    !feedbackOpen &&
    !selectedGrant &&
    shouldShowSupportPopup({
      dismissedAtIso: supportPromptDismissedAt,
      seenInSession: supportPromptSeenInSession,
      nowMs: focusNowMs,
    });

  const openDraft = useCallback(
    (grantId: string, projectId = activeProjectId) => {
      setActionError('');
      if (isApiMode && api && session && firebaseUser) {
        void createOrSelectConnectedAttempt(
          api,
          session,
          queryClient,
          saveSession,
          firebaseUser.uid,
          {
            projectId,
            grantId,
          }
        )
          .then(({ application }) => {
            setSelectedGrant(null);
            navigation.navigateTo('drafting', application.grantId, application.id);
          })
          .catch((failure: unknown) =>
            setActionError(
              failure instanceof Error ? failure.message : 'Unable to start application.'
            )
          );
        return;
      }
      const attempt =
        activeApplication?.projectId === projectId && activeApplication.grantId === grantId
          ? activeApplication
          : ensureWorkSlot(projectId, grantId);
      selectActiveApplication(attempt.id);
      setSelectedGrant(null);
      navigation.navigateTo('drafting', grantId, attempt.id);
    },
    [
      activeApplication,
      activeProjectId,
      api,
      ensureWorkSlot,
      firebaseUser,
      isApiMode,
      navigation,
      queryClient,
      saveSession,
      selectActiveApplication,
      session,
    ]
  );
  const resolvedProject = useMemo(
    () =>
      workspace.projects.find((item) => item.id === (storeActiveProjectId || activeProjectId)) ??
      workspace.projects[0],
    [activeProjectId, storeActiveProjectId, workspace.projects]
  );
  const resolvedRevision = useMemo(
    () => workspace.revisions.find((rev) => rev.id === resolvedProject?.currentRevisionId),
    [resolvedProject?.currentRevisionId, workspace.revisions]
  );
  const resolvedAudit = resolvedProject ? profileAudits[resolvedProject.id] : undefined;

  const filtered = useMemo(() => {
    const normalized = query.toLowerCase();
    return (grants.data ?? []).filter((grant) =>
      `${grant.title} ${grant.funder}`.toLowerCase().includes(normalized)
    );
  }, [grants.data, query]);

  const matchScores = useMemo(() => {
    const map: Record<string, number | null> = {};
    for (const grant of filtered) {
      map[grant.id] = evaluateGrantMatch(
        grant,
        resolvedProject,
        resolvedRevision,
        resolvedAudit
      ).computedScore;
    }
    return map;
  }, [filtered, resolvedAudit, resolvedProject, resolvedRevision]);

  const handleSelectGrant = useCallback(
    (grant: Grant, tab: GrantDetailTab = 'overview') => {
      if (isApiMode && api) {
        void recordConnectedGrantVisit(
          api,
          queryClient,
          grant.id,
          matchScores[grant.id] ?? 0
        ).catch(() => {});
      } else {
        recordGrantVisit(grant.id, matchScores[grant.id] ?? 0);
      }
      setDetailTab(tab);
      setSelectedGrant(grant);
    },
    [api, isApiMode, matchScores, queryClient, recordGrantVisit]
  );
  const handleToggleSave = useCallback(
    (grant: Grant) => {
      setActionError('');
      if (isApiMode && api) {
        void toggleConnectedSavedGrant(
          api,
          queryClient,
          grant.id,
          savedGrantIds.includes(grant.id)
        ).catch((failure: unknown) =>
          setActionError(
            failure instanceof Error ? failure.message : 'Unable to update saved state.'
          )
        );
        return;
      }
      toggleSavedGrant(grant.id);
    },
    [api, isApiMode, queryClient, savedGrantIds, toggleSavedGrant]
  );
  const handleCompareGrant = useCallback(
    (grant: Grant) => handleSelectGrant(grant, 'compare'),
    [handleSelectGrant]
  );
  const applyGrant = useCallback((grant: Grant) => openDraft(grant.id), [openDraft]);
  const pipelineStages = useMemo(
    () =>
      ENV.DATA_SOURCE === 'api'
        ? (summary.data?.pipeline ?? [])
        : deriveDashboardPipeline({
            workspace,
            workbenchMap,
            savedGrantIds,
            visitedGrants,
            userStartedApplicationIds,
            awardedApplicationIds,
          }),
    [
      awardedApplicationIds,
      savedGrantIds,
      summary.data?.pipeline,
      userStartedApplicationIds,
      visitedGrants,
      workbenchMap,
      workspace,
    ]
  );
  const resolvedActiveDraft = useMemo(() => {
    if (ENV.DATA_SOURCE === 'api') return summary.data?.activeDraft ?? null;
    return resolveActiveDashboardDraft({
      workspace,
      workbenchMap,
      activeChosenApplicationId,
      grants: grants.data ?? [],
      defaultRequiredSections: DEFAULT_REQUIRED_SECTIONS,
    });
  }, [activeChosenApplicationId, grants.data, summary.data?.activeDraft, workbenchMap, workspace]);

  if (summary.isPending || grants.isPending || summary.isError || grants.isError || !summary.data) {
    const error = summary.error ?? grants.error;
    return (
      <ScreenContainer>
        <EmptyStateLayout
          title={error ? 'Instrument fault' : 'Calibrating instrument…'}
          description={error?.message ?? 'Loading your opportunities.'}
          ctaLabel={error ? 'Try again' : undefined}
          onCtaPress={() => {
            void summary.refetch();
            void grants.refetch();
          }}
        />
      </ScreenContainer>
    );
  }

  const active = resolvedActiveDraft;
  function resumeChosenApplication() {
    if (!active) return;
    const chosenId =
      'applicationId' in active && typeof active.applicationId === 'string'
        ? active.applicationId
        : 'attemptId' in active && typeof active.attemptId === 'string'
          ? active.attemptId
          : undefined;
    if (!chosenId) {
      openDraft(active.grantId);
      return;
    }
    selectActiveApplication(chosenId);
    navigation.navigateTo('drafting', active.grantId || 'standalone', chosenId);
  }
  const displayName =
    (ENV.DATA_SOURCE === 'api' ? summary.data.greetingName : nickname).trim() ||
    summary.data.greetingName.trim() ||
    'Grantum member';
  const greetingText = 'Welcome back, ' + displayName + '.';

  const bellLabel = notificationBadgeText
    ? `${DASHBOARD_COPY.notifications} (${notificationBadgeText} unread)`
    : DASHBOARD_COPY.notifications;

  const bellButton = (
    <IconButton
      label={bellLabel}
      onPress={() => setActivityOpen(true)}
      icon={<Bell size={SPACING.lg} color={theme.textMuted} />}
      badgeText={notificationBadgeText}
      badgeTestID="notification-badge"
    />
  );

  return (
    <ScreenContainer>
      <View style={styles.content}>
        <DashboardHeader greeting={greetingText} notifications={bellButton} />
        {actionError ? (
          <AppText accessibilityRole="alert" color="failureText">
            {actionError}
          </AppText>
        ) : null}
        {active ? (
          <HeroContinueCard
            projectTitle={active.title}
            completionPct={active.completionPct}
            onResume={resumeChosenApplication}
          />
        ) : (
          <HeroContinueCard
            variant="no-session"
            onStartNew={() => navigation.navigateTo('discovery')}
          />
        )}
        {hasAnyPipelineProgress(pipelineStages) ? (
          <PipelineFunnelBar stages={pipelineStages} />
        ) : null}
        <WorkspaceStudioBar mode="dashboard" />
        <CenteredHeading
          title={DASHBOARD_COPY.recommended}
          variant="h2"
          leading={
            <IconButton
              label={DASHBOARD_COPY.filter}
              onPress={() => navigation.navigateTo('discovery')}
              icon={<Filter size={SPACING.lg} color={theme.textMuted} />}
            />
          }
        />
        <AppInput
          accessibilityLabel={DASHBOARD_COPY.search}
          placeholder={DASHBOARD_COPY.search}
          value={query}
          onChangeText={setQuery}
          returnKeyType="search"
        />
        <View style={styles.summaryRow}>
          {active ? (
            <PressableBadge
              testID="dashboard-active-application-badge"
              label={`${active.title} · ${active.completionPct}% sections`}
              actionLabel="Continue chosen application"
              onPress={resumeChosenApplication}
              style={styles.profile}
              variant={matchTier(active.completionPct)}
            />
          ) : null}
          <AppButton
            label={DASHBOARD_COPY.showAll}
            variant="ghost"
            style={!active ? styles.showAllRight : undefined}
            onPress={() => navigation.navigateTo('discovery')}
          />
        </View>
        <GrantDiscoveryGrid
          grants={filtered}
          matchScores={matchScores}
          onSelect={(grant) => handleSelectGrant(grant, 'overview')}
          onCompare={handleCompareGrant}
          onApply={applyGrant}
          savedGrantIds={savedGrantIds}
          onToggleSave={handleToggleSave}
        />
        <View testID="dashboard-footer" style={[styles.footer, { borderTopColor: theme.border }]}>
          <AppButton
            size="sm"
            variant="ghost"
            label="Feedback | About us"
            onPress={() => setFeedbackOpen(true)}
          />
        </View>
      </View>
      <ModalSheetLayout
        visible={activityOpen}
        onClose={() => setActivityOpen(false)}
        accessibilityLabel="Workspace activity"
      >
        <ScrollView
          style={styles.modalScroll}
          contentContainerStyle={styles.modalBody}
          keyboardShouldPersistTaps="handled"
        >
          <AppText variant="h2" align="center">
            Workspace activity
          </AppText>
          <AppText align="center">
            {active ? `Active application: ${active.title}` : 'No active application yet.'}
          </AppText>
          <View style={styles.inbox}>
            {inboxItems.map((item, index) => {
              const unread = isNotificationUnread(item.id, readNotificationIds);
              return (
                <View
                  key={item.key}
                  style={[
                    styles.inboxRow,
                    index > 0 && { borderTopWidth: 1, borderTopColor: theme.border },
                  ]}
                >
                  <View style={styles.inboxText}>
                    <View style={styles.inboxTitleRow}>
                      <AppText variant="label">{item.title}</AppText>
                      <StatusBadge
                        label={unread ? 'New' : 'Seen'}
                        variant={unread ? 'brand' : 'neutral'}
                      />
                    </View>
                    <AppText variant="caption" color="muted">
                      {item.body}
                    </AppText>
                  </View>
                  <AppButton
                    size="sm"
                    variant="outline"
                    label={item.action}
                    style={styles.inboxAction}
                    onPress={() => openNotificationDestination(item)}
                  />
                </View>
              );
            })}
          </View>
          <AppText color="muted" align="center">
            Real-time push notifications will appear here once notification delivery connects.
          </AppText>
          <AppButton label="Close activity" onPress={() => setActivityOpen(false)} />
        </ScrollView>
      </ModalSheetLayout>
      <ModalSheetLayout
        visible={Boolean(selectedGrant)}
        onClose={() => setSelectedGrant(null)}
        accessibilityLabel={selectedGrant?.title ?? ''}
      >
        <GrantDetailModalSheet
          grant={selectedGrant}
          initialTab={detailTab}
          onApply={applyGrant}
          saved={Boolean(selectedGrant && savedGrantIds.includes(selectedGrant.id))}
          onToggleSave={handleToggleSave}
          onOpenProfile={() => {
            setSelectedGrant(null);
            router.push('/project-profile');
          }}
        />
      </ModalSheetLayout>
      <FeedbackAboutModal visible={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
      <SupportGrantumModal
        visible={supportOpen}
        onClose={() => markSupportPromptSeenInSession()}
        onRemindLater={() => {
          const timestamp = new Date().toISOString();
          dismissSupportPrompt(timestamp);
          if (isApiMode && api && session && firebaseUser) {
            void persistConnectedPreferences(
              api,
              session,
              { supportPromptDismissedAt: timestamp },
              saveSession,
              firebaseUser.uid
            ).catch(() => {});
          }
        }}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: SPACING.lg },
  modalScroll: { flexGrow: 0 },
  modalBody: { padding: SPACING.lg, paddingBottom: SPACING['2xl'], gap: SPACING.lg },
  inbox: { alignSelf: 'stretch' },
  inboxRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
    paddingVertical: SPACING.md,
  },
  inboxText: { flex: 1, minWidth: 180, gap: SPACING.xs },
  inboxAction: { flexShrink: 0 },
  inboxTitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  profile: { alignSelf: 'center', flexShrink: 1 },
  showAllRight: { marginLeft: 'auto' },
  footer: {
    alignItems: 'center',
    justifyContent: 'center',
    borderTopWidth: 1,
    paddingTop: SPACING.md,
    marginTop: SPACING.sm,
  },
});
