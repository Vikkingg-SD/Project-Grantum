import { ENV } from '@/config/env';
import { connectedDataSource } from '@/connected/connectedDataSource';
import type { DataSource } from '@/types/api';

let dataSource: DataSource | null = null;

export function getDataSource(): DataSource {
  if (!dataSource) {
    if (ENV.DATA_SOURCE === 'mock') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      dataSource = (require('@/mock/mockDataSource') as { mockDataSource: DataSource })
        .mockDataSource;
    } else {
      dataSource = connectedDataSource;
    }
  }
  return dataSource;
}
