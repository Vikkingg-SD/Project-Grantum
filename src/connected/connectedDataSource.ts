import { ApiError } from '@/api/client';
import { DEFAULT_REQUIRED_SECTIONS } from '@/config/constants';
import { ENV } from '@/config/env';
import { useDraftStore } from '@/store/useDraftStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import type {
  AuditEvent,
  AuditScan,
  AwardRecord,
  DataSource,
  GrantSearchParams,
  ProposalDraft,
  SectionMutation,
  SectionState,
} from '@/types/api';
import type {
  Grant,
  GrantDetail,
  GrantParticipation,
  GrantStage,
  GrantTeamSize,
} from '@/types/grant';
import { applicationWorkKey, workSlotKey } from '@/utils/workspace';
import { connectedApi, type Attempt, type Audit, type ConnectedGrant, type Dashboard } from './api';
import { grantumAuth } from './firebaseSession';
import {
  createRequestUuid,
  enqueueAttemptMutation,
  getAttemptVersion,
  setAttemptVersion,
  STANDALONE_GRANT_ID,
} from './serverVersions';

function currentClient() {
  return connectedApi(grantumAuth().currentUser ?? undefined);
}

function asGrantStage(value?: string): GrantStage | undefined {
  if (value === 'Idea / Early' || value === 'Prototype / Pilot' || value === 'Scaling')
    return value;
  return undefined;
}

function asGrantParticipation(value?: string): GrantParticipation | undefined {
  if (value === 'Solo' || value === 'Consortium' || value === 'Either') return value;
  return undefined;
}

function asGrantTeamSize(value?: string): GrantTeamSize | undefined {
  if (value === '1-3' || value === '4-10' || value === '11+') return value;
  return undefined;
}

function mapGrant(item: ConnectedGrant): GrantDetail {
  return {
    id: item.id,
    title: item.title,
    funder: item.funder,
    deadline: item.deadline,
    amount: item.amount,
    matchPct: item.comparison?.computedScore ?? item.matchPct ?? 0,
    region: item.region,
    summary: item.summary,
    requirements: item.requirements ?? [...DEFAULT_REQUIRED_SECTIONS],
    stage: asGrantStage(item.stage),
    participation: asGrantParticipation(item.participation),
    teamSize: asGrantTeamSize(item.teamSize),
    eligibilityCriteria: item.eligibilityCriteria ?? [],
  };
}

function standaloneGrantDetail(): GrantDetail {
  return {
    id: STANDALONE_GRANT_ID,
    title: 'Standalone preparation draft',
    funder: 'General preparation',
    deadline: 'Flexible',
    amount: 'Flexible',
    matchPct: 0,
    region: 'Global',
    summary:
      'Prepare reusable proposal sections, requirements, and budget before targeting a specific opportunity.',
    requirements: [...DEFAULT_REQUIRED_SECTIONS],
    eligibilityCriteria: [],
  };
}

function resolveActiveAttemptForGrant(grantId: string) {
  const { workspace, activeProjectId, activeChosenApplicationId } = useWorkspaceStore.getState();
  const normalizedGrantId = grantId || STANDALONE_GRANT_ID;
  const chosen = activeChosenApplicationId
    ? workspace.applications.find((app) => app.id === activeChosenApplicationId)
    : undefined;
  const app =
    (chosen && chosen.grantId === normalizedGrantId ? chosen : undefined) ??
    workspace.applications.find(
      (item) => item.projectId === activeProjectId && item.grantId === normalizedGrantId
    ) ??
    workspace.applications.find((item) => item.grantId === normalizedGrantId);
  if (!app) {
    return {
      attemptId: null as string | null,
      slotKey: workSlotKey(activeProjectId, normalizedGrantId),
    };
  }
  return { attemptId: app.id, slotKey: applicationWorkKey(workspace, app) };
}

function mapAuditToScan(audit: Audit): AuditScan {
  const passed = audit.missing.length === 0 && audit.score >= 85;
  const events: AuditEvent[] = [
    {
      id: `${audit.id}-ev`,
      agent: 'agent-2-deterministic',
      message: passed
        ? `Checklist verified at ${audit.score}% (${audit.version})`
        : `Missing sections: ${audit.missing.join(', ') || 'Incomplete content'}`,
      status: passed ? 'passed' : 'failed',
      timestamp: audit.createdAt,
    },
  ];
  return {
    scanId: audit.id,
    status: passed ? 'passed' : 'failed',
    confidenceScore: audit.score,
    missingSections: audit.missing,
    events,
  };
}

