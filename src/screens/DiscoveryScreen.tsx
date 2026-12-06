import { SourceSuggestions } from '@/components/organisms/SourceSuggestions';
import { useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useConnectedSession } from '@/connected/ConnectedSessionProvider';
import {
  createOrSelectConnectedAttempt,
  recordConnectedGrantVisit,
  toggleConnectedSavedGrant,
} from '@/connected/workspaceSync';
import { useAppNavigation } from '@/hooks/useAppNavigation';
import { useActiveGrantId } from '@/hooks/useActiveGrantId';
import { useWorkAttempt } from '@/hooks/useWorkAttempt';
import { useEscapeDismiss } from '@/hooks/useEscapeDismiss';
import { ScreenContainer } from '@/components/templates/ScreenContainer';
import { EmptyStateLayout } from '@/components/templates/EmptyStateLayout';
import { ModalSheetLayout } from '@/components/templates/ModalSheetLayout';
import { AppText } from '@/components/atoms/AppText';
import { AppButton } from '@/components/atoms/AppButton';
import { AppInput } from '@/components/atoms/AppInput';
import Filter from 'lucide-react-native/icons/funnel';
import { IconButton } from '@/components/atoms/IconButton';
import { useTheme } from '@/hooks/useTheme';
import { useLayoutMetrics } from '@/hooks/useLayoutMetrics';
import { PressableBadge } from '@/components/molecules/PressableBadge';
import { FilterFieldGroup } from '@/components/molecules/FilterFieldGroup';
import { GrantDiscoveryGrid } from '@/components/organisms/GrantDiscoveryGrid';
import {
  GrantDetailModalSheet,
  type GrantDetailTab,
} from '@/components/organisms/GrantDetailModalSheet';
import { WorkspaceStudioBar } from '@/components/organisms/WorkspaceStudioBar';
import { useGrants } from '@/api/hooks/useGrants';
import { useDashboardSummary } from '@/api/hooks/useDashboardSummary';
import { DEFAULT_REQUIRED_SECTIONS } from '@/config/constants';
import { ENV } from '@/config/env';
import { useDiscoveryFilterStore } from '@/store/useDiscoveryFilterStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { resolveActiveDashboardDraft } from '@/utils/dashboardStats';
import { filterGrants, type GrantFilters } from '@/utils/filters';
import { evaluateGrantMatch } from '@/utils/grantMatching';
import { matchTier } from '@/utils/scoring';
import { RADIUS, SPACING } from '@/config/theme';
import type { Grant } from '@/types/grant';

const REGION_OPTIONS = ['Global', 'East Europe', 'CIS'];
const CATEGORY_OPTIONS = ['Infrastructure', 'Health', 'Technology', 'Workforce'];
const STAGE_OPTIONS = ['Idea / Early', 'Prototype / Pilot', 'Scaling'];
const PARTICIPATION_OPTIONS = ['Solo', 'Consortium', 'Either'];
const TEAM_SIZE_OPTIONS = ['1-3', '4-10', '11+'];

