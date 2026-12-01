import React from 'react';
import { Slot } from 'expo-router';
import { ENV } from '@/config/env';
import { WorkspaceShell } from '@/components/templates/WorkspaceShell';

export default function WorkspaceLayout() {
  if (ENV.DATA_SOURCE === 'api') return <Slot />;
  return (
    <WorkspaceShell>
      <Slot />
    </WorkspaceShell>
  );
}
