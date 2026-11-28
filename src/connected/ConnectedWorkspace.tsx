import { useEffect, useState } from 'react';
import { AppState, ScrollView, StyleSheet, View } from 'react-native';
import { ApiError } from '@/api/client';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  type User,
} from '@firebase/auth';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppButton } from '@/components/atoms/AppButton';
import { AppText } from '@/components/atoms/AppText';
import { StatusBadge } from '@/components/atoms/StatusBadge';
import { HeroContinueCard } from '@/components/molecules/HeroContinueCard';
import { PipelineFunnelBar } from '@/components/organisms/PipelineFunnelBar';
import { useThemeStore } from '@/store/useThemeStore';
import { hasAnyPipelineProgress } from '@/utils/dashboardStats';
import {
  connectedApi,
  uuidPattern,
  type Dashboard,
  type OnboardingInput,
  type Project,
  type Session,
} from './api';
import { grantumAuth } from './firebaseSession';
import { CompleteOnboarding, OnboardingCredentials, OnboardingWelcome } from './OnboardingPane';
import { actionStyles, ActionMessage, Card, QueryMessage, useAction } from './ui';
import { DiscoveryPane, WorksPane } from './DiscoveryPane';
import { ProjectPane } from './ProjectPane';
import { AttemptPane } from './AttemptPane';
import { BountyPane, InboxPane, SettingsPane } from './ServicesPane';

const views = [
  'Dashboard',
  'Discovery',
  'My Works',
  'Project Profile',
  'Bounty Hunt',
  'Inbox',
  'Settings',
  'Staff',
  'Application',
  'Plans',
  'Affiliate',
] as const;
type ViewName = (typeof views)[number];

