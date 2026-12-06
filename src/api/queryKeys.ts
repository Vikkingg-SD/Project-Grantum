import type { GrantSearchParams } from '@/types/api';

export const queryKeys = {
  grants: (params?: GrantSearchParams) =>
    [
      'grants',
      params?.q ?? '',
      [...(params?.region ?? [])].sort(),
      [...(params?.category ?? [])].sort(),
      [...(params?.stage ?? [])].sort(),
      [...(params?.participation ?? [])].sort(),
      [...(params?.teamSize ?? [])].sort(),
      Boolean(params?.savedOnly),
      params?.projectId ?? '',
    ] as const,
  grant: (grantId: string) => ['grant', grantId] as const,
  draft: (grantId: string, slotKey?: string) =>
    slotKey
      ? (['proposal-draft', grantId, slotKey] as const)
      : (['proposal-draft', grantId] as const),
  sections: (grantId: string) => ['proposal-sections', grantId] as const,
  audit: (grantId: string, slotKey?: string) =>
    slotKey ? (['audit-status', grantId, slotKey] as const) : (['audit-status', grantId] as const),
  award: (grantId: string, slotKey?: string) =>
    slotKey ? (['award', grantId, slotKey] as const) : (['award', grantId] as const),
  dashboard: ['dashboard-summary'] as const,
  me: ['auth', 'me'] as const,
};
