import React from 'react';
import { Redirect } from 'expo-router';
import { ENV } from '@/config/env';
import { useGrants } from '@/api/hooks/useGrants';
import { ScreenContainer } from '@/components/templates/ScreenContainer';
import { EmptyStateLayout } from '@/components/templates/EmptyStateLayout';
import { ROUTE_COPY } from '@/config/copy';
import { ConnectedSessionGate } from '@/connected/ConnectedSessionGate';
import { ConnectedWorkspaceSync } from '@/connected/ConnectedWorkspaceSync';

// Recovery links have no grant context; choose only from the queried catalog, or fall back to standalone in API mode.
export default function DashboardEntryRoute() {
  return (
    <ConnectedSessionGate>
      <ConnectedWorkspaceSync>
        <PreviewDashboardEntry />
      </ConnectedWorkspaceSync>
    </ConnectedSessionGate>
  );
}

function PreviewDashboardEntry() {
  const grants = useGrants();
  const grant = grants.data?.[0];
  if (grant) {
    return (
      <Redirect href={{ pathname: '/grants/[grantID]/dashboard', params: { grantID: grant.id } }} />
    );
  }
  if (ENV.DATA_SOURCE === 'api' && !grants.isPending && !grants.isError) {
    return (
      <Redirect
        href={{ pathname: '/grants/[grantID]/dashboard', params: { grantID: 'standalone' } }}
      />
    );
  }
  return (
    <ScreenContainer>
      <EmptyStateLayout
        title={
          grants.isError
            ? ROUTE_COPY.faultTitle
            : grants.isPending
              ? ROUTE_COPY.loadingTitle
              : ROUTE_COPY.emptyTitle
        }
        description={
          grants.error?.message ??
          (grants.isPending ? ROUTE_COPY.loadingCatalog : ROUTE_COPY.emptyCatalog)
        }
        ctaLabel={!grants.isPending ? ROUTE_COPY.retry : undefined}
        onCtaPress={() => {
          void grants.refetch();
        }}
      />
    </ScreenContainer>
  );
}
