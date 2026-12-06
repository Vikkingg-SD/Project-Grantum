import React, { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { ApiError } from '@/api/client';
import { ScreenContainer } from '@/components/templates/ScreenContainer';
import { AppText } from '@/components/atoms/AppText';
import { AppInput } from '@/components/atoms/AppInput';
import { AppButton } from '@/components/atoms/AppButton';
import { ToggleSwitch } from '@/components/atoms/ToggleSwitch';
import { useConnectedSession } from '@/connected/ConnectedSessionProvider';
import { resetConnectedClientStores } from '@/connected/resetClientStores';
import { saveConnectedPersonalSettings } from '@/connected/workspaceSync';
import { downloadAccountJson } from '@/connected/download';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { useTheme } from '@/hooks/useTheme';
import { styles } from './workspacePageStyles';

export default function PersonalSettingsScreen() {
  const { session } = useConnectedSession();
  const nickname = useWorkspaceStore((state) => state.nickname);
  const userId = useWorkspaceStore((state) => state.userId);
  const digestEnabled = useWorkspaceStore((state) => state.digestEnabled);
  const hydrated = useWorkspaceStore((state) => state.hydrated);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  return (
    <PersonalSettingsForm
      key={`${userId}:${nickname}:${digestEnabled}:${Boolean(session?.analyticsOptIn)}:${hydrated ? 'h' : 'l'}`}
      initialName={nickname}
      initialDigest={digestEnabled}
      initialAnalytics={Boolean(session?.analyticsOptIn)}
      notice={notice}
      error={error}
      setNotice={setNotice}
      setError={setError}
    />
  );
}

function PersonalSettingsForm({
  initialName,
  initialDigest,
  initialAnalytics,
  notice,
  error,
  setNotice,
  setError,
}: {
  initialName: string;
  initialDigest: boolean;
  initialAnalytics: boolean;
  notice: string;
  error: string;
  setNotice: (msg: string) => void;
  setError: (msg: string) => void;
}) {
  const router = useRouter();
  const theme = useTheme();
  const { isApiMode, api, session, firebaseUser, saveSession, logout } = useConnectedSession();
  const userId = useWorkspaceStore((state) => state.userId);
  const persistenceStatus = useWorkspaceStore((state) => state.persistenceStatus);
  const setPersonalSettings = useWorkspaceStore((state) => state.setPersonalSettings);
  const [name, setName] = useState(initialName);
  const [digest, setDigest] = useState(initialDigest);
  const [analyticsOptIn, setAnalyticsOptIn] = useState(initialAnalytics);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const validName = name.trim().length > 0;

  const handleSave = async () => {
    if (!validName || saving) return;
    if (isApiMode && api && session && firebaseUser) {
      setSaving(true);
      setError('');
      setNotice('');
      try {
        await saveConnectedPersonalSettings(
          api,
          session,
          {
            displayName: name.trim(),
            digestEnabled: digest,
            analyticsOptIn,
          },
          saveSession,
          firebaseUser.uid
        );
        setNotice('Settings updated.');
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'Unable to save settings.');
      } finally {
        setSaving(false);
      }
      return;
    }
    setPersonalSettings(name, digest);
    setNotice('Settings updated.');
  };

  const handleExportAccount = async () => {
    if (!api || exporting) return;
    setExporting(true);
    setError('');
    setNotice('');
    try {
      const data = await api.exportAccount();
      await downloadAccountJson(JSON.stringify(data, null, 2));
      setNotice('Account data exported.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to export account data.');
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!api || deleting) return;
    setDeleting(true);
    setError('');
    try {
      await api.deleteAccount();
      resetConnectedClientStores(session?.id ?? firebaseUser?.uid);
      await logout();
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        setError('Sign out and sign back in recently before deleting your account.');
      } else {
        setError(failure instanceof Error ? failure.message : 'Unable to delete account.');
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <ScreenContainer insetEdges={[]}>
      <View style={styles.pageContent}>
        <AppText variant="h1">Personal settings</AppText>
        <AppText color="muted">Manage your display name and workspace preferences.</AppText>
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <AppText color="muted" selectable>
            User ID: {userId}
          </AppText>
          <AppInput
            label="Display name"
            value={name}
            onChangeText={setName}
            maxLength={80}
            error={!validName ? 'Enter a display name.' : undefined}
          />
          <View style={styles.rowBetween}>
            <AppText>Deadline and sync digest</AppText>
            <ToggleSwitch label="Deadline and sync digest" checked={digest} onChange={setDigest} />
          </View>
          {isApiMode && session?.analyticsAvailable ? (
            <View style={styles.rowBetween}>
              <AppText>Share optional product analytics</AppText>
              <ToggleSwitch
                label="Share optional product analytics"
                checked={analyticsOptIn}
                onChange={setAnalyticsOptIn}
              />
            </View>
          ) : null}
          <AppText variant="caption" color="muted">
            Preferences save automatically. Push notification delivery will activate once connected.
          </AppText>
          <AppButton
            label="Save settings"
            variant="primary"
            isLoading={saving}
            disabled={!validName || saving}
            onPress={() => void handleSave()}
          />
          {Boolean(error) && (
            <AppText accessibilityRole="alert" color="failureText">
              {error}
            </AppText>
          )}
          {Boolean(notice) && (
            <AppText accessibilityLiveRegion="polite" color="verified">
              {notice}
            </AppText>
          )}
          <AppText variant="caption" color="muted">
            {persistenceStatus === 'device-saved'
              ? 'Preferences saved.'
              : persistenceStatus === 'saving'
                ? 'Saving preferences…'
                : 'Storage unavailable; preferences apply to the current session.'}
          </AppText>
          <AppButton
            label="Replay onboarding tour"
            variant="outline"
            onPress={() =>
              router.push({
                pathname: '/onboarding',
                params: { replay: '1', returnTo: '/settings' },
              })
            }
          />
          <AppButton
            label="Subscriptions & plans overview"
            variant="outline"
            onPress={() => router.push({ pathname: '/plans', params: { returnTo: '/settings' } })}
          />
          {isApiMode && api ? (
            <>
              <AppButton
                label="Export my data (JSON)"
                variant="outline"
                isLoading={exporting}
                disabled={exporting}
                onPress={() => void handleExportAccount()}
              />
              {!confirmDelete ? (
                <AppButton
                  label="Delete my account"
                  variant="danger"
                  onPress={() => setConfirmDelete(true)}
                />
              ) : (
                <View style={styles.rowWrap}>
                  <AppButton
                    label="Confirm account deletion"
                    variant="danger"
                    isLoading={deleting}
                    disabled={deleting}
                    onPress={() => void handleDeleteAccount()}
                  />
                  <AppButton
                    label="Cancel"
                    variant="outline"
                    disabled={deleting}
                    onPress={() => setConfirmDelete(false)}
                  />
                </View>
              )}
            </>
          ) : null}
        </View>
      </View>
    </ScreenContainer>
  );
}
