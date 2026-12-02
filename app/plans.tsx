import React from 'react';
import { WorkspaceShell } from '@/components/templates/WorkspaceShell';
import { ConnectedSessionGate } from '@/connected/ConnectedSessionGate';
import { ConnectedWorkspaceSync } from '@/connected/ConnectedWorkspaceSync';
import PlansScreen from '@/screens/PlansScreen';

export default function PlansRoute() {
  return (
    <ConnectedSessionGate>
      <ConnectedWorkspaceSync>
        <WorkspaceShell>
          <PlansScreen />
        </WorkspaceShell>
      </ConnectedWorkspaceSync>
    </ConnectedSessionGate>
  );
}
