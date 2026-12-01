import type { ComponentType } from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { ENV } from '@/config/env';
import type { AttemptTab } from './AttemptPane';

type Destination =
  | {
      view:
        | 'Dashboard'
        | 'Discovery'
        | 'My Works'
        | 'Project Profile'
        | 'Settings'
        | 'Staff'
        | 'Affiliate';
      section?: never;
    }
  | { view: 'Application'; section: AttemptTab };

export function withConnectedRoute(Preview: ComponentType, destination: Destination) {
  function WorkspaceRoute() {
    const { grantID, attemptId, projectId } = useLocalSearchParams<{
      grantID?: string;
      attemptId?: string | string[];
      projectId?: string | string[];
    }>();
    if (ENV.DATA_SOURCE !== 'api') return <Preview />;

    return (
      <Redirect
        href={{
          pathname: '/connected',
          params: {
            ...destination,
            grantId: grantID,
            attemptId: typeof attemptId === 'string' ? attemptId : undefined,
            projectId: typeof projectId === 'string' ? projectId : undefined,
          },
        }}
      />
    );
  }
  return WorkspaceRoute;
}