export function ConnectedWorkspace({
  entry = 'welcome',
}: {
  entry?: 'welcome' | 'signup' | 'signin';
}) {
  const [firebaseUser, setFirebaseUser] = useState<User | null | undefined>(undefined);
  const [authError, setAuthError] = useState('');
  const [registering, setRegistering] = useState(false);
  const [registration, setRegistration] = useState<{
    uid: string;
    input: OnboardingInput;
    error: string;
  }>();
  const queryClient = useQueryClient();
  const router = useRouter();
  const { view, attemptId, grantId } = useLocalSearchParams<{
    view?: string;
    attemptId?: string;
    grantId?: string;
  }>();
  const workspaceParams = { view, attemptId, grantId };

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void Promise.resolve().then(() => {
      if (!active) return;
      try {
        unsubscribe = onAuthStateChanged(grantumAuth(), setFirebaseUser);
      } catch (failure) {
        setAuthError(
          failure instanceof Error ? failure.message : 'Grantum sign-in is unavailable.'
        );
      }
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  const session = useQuery({
    queryKey: ['connected', 'session', firebaseUser?.uid],
    queryFn: async () => {
      try {
        return { member: await connectedApi(firebaseUser ?? undefined).session(), denied: null };
      } catch (error) {
        if (error instanceof ApiError && [401, 403].includes(error.status)) {
          return { member: null, denied: error };
        }
        throw error;
      }
    },
    enabled: Boolean(firebaseUser) && !registering,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    retry: false,
  });

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void queryClient.invalidateQueries({ queryKey: ['connected'] });
    });
    return () => listener.remove();
  }, [queryClient]);

  useEffect(() => {
    if (session.data?.denied) {
      queryClient.removeQueries({
        predicate: ({ queryKey }) => queryKey[0] === 'connected' && queryKey[1] !== 'session',
      });
    }
  }, [session.data?.denied, queryClient]);

  async function logout() {
    await queryClient.cancelQueries({ queryKey: ['connected'] });
    await signOut(grantumAuth());
    setRegistration(undefined);
    queryClient.removeQueries({ queryKey: ['connected'] });
  }

  async function saveSession(uid: string, member: Session) {
    const key = ['connected', 'session', uid];
    await queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData(key, { member, denied: null });
  }

  async function register(email: string, password: string, input: OnboardingInput) {
    setRegistering(true);
    try {
      const { user } = await createUserWithEmailAndPassword(grantumAuth(), email, password);
      const api = connectedApi(user);
      try {
        await api.session();
        await saveSession(user.uid, await api.finishOnboarding(input));
      } catch (error) {
        setRegistration({
          uid: user.uid,
          input,
          error: error instanceof Error ? error.message : 'Retry saving your workspace.',
        });
      }
    } finally {
      setRegistering(false);
    }
  }

  if (entry !== 'welcome' && session.data?.member?.isOnboarded && !registering) {
    return <Redirect href={{ pathname: '/connected', params: workspaceParams }} />;
  }

  return (
    <SafeAreaView style={styles.viewport}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <AppText
          variant="h1"
          color="primary"
          style={!session.data?.member?.isOnboarded && styles.onboardingBrand}
        >
          Grantum
        </AppText>
        {authError ? (
          <AppText accessibilityRole="alert" color="failureText">
            {authError}
          </AppText>
        ) : firebaseUser === undefined ? (
          <AppText>Checking your session…</AppText>
        ) : !firebaseUser || registering ? (
          entry === 'welcome' ? (
            <OnboardingWelcome
              start={() => router.push({ pathname: '/signup', params: workspaceParams })}
              signIn={() =>
                router.push({ pathname: '/signup', params: { ...workspaceParams, mode: 'signin' } })
              }
            />
          ) : (
            <OnboardingCredentials
              key={entry}
              signIn={entry === 'signin'}
              changeMode={() =>
                router.replace({
                  pathname: '/signup',
                  params: { ...workspaceParams, mode: entry === 'signup' ? 'signin' : undefined },
                })
              }
              register={register}
            />
          )
        ) : !session.data?.member ? (
          <View style={actionStyles.block}>
            <QueryMessage
              pending={session.isPending}
              error={session.data?.denied ?? session.error}
              retry={() => void session.refetch()}
            />
            <AppButton label="Sign out" onPress={() => void logout()} />
          </View>
        ) : !session.data.member.isOnboarded ? (
          <CompleteOnboarding
            key={firebaseUser.uid}
            member={session.data.member}
            api={connectedApi(firebaseUser)}
            draft={registration?.uid === firebaseUser.uid ? registration : undefined}
            saved={(member) => void saveSession(firebaseUser.uid, member)}
            logout={logout}
          />
        ) : (
          <SignedIn
            key={firebaseUser.uid}
            member={session.data.member}
            firebaseUser={firebaseUser}
            logout={logout}
          />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function SignedIn({
  member,
  firebaseUser,
  logout,
}: {
  member: Session;
  firebaseUser: User;
  logout: () => Promise<void>;
}) {
  const params = useLocalSearchParams<{ view?: string; attemptId?: string; grantId?: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const api = connectedApi(firebaseUser);
  const key = ['connected', member.id] as const;
  const action = useAction();
  const theme = useThemeStore((state) => state.mode);
  const toggleTheme = useThemeStore((state) => state.toggleTheme);
  const view = views.find((item) => item === params.view) ?? 'Dashboard';

  function open(next: ViewName, attemptId?: string, grantId?: string) {
    if (next === view && (!attemptId || attemptId === params.attemptId)) return;
    router.push({
      pathname: '/connected',
      params: { view: next, ...(attemptId && { attemptId }), ...(grantId && { grantId }) },
    });
  }
  function openAttempt(id: string, grantId: string) {
    open('Application', id, grantId);
  }

  const navigation: ViewName[] = [
    'Dashboard',
    'Discovery',
    'My Works',
    'Project Profile',
    'Bounty Hunt',
    'Inbox',
    'Settings',
    'Plans',
    'Affiliate',
  ];
  if (member.staff) navigation.push('Staff');
  return (
    <>
      <View style={actionStyles.row}>
        <AppButton label={theme === 'dark' ? 'Light theme' : 'Dark theme'} onPress={toggleTheme} />
        <AppButton
          label="Sign out"
          onPress={() => void action.run(logout)}
          isLoading={action.busy}
        />
      </View>
      <ActionMessage action={action} />
      <View style={actionStyles.row}>
        {navigation.map((item) => (
          <AppButton
            key={item}
            label={item}
            size="sm"
            variant="outline"
            selected={view === item}
            onPress={() => open(item)}
          />
        ))}
      </View>
      {view === 'Dashboard' && (
        <DashboardPane
          api={api}
          scope={key}
          openDiscovery={() => open('Discovery')}
          openAttempt={openAttempt}
        />
      )}
      {view === 'Discovery' && (
        <DiscoveryPane
          api={api}
          scope={key}
          openAttempt={openAttempt}
          openProjects={() => open('Project Profile')}
        />
      )}
      {view === 'My Works' && (
        <WorksPane
          api={api}
          scope={key}
          openAttempt={openAttempt}
          openDiscovery={() => open('Discovery')}
        />
      )}
      {view === 'Project Profile' && <ProjectPane api={api} scope={key} />}
      {view === 'Bounty Hunt' && <BountyPane api={api} scope={key} />}
      {view === 'Staff' &&
        (member.staff ? (
          <BountyPane api={api} scope={key} staff />
        ) : (
          <AppText>Staff access is required.</AppText>
        ))}
      {view === 'Inbox' && <InboxPane api={api} scope={key} />}
      {view === 'Settings' && (
        <SettingsPane
          api={api}
          member={member}
          refresh={() =>
            queryClient.invalidateQueries({ queryKey: ['connected', 'session', firebaseUser.uid] })
          }
        />
      )}
      {view === 'Application' &&
        (typeof params.attemptId === 'string' && uuidPattern.test(params.attemptId) ? (
          <AttemptPane
            key={params.attemptId}
            api={api}
            scope={key}
            attemptId={params.attemptId}
            grantId={params.grantId}
            staff={member.staff}
          />
        ) : (
          <AppText accessibilityRole="alert">
            Application unavailable. Open an attempt from My Works.
          </AppText>
        ))}
      {view === 'Plans' && (
        <Card>
          <AppText variant="h2">Plans</AppText>
          <AppText>
            Connected checkout is unavailable until Grantum has a billing provider and published
            prices.
          </AppText>
        </Card>
      )}
      {view === 'Affiliate' && (
        <Card>
          <AppText variant="h2">Affiliate</AppText>
          <AppText>Referral credits and payouts require a connected payout provider.</AppText>
        </Card>
      )}
    </>
  );
}

function DashboardPane({
  api,
  scope,
  openDiscovery,
  openAttempt,
}: {
  api: ReturnType<typeof connectedApi>;
  scope: readonly string[];
  openDiscovery: () => void;
  openAttempt: (id: string, grantId: string) => void;
}) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const query = useQuery({
    queryKey: [...scope, 'dashboard'],
    queryFn: () => api.get<Dashboard>('/dashboard/summary'),
  });
  const projectsQuery = useQuery({
    queryKey: [...scope, 'projects'],
    queryFn: () => api.get<Project[]>('/projects'),
  });
  const completeProjects = (projectsQuery.data ?? []).filter(
    (project) => !project.archived && Boolean(project.profileComplete)
  );
  const next = query.data?.activeDraft ?? null;
  const greetingName = query.data?.greetingName?.trim() || 'Grantum member';
  return (
    <Card>
      <AppText variant="h2">{query.data ? `Welcome back, ${greetingName}.` : 'Dashboard'}</AppText>
      <QueryMessage
        pending={query.isPending}
        error={query.error}
        retry={() => void query.refetch()}
      />
      {next ? (
        <HeroContinueCard
          projectTitle={next.grantTitle || next.title}
          completionPct={next.completionPct}
          onResume={() => openAttempt(next.attemptId, next.grantId)}
        />
      ) : null}
      {query.data && hasAnyPipelineProgress(query.data.pipeline) ? (
        <PipelineFunnelBar stages={query.data.pipeline} />
      ) : null}
      <View style={actionStyles.row}>
        <AppButton
          size="sm"
          variant="outline"
          label="Switch project / application"
          expanded={switcherOpen}
          onPress={() => setSwitcherOpen((open) => !open)}
        />
        {next ? <StatusBadge label="In Drafting" variant="brand" /> : null}
      </View>
      {switcherOpen ? (
        <View style={actionStyles.block}>
          <AppText variant="label">Complete project profiles</AppText>
          {completeProjects.length === 0 ? (
            <AppText color="muted">No complete project profiles yet.</AppText>
          ) : (
            <View style={actionStyles.row}>
              {completeProjects.map((project) => (
                <AppButton
                  key={project.id}
                  size="sm"
                  variant="outline"
                  selected={(selectedProjectId ?? completeProjects[0]?.id) === project.id}
                  label={project.name}
                  onPress={() => {
                    setSelectedProjectId(project.id);
                    setSwitcherOpen(false);
                  }}
                />
              ))}
            </View>
          )}
        </View>
      ) : null}
      <AppButton label="Browse opportunities" variant="primary" onPress={openDiscovery} />
    </Card>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1 },
  onboardingBrand: { maxWidth: 560, width: '100%', alignSelf: 'center' },
  content: {
    gap: 16,
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 32,
    maxWidth: 880,
    width: '100%',
    alignSelf: 'center',
  },
});
