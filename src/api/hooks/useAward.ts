import { useQuery } from '@tanstack/react-query';
import { getDataSource } from '../dataSource';
import { queryKeys } from '../queryKeys';

export function useAward(grantId: string, slotKey?: string) {
  return useQuery({
    queryKey: queryKeys.award(grantId, slotKey),
    queryFn: () => getDataSource().getAward(grantId),
    enabled: Boolean(grantId),
  });
}
