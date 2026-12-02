import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import Bell from 'lucide-react-native/icons/bell';
import Funnel from 'lucide-react-native/icons/funnel';
import { AppButton } from '@/components/atoms/AppButton';
import { AppText } from '@/components/atoms/AppText';
import { IconButton } from '@/components/atoms/IconButton';
import { StatusBadge } from '@/components/atoms/StatusBadge';
import { CenteredHeading } from '@/components/molecules/CenteredHeading';
import { HeroContinueCard } from '@/components/molecules/HeroContinueCard';
import { DashboardHeader } from '@/components/organisms/DashboardHeader';
import { FeedbackAboutModal } from '@/components/organisms/FeedbackAboutModal';
import { PipelineFunnelBar } from '@/components/organisms/PipelineFunnelBar';
import { ModalSheetLayout } from '@/components/templates/ModalSheetLayout';
import { DASHBOARD_COPY } from '@/config/copy';
import { RADIUS, SPACING } from '@/config/theme';
import { useEscapeDismiss } from '@/hooks/useEscapeDismiss';
import { useTheme } from '@/hooks/useTheme';
import { hasAnyPipelineProgress } from '@/utils/dashboardStats';
import { formatNotificationBadge } from '@/utils/notifications';
import type { Attempt, ConnectedClient, Dashboard, Notice, Project, Session } from './api';
import { DiscoveryPane } from './DiscoveryPane';
import { InboxPane } from './ServicesPane';
import { actionStyles, QueryMessage } from './ui';

type Props = {
  api: ConnectedClient;
  scope: readonly string[];
  member: Session;
  chosen?: Attempt;
  activeDraft?: Attempt;
  openDiscovery: () => void;
  openProjects: () => void;
  openWorks: () => void;
  selectAttempt: (attempt: Attempt) => void;
  openAttempt: (id: string, grantId: string) => void;
};

