import { ENV } from '@/config/env';
import { connectedDataSource } from '@/connected/connectedDataSource';
import { mockDataSource } from '@/mock/mockDataSource';
import type { DataSource } from '@/types/api';

let dataSource: DataSource | null = null;

export function getDataSource(): DataSource {
  if (!dataSource) {
    if (ENV.DATA_SOURCE === 'mock') {
      dataSource = mockDataSource;
    } else {
      dataSource = connectedDataSource;
    }
  }
  return dataSource;
}
