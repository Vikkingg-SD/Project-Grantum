import type { DashboardSummary } from '@/types/api';

export const mockDashboardSummary: DashboardSummary = {
  greetingName: '',
  pipeline: [
    { label: 'Discovery', count: 0 },
    { label: 'Saved', count: 0 },
    { label: 'Draft', count: 0 },
    { label: 'Audit', count: 0 },
    { label: 'Ready', count: 0 },
    { label: 'Awarded', count: 0 },
  ],
  profileCompletionPct: 0,
  activeDraft: null,
};
