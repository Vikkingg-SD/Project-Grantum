import React from 'react';
import { Slot } from 'expo-router';
import { WorkspaceShell } from '@/components/templates/WorkspaceShell';
import { ConnectedSessionGate } from '@/connected/ConnectedSessionGate';
import { ConnectedWorkspaceSync } from '@/connected/ConnectedWorkspaceSync';

export default function WorkspaceLayout() {
  return (
    <ConnectedSessionGate>
      <ConnectedWorkspaceSync>
        <WorkspaceShell>
          <Slot />
        </WorkspaceShell>
      </ConnectedWorkspaceSync>
    </ConnectedSessionGate>
  );
}
