import { useState, type PropsWithChildren } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usePathname, useRouter } from 'expo-router';
import { AppButton } from '@/components/atoms/AppButton';
import { AppText } from '@/components/atoms/AppText';
import { useTheme } from '@/hooks/useTheme';
import { useConnectedSession } from './ConnectedSessionProvider';
import { CompleteOnboarding, OnboardingCredentials, OnboardingWelcome } from './OnboardingPane';
import { actionStyles, Card } from './ui';

type GateEntry = 'welcome' | 'signup' | 'signin';

export function ConnectedSessionGate({
  children,
  entry = 'welcome',
}: PropsWithChildren<{ entry?: GateEntry }>) {
  const {
    isApiMode,
    firebaseUser,
    session,
    api,
    loading,
    authError,
    denied,
    sessionError,
    registering,
    registration,
    register,
    logout,
    refreshSession,
    saveSession,
  } = useConnectedSession();
  const theme = useTheme();
  const pathname = usePathname();
  const router = useRouter();
  const [mode, setMode] = useState<GateEntry>(entry);

  const handleWelcomeStart = () => {
    if (pathname === '/dashboard' || pathname === '/connected') {
      router.push('/signup');
      return;
    }
    setMode('signup');
  };

  if (!isApiMode) return <>{children}</>;

  if (firebaseUser && session?.isOnboarded && !authError && !denied && !registering) {
    return <>{children}</>;
  }

  return (
    <SafeAreaView style={[styles.viewport, { backgroundColor: theme.background }]}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <AppText variant="h1" color="primary" style={styles.brand}>
          Grantum
        </AppText>
        {authError ? (
          <Card>
            <AppText accessibilityRole="alert" color="failureText">
              {authError}
            </AppText>
            {firebaseUser ? <AppButton label="Sign out" onPress={() => void logout()} /> : null}
          </Card>
        ) : loading ? (
          <Card>
            <View style={styles.loadingRow}>
              <ActivityIndicator color={theme.primary} />
              <AppText accessibilityLiveRegion="polite">Loading your Grantum session…</AppText>
            </View>
          </Card>
        ) : !firebaseUser || registering ? (
          mode === 'welcome' ? (
            <OnboardingWelcome start={handleWelcomeStart} signIn={() => setMode('signin')} />
          ) : (
            <OnboardingCredentials
              key={mode}
              signIn={mode === 'signin'}
              changeMode={() => setMode((prev) => (prev === 'signup' ? 'signin' : 'signup'))}
              register={register}
            />
          )
        ) : denied || sessionError || !session || !api ? (
          <Card>
            <View style={actionStyles.block}>
              <AppText accessibilityRole="alert" color="failureText">
                {(denied ?? sessionError)?.message ?? 'Unable to verify your Grantum session.'}
              </AppText>
              <View style={actionStyles.row}>
                <AppButton label="Retry" onPress={() => void refreshSession()} />
                <AppButton label="Sign out" variant="outline" onPress={() => void logout()} />
              </View>
            </View>
          </Card>
        ) : (
          <CompleteOnboarding
            key={firebaseUser.uid}
            member={session}
            api={api}
            draft={registration?.uid === firebaseUser.uid ? registration : undefined}
            saved={(member) => void saveSession(firebaseUser.uid, member)}
            logout={logout}
          />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1 },
  brand: { maxWidth: 560, width: '100%', alignSelf: 'center' },
  content: {
    gap: 16,
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 32,
    maxWidth: 880,
    width: '100%',
    alignSelf: 'center',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
});
