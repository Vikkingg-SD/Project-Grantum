export const STANDALONE_GRANT_ID = 'standalone';

const projectVersions = new Map<string, number>();
const attemptVersions = new Map<string, number>();
const bountyVersions = new Map<string, number>();
const attemptQueues = new Map<string, Promise<void>>();

export function getProjectVersion(projectId: string): number | undefined {
  return projectVersions.get(projectId);
}

export function setProjectVersion(projectId: string, version: number): void {
  projectVersions.set(projectId, version);
}

export function getAttemptVersion(attemptId: string): number | undefined {
  return attemptVersions.get(attemptId);
}

export function setAttemptVersion(attemptId: string, version: number): void {
  attemptVersions.set(attemptId, version);
}

export function getBountyVersion(bountyId: string): number | undefined {
  return bountyVersions.get(bountyId);
}

export function setBountyVersion(bountyId: string, version: number): void {
  bountyVersions.set(bountyId, version);
}

export function enqueueAttemptMutation<T>(attemptId: string, task: () => Promise<T>): Promise<T> {
  const prev = attemptQueues.get(attemptId) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(task);
  const tail = run.then(
    () => undefined,
    () => undefined
  );
  attemptQueues.set(attemptId, tail);
  void tail.finally(() => {
    if (attemptQueues.get(attemptId) === tail) {
      attemptQueues.delete(attemptId);
    }
  });
  return run;
}

export function resetConnectedServerVersions(): void {
  projectVersions.clear();
  attemptVersions.clear();
  bountyVersions.clear();
  attemptQueues.clear();
}

export function createRequestUuid(): string {
  const randomUUID = globalThis.crypto?.randomUUID;
  if (typeof randomUUID === 'function') {
    return randomUUID.call(globalThis.crypto);
  }
  const bytes = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
