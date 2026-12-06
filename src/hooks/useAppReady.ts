import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { useFonts } from 'expo-font';
import { ENV } from '@/config/env';
import { useThemeStore } from '@/store/useThemeStore';
import { useWorkspaceStore, hydrateWorkspace } from '@/store/useWorkspaceStore';
import { useWorkbenchStore, hydrateWorkbench } from '@/store/useWorkbenchStore';
import { useProgressStore, hydrateProgress } from '@/store/useProgressStore';
import {
  useEligibilityPreflightStore,
  hydrateEligibilityPreflight,
} from '@/store/useEligibilityPreflightStore';

const NATIVE_FONT_TIMEOUT_MS = 2500;

function subscribeToHydration(notify: () => void) {
  const start = useThemeStore.persist.onHydrate(notify);
  const finish = useThemeStore.persist.onFinishHydration(notify);
  const workspace = useWorkspaceStore.subscribe(notify);
  const workbench = useWorkbenchStore.subscribe(notify);
  const progress = useProgressStore.subscribe(notify);
  const preflight = useEligibilityPreflightStore.subscribe(notify);
  return () => {
    start();
    finish();
    workspace();
    workbench();
    progress();
    preflight();
  };
}
const hydrationSnapshot = () =>
  useThemeStore.persist.hasHydrated() &&
  (ENV.DATA_SOURCE === 'api' ||
    (useWorkspaceStore.getState().hydrated &&
      useWorkbenchStore.getState().hydrated &&
      useProgressStore.getState().hydrated &&
      useEligibilityPreflightStore.getState().hydrated));
const serverHydrationSnapshot = () => false;

export function useAppReady(): boolean {
  useEffect(() => {
    if (ENV.DATA_SOURCE === 'api') return;
    void hydrateWorkspace();
    void hydrateWorkbench();
    void hydrateProgress();
    void hydrateEligibilityPreflight();
  }, []);
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular: require('@expo-google-fonts/inter/Inter_400Regular.ttf'),
    Inter_500Medium: require('@expo-google-fonts/inter/Inter_500Medium.ttf'),
    Inter_600SemiBold: require('@expo-google-fonts/inter/Inter_600SemiBold.ttf'),
    Inter_700Bold: require('@expo-google-fonts/inter/Inter_700Bold.ttf'),
    JetBrainsMono_500Medium: require('@expo-google-fonts/jetbrains-mono/JetBrainsMono_500Medium.ttf'),
    JetBrainsMono_700Bold: require('@expo-google-fonts/jetbrains-mono/JetBrainsMono_700Bold.ttf'),
  });
  const [nativeFontTimedOut, setNativeFontTimedOut] = useState(Platform.OS === 'web');
  useEffect(() => {
    if (Platform.OS === 'web' || fontsLoaded || fontError) return;
    const timer = setTimeout(() => setNativeFontTimedOut(true), NATIVE_FONT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [fontsLoaded, fontError]);

  // React rechecks the snapshot when subscribing, including hydration that
  // completes between render and subscription on a cached reload.
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    hydrationSnapshot,
    serverHydrationSnapshot
  );

  const fontsReady =
    Platform.OS === 'web' ? true : Boolean(fontsLoaded || fontError || nativeFontTimedOut);

  return Boolean(hydrated && fontsReady);
}
