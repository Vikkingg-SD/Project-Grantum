import { Redirect, useLocalSearchParams } from 'expo-router';
import { ENV } from '@/config/env';

const STATIC_VIEWS: Record<string, string> = {
  Discovery: '/discover',
  'My Works': '/my-works',
  'Project Profile': '/project-profile',
  Settings: '/settings',
  Staff: '/admin',
  Plans: '/plans',
  Affiliate: '/affiliate-campaign',
};

const APPLICATION_SECTIONS: Record<string, string> = {
  Drafting: 'drafting',
  Audit: 'audit-studio',
  Budget: 'audit-studio',
  Export: 'export-humanizer',
  'Progress Tracking': 'progress-tracking',
};

export default function ConnectedRoute() {
  const { view, grantId, attemptId, section } = useLocalSearchParams<{
    view?: string;
    grantId?: string;
    attemptId?: string;
    section?: string;
  }>();
  if (ENV.DATA_SOURCE !== 'api') return <Redirect href="/" />;

  if (view && STATIC_VIEWS[view]) {
    return <Redirect href={STATIC_VIEWS[view] as '/discover'} />;
  }
  if (view === 'Application' && grantId) {
    const slug = (section && APPLICATION_SECTIONS[section]) || 'drafting';
    return (
      <Redirect
        href={{
          pathname: `/grants/[grantID]/${slug}` as '/grants/[grantID]/drafting',
          params: { grantID: grantId, attemptId },
        }}
      />
    );
  }
  return <Redirect href="/dashboard" />;
}
