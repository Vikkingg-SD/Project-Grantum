import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useProgressStore } from '@/store/useProgressStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { emptyWorkbench } from '@/utils/drafting';
import { createEmptyProgressRecord } from '@/utils/progressTracking';
import type { Attempt, Audit, ProjectRevision, Revision, WorkplanTask } from './api';
import { useConnectedSession } from './ConnectedSessionProvider';
import {
  encodeProjectRevisionId,
  mapAttemptRevisionsAndAuditsToWorkbench,
  mapTasksToProgressRecord,
  projectDossierToFields,
} from './workspaceSync';

export function useAttemptRevisions(attemptId?: string, slotKey?: string) {
  const { isApiMode, api } = useConnectedSession();
  const query = useQuery({
    queryKey: ['connected', 'attempt-revisions', attemptId],
    enabled: Boolean(isApiMode && api && attemptId),
    retry: false,
    staleTime: 30_000,
    queryFn: () => api!.get<Revision[]>(`/attempts/${encodeURIComponent(attemptId!)}/revisions`),
  });

  useEffect(() => {
    if (!query.data || !attemptId || !slotKey) return;
    useWorkbenchStore.setState((prev) => {
      const current = prev.work[slotKey] ?? emptyWorkbench();
      const mapped = mapAttemptRevisionsAndAuditsToWorkbench(
        attemptId,
        current,
        query.data,
        undefined
      );
      return {
        work: {
          ...prev.work,
          [slotKey]: mapped,
        },
      };
    });
  }, [attemptId, query.data, slotKey]);

  return query;
}

export function useAttemptAudits(attemptId?: string, slotKey?: string) {
  const { isApiMode, api } = useConnectedSession();
  const query = useQuery({
    queryKey: ['connected', 'attempt-audits', attemptId],
    enabled: Boolean(isApiMode && api && attemptId),
    retry: false,
    staleTime: 30_000,
    queryFn: () => api!.get<Audit[]>(`/attempts/${encodeURIComponent(attemptId!)}/audits`),
  });

  useEffect(() => {
    if (!query.data || !attemptId || !slotKey) return;
    useWorkbenchStore.setState((prev) => {
      const current = prev.work[slotKey] ?? emptyWorkbench();
      const mapped = mapAttemptRevisionsAndAuditsToWorkbench(
        attemptId,
        current,
        undefined,
        query.data
      );
      return {
        work: {
          ...prev.work,
          [slotKey]: mapped,
        },
      };
    });
  }, [attemptId, query.data, slotKey]);

  return query;
}

export function useAttemptTasks(attemptId?: string, slotKey?: string) {
  const { isApiMode, api } = useConnectedSession();
  const query = useQuery({
    queryKey: ['connected', 'attempt-tasks', attemptId],
    enabled: Boolean(isApiMode && api && attemptId),
    retry: false,
    staleTime: 30_000,
    queryFn: async () => {
      const [attempt, tasks] = await Promise.all([
        api!.attempt(attemptId!),
        api!.get<WorkplanTask[]>(`/attempts/${encodeURIComponent(attemptId!)}/tasks`),
      ]);
      return { attempt, tasks };
    },
  });

  useEffect(() => {
    if (!query.data || !slotKey) return;
    const record = mapTasksToProgressRecord(
      slotKey,
      query.data.attempt as Attempt,
      query.data.tasks
    );
    useProgressStore.setState((prev) => ({
      records: {
        ...prev.records,
        [slotKey]: {
          ...(prev.records[slotKey] ?? createEmptyProgressRecord(slotKey)),
          taskOverrides: record.taskOverrides,
          updatedAt: record.updatedAt,
        },
      },
    }));
  }, [query.data, slotKey]);

  return query;
}

export function useProjectRevisions(projectId?: string) {
  const { isApiMode, api, session } = useConnectedSession();
  const query = useQuery({
    queryKey: ['connected', 'project-revisions', projectId],
    enabled: Boolean(isApiMode && api && projectId),
    retry: false,
    staleTime: 30_000,
    queryFn: () =>
      api!.get<ProjectRevision[]>(`/projects/${encodeURIComponent(projectId!)}/revisions`),
  });

  useEffect(() => {
    if (!query.data || !projectId) return;
    const revs = query.data;
    if (revs.length === 0) return;
    useWorkspaceStore.setState((prev) => {
      const proj = prev.workspace.projects.find((p) => p.id === projectId);
      if (!proj) return prev;
      const mapped = revs.map((rev, index) => ({
        id: encodeProjectRevisionId(projectId, rev.version),
        projectId,
        parentRevisionId: revs[index + 1]
          ? encodeProjectRevisionId(projectId, revs[index + 1].version)
          : null,
        authorId: rev.actorId ?? session?.id ?? prev.userId,
        createdAt: rev.createdAt,
        summary: rev.summary || `Revision v${rev.version}`,
        fields: projectDossierToFields(
          {
            description: rev.description ?? '',
            region: rev.region,
            legalEntity: rev.legalEntity,
            dossier: rev.dossier,
          },
          rev
        ),
      }));
      const others = prev.workspace.revisions.filter((r) => r.projectId !== projectId);
      return {
        workspace: {
          ...prev.workspace,
          revisions: [...mapped, ...others],
        },
      };
    });
  }, [projectId, query.data, session?.id]);

  return query;
}