export function ConnectedDashboard(props: Props) {
  const { api, scope, member, chosen, activeDraft, openDiscovery, openProjects, openAttempt } =
    props;
  const [activityOpen, setActivityOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [projectId, setProjectId] = useState('');
  const theme = useTheme();
  const dashboard = useQuery({
    queryKey: [...scope, 'dashboard'],
    queryFn: () => api.get<Dashboard>('/dashboard/summary'),
  });
  const inbox = useQuery({
    queryKey: [...scope, 'inbox'],
    queryFn: () => api.get<Notice[]>('/notifications'),
  });
  const greeting = `Welcome back, ${dashboard.data?.greetingName?.trim() || member.displayName.trim() || 'Grantum member'}.`;
  const badge =
    inbox.data && formatNotificationBadge(inbox.data.filter((notice) => !notice.read).length);
  return (
    <View style={styles.content} testID="connected-dashboard">
      <DashboardHeader
        greeting={greeting}
        mobileTitle={greeting}
        notifications={
          <IconButton
            label={
              badge
                ? `${DASHBOARD_COPY.notifications} (${badge} unread)`
                : DASHBOARD_COPY.notifications
            }
            badgeText={badge}
            onPress={() => setActivityOpen(true)}
            icon={<Bell size={SPACING.lg} color={theme.textMuted} />}
          />
        }
      />
      <QueryMessage
        pending={dashboard.isPending}
        error={dashboard.error}
        retry={() => void dashboard.refetch()}
      />
      {activeDraft ? (
        <HeroContinueCard
          projectTitle={activeDraft.grantTitle || activeDraft.title}
          completionPct={activeDraft.completionPct}
          onResume={() => openAttempt(activeDraft.id, activeDraft.grantId ?? '')}
        />
      ) : (
        <HeroContinueCard variant="no-session" onStartNew={openDiscovery} />
      )}
      {dashboard.data && hasAnyPipelineProgress(dashboard.data.pipeline) && (
        <PipelineFunnelBar stages={dashboard.data.pipeline} />
      )}
      <ConnectedStudioBar {...props} projectId={projectId} selectProject={setProjectId} />
      <CenteredHeading
        title={DASHBOARD_COPY.recommended}
        variant="h2"
        leading={
          <IconButton
            label={DASHBOARD_COPY.filter}
            onPress={openDiscovery}
            icon={<Funnel size={SPACING.lg} color={theme.textMuted} />}
          />
        }
      />
      <DiscoveryPane
        api={api}
        scope={scope}
        chosenProjectId={projectId || chosen?.projectId}
        activeDraft={activeDraft}
        openProjects={openProjects}
        openAttempt={openAttempt}
        dashboard={openDiscovery}
      />
      <View testID="dashboard-footer" style={[styles.footer, { borderTopColor: theme.border }]}>
        <AppButton
          size="sm"
          variant="ghost"
          label="Feedback | About us"
          onPress={() => setFeedbackOpen(true)}
        />
      </View>
      <ModalSheetLayout
        visible={activityOpen}
        accessibilityLabel="Workspace activity"
        title="Workspace activity"
        onClose={() => setActivityOpen(false)}
      >
        <ScrollView contentContainerStyle={{ padding: SPACING.lg }}>
          <InboxPane api={api} scope={scope} />
        </ScrollView>
      </ModalSheetLayout>
      <FeedbackAboutModal visible={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
    </View>
  );
}

function ConnectedStudioBar({
  api,
  scope,
  chosen,
  openProjects,
  openWorks,
  selectAttempt,
  projectId,
  selectProject,
}: Props & { projectId: string; selectProject: (id: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const theme = useTheme();
  useEscapeDismiss(expanded, () => setExpanded(false));
  const projects = useQuery({
    queryKey: [...scope, 'projects'],
    queryFn: () => api.get<Project[]>('/projects'),
    enabled: expanded,
  });
  const attempts = useQuery({
    queryKey: [...scope, 'attempts'],
    queryFn: () => api.get<Attempt[]>('/attempts'),
    enabled: expanded,
  });
  const available = projects.data?.filter((item) => !item.archived && item.profileComplete);
  const selection = available?.find((item) => item.id === (projectId || chosen?.projectId));
  const applications = attempts.data?.filter(
    (item) => !selection || item.projectId === selection.id
  );
  return (
    <View style={[styles.studio, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={styles.studioActions}>
        <AppButton
          label="Switch project / application"
          size="sm"
          variant="outline"
          expanded={expanded}
          onPress={() => setExpanded(!expanded)}
        />
        {chosen?.status === 'drafting' && <StatusBadge label="In Drafting" variant="brand" />}
      </View>
      {expanded && (
        <View
          testID="workspace-context-switcher-panel"
          style={[styles.switcher, { borderTopColor: theme.border }]}
        >
          <AppText variant="label">Complete project profiles</AppText>
          <QueryMessage
            pending={projects.isPending}
            error={projects.error}
            retry={() => void projects.refetch()}
          />
          {available?.length === 0 && (
            <AppText variant="caption" color="muted">
              No complete project profiles yet.
            </AppText>
          )}
          <View style={actionStyles.row}>
            {available?.map((project) => (
              <AppButton
                key={project.id}
                label={project.name}
                size="sm"
                variant="outline"
                selected={selection?.id === project.id}
                onPress={() => selectProject(project.id)}
              />
            ))}
            <AppButton label="Project Profile" size="sm" variant="ghost" onPress={openProjects} />
          </View>
          <AppText variant="label">Applications</AppText>
          <QueryMessage
            pending={attempts.isPending}
            error={attempts.error}
            retry={() => void attempts.refetch()}
          />
          {applications?.length === 0 && (
            <AppText variant="caption" color="muted">
              No applications yet.
            </AppText>
          )}
          <View style={actionStyles.row}>
            {applications?.map((attempt) => (
              <AppButton
                key={attempt.id}
                label={attempt.title}
                size="sm"
                variant="outline"
                selected={attempt.id === chosen?.id}
                onPress={() => {
                  selectProject(attempt.projectId);
                  selectAttempt(attempt);
                  setExpanded(false);
                }}
              />
            ))}
            <AppButton label="My Works" size="sm" variant="ghost" onPress={openWorks} />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: SPACING.lg },
  studio: { borderRadius: RADIUS.md, borderWidth: 1, padding: SPACING.sm, gap: SPACING.sm },
  studioActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
  },
  switcher: { borderTopWidth: 1, paddingTop: SPACING.sm, gap: SPACING.sm },
  footer: {
    alignItems: 'center',
    borderTopWidth: 1,
    paddingTop: SPACING.md,
    marginTop: SPACING.sm,
  },
});
