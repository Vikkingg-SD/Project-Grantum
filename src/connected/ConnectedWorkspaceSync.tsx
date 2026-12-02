import { type PropsWithChildren } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppButton } from '@/components/atoms/AppButton';
import { AppText } from '@/components/atoms/AppText';
import { useTheme } from '@/hooks/useTheme';
import { useConnectedSession } from './ConnectedSessionProvider';
import { hydrateConnectedWorkspace } from './workspaceSync';
import { actionStyles, Card } from './ui';

export function ConnectedWorkspaceSync({ children }: PropsWithChildren) {
  const { isApiMode, firebaseUser, session, api, logout } = useConnectedSession();
  const queryClient = useQueryClient();
  const theme = useTheme();

  const activeUid = firebaseUser?.uid ?? null;
  const needsSync = isApiMode && Boolean(activeUid && session?.isOnboarded && api);

  const syncQuery = useQuery({
    queryKey: ['connected', 'workspace-sync', activeUid, session?.id],
    queryFn: async () => {
      await hydrateConnectedWorkspace(api!, session!, queryClient);
      return true;
    },
    enabled: needsSync,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  if (!isApiMode || !needsSync || syncQuery.isSuccess) {
    return <>{children}</>;
  }

  const syncError =
    syncQuery.error instanceof Error
      ? syncQuery.error.message
      : syncQuery.isError
        ? 'Unable to load your workspace.'
        : '';

  return (
    <SafeAreaView style={[styles.viewport, { backgroundColor: theme.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Card>
          {syncError ? (
            <View style={actionStyles.block}>
              <AppText accessibilityRole="alert" color="failureText">
                {syncError}
              </AppText>
              <View style={actionStyles.row}>
                <AppButton label="Retry" onPress={() => void syncQuery.refetch()} />
                <AppButton label="Sign out" variant="outline" onPress={() => void logout()} />
              </View>
            </View>
          ) : (
            <View style={styles.loadingRow}>
              <ActivityIndicator color={theme.primary} />
              <AppText accessibilityLiveRegion="polite">Loading your workspace…</AppText>
            </View>
          )}
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1 },
  content: {
    gap: 16,
    paddingHorizontal: 16,
    paddingTop: 32,
    maxWidth: 640,
    width: '100%',
    alignSelf: 'center',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
});
