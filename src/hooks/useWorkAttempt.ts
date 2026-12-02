import { useLocalSearchParams } from 'expo-router';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { resolveWorkAttempt } from '@/utils/workspace';

export function useWorkAttempt(
  grantId: string,
  options?: { attemptId: string | string[] | undefined }
) {
  const { attemptId } = useLocalSearchParams<{ attemptId?: string | string[] }>();
  const workspace = useWorkspaceStore((state) => state.workspace);
  const projectId = useWorkspaceStore((state) => state.activeProjectId);
  return resolveWorkAttempt(workspace, projectId, grantId, options ? options.attemptId : attemptId);
}
