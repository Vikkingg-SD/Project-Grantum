import type { DataSource } from '@/types/api';

function unavailable(): never {
  throw new Error('Mock data source is excluded from connected production bundles.');
}

export const mockDataSource: DataSource = new Proxy({} as DataSource, {
  get: () => unavailable,
});
