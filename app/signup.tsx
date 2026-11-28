import { Redirect, useLocalSearchParams } from 'expo-router';
import { ConnectedWorkspace } from '@/connected/ConnectedWorkspace';
import { ENV } from '@/config/env';

export default function SignupRoute() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  if (ENV.DATA_SOURCE !== 'api') return <Redirect href="/" />;
  return <ConnectedWorkspace entry={mode === 'signin' ? 'signin' : 'signup'} />;
}
