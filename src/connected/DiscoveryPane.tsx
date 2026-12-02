import { useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppButton } from '@/components/atoms/AppButton';
import { AppInput } from '@/components/atoms/AppInput';
import { AppText } from '@/components/atoms/AppText';
import { PressableBadge } from '@/components/molecules/PressableBadge';
import { GrantDiscoveryGrid } from '@/components/organisms/GrantDiscoveryGrid';
import { ModalSheetLayout } from '@/components/templates/ModalSheetLayout';
import { DASHBOARD_COPY } from '@/config/copy';
import { SPACING } from '@/config/theme';
import { useTheme } from '@/hooks/useTheme';
import { useLayoutMetrics } from '@/hooks/useLayoutMetrics';
import { styles } from '@/screens/workspacePageStyles';
import { matchTier } from '@/utils/scoring';
import { actionStyles, ActionMessage, Card, QueryMessage, useAction } from './ui';
import type { Attempt, ConnectedClient, ConnectedGrant, Project } from './api';

type BaseProps = {
  api: ConnectedClient;
  scope: readonly string[];
  openAttempt: (id: string, grantId: string) => void;
};

export function DiscoveryPane({
  api,
  scope,
  openAttempt,
  openProjects,
  activeDraft,
  chosenProjectId,
  dashboard,
  openWorks,
  openBounty,
}: BaseProps & {
  openProjects: (id?: string) => void;
  activeDraft?: Attempt;
  chosenProjectId?: string;
  dashboard?: () => void;
  openWorks?: () => void;
  openBounty?: () => void;
}) {
  const theme = useTheme();
  const { mobile } = useLayoutMetrics();
  const desktop = !mobile;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const queryClient = useQueryClient();
  const saveAction = useAction();
  const [term, setTerm] = useState('');
  const [submittedTerm, setSubmittedTerm] = useState('');
  const [selectedRegions, setSelectedRegions] = useState<string[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [savedOnly, setSavedOnly] = useState(false);
  const [opportunity, setOpportunity] = useState('');
  const [compareGrantId, setCompareGrantId] = useState('');
  const [comparisonProjectId, setComparisonProjectId] = useState('');
  const dashboardMode = Boolean(dashboard);
  useEffect(() => {
    if (!dashboardMode) return;
    const timer = setTimeout(() => setSubmittedTerm(term.trim()), 250);
    return () => clearTimeout(timer);
  }, [dashboardMode, term]);
  const projects = useQuery({
    queryKey: [...scope, 'projects'],
    queryFn: () => api.get<Project[]>('/projects'),
  });
  const activeProjectId = comparisonProjectId || chosenProjectId || '';
  const catalogOptions = useQuery({
    queryKey: [...scope, 'catalog', 'facets'],
    queryFn: () => api.grants(''),
    staleTime: 60_000,
    enabled: !dashboard,
  });
  const grants = useQuery({
    queryKey: [
      ...scope,
      'catalog',
      submittedTerm,
      selectedRegions,
      selectedCategories,
      savedOnly,
      activeProjectId,
    ],
    queryFn: () =>
      api.grants(submittedTerm, {
        regions: selectedRegions,
        categories: selectedCategories,
        savedOnly,
        projectId: activeProjectId || undefined,
      }),
  });
  const optionSource = catalogOptions.data ?? grants.data ?? [];
  const availableRegions = Array.from(
    new Set(optionSource.map((grant) => grant.region).filter(Boolean))
  ).sort();
  const availableCategories = Array.from(
    new Set(optionSource.map((grant) => grant.category ?? '').filter(Boolean))
  ).sort();
  const hasFilters = Boolean(
    submittedTerm || term.trim() || selectedRegions.length || selectedCategories.length || savedOnly
  );
  const toggleValue = (values: string[], target: string) =>
    values.includes(target) ? values.filter((item) => item !== target) : [...values, target];

  async function toggleSaved(grant: ConnectedGrant) {
    if (grant.saved) await api.unsaveGrant(grant.id);
    else await api.saveGrant(grant.id);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [...scope, 'catalog'] }),
      queryClient.invalidateQueries({ queryKey: [...scope, 'dashboard'] }),
    ]);
  }

  function inspectOpportunity(grant: ConnectedGrant, showCompare = false) {
    const opening = opportunity !== grant.id || (showCompare && compareGrantId !== grant.id);
    setOpportunity(opening ? grant.id : '');
    setCompareGrantId(opening && showCompare ? grant.id : '');
    if (opening) {
      void api
        .visitGrant(grant.id, grant.profileComplete ? grant.matchPct : 0)
        .then(() => queryClient.invalidateQueries({ queryKey: [...scope, 'dashboard'] }))
        .catch(() => undefined);
    }
  }

  const queryMessage = (
    <QueryMessage
      pending={grants.isPending}
      error={grants.error}
      retry={() => void grants.refetch()}
    />
  );
  function details(grantId: string) {
    return (
      <OpportunityDetails
        grantId={grantId}
        comparisonProjectId={activeProjectId}
        showCompare={compareGrantId === grantId}
        onToggleCompare={() => setCompareGrantId((prev) => (prev === grantId ? '' : grantId))}
        api={api}
        scope={scope}
        projects={projects.data?.filter(
          (project) => !project.archived && ['owner', 'editor'].includes(project.role)
        )}
        projectsError={projects.error}
        reloadProjects={() => void projects.refetch()}
        openAttempt={openAttempt}
        openProjects={() => openProjects()}
      />
    );
  }

  const records = grants.data ?? [];
  const selected = records.find((grant) => grant.id === opportunity);
  const byId = new Map(records.map((record) => [record.id, record]));
  function withRecord(id: string, action: (record: ConnectedGrant) => void) {
    const record = byId.get(id);
    if (record) action(record);
  }
  const search = (
    <AppInput
      accessibilityLabel={dashboardMode ? DASHBOARD_COPY.search : 'Search opportunities'}
      placeholder="Search grants"
      value={term}
      onChangeText={setTerm}
      onSubmitEditing={() => setSubmittedTerm(term.trim())}
      maxLength={120}
      returnKeyType="search"
    />
  );
  const grid = (
    <>
      {queryMessage}
      <ActionMessage action={saveAction} />
      {grants.data &&
        (records.length > 0 ? (
          <GrantDiscoveryGrid
            grants={records}
            tabletColumns={!dashboardMode}
            hideUnknownFacets
            matchScores={Object.fromEntries(
              records.map((grant) => [grant.id, grant.profileComplete ? grant.matchPct : null])
            )}
            savedGrantIds={records.filter((grant) => grant.saved).map((grant) => grant.id)}
            onSelect={({ id }) => withRecord(id, inspectOpportunity)}
            onApply={({ id }) => withRecord(id, inspectOpportunity)}
            onCompare={({ id }) => withRecord(id, (record) => inspectOpportunity(record, true))}
            onToggleSave={({ id }) =>
              withRecord(id, (record) => void saveAction.run(() => toggleSaved(record)))
            }
          />
        ) : (
          <Card>
            <AppText variant="h3" align="center">
              {hasFilters
                ? 'No opportunities match this search.'
                : 'No opportunities are available yet.'}
            </AppText>
            <AppText color="muted" align="center">
              {hasFilters
                ? 'Try another search or clear your filters.'
                : 'Have a funding source to share? Submit it through Bounty Hunt.'}
            </AppText>
          </Card>
        ))}
    </>
  );
  const reset = () => {
    setTerm('');
    setSubmittedTerm('');
    setSelectedRegions([]);
    setSelectedCategories([]);
    setSavedOnly(false);
  };

  return (
    <View style={styles.pageContent} testID={dashboardMode ? undefined : 'connected-discovery'}>
      {dashboard ? (
        <>
          {search}
          <AppButton
            label={DASHBOARD_COPY.showAll}
            variant="ghost"
            style={{ alignSelf: 'flex-end' }}
            onPress={dashboard}
          />
          {grid}
        </>
      ) : (
        <>
          <AppText variant="h2" align="center">
            Find your next opportunity
          </AppText>
          <View
            style={[
              actionStyles.card,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <View style={actionStyles.row}>
              <AppText variant="label">Compare with a project</AppText>
              {projects.data
                ?.filter((project) => !project.archived)
                .map((project) => (
                  <AppButton
                    key={project.id}
                    label={project.name}
                    size="sm"
                    variant="outline"
                    selected={activeProjectId === project.id}
                    onPress={() => setComparisonProjectId(project.id)}
                  />
                ))}
              <AppButton
                label="Edit project profile"
                size="sm"
                variant="ghost"
                onPress={() => openProjects(activeProjectId || undefined)}
              />
              {openWorks && (
                <AppButton label="View My Works" size="sm" variant="ghost" onPress={openWorks} />
              )}
            </View>
            {activeDraft && (
              <PressableBadge
                label={`${activeDraft.grantTitle || activeDraft.title} · ${activeDraft.completionPct}% done`}
                actionLabel="Continue chosen application"
                onPress={() => openAttempt(activeDraft.id, activeDraft.grantId ?? '')}
                variant={matchTier(activeDraft.completionPct)}
              />
            )}
          </View>
          {search}
          {grants.data && (
            <AppText align="center" color="muted" variant="caption">
              {records.length} {records.length === 1 ? 'opportunity' : 'opportunities'}
            </AppText>
          )}
          <View style={actionStyles.row}>
            {openBounty && (
              <AppButton label="Suggest a funding source" variant="primary" onPress={openBounty} />
            )}
            <AppButton
              label="Search catalog"
              variant="outline"
              onPress={() => setSubmittedTerm(term.trim())}
            />
            <AppButton
              label="Saved"
              variant="outline"
              selected={savedOnly}
              onPress={() => setSavedOnly((prev) => !prev)}
            />
          </View>
          <View style={[styles.columns, desktop && styles.desktopColumns]}>
            <View style={[styles.sideColumn, desktop && { width: '28%' }]}>
              <View style={styles.rowWrap}>
                {desktop ? (
                  <AppText variant="h3">Filters</AppText>
                ) : (
                  <AppButton
                    label="Filters"
                    variant="outline"
                    expanded={filtersOpen}
                    onPress={() => setFiltersOpen(!filtersOpen)}
                  />
                )}
                {hasFilters && (
                  <AppButton label="Clear filters" variant="ghost" size="sm" onPress={reset} />
                )}
              </View>
              {(desktop || filtersOpen) &&
                [
                  {
                    label: 'Region',
                    choices: availableRegions,
                    values: selectedRegions,
                    set: setSelectedRegions,
                  },
                  {
                    label: 'Category',
                    choices: availableCategories,
                    values: selectedCategories,
                    set: setSelectedCategories,
                  },
                ].map(
                  ({ label, choices, values, set }) =>
                    choices.length > 0 && (
                      <View style={actionStyles.block} key={label}>
                        <AppText variant="label">{label}</AppText>
                        <View style={actionStyles.row}>
                          {choices.map((choice) => (
                            <AppButton
                              key={choice}
                              label={choice}
                              size="sm"
                              variant="outline"
                              selected={values.includes(choice)}
                              onPress={() => set((old) => toggleValue(old, choice))}
                            />
                          ))}
                        </View>
                      </View>
                    )
                )}
            </View>
            <View style={styles.mainColumn}>{grid}</View>
          </View>
        </>
      )}
      <ModalSheetLayout
        visible={Boolean(selected)}
        accessibilityLabel={selected?.title ?? ''}
        title={selected?.title}
        onClose={() => {
          setOpportunity('');
          setCompareGrantId('');
        }}
      >
        <ScrollView
          contentContainerStyle={[actionStyles.block, { padding: SPACING.lg }]}
          keyboardShouldPersistTaps="handled"
        >
          {selected && details(selected.id)}
        </ScrollView>
      </ModalSheetLayout>
    </View>
  );
}

function OpportunityDetails({
  grantId,
  comparisonProjectId,
  showCompare,
  onToggleCompare,
  api,
  scope,
  projects,
  projectsError,
  reloadProjects,
  openAttempt,
  openProjects,
}: BaseProps & {
  grantId: string;
  comparisonProjectId: string;
  showCompare: boolean;
  onToggleCompare: () => void;
  projects?: Project[];
  projectsError: Error | null;
  reloadProjects: () => void;
  openProjects: () => void;
}) {
  const [title, setTitle] = useState('');
  const [selected, setSelected] = useState('');
  const pendingKey = useRef<{ bodyKey: string; key: string } | null>(null);
  const action = useAction();
  const cache = useQueryClient();
  const projectId =
    selected ||
    (projects?.some((project) => project.id === comparisonProjectId) ? comparisonProjectId : '');
  const comparedProject = selected || comparisonProjectId;
  const query = useQuery({
    queryKey: [...scope, 'opportunity', grantId, comparedProject],
    queryFn: () => api.grantDetail(grantId, comparedProject || undefined),
  });
  const detail = query.data;
  async function create() {
    if (!detail || !projectId) return;
    const name = title.trim() || detail.title.slice(0, 120);
    const bodyKey = JSON.stringify([projectId, grantId, name]);
    if (pendingKey.current?.bodyKey !== bodyKey)
      pendingKey.current = { bodyKey, key: randomUUID() };
    const created = await api.post<Attempt>('/attempts', {
      projectId,
      grantId,
      requestKey: pendingKey.current.key,
      title: name,
    });
    pendingKey.current = null;
    await cache.invalidateQueries({ queryKey: scope });
    openAttempt(created.id, created.grantId ?? '');
  }

  const comparison =
    comparedProject && detail?.comparison ? (
      <View style={actionStyles.block}>
        <AppText variant="label">
          {detail.comparison.profileComplete
            ? `Project comparison · ${detail.comparison.score}% match (${detail.comparison.projectName ?? 'Project'})`
            : 'Complete all Project Profile fields to calculate match percentage'}
        </AppText>
        {detail.comparison.sectionComparisons.map((item) => (
          <View key={item.sectionTitle} style={actionStyles.block}>
            <AppText variant="label">{item.sectionTitle}</AppText>
            <AppText color="muted">Grant: {item.grantText}</AppText>
            <AppText color="primary">{'>>> vs. your project'}</AppText>
            <AppText>Yours: {item.projectText}</AppText>
          </View>
        ))}
        <AppText variant="label">Eligibility review</AppText>
        {detail.comparison.eligibilityGates.map((gate) => (
          <AppText key={gate.rule} color="muted">
            {gate.rule}: {gate.detail}
          </AppText>
        ))}
      </View>
    ) : (
      <AppText color="muted">Choose a project below to compare it with this opportunity.</AppText>
    );

  return (
    <>
      <QueryMessage
        pending={query.isPending}
        error={query.error}
        retry={() => void query.refetch()}
      />
      {detail && (
        <>
          <AppText>Required sections · {detail.requirements.join(', ')}</AppText>
          <AppText>Published amount · {detail.amount}</AppText>
          <AppButton
            label={showCompare ? 'Hide project comparison' : 'Show project comparison'}
            variant="outline"
            size="sm"
            onPress={onToggleCompare}
          />
          {showCompare && comparison}
          <QueryMessage
            pending={!projects && !projectsError}
            error={projectsError}
            retry={reloadProjects}
          />
          {projects?.length === 0 && <AppButton label="Create a project" onPress={openProjects} />}
          {Boolean(projects?.length) && (
            <>
              <AppText color="muted">Choose the project for this application.</AppText>
              <View style={actionStyles.row}>
                {projects?.map((project) => (
                  <AppButton
                    key={project.id}
                    label={project.name}
                    selected={project.id === projectId}
                    variant="outline"
                    onPress={() => setSelected(project.id)}
                  />
                ))}
              </View>
              <AppInput
                label="Attempt name"
                placeholder={detail.title}
                value={title}
                onChangeText={setTitle}
                maxLength={120}
              />
              <AppButton
                label="Start application attempt"
                variant="primary"
                disabled={!projectId}
                onPress={() => void action.run(create)}
                isLoading={action.busy}
              />
              <ActionMessage action={action} />
            </>
          )}
        </>
      )}
    </>
  );
}
