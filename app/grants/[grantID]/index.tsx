import { withConnectedRoute } from '@/connected/withConnectedRoute';
import React from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useActiveGrantId } from '@/hooks/useActiveGrantId';

function GrantIndexRoute() {
  const grantID = useActiveGrantId();
  const { attemptId } = useLocalSearchParams<{ attemptId?: string | string[] }>();
  return (
    <Redirect href={{ pathname: '/grants/[grantID]/dashboard', params: { grantID, attemptId } }} />
  );
}

export default withConnectedRoute(GrantIndexRoute, { view: 'Dashboard' });
