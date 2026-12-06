import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  type User,
} from '@firebase/auth';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/client';
import { ENV } from '@/config/env';
import { connectedApi, type ConnectedClient, type OnboardingInput, type Session } from './api';
import { grantumAuth } from './firebaseSession';
import { resetConnectedClientStores } from './resetClientStores';

export type RegistrationDraft = {
  uid: string;
  input: OnboardingInput;
  error: string;
};

type ConnectedSessionContextValue = {
  isApiMode: boolean;
  firebaseUser: User | null | undefined;
  session: Session | null;
  api: ConnectedClient | null;
  loading: boolean;
  authError: string;
  denied: ApiError | null;
  sessionError: Error | null;
  registering: boolean;
  registration: RegistrationDraft | undefined;
  register: (email: string, password: string, input: OnboardingInput) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  saveSession: (uid: string, member: Session) => Promise<void>;
};

const INERT_CONTEXT: ConnectedSessionContextValue = {
  isApiMode: false,
  firebaseUser: null,
  session: null,
  api: null,
  loading: false,
  authError: '',
  denied: null,
  sessionError: null,
  registering: false,
  registration: undefined,
  register: async () => undefined,
  logout: async () => undefined,
  refreshSession: async () => undefined,
  saveSession: async () => undefined,
};

const ConnectedSessionContext = createContext<ConnectedSessionContextValue>(INERT_CONTEXT);

export function ConnectedSessionProvider({ children }: PropsWithChildren) {
  const isApiMode = ENV.DATA_SOURCE === 'api';
  const queryClient = useQueryClient();
  const [firebaseUser, setFirebaseUser] = useState<User | null | undefined>(() =>
    isApiMode ? undefined : null
  );
  const [authError, setAuthError] = useState('');
  const [registering, setRegistering] = useState(false);
  const [registration, setRegistration] = useState<RegistrationDraft>();
  const lastUidRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (!isApiMode) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void Promise.resolve().then(() => {
      if (!active) return;
      try {
        unsubscribe = onAuthStateChanged(grantumAuth(), (user) => {
          const nextUid = user?.uid ?? null;
          const prevUid = lastUidRef.current;
          if (prevUid !== undefined && prevUid !== nextUid) {
            void queryClient.cancelQueries();
            queryClient.clear();
            resetConnectedClientStores(prevUid ?? undefined);
          }
          lastUidRef.current = nextUid;
          setFirebaseUser(user);
        });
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
  }, [isApiMode, queryClient]);

  const sessionQuery = useQuery({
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
    enabled: isApiMode && Boolean(firebaseUser) && !registering,
    staleTime: 60_000,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    retry: false,
  });

  useEffect(() => {
    if (!isApiMode) return;
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active' && Date.now() - sessionQuery.dataUpdatedAt > 60_000) {
        void queryClient.invalidateQueries({ queryKey: ['connected', 'session'] });
      }
    });
    return () => listener.remove();
  }, [isApiMode, queryClient, sessionQuery]);

  useEffect(() => {
    if (!isApiMode || !sessionQuery.data?.denied) return;
    queryClient.removeQueries({
      predicate: ({ queryKey }) => queryKey[0] === 'connected' && queryKey[1] !== 'session',
    });
  }, [isApiMode, sessionQuery.data?.denied, queryClient]);

  const saveSession = useCallback(
    async (uid: string, member: Session) => {
      const key = ['connected', 'session', uid];
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData(key, { member, denied: null });
    },
    [queryClient]
  );

  const register = useCallback(
    async (email: string, password: string, input: OnboardingInput) => {
      if (!isApiMode) return;
      setRegistering(true);
      try {
        const { user } = await createUserWithEmailAndPassword(grantumAuth(), email, password);
        const client = connectedApi(user);
        try {
          await client.session();
          await saveSession(user.uid, await client.finishOnboarding(input));
          setRegistration(undefined);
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
    },
    [isApiMode, saveSession]
  );

  const logout = useCallback(async () => {
    if (!isApiMode) return;
    const currentUid = firebaseUser?.uid ?? sessionQuery.data?.member?.id;
    await queryClient.cancelQueries();
    await signOut(grantumAuth());
    setRegistration(undefined);
    queryClient.clear();
    resetConnectedClientStores(currentUid);
  }, [firebaseUser?.uid, isApiMode, queryClient, sessionQuery.data?.member?.id]);

  const refreshSession = useCallback(async () => {
    if (!isApiMode) return;
    await sessionQuery.refetch();
  }, [isApiMode, sessionQuery]);

  const api = useMemo(
    () => (isApiMode && firebaseUser ? connectedApi(firebaseUser) : null),
    [isApiMode, firebaseUser]
  );

  const value = useMemo<ConnectedSessionContextValue>(() => {
    if (!isApiMode) return INERT_CONTEXT;
    const loading =
      !authError &&
      !registering &&
      (firebaseUser === undefined ||
        (Boolean(firebaseUser) && sessionQuery.isPending && !sessionQuery.data));
    return {
      isApiMode: true,
      firebaseUser,
      session: sessionQuery.data?.member ?? null,
      api,
      loading,
      authError,
      denied: sessionQuery.data?.denied ?? null,
      sessionError: sessionQuery.error instanceof Error ? sessionQuery.error : null,
      registering,
      registration,
      register,
      logout,
      refreshSession,
      saveSession,
    };
  }, [
    isApiMode,
    authError,
    firebaseUser,
    registering,
    sessionQuery.isPending,
    sessionQuery.data,
    sessionQuery.error,
    api,
    registration,
    register,
    logout,
    refreshSession,
    saveSession,
  ]);

  return (
    <ConnectedSessionContext.Provider value={value}>{children}</ConnectedSessionContext.Provider>
  );
}

export function useConnectedSession() {
  return useContext(ConnectedSessionContext);
}
