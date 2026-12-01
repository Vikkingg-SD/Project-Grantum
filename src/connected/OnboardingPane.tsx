import { useEffect, useId, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, type TextInput, View } from 'react-native';
import { Link } from 'expo-router';
import { GRANTUM_FIREBASE_SUPPORT_EMAIL } from '@/utils/sourceSuggestions';
import { useQuery } from '@tanstack/react-query';
import { AppButton } from '@/components/atoms/AppButton';
import { AppInput } from '@/components/atoms/AppInput';
import { AppText } from '@/components/atoms/AppText';
import { useLayoutMetrics } from '@/hooks/useLayoutMetrics';
import { FirebaseError } from '@firebase/app';
import { signInWithEmailAndPassword } from '@firebase/auth';
import { connectedApi, type OnboardingInput, type Session, type StarterProject } from './api';
import { grantumAuth } from './firebaseSession';
import { googleLogin } from './googleLogin';
import { actionStyles, ActionMessage, Card, QueryMessage, useAction } from './ui';

const emptyProject = { name: '', projectType: '', projectRole: '' };
const passwordHint = 'Use at least 6 characters.';

export function authFailure(error: unknown) {
  if (!(error instanceof FirebaseError)) return error;
  const messages: Record<string, string> = {
    'auth/email-already-in-use': 'This email is already registered. Sign in to continue.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/weak-password': 'Choose a stronger password.',
    'auth/password-does-not-meet-requirements': 'Choose a password that meets the account policy.',
    'auth/invalid-credential': 'Check your email and password and try again.',
    'auth/wrong-password': 'Check your email and password and try again.',
    'auth/user-not-found': 'Check your email and password and try again.',
    'auth/user-disabled': 'This account is disabled.',
    'auth/popup-closed-by-user': 'The Google sign-in window was closed. Try again to continue.',
    'auth/popup-blocked': 'Allow popups for Grantum, then try Google sign-in again.',
    'auth/account-exists-with-different-credential':
      'An account already uses this email. Sign in with your original method.',
    'auth/operation-not-allowed': 'This sign-in method is currently unavailable.',
    'auth/network-request-failed': 'Check your network connection and try again.',
    'auth/too-many-requests': 'Too many attempts. Try again later.',
  };
  return new Error(messages[error.code] ?? 'Sign-in is unavailable. Try again in a moment.');
}

function runAuth(work: () => Promise<void>) {
  return work().catch((error: unknown) => {
    throw authFailure(error);
  });
}

export function OnboardingWelcome({ start, signIn }: { start: () => void; signIn: () => void }) {
  return (
    <View style={styles.panel}>
      <Card>
        <AppText variant="h2">Start your grant workspace</AppText>
        <AppText color="muted">
          Create an account and set up your first project to start working on grant applications.
        </AppText>
        <AppButton label="Get started" variant="primary" onPress={start} />
        <AppButton label="Sign in" variant="ghost" onPress={signIn} />
        <Link href={`mailto:${GRANTUM_FIREBASE_SUPPORT_EMAIL}`} asChild>
          <AppText color="primary" variant="caption">
            Contact support
          </AppText>
        </Link>
      </Card>
    </View>
  );
}

export function OnboardingCredentials({
  signIn,
  changeMode,
  register,
}: {
  signIn: boolean;
  changeMode: () => void;
  register: (email: string, password: string, input: OnboardingInput) => Promise<void>;
}) {
  const action = useAction();
  const { effectiveWidth } = useLayoutMetrics();
  const passwordHintId = useId();
  const [method, setMethod] = useState<'email' | 'google'>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [project, setProject] = useState<StarterProject>(emptyProject);
  const emailReady = email.trim().length > 0 && password.length >= (signIn ? 1 : 6);
  function submit() {
    setMethod('email');
    void action.run(() =>
      runAuth(async () => {
        if (signIn) {
          await signInWithEmailAndPassword(grantumAuth(), email.trim(), password);
        } else {
          await register(email.trim(), password, { displayName: nickname.trim(), project });
        }
        setPassword('');
      })
    );
  }
  return (
    <View style={styles.panel}>
      <Card>
        <AppText variant="h2">
          {signIn ? 'Sign in to Grantum' : 'Create your Grantum account'}
        </AppText>
        <AppButton
          label="Sign in with Google"
          variant="outline"
          disabled={action.busy}
          isLoading={action.busy && method === 'google'}
          onPress={() => {
            setMethod('google');
            void action.run(() => runAuth(googleLogin));
          }}
        />
        {method === 'google' && <ActionMessage action={action} />}
        <View style={styles.section}>
          <AppText variant="h3">{signIn ? 'Sign in with email' : 'Register with email'}</AppText>
          <View style={effectiveWidth >= 700 ? styles.credentialRow : styles.fieldGap}>
            <View style={styles.credentialField}>
              <AppInput
                label="Email address"
                autoComplete="email"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                editable={!action.busy}
                value={email}
                onChangeText={setEmail}
              />
            </View>
            <View style={styles.credentialField}>
              <AppInput
                label="Password"
                autoComplete={signIn ? 'current-password' : 'new-password'}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                editable={!action.busy}
                value={password}
                onChangeText={setPassword}
                {...(!signIn &&
                  (Platform.OS === 'web'
                    ? { 'aria-describedby': passwordHintId }
                    : { accessibilityHint: passwordHint }))}
                {...(signIn && emailReady ? { onSubmitEditing: submit } : {})}
              />
              {!signIn && (
                <AppText color="muted" variant="caption" nativeID={passwordHintId}>
                  {passwordHint}
                </AppText>
              )}
            </View>
          </View>
          {!signIn && <Nickname value={nickname} onChange={setNickname} busy={action.busy} />}
        </View>
        {!signIn && <ProjectFields project={project} onChange={setProject} busy={action.busy} />}
        {method === 'email' && <ActionMessage action={action} />}
        <AppButton
          label={signIn ? 'Sign in with email' : 'Create account'}
          variant="primary"
          isLoading={action.busy && method === 'email'}
          disabled={
            action.busy || !emailReady || (!signIn && (!nickname.trim() || !projectReady(project)))
          }
          onPress={submit}
        />
        <AppButton
          label={signIn ? 'Create an account' : 'Already have an account? Sign in'}
          variant="ghost"
          disabled={action.busy}
          onPress={changeMode}
        />
      </Card>
    </View>
  );
}

