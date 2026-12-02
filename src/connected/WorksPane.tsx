import { useState } from 'react';
import { View } from 'react-native';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { AppButton } from '@/components/atoms/AppButton';
import { AppInput } from '@/components/atoms/AppInput';
import { AppText } from '@/components/atoms/AppText';
import { StatusBadge } from '@/components/atoms/StatusBadge';
import { useLayoutMetrics } from '@/hooks/useLayoutMetrics';
import { styles } from '@/screens/workspacePageStyles';
import { workStatusLabels, type Attempt, type ConnectedClient, type Project } from './api';
import { attemptTitles, type AttemptTab } from './AttemptPane';
import { actionStyles, Card, QueryMessage } from './ui';

type Props = {
  api: ConnectedClient;
  scope: readonly string[];
  openAttempt: (id: string, grantId: string) => void;
  openDiscovery: () => void;
};

function useAttempts(api: ConnectedClient, scope: readonly string[]) {
  const query = useInfiniteQuery({
    queryKey: [...scope, 'attempts', 'pages'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api.attemptsPage(pageParam),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
  const records = query.data?.pages.flatMap((page) => page.records);
  return {
    query,
    records: records && Array.from(new Map(records.map((record) => [record.id, record])).values()),
  };
}

const filters = [
  'All Works',
  'In-Progress Drafts',
  'Needs Profile Sync',
  'Archived Projects',
] as const;

export function WorksPane({
  api,
  scope,
  openAttempt,
  openDiscovery,
  openProjects,
  openProgress,
}: Props & {
  openProjects: (projectId?: string) => void;
  openProgress: Props['openAttempt'];
}) {
  const { mobile } = useLayoutMetrics();
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState<(typeof filters)[number]>('All Works');
  const { query, records } = useAttempts(api, scope);
  const projects = useQuery({
    queryKey: [...scope, 'projects'],
    queryFn: () => api.get<Project[]>('/projects'),
  });
  const search = term.trim().toLowerCase();
  const byProject = new Map(projects.data?.map((project) => [project.id, project]));
  const needsSync = (attempt: Attempt) => {
    const project = byProject.get(attempt.projectId);
    return Boolean(
      project && attempt.profileVersion !== null && project.version > attempt.profileVersion
    );
  };
  const matches = records?.filter((attempt) => {
    const project = byProject.get(attempt.projectId);
    if (filter === 'Archived Projects' && !project?.archived) return false;
    if (filter === 'Needs Profile Sync' && !needsSync(attempt)) return false;
    if (
      filter === 'In-Progress Drafts' &&
      !['drafting', 'review', 'ready'].includes(attempt.status)
    )
      return false;
    return [
      attempt.title,
      attempt.grantTitle,
      project?.name ?? '',
      workStatusLabels[attempt.status],
    ].some((value) => value.toLowerCase().includes(search));
  });
  const visibleProjects = projects.data?.filter((project) => {
    if (filter === 'Archived Projects' && !project.archived) return false;
    if (filter === 'Needs Profile Sync' || filter === 'In-Progress Drafts') {
      return matches?.some((attempt) => attempt.projectId === project.id);
    }
    return project.name.toLowerCase().includes(search);
  });

  return (
    <View style={styles.pageContent} testID="connected-my-works">
      <AppText variant="h2">My Works</AppText>
      <AppInput
        accessibilityLabel="Search your work"
        placeholder="Filter projects, grants, or status"
        value={term}
        onChangeText={setTerm}
      />
      <View style={actionStyles.row}>
        {filters.map((value) => (
          <AppButton
            key={value}
            label={value}
            variant="outline"
            size="sm"
            selected={value === filter}
            onPress={() => setFilter(value)}
          />
        ))}
      </View>
      <View style={[styles.columns, !mobile && styles.desktopColumns]}>
        <View style={[styles.sideColumn, !mobile && styles.desktopSidebar]}>
          <View style={styles.rowBetween}>
            <AppText variant="h3">Projects ({visibleProjects?.length ?? 0})</AppText>
            <AppButton
              label="Manage projects"
              variant="outline"
              size="sm"
              onPress={() => openProjects()}
            />
          </View>
          <QueryMessage
            pending={projects.isPending}
            error={projects.error}
            retry={() => void projects.refetch()}
          />
          {visibleProjects?.map((project) => (
            <Card key={project.id}>
              <View style={styles.rowBetween}>
                <AppText variant="label">{project.name}</AppText>
                <StatusBadge
                  label={
                    project.archived
                      ? 'Archived'
                      : project.profileComplete
                        ? 'Profile complete'
                        : 'Profile incomplete'
                  }
                  variant={project.profileComplete && !project.archived ? 'verified' : 'neutral'}
                />
              </View>
              <AppButton
                label={'Open ' + project.name + ' profile'}
                variant="outline"
                size="sm"
                onPress={() => openProjects(project.id)}
              />
            </Card>
          ))}
          {visibleProjects?.length === 0 && (
            <AppText color="muted">No projects in this view.</AppText>
          )}
        </View>
        <View style={styles.mainColumn}>
          <View style={styles.rowBetween}>
            <AppText variant="h3">Applications ({matches?.length ?? 0})</AppText>
            <AppButton
              label="Pull latest attempts"
              variant="ghost"
              size="sm"
              onPress={() => void Promise.all([query.refetch(), projects.refetch()])}
              isLoading={query.isFetching}
            />
          </View>
          <QueryMessage
            pending={query.isPending}
            error={query.error}
            retry={() => void query.refetch()}
          />
          {records?.length === 0 && !query.hasNextPage && (
            <Card>
              <AppText color="muted">
                Your applications will appear here when you start one from an opportunity.
              </AppText>
              <AppButton label="Find an opportunity" variant="primary" onPress={openDiscovery} />
            </Card>
          )}
          {Boolean(records?.length) && !matches?.length && !query.hasNextPage && (
            <AppText color="muted">No applications match these filters.</AppText>
          )}
          {matches?.map((record) => (
            <Card key={record.id}>
              <View style={styles.rowBetween}>
                <AppText variant="h3">{record.title}</AppText>
                <StatusBadge
                  label={workStatusLabels[record.status]}
                  variant={
                    record.status === 'ready' || record.status === 'awarded'
                      ? 'verified'
                      : 'neutral'
                  }
                />
              </View>
              <AppText color="muted">
                {[
                  byProject.get(record.projectId)?.name,
                  record.grantTitle,
                  record.completionPct + '% complete',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </AppText>
              {needsSync(record) && (
                <AppText color="muted">
                  A newer project profile is available. Choose its revision in Drafting.
                </AppText>
              )}
              <View style={actionStyles.row}>
                <AppButton
                  label={'Open ' + record.title}
                  variant="primary"
                  onPress={() => openAttempt(record.id, record.grantId ?? '')}
                />
                <AppButton
                  label="Open Progress Tracking"
                  variant="outline"
                  onPress={() => openProgress(record.id, record.grantId ?? '')}
                />
              </View>
            </Card>
          ))}
          {query.hasNextPage && (
            <AppButton
              label="Load more applications"
              variant="outline"
              isLoading={query.isFetchingNextPage}
              onPress={() => void query.fetchNextPage()}
            />
          )}
        </View>
      </View>
    </View>
  );
}

export function AttemptPicker({
  api,
  scope,
  tab,
  grantId,
  invalidAttempt,
  openAttempt,
  openDiscovery,
}: Props & { tab: AttemptTab; grantId?: string; invalidAttempt?: boolean }) {
  const { query, records: applications } = useAttempts(api, scope);
  const records = applications?.filter((attempt) => !grantId || attempt.grantId === grantId);
  const empty = records?.length === 0 && !query.hasNextPage;
  return (
    <View style={styles.pageContent}>
      <AppText variant="h2" align="center">
        {attemptTitles[tab]}
      </AppText>
      {invalidAttempt && (
        <AppText accessibilityRole="alert" color="failureText">
          Application unavailable.
        </AppText>
      )}
      <Card>
        <AppText variant="h3">
          {empty ? 'No application selected' : 'Choose an application'}
        </AppText>
        <QueryMessage
          pending={query.isPending}
          error={query.error}
          retry={() => void query.refetch()}
        />
        {empty && (
          <>
            <AppText color="muted">
              {grantId
                ? 'You have no applications for this opportunity.'
                : 'Start an application from an opportunity to use this workspace.'}
            </AppText>
            <AppButton label="Find an opportunity" variant="primary" onPress={openDiscovery} />
          </>
        )}
        {records?.map((record) => (
          <View key={record.id} style={actionStyles.block}>
            <AppButton
              label={'Open ' + record.title}
              variant="outline"
              onPress={() => openAttempt(record.id, record.grantId ?? '')}
            />
            <AppText color="muted">
              {record.grantTitle} · {workStatusLabels[record.status]}
            </AppText>
          </View>
        ))}
        {query.hasNextPage && (
          <AppButton
            label="Load more applications"
            variant="outline"
            isLoading={query.isFetchingNextPage}
            onPress={() => void query.fetchNextPage()}
          />
        )}
      </Card>
    </View>
  );
}
