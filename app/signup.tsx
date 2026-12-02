import { Redirect, useLocalSearchParams } from 'expo-router';
import { ENV } from '@/config/env';
import { ConnectedSessionGate } from '@/connected/ConnectedSessionGate';

export default function SignupRoute() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  if (ENV.DATA_SOURCE !== 'api') return <Redirect href="/" />;
  return (
    <ConnectedSessionGate entry={mode === 'signin' ? 'signin' : 'signup'}>
      <Redirect href="/dashboard" />
    </ConnectedSessionGate>
  );
}