export function CompleteOnboarding({
  member,
  api,
  draft,
  saved,
  logout,
}: {
  member: Session;
  api: ReturnType<typeof connectedApi>;
  draft?: { input: OnboardingInput; error?: string };
  saved: (member: Session) => void;
  logout: () => Promise<void>;
}) {
  const [nickname, setNickname] = useState(
    draft?.input.displayName ??
      (member.displayName && member.displayName !== 'Grantum member' ? member.displayName : '')
  );
  const [project, setProject] = useState(draft?.input.project ?? emptyProject);
  const action = useAction();
  const projectStep = member.profileCompleted || Boolean(draft);
  const projectNameInput = useRef<TextInput>(null);
  const moveToProject = useRef(false);

  useEffect(() => {
    if (!projectStep || action.busy || !moveToProject.current) return;
    moveToProject.current = false;
    if (Platform.OS === 'web') projectNameInput.current?.focus();
    else AccessibilityInfo.announceForAccessibility('Complete project profile first');
  }, [action.busy, projectStep]);
  return (
    <View style={styles.panel}>
      <Card>
        <AppText variant="h2">
          {draft
            ? 'Finish creating your workspace'
            : projectStep
              ? 'Complete project profile first'
              : 'Complete profile'}
        </AppText>
        {!projectStep && (
          <AppText color="muted">Choose the name you want to use in Grantum.</AppText>
        )}
        {(!projectStep || draft) && (
          <Nickname value={nickname} onChange={setNickname} busy={action.busy} />
        )}
        {projectStep && (
          <ProjectFields
            project={project}
            onChange={setProject}
            busy={action.busy}
            nameInput={projectNameInput}
          />
        )}
        {draft?.error && !action.error && !action.busy && (
          <AppText accessibilityRole="alert" color="failureText">
            {draft.error}
          </AppText>
        )}
        <ActionMessage action={action} />
        <AppButton
          label={projectStep ? 'Save project profile' : 'Save profile'}
          variant="primary"
          isLoading={action.busy}
          disabled={
            ((!projectStep || Boolean(draft)) && !nickname.trim()) ||
            (projectStep && !projectReady(project))
          }
          onPress={() =>
            void action.run(async () => {
              const current = projectStep
                ? await api.finishOnboarding({
                    ...(draft && { displayName: nickname.trim() }),
                    project,
                  })
                : await api.saveNickname(nickname.trim());
              if (!projectStep) moveToProject.current = true;
              saved(current);
            })
          }
        />
        <AppButton
          label="Sign out"
          variant="ghost"
          disabled={action.busy}
          onPress={() => void action.run(logout)}
        />
      </Card>
    </View>
  );
}

function Nickname({
  value,
  onChange,
  busy,
}: {
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
}) {
  return (
    <AppInput
      label="Nickname"
      value={value}
      onChangeText={onChange}
      editable={!busy}
      maxLength={120}
    />
  );
}

function projectReady(project: StarterProject) {
  return Boolean(project.name.trim() && project.projectType && project.projectRole);
}

function ProjectFields({
  project,
  onChange,
  busy,
  nameInput,
}: {
  project: StarterProject;
  onChange: (project: StarterProject) => void;
  busy: boolean;
  nameInput?: React.Ref<TextInput>;
}) {
  const presets = useQuery({
    queryKey: ['onboarding-presets'],
    queryFn: () => connectedApi().onboardingPresets(),
    staleTime: Infinity,
    retry: false,
  });
  return (
    <View style={styles.section}>
      <AppText variant="h3">Your first project</AppText>
      <AppInput
        label="Project name"
        inputRef={nameInput}
        value={project.name}
        onChangeText={(name) => onChange({ ...project, name })}
        maxLength={120}
        editable={!busy}
      />
      <QueryMessage
        pending={presets.isPending}
        error={presets.error}
        retry={() => void presets.refetch()}
      />
      {presets.data && (
        <>
          <PresetGroup
            label="Project type"
            options={presets.data.projectTypes}
            value={project.projectType}
            busy={busy}
            onChange={(projectType) => onChange({ ...project, projectType })}
          />
          <PresetGroup
            label="Your role"
            options={presets.data.projectRoles}
            value={project.projectRole}
            busy={busy}
            onChange={(projectRole) => onChange({ ...project, projectRole })}
          />
        </>
      )}
    </View>
  );
}

function PresetGroup({
  label,
  options,
  value,
  busy,
  onChange,
}: {
  label: string;
  options: string[];
  value: string;
  busy: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <View style={actionStyles.block} role="group" accessibilityLabel={label}>
      <AppText variant="label">{label}</AppText>
      <View style={actionStyles.row}>
        {options.map((option) => (
          <AppButton
            key={option}
            label={option}
            variant="outline"
            selected={value === option}
            disabled={busy}
            onPress={() => onChange(option)}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  section: { gap: 8, marginTop: 8 },
  fieldGap: { gap: 8 },
  credentialRow: { flexDirection: 'row', gap: 12 },
  credentialField: { flex: 1, minWidth: 0 },
});
