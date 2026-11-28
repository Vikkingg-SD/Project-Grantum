import { useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Star from 'lucide-react-native/icons/star';
import { AppButton } from '@/components/atoms/AppButton';
import { AppInput } from '@/components/atoms/AppInput';
import { AppText } from '@/components/atoms/AppText';
import { IconButton } from '@/components/atoms/IconButton';
import { StatusBadge } from '@/components/atoms/StatusBadge';
import { PressableBadge } from '@/components/molecules/PressableBadge';
import { ModalSheetLayout } from '@/components/templates/ModalSheetLayout';
import { SPACING } from '@/config/theme';
import { useTheme } from '@/hooks/useTheme';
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
}: BaseProps & { openProjects: () => void; activeDraft?: Attempt; chosenProjectId?: string }) {
  const theme = useTheme();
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
  const projects = useQuery({
    queryKey: [...scope, 'projects'],
    queryFn: () => api.get<Project[]>('/projects'),
  });
  const activeProjectId = comparisonProjectId || chosenProjectId || '';
  const catalogOptions = useQuery({
    queryKey: [...scope, 'catalog', 'facets'],
    queryFn: () => api.grants(''),
    staleTime: 60_000,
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

  return (
    <View style={actionStyles.block}>
      <AppText variant="h2">Discovery</AppText>
      {activeDraft && (
        <PressableBadge
          label={`${activeDraft.grantTitle || activeDraft.title} · ${activeDraft.completionPct}% done`}
          actionLabel="Continue chosen application"
          onPress={() => openAttempt(activeDraft.id, activeDraft.grantId)}
          variant={matchTier(activeDraft.completionPct)}
        />
      )}
      {Boolean(projects.data?.some((project) => !project.archived)) && (
        <View style={actionStyles.block}>
          <AppText variant="label">Compare with a project</AppText>
          <View style={actionStyles.row}>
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
          </View>
        </View>
      )}
      <View style={actionStyles.block}>
        <AppInput
          label="Search opportunities"
          value={term}
          onChangeText={setTerm}
          onSubmitEditing={() => setSubmittedTerm(term.trim())}
          maxLength={120}
        />
        <View style={actionStyles.row}>
          <AppButton label="Search catalog" onPress={() => setSubmittedTerm(term.trim())} />
          <AppButton
            label="Saved"
            size="sm"
            variant="outline"
            selected={savedOnly}
            onPress={() => setSavedOnly((prev) => !prev)}
          />
          {hasFilters && (
            <AppButton
              label="Clear filters"
              onPress={() => {
                setTerm('');
                setSubmittedTerm('');
                setSelectedRegions([]);
                setSelectedCategories([]);
                setSavedOnly(false);
              }}
            />
          )}
        </View>
        {availableRegions.length > 0 && (
          <View style={actionStyles.row}>
            <AppText color="muted">Regions</AppText>
            {availableRegions.map((region) => (
              <AppButton
                key={region}
                label={region}
                size="sm"
                variant="outline"
                selected={selectedRegions.includes(region)}
                onPress={() => setSelectedRegions((prev) => toggleValue(prev, region))}
              />
            ))}
          </View>
        )}
        {availableCategories.length > 0 && (
          <View style={actionStyles.row}>
            <AppText color="muted">Categories</AppText>
            {availableCategories.map((category) => (
              <AppButton
                key={category}
                label={category}
                size="sm"
                variant="outline"
                selected={selectedCategories.includes(category)}
                onPress={() => setSelectedCategories((prev) => toggleValue(prev, category))}
              />
            ))}
          </View>
        )}
      </View>
      <QueryMessage
        pending={grants.isPending}
        error={grants.error}
        retry={() => void grants.refetch()}
      />
      <ActionMessage action={saveAction} />
      {grants.data?.length === 0 && <AppText>No opportunities match this search.</AppText>}
      {grants.data?.map((grant) => (
        <Card key={grant.id}>
          <View style={actionStyles.row}>
            <AppText variant="h3" style={{ flex: 1, minWidth: 0 }}>
              {grant.title}
            </AppText>
            <IconButton
              label={grant.saved ? `Remove ${grant.title} from saved` : `Save ${grant.title}`}
              active={Boolean(grant.saved)}
              disabled={saveAction.busy}
              onPress={() => void saveAction.run(() => toggleSaved(grant))}
              icon={
                <Star
                  size={18}
                  color={grant.saved ? theme.goldText : theme.textMuted}
                  fill={grant.saved ? theme.goldText : 'none'}
                />
              }
            />
            <StatusBadge
              label={
                grant.profileComplete
                  ? `${grant.matchPct}% match`
                  : activeProjectId
                    ? 'Complete profile to match'
                    : 'Choose a project to match'
              }
              variant={grant.profileComplete ? matchTier(grant.matchPct) : 'neutral'}
            />
          </View>
          <AppText color="muted">
            {grant.funder} · {grant.region} · {grant.deadline}
          </AppText>
          <AppText>{grant.summary}</AppText>
          <View style={actionStyles.row}>
            <AppButton
              label={
                opportunity === grant.id ? 'Hide opportunity details' : 'View opportunity details'
              }
              expanded={opportunity === grant.id}
              onPress={() => inspectOpportunity(grant, false)}
            />
            <AppButton
              label="Compare project"
              variant="outline"
              onPress={() => inspectOpportunity(grant, true)}
            />
          </View>
          {opportunity === grant.id && (
            <OpportunityDetails
              grantId={grant.id}
              comparisonProjectId={activeProjectId}
              showCompare={compareGrantId === grant.id}
              onToggleCompare={() =>
                setCompareGrantId((prev) => (prev === grant.id ? '' : grant.id))
              }
              api={api}
              scope={scope}
              projects={projects.data?.filter(
                (project) => !project.archived && ['owner', 'editor'].includes(project.role)
              )}
              projectsError={projects.error}
              reloadProjects={() => void projects.refetch()}
              openAttempt={openAttempt}
              openProjects={openProjects}
            />
          )}
        </Card>
      ))}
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
  const query = useQuery({
    queryKey: [...scope, 'opportunity', grantId, comparisonProjectId],
    queryFn: () => api.grantDetail(grantId, comparisonProjectId || undefined),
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
    openAttempt(created.id, created.grantId);
  }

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
          <ModalSheetLayout
            visible={showCompare}
            onClose={onToggleCompare}
            title="Compare project"
            accessibilityLabel="Project comparison"
          >
            <ScrollView
              contentContainerStyle={[
                actionStyles.block,
                { paddingHorizontal: SPACING.lg, paddingBottom: SPACING.lg },
              ]}
            >
              {comparisonProjectId && detail.comparison ? (
                <>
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
                </>
              ) : (
                <AppText color="muted">
                  Choose a project in Discovery to compare it with this opportunity.
                </AppText>
              )}
            </ScrollView>
          </ModalSheetLayout>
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

export function WorksPane({
  api,
  scope,
  openAttempt,
  openDiscovery,
}: BaseProps & { openDiscovery: () => void }) {
  const [term, setTerm] = useState('');
  const query = useQuery({
    queryKey: [...scope, 'attempts'],
    queryFn: () => api.get<Attempt[]>('/attempts'),
  });
  const matches = query.data?.filter((record) =>
    [record.title, record.grantTitle, record.status].some((value) =>
      value.toLowerCase().includes(term.trim().toLowerCase())
    )
  );
  return (
    <View style={actionStyles.block}>
      <AppText variant="h2">My Works</AppText>
      <AppInput label="Search your work" value={term} onChangeText={setTerm} />
      <QueryMessage
        pending={query.isPending}
        error={query.error}
        retry={() => void query.refetch()}
      />
      {query.data && (
        <AppButton
          label="Pull latest attempts"
          onPress={() => void query.refetch()}
          isLoading={query.isFetching}
        />
      )}
      {query.data?.length === 0 && (
        <AppButton label="Find an opportunity" onPress={openDiscovery} />
      )}
      {Boolean(query.data?.length) && !matches?.length && (
        <AppText>No attempts match this search.</AppText>
      )}
      {matches?.map((record) => (
        <Card key={record.id}>
          <AppText variant="h3">{record.title}</AppText>
          <AppText color="muted">
            {record.grantTitle} · {record.status} · {record.completionPct}% complete
          </AppText>
          <AppButton
            label={'Open ' + record.title}
            onPress={() => openAttempt(record.id, record.grantId)}
          />
        </Card>
      ))}
    </View>
  );
}
