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
import { WorkspaceAccountMenu } from '@/components/organisms/AccountMenu';
import { TopTabNavigation, NAVIGATION_ITEMS } from '@/components/organisms/TopTabNavigation';
import { WorkspacePageNavigation } from '@/components/organisms/WorkspaceNavigation';
import { AppHeader } from '@/components/templates/AppHeader';
import { ScreenContainer } from '@/components/templates/ScreenContainer';
import { useTheme } from '@/hooks/useTheme';
import { connectedApi, uuidPattern, type OnboardingInput, type Session } from './api';
import { grantumAuth } from './firebaseSession';
import { CompleteOnboarding, OnboardingCredentials, OnboardingWelcome } from './OnboardingPane';
import { actionStyles, ActionMessage, Card, QueryMessage, useAction } from './ui';
import { DiscoveryPane } from './DiscoveryPane';
import { AttemptPicker, WorksPane } from './WorksPane';
import { ProjectPane } from './ProjectPane';
import { AttemptPane, attemptTabs, useAttemptAccess, type AttemptTab } from './AttemptPane';
import { BountyPane, InboxPane, SettingsPane } from './ServicesPane';
import { ConnectedDashboard } from './ConnectedDashboard';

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
const lifecycle = NAVIGATION_ITEMS.map((item) => ({ ...item, href: '/connected' as const }));
const lifecycleSections = {
  drafting: 'Drafting',
  audit: 'Audit',
  export: 'Export',
  'progress-tracking': 'Progress Tracking',
} as const;
const lifecycleTabNames = {
  Drafting: 'drafting',
  Audit: 'audit',
  Export: 'export',
  'Progress Tracking': 'progress-tracking',
} as const;
const accountViews = {
  '/settings': 'Settings',
  '/project-profile': 'Project Profile',
  '/admin': 'Staff',
  '/plans': 'Plans',
  '/affiliate-campaign': 'Affiliate',
} as const;
const workspaceViews = { '/my-works': 'My Works', '/project-profile': 'Project Profile' } as const;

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
  const { view, attemptId, grantId, section, projectId } = useLocalSearchParams<{
    view?: string;
    attemptId?: string;
    grantId?: string;
    section?: string;
    projectId?: string;
  }>();
  const workspaceParams = { view, attemptId, grantId, section, projectId };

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

  if (!authError && firebaseUser && session.data?.member?.isOnboarded && !registering) {
    return (
      <SignedIn
        key={firebaseUser.uid}
        member={session.data.member}
        firebaseUser={firebaseUser}
        logout={logout}
      />
    );
  }

  return (
    <SafeAreaView style={styles.viewport}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <AppText variant="h1" color="primary" style={styles.onboardingBrand}>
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
        ) : (
          <CompleteOnboarding
            key={firebaseUser.uid}
            member={session.data.member}
            api={connectedApi(firebaseUser)}
            draft={registration?.uid === firebaseUser.uid ? registration : undefined}
            saved={(member) => void saveSession(firebaseUser.uid, member)}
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
  const params = useLocalSearchParams<{
    view?: string;
    attemptId?: string;
    grantId?: string;
    section?: string;
    projectId?: string;
  }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const api = connectedApi(firebaseUser);
  const key = ['connected', member.id] as const;
  const action = useAction();
  const theme = useTheme();
  const requestedView = views.find((item) => item === params.view) ?? 'Dashboard';
  const view = requestedView === 'My Works' && params.section ? 'Application' : requestedView;
  const tab = attemptTabs.find((item) => item === params.section) ?? 'Drafting';
  const attemptId =
    typeof params.attemptId === 'string' && uuidPattern.test(params.attemptId)
      ? params.attemptId
      : undefined;
  const selectedAttempt = useAttemptAccess(
    api,
    key,
    attemptId,
    view === 'Dashboard' || view === 'Discovery'
  );
  const selected = selectedAttempt.data?.record;
  const chosen =
    selected && (!params.grantId || selected.grantId === params.grantId) ? selected : undefined;
  const activeDraft =
    chosen && ['drafting', 'review', 'ready'].includes(chosen.status) ? chosen : undefined;

  function open(
    next: ViewName,
    nextAttemptId = attemptId,
    grantId = params.grantId,
    section?: AttemptTab,
    projectId?: string
  ) {
    if (
      next === view &&
      nextAttemptId === attemptId &&
      section === params.section &&
      projectId === params.projectId &&
      grantId === params.grantId
    )
      return;
    router.push({
      pathname: '/connected',
      params: {
        view: next,
        ...(nextAttemptId && { attemptId: nextAttemptId }),
        ...(typeof grantId === 'string' && { grantId }),
        ...(section && { section }),
        ...(projectId && { projectId }),
      },
    });
  }
  function openAttempt(id: string, grantId: string) {
    open('Application', id, grantId, 'Drafting');
  }
  function openProject(id?: string) {
    open('Project Profile', attemptId, params.grantId, undefined, id);
  }
  function openSection(section: AttemptTab) {
    if (view === 'Application' && attemptId) {
      if (section !== tab) router.setParams({ section });
    } else {
      open('Application', attemptId, params.grantId, section);
    }
  }
  const currentPage =
    view === 'My Works'
      ? '/my-works'
      : view === 'Project Profile'
        ? '/project-profile'
        : view === 'Application' && tab === 'Form Templates'
          ? '/form-templates'
          : undefined;
  const currentLifecycle =
    view === 'Dashboard'
      ? 'index'
      : view === 'Discovery'
        ? 'discovery'
        : view === 'Application' && tab in lifecycleTabNames
          ? lifecycleTabNames[tab as keyof typeof lifecycleTabNames]
          : undefined;

  return (
    <SafeAreaView style={[styles.viewport, { backgroundColor: theme.background }]}>
      <AppHeader
        canGoBack={router.canGoBack()}
        onBack={() => router.back()}
        onHome={() => open('Dashboard')}
        accountMenu={
          <WorkspaceAccountMenu
            name={member.displayName}
            staff={member.staff}
            onNavigate={(path) => open(accountViews[path])}
            onSignOut={() => void action.run(logout)}
          />
        }
      />
      <WorkspacePageNavigation
        current={currentPage}
        onSelect={(path) => {
          if (path === '/form-templates') openSection('Form Templates');
          else open(workspaceViews[path]);
        }}
      >
        <AppButton
          label="Bounty Hunt"
          size="sm"
          variant="ghost"
          selected={view === 'Bounty Hunt'}
          onPress={() => open('Bounty Hunt')}
        />
      </WorkspacePageNavigation>
      <TopTabNavigation
        items={lifecycle}
        selectedName={currentLifecycle}
        onSelect={({ name }) => {
          if (name === 'index') open('Dashboard');
          else if (name === 'discovery') open('Discovery');
          else openSection(lifecycleSections[name]);
        }}
      />
      <ScreenContainer insetEdges={[]}>
        <ActionMessage action={action} />
        {view === 'Dashboard' && (
          <ConnectedDashboard
            api={api}
            scope={key}
            member={member}
            activeDraft={activeDraft}
            chosen={chosen}
            openDiscovery={() => open('Discovery')}
            openWorks={() => open('My Works')}
            openProjects={() => openProject()}
            selectAttempt={(attempt) => open('Dashboard', attempt.id, attempt.grantId ?? undefined)}
            openAttempt={(id, grantId) => open('Application', id, grantId, 'Drafting')}
          />
        )}
        {view === 'Discovery' && (
          <DiscoveryPane
            api={api}
            scope={key}
            activeDraft={activeDraft}
            chosenProjectId={chosen?.projectId}
            openAttempt={openAttempt}
            openProjects={openProject}
            openWorks={() => open('My Works')}
            openBounty={() => open('Bounty Hunt')}
          />
        )}
        {view === 'My Works' && (
          <WorksPane
            api={api}
            scope={key}
            openAttempt={openAttempt}
            openDiscovery={() => open('Discovery')}
            openProjects={openProject}
            openProgress={(id, grantId) => open('Application', id, grantId, 'Progress Tracking')}
          />
        )}
        {view === 'Project Profile' && (
          <ProjectPane
            key={params.projectId ?? 'projects'}
            api={api}
            scope={key}
            preferredProjectId={params.projectId || chosen?.projectId}
          />
        )}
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
              queryClient.invalidateQueries({
                queryKey: ['connected', 'session', firebaseUser.uid],
              })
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
              tab={tab}
              setTab={openSection}
            />
          ) : (
            <AttemptPicker
              api={api}
              scope={key}
              tab={tab}
              grantId={params.grantId}
              invalidAttempt={Boolean(params.attemptId)}
              openAttempt={(id, grantId) => open('Application', id, grantId, tab)}
              openDiscovery={() => open('Discovery', '', '')}
            />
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
      </ScreenContainer>
    </SafeAreaView>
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