export default function DiscoveryScreen() {
  const navigation = useAppNavigation();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isApiMode, api, session, firebaseUser, saveSession } = useConnectedSession();
  const { mobile } = useLayoutMetrics();
  const wide = !mobile;
  const theme = useTheme();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [actionError, setActionError] = useState('');
  useEscapeDismiss(!wide && filtersOpen, () => setFiltersOpen(false));

  const query = useDiscoveryFilterStore((state) => state.query);
  const regions = useDiscoveryFilterStore((state) => state.regions);
  const categories = useDiscoveryFilterStore((state) => state.categories);
  const stages = useDiscoveryFilterStore((state) => state.stages);
  const participations = useDiscoveryFilterStore((state) => state.participations);
  const teamSizes = useDiscoveryFilterStore((state) => state.teamSizes);
  const savedOnly = useDiscoveryFilterStore((state) => state.savedOnly);
  const setQuery = useDiscoveryFilterStore((state) => state.setQuery);
  const toggleRegion = useDiscoveryFilterStore((state) => state.toggleRegion);
  const toggleCategory = useDiscoveryFilterStore((state) => state.toggleCategory);
  const toggleStage = useDiscoveryFilterStore((state) => state.toggleStage);
  const toggleParticipation = useDiscoveryFilterStore((state) => state.toggleParticipation);
  const toggleTeamSize = useDiscoveryFilterStore((state) => state.toggleTeamSize);
  const toggleSavedOnly = useDiscoveryFilterStore((state) => state.toggleSavedOnly);
  const resetFilters = useDiscoveryFilterStore((state) => state.reset);

  const workspace = useWorkspaceStore((state) => state.workspace);
  const storeActiveProjectId = useWorkspaceStore((state) => state.activeProjectId);
  const profileAudits = useWorkspaceStore((state) => state.profileAudits);
  const activeChosenApplicationId = useWorkspaceStore((state) => state.activeChosenApplicationId);
  const savedGrantIds = useWorkspaceStore((state) => state.savedGrantIds);
  const toggleSavedGrant = useWorkspaceStore((state) => state.toggleSavedGrant);
  const recordGrantVisit = useWorkspaceStore((state) => state.recordGrantVisit);
  const selectActiveApplication = useWorkspaceStore((state) => state.selectActiveApplication);
  const workbenchMap = useWorkbenchStore((state) => state.work);
  const summary = useDashboardSummary();

  const [selectedGrant, setSelectedGrant] = useState<Grant | null>(null);
  const [detailTab, setDetailTab] = useState<GrantDetailTab>('overview');
  const grants = useGrants(
    ENV.DATA_SOURCE === 'api'
      ? {
          q: query,
          region: regions,
          category: categories,
          stage: stages,
          participation: participations,
          teamSize: teamSizes,
          savedOnly,
        }
      : { q: query, region: regions, category: categories }
  );
  const visibleGrants = useMemo(
    () =>
      filterGrants(grants.data ?? [], {
        stages,
        participations,
        teamSizes,
        savedOnly,
        savedGrantIds,
      }),
    [grants.data, participations, savedGrantIds, savedOnly, stages, teamSizes]
  );
  const activeFilters = useMemo<GrantFilters>(
    () => ({
      query,
      regions,
      categories,
      stages,
      participations,
      teamSizes,
      savedOnly,
      savedGrantIds,
    }),
    [categories, participations, query, regions, savedGrantIds, savedOnly, stages, teamSizes]
  );
  const activeFilterCount =
    regions.length +
    categories.length +
    stages.length +
    participations.length +
    teamSizes.length +
    (savedOnly ? 1 : 0);
  const hasActiveSearchOrFilters = activeFilterCount > 0 || query.trim().length > 0;

  const fullSelectedFacets = useMemo(
    () =>
      [
        { label: 'Region', options: REGION_OPTIONS, selected: regions },
        { label: 'Opportunity type', options: CATEGORY_OPTIONS, selected: categories },
        { label: 'Project stage', options: STAGE_OPTIONS, selected: stages },
        { label: 'Participation format', options: PARTICIPATION_OPTIONS, selected: participations },
        { label: 'Team size', options: TEAM_SIZE_OPTIONS, selected: teamSizes },
      ].filter((facet) => facet.options.every((option) => facet.selected.includes(option))),
    [categories, participations, regions, stages, teamSizes]
  );

  const activeChips = useMemo(
    () => [
      ...regions.map((value) => ({
        key: `region:${value}`,
        group: 'Region',
        value,
        onRemove: () => toggleRegion(value),
      })),
      ...categories.map((value) => ({
        key: `category:${value}`,
        group: 'Type',
        value,
        onRemove: () => toggleCategory(value),
      })),
      ...stages.map((value) => ({
        key: `stage:${value}`,
        group: 'Stage',
        value,
        onRemove: () => toggleStage(value),
      })),
      ...participations.map((value) => ({
        key: `participation:${value}`,
        group: 'Format',
        value,
        onRemove: () => toggleParticipation(value),
      })),
      ...teamSizes.map((value) => ({
        key: `teamSize:${value}`,
        group: 'Team',
        value,
        onRemove: () => toggleTeamSize(value),
      })),
      ...(savedOnly
        ? [
            {
              key: 'savedOnly',
              group: 'Library',
              value: 'Saved',
              onRemove: () => toggleSavedOnly(),
            },
          ]
        : []),
    ],
    [
      categories,
      participations,
      regions,
      savedOnly,
      stages,
      teamSizes,
      toggleCategory,
      toggleParticipation,
      toggleRegion,
      toggleSavedOnly,
      toggleStage,
      toggleTeamSize,
    ]
  );

  const { projectId: activeProjectId, application: activeApplication } =
    useWorkAttempt(useActiveGrantId());
  const ensureWorkSlot = useWorkspaceStore((state) => state.ensureWorkSlot);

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

  const matchScores = useMemo(() => {
    const map: Record<string, number | null> = {};
    for (const grant of visibleGrants) {
      map[grant.id] = evaluateGrantMatch(
        grant,
        resolvedProject,
        resolvedRevision,
        resolvedAudit
      ).computedScore;
    }
    return map;
  }, [resolvedAudit, resolvedProject, resolvedRevision, visibleGrants]);

  const activeDraft = useMemo(() => {
    if (ENV.DATA_SOURCE === 'api') return summary.data?.activeDraft ?? null;
    return resolveActiveDashboardDraft({
      workspace,
      workbenchMap,
      activeChosenApplicationId,
      grants: grants.data ?? [],
      defaultRequiredSections: DEFAULT_REQUIRED_SECTIONS,
    });
  }, [activeChosenApplicationId, grants.data, summary.data?.activeDraft, workbenchMap, workspace]);

  const openDraftById = useCallback(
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
  const openDraft = useCallback((grant: Grant) => openDraftById(grant.id), [openDraftById]);

  const filterSummaryText = (() => {
    const parts: string[] = [];
    if (activeFilterCount > 0) {
      parts.push(`${activeFilterCount} ${activeFilterCount === 1 ? 'filter' : 'filters'} active`);
    }
    if (query.trim()) {
      parts.push(`search "${query.trim()}"`);
    }
    if (visibleGrants.length === 0) {
      parts.push('0 matches');
    } else if (savedOnly) {
      parts.push(`${visibleGrants.length} saved`);
    }
    return parts.join(' · ') || 'Filtered results';
  })();

  return (
    <ScreenContainer>
      <View style={styles.content}>
        <View style={styles.pageHeading}>
          <AppText variant="h1" align="center" style={styles.title}>
            Find your next opportunity
          </AppText>
          {activeDraft ? (
            <PressableBadge
              testID="discovery-active-application-badge"
              label={`${activeDraft.title} · ${activeDraft.completionPct}% sections`}
              actionLabel="Continue chosen application"
              onPress={() => {
                const chosenId =
                  'applicationId' in activeDraft && typeof activeDraft.applicationId === 'string'
                    ? activeDraft.applicationId
                    : 'attemptId' in activeDraft && typeof activeDraft.attemptId === 'string'
                      ? activeDraft.attemptId
                      : undefined;
                if (!chosenId) {
                  openDraftById(activeDraft.grantId);
                  return;
                }
                selectActiveApplication(chosenId);
                navigation.navigateTo('drafting', activeDraft.grantId || 'standalone', chosenId);
              }}
              style={styles.centerBadge}
              variant={matchTier(activeDraft.completionPct)}
            />
          ) : null}
        </View>
        <WorkspaceStudioBar mode="dashboard" />
        {actionError ? (
          <AppText accessibilityRole="alert" color="failureText">
            {actionError}
          </AppText>
        ) : null}
        <View style={styles.searchRow}>
          {!wide ? (
            <IconButton
              label={`Filter grants${activeFilterCount ? ` (${activeFilterCount} active)` : ''}`}
              expanded={filtersOpen}
              active={filtersOpen || activeFilterCount > 0}
              onPress={() => setFiltersOpen(!filtersOpen)}
              icon={<Filter size={SPACING.lg} color={theme.textMuted} />}
            />
          ) : null}
          <View style={styles.searchInputWrap}>
            <AppInput
              accessibilityLabel="Search the grant index"
              placeholder="Search grants"
              value={query}
              onChangeText={setQuery}
              returnKeyType="search"
            />
          </View>
        </View>
        {grants.isFetching ? (
          <AppText variant="caption" color="muted" align="center">
            Updating opportunities...
          </AppText>
        ) : null}
        <SourceSuggestions />
        {hasActiveSearchOrFilters ? (
          <View
            testID="discovery-filter-response"
            style={[
              styles.responseBar,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <View style={styles.responseHeader}>
              <AppText variant="caption" color="main" style={styles.responseSummary}>
                {filterSummaryText}
              </AppText>
              <AppButton size="sm" variant="ghost" label="Clear filters" onPress={resetFilters} />
            </View>
            {fullSelectedFacets.map((facet) => (
              <AppText key={facet.label} variant="caption" color="pending">
                All {facet.options.length} {facet.label} options selected — any{' '}
                {facet.label.toLowerCase()} matches your other active filters.
              </AppText>
            ))}
            {activeChips.length > 0 ? (
              <View style={styles.chipRow}>
                {activeChips.map((chip) => (
                  <AppButton
                    key={chip.key}
                    size="sm"
                    variant="outline"
                    label={`${chip.group}: ${chip.value} ×`}
                    accessibilityLabel={`${chip.group}: ${chip.value} ×. Remove filter`}
                    onPress={chip.onRemove}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
        <View style={[styles.content, wide && styles.columns]}>
          {(wide || filtersOpen) && (
            <View style={[styles.content, wide && styles.filters]}>
              <View style={styles.heading}>
                <AppText variant="label" accessibilityRole="header">
                  Filters
                </AppText>
                <AppButton label="Reset" variant="ghost" onPress={resetFilters} />
              </View>
              <FilterFieldGroup
                label="Library"
                options={['Saved']}
                selected={savedOnly ? ['Saved'] : []}
                onToggle={() => toggleSavedOnly()}
              />
              <FilterFieldGroup
                label="Region"
                options={REGION_OPTIONS}
                selected={regions}
                onToggle={toggleRegion}
              />
              <FilterFieldGroup
                label="Opportunity type"
                options={CATEGORY_OPTIONS}
                selected={categories}
                onToggle={toggleCategory}
              />
              <FilterFieldGroup
                label="Project stage"
                options={STAGE_OPTIONS}
                selected={stages}
                onToggle={toggleStage}
              />
              <FilterFieldGroup
                label="Participation format"
                options={PARTICIPATION_OPTIONS}
                selected={participations}
                onToggle={toggleParticipation}
              />
              <FilterFieldGroup
                label="Team size"
                options={TEAM_SIZE_OPTIONS}
                selected={teamSizes}
                onToggle={toggleTeamSize}
              />
            </View>
          )}
          <View style={[styles.content, styles.results]}>
            {grants.isPending || grants.isError ? (
              <EmptyStateLayout
                title={grants.isError ? 'Instrument fault' : 'Calibrating instrument…'}
                description={grants.error?.message ?? 'Loading your opportunities.'}
                ctaLabel={grants.isError ? 'Try again' : undefined}
                onCtaPress={() => {
                  void grants.refetch();
                }}
              />
            ) : visibleGrants.length === 0 ? (
              <View style={styles.content}>
                <EmptyStateLayout
                  title="No grants match your exact criteria"
                  description="Clear some filters or submit a missing opportunity via Bounty Hunt."
                  ctaLabel={hasActiveSearchOrFilters ? 'Reset filters' : undefined}
                  onCtaPress={hasActiveSearchOrFilters ? resetFilters : undefined}
                />
              </View>
            ) : (
              <GrantDiscoveryGrid
                grants={visibleGrants}
                matchScores={matchScores}
                onSelect={(grant) => handleSelectGrant(grant, 'overview')}
                onCompare={handleCompareGrant}
                onApply={openDraft}
                activeFilters={activeFilters}
                savedGrantIds={savedGrantIds}
                onToggleSave={handleToggleSave}
              />
            )}
          </View>
        </View>
      </View>
      <ModalSheetLayout
        visible={Boolean(selectedGrant)}
        onClose={() => setSelectedGrant(null)}
        accessibilityLabel={selectedGrant?.title ?? ''}
      >
        <GrantDetailModalSheet
          grant={selectedGrant}
          initialTab={detailTab}
          onApply={openDraft}
          saved={Boolean(selectedGrant && savedGrantIds.includes(selectedGrant.id))}
          onToggleSave={handleToggleSave}
          onOpenProfile={() => {
            setSelectedGrant(null);
            router.push('/project-profile');
          }}
        />
      </ModalSheetLayout>
    </ScreenContainer>
  );
}
const styles = StyleSheet.create({
  content: { gap: SPACING.lg },
  title: { width: '100%' },
  pageHeading: { alignItems: 'center', gap: SPACING.sm },
  centerBadge: { alignSelf: 'center' },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  searchInputWrap: { flex: 1, minWidth: 0 },
  columns: { flexDirection: 'row', alignItems: 'flex-start' },
  heading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACING.sm },
  filters: { width: '30%' },
  results: { flex: 1, minWidth: 0 },
  responseBar: {
    borderWidth: 1,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  responseHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  responseSummary: { flex: 1, minWidth: 0 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACING.sm },
});