function mapAttemptToProposalDraft(attempt: Attempt): ProposalDraft {
  const requiredSections =
    attempt.requirements.length > 0
      ? attempt.requirements
      : attempt.sections.map((section) => section.name);
  const completedSections = attempt.sections
    .filter((section) => section.text.trim().length > 0)
    .map((section) => section.name);
  const synthesizedBody =
    attempt.exportNarrative.trim() ||
    attempt.sections
      .filter((section) => section.text.trim().length > 0)
      .map((section) => `## ${section.name}\n${section.text.trim()}`)
      .join('\n\n');
  return {
    id: attempt.id,
    grantId: attempt.grantId ?? STANDALONE_GRANT_ID,
    completedSections,
    requiredSections,
    completionPct: attempt.completionPct,
    confidenceScore: attempt.completionPct,
    body: synthesizedBody,
  };
}

export const connectedDataSource: DataSource = {
  async getGrants(params?: GrantSearchParams): Promise<Grant[]> {
    const projectId = useWorkspaceStore.getState().activeProjectId || undefined;
    const rows = await currentClient().grants(params?.q ?? '', {
      regions: params?.region,
      categories: params?.category,
      stages: params?.stage,
      participations: params?.participation,
      teamSizes: params?.teamSize,
      savedOnly: params?.savedOnly,
      projectId,
    });
    return rows.map(mapGrant);
  },

  async getGrant(id: string): Promise<GrantDetail> {
    if (id === STANDALONE_GRANT_ID) return standaloneGrantDetail();
    const projectId = useWorkspaceStore.getState().activeProjectId || undefined;
    return mapGrant(await currentClient().grantDetail(id, projectId));
  },

  async getProposalDraft(grantId: string): Promise<ProposalDraft> {
    const { attemptId } = resolveActiveAttemptForGrant(grantId);
    if (attemptId) {
      const attempt = await currentClient().attempt(attemptId);
      setAttemptVersion(attempt.id, attempt.version);
      return mapAttemptToProposalDraft(attempt);
    }
    const grant = await this.getGrant(grantId || STANDALONE_GRANT_ID);
    return {
      id: `unstarted-${grant.id}`,
      grantId: grant.id,
      completedSections: [],
      requiredSections: grant.requirements,
      completionPct: 0,
      confidenceScore: 0,
      body: '',
    };
  },

  async mutateSections(grantId: string, input: SectionMutation): Promise<SectionState> {
    const { attemptId, slotKey } = resolveActiveAttemptForGrant(grantId);
    if (!attemptId) {
      throw new ApiError(
        'Start or select an application before editing sections.',
        400,
        'VALIDATION'
      );
    }
    return enqueueAttemptMutation(attemptId, async () => {
      const api = currentClient();
      const attempt = await api.attempt(attemptId);
      const expectedVersion = getAttemptVersion(attemptId) ?? attempt.version;
      const targetName = input.sectionName?.trim() ?? '';
      let sections = attempt.sections.map((section) => ({ ...section }));
      let removed = [...(attempt.removedCatalogSections ?? [])];

      switch (input.action) {
        case 'markMissing':
        case 'remove':
          if (targetName) {
            sections = sections.map((section) =>
              section.name.toLowerCase() === targetName.toLowerCase()
                ? { ...section, text: '' }
                : section
            );
          }
          break;
        case 'addRequirement':
        case 'add':
          if (
            targetName &&
            !sections.some((section) => section.name.toLowerCase() === targetName.toLowerCase())
          ) {
            sections.push({
              id: targetName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
              name: targetName,
              text: '',
            });
            removed = removed.filter((item) => item.toLowerCase() !== targetName.toLowerCase());
          }
          break;
        case 'deleteRequirement':
          if (targetName) {
            const remaining = sections.filter(
              (section) => section.name.toLowerCase() !== targetName.toLowerCase()
            );
            if (remaining.length === 0) {
              throw new ApiError(
                'Keep at least one active section in this draft.',
                400,
                'VALIDATION'
              );
            }
            sections = remaining;
            if (!removed.some((item) => item.toLowerCase() === targetName.toLowerCase())) {
              removed.push(targetName);
            }
          }
          break;
        case 'restoreAll':
        case 'restore':
          removed = [];
          break;
      }

      const updated = await api.patch<Attempt>('/attempts/' + encodeURIComponent(attemptId), {
        version: expectedVersion,
        title: attempt.title,
        sections,
        budget: attempt.budget,
        outputs: attempt.outputs,
        exportNarrative: attempt.exportNarrative,
        removedCatalogSections: removed,
        commitSummary: `Section ${input.action}${targetName ? `: ${targetName}` : ''}`,
      });
      setAttemptVersion(updated.id, updated.version);
      useWorkbenchStore.getState().update(slotKey, (current) => ({
        ...current,
        removedCatalogSections: updated.removedCatalogSections ?? removed,
        sections: updated.sections.map((section, index) => ({
          id: section.id ?? `sec-${index + 1}`,
          title: section.name,
          text: section.text,
          evidence: section.evidence ?? '',
          description: section.description,
          isCustom: section.isCustom,
        })),
      }));

      return {
        grantId: updated.grantId ?? STANDALONE_GRANT_ID,
        completedSections: updated.sections
          .filter((section) => section.text.trim().length > 0)
          .map((section) => section.name),
        requiredSections: updated.requirements,
        confidenceScore: updated.completionPct,
        updatedAt: updated.updatedAt,
      };
    });
  },

  async runAudit(grantId: string): Promise<AuditScan> {
    const { attemptId, slotKey } = resolveActiveAttemptForGrant(grantId);
    if (!attemptId) {
      throw new ApiError(
        'Start or select an application before running an audit.',
        400,
        'VALIDATION'
      );
    }
    return enqueueAttemptMutation(attemptId, async () => {
      const api = currentClient();
      let attempt = await api.attempt(attemptId);
      let expectedVersion = getAttemptVersion(attemptId) ?? attempt.version;
      const draftBody = useDraftStore.getState().drafts[slotKey]?.exportDocument ?? '';
      if (
        draftBody.trim() &&
        attempt.exportNarrative !== draftBody &&
        (attempt.status === 'drafting' || attempt.status === 'review')
      ) {
        attempt = await api.patch<Attempt>('/attempts/' + encodeURIComponent(attemptId), {
          version: expectedVersion,
          title: attempt.title,
          sections: attempt.sections,
          budget: attempt.budget,
          outputs: attempt.outputs,
          exportNarrative: draftBody,
          commitSummary: 'Save export narrative before audit',
        });
        setAttemptVersion(attempt.id, attempt.version);
        expectedVersion = attempt.version;
      }
      const created = await api.post<Audit>(
        '/attempts/' + encodeURIComponent(attemptId) + '/audits',
        {
          version: expectedVersion,
        }
      );
      return mapAuditToScan(created);
    });
  },

  async getLatestAuditScan(grantId: string): Promise<AuditScan | null> {
    const { attemptId } = resolveActiveAttemptForGrant(grantId);
    if (!attemptId) return null;
    const audits = await currentClient().get<Audit[]>(
      '/attempts/' + encodeURIComponent(attemptId) + '/audits'
    );
    return audits[0] ? mapAuditToScan(audits[0]) : null;
  },

  async getAuditScan(grantId: string, scanId: string): Promise<AuditScan> {
    const { attemptId } = resolveActiveAttemptForGrant(grantId);
    if (!attemptId) {
      throw new ApiError('No application selected for audit inspection.', 404, 'HTTP_ERROR');
    }
    const audits = await currentClient().get<Audit[]>(
      '/attempts/' + encodeURIComponent(attemptId) + '/audits'
    );
    const match = audits.find((entry) => entry.id === scanId) ?? audits[0];
    if (!match) {
      throw new ApiError('Audit scan not found.', 404, 'HTTP_ERROR');
    }
    return mapAuditToScan(match);
  },

  async exportBundle(grantId, input) {
    const { attemptId } = resolveActiveAttemptForGrant(grantId);
    if (!attemptId) {
      throw new ApiError('Start or select an application before exporting.', 400, 'VALIDATION');
    }
    return enqueueAttemptMutation(attemptId, async () => {
      const api = currentClient();
      let attempt = await api.attempt(attemptId);
      let expectedVersion = getAttemptVersion(attemptId) ?? attempt.version;
      if (
        (attempt.status === 'drafting' || attempt.status === 'review') &&
        input.documentBody.trim() &&
        attempt.exportNarrative !== input.documentBody
      ) {
        attempt = await api.patch<Attempt>('/attempts/' + encodeURIComponent(attemptId), {
          version: expectedVersion,
          title: attempt.title,
          sections: attempt.sections,
          budget: attempt.budget,
          outputs: attempt.outputs,
          exportNarrative: input.documentBody,
          commitSummary: 'Save export narrative',
        });
        setAttemptVersion(attempt.id, attempt.version);
        expectedVersion = attempt.version;
      }
      const file = await api.post<{
        name: string;
        mime: string;
        base64: string;
        checksum: string;
        version: number;
      }>('/attempts/' + encodeURIComponent(attemptId) + '/export', {
        version: expectedVersion,
        format: input.format,
      });
      const { downloadFile } = await import('./download');
      await downloadFile(file.name, file.mime, file.base64);
      const origin = (ENV.API_BASE_URL || 'https://grantum.local').replace(/\/+$/, '');
      return {
        success: true,
        checksum: file.checksum,
        downloadUrl: `${origin}/api/v1/attempts/${encodeURIComponent(attemptId)}/export`,
      };
    });
  },

  async getAward(grantId: string): Promise<AwardRecord> {
    const { attemptId } = resolveActiveAttemptForGrant(grantId);
    if (!attemptId) {
      throw new ApiError('No submission record yet.', 404, 'HTTP_ERROR');
    }
    const attempt = await currentClient().attempt(attemptId);
    if (
      attempt.status !== 'submitted' &&
      attempt.status !== 'awarded' &&
      attempt.status !== 'declined'
    ) {
      throw new ApiError('No submission record yet.', 404, 'HTTP_ERROR');
    }
    const totalMinor = attempt.budget.reduce((sum, item) => sum + item.amountMinor, 0);
    return {
      grantId: attempt.grantId ?? STANDALONE_GRANT_ID,
      status:
        attempt.status === 'awarded'
          ? 'awarded'
          : attempt.status === 'declined'
            ? 'declined'
            : 'submitted',
      submittedAt: attempt.updatedAt,
      nextReportAt: '',
      amount:
        totalMinor > 0
          ? `${(totalMinor / 100).toLocaleString()} ${attempt.budget[0]?.currency ?? 'USD'}`
          : 'Pending confirmation',
      contractStatus:
        attempt.decisionReference ??
        attempt.receipt ??
        (attempt.status === 'awarded' ? 'Awarded' : 'Submitted'),
      events: [],
    };
  },

  async getDashboardSummary() {
    const raw = await currentClient().get<Dashboard>('/dashboard/summary');
    return {
      greetingName: raw.greetingName,
      pipeline: raw.pipeline,
      profileCompletionPct: raw.profileCompletionPct,
      activeDraft: raw.activeDraft
        ? {
            attemptId: raw.activeDraft.attemptId,
            grantId: raw.activeDraft.grantId ?? STANDALONE_GRANT_ID,
            title: raw.activeDraft.grantTitle || raw.activeDraft.title,
            completionPct: raw.activeDraft.completionPct,
          }
        : null,
    };
  },

  async getMe() {
    const member = await currentClient().get<{ id: string; isOnboarded: boolean }>('/auth/me');
    return {
      id: member.id,
      isOnboarded: member.isOnboarded,
      status: 'active',
    };
  },

  async sendMagicLink() {
    throw new ApiError(
      'Use Firebase Email/Password sign-in in connected mode.',
      400,
      'UNSUPPORTED'
    );
  },

  async oauthLogin() {
    throw new ApiError('Use Google sign-in via Firebase in connected mode.', 400, 'UNSUPPORTED');
  },

  async finishOnboarding() {
    return { success: true, isOnboarded: true };
  },

  async submitBounty(input) {
    await currentClient().post('/bounties', {
      requestKey: createRequestUuid(),
      mode: 'submit',
      title: input.title,
      url: input.url ?? '',
      region: input.region ?? '',
      prizePool: input.prizePool ?? '',
      mission: input.mission ?? '',
      note: input.note ?? '',
    });
    return { queued: true };
  },
};
