import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ScreenContainer } from '@/components/templates/ScreenContainer';
import { AppText } from '@/components/atoms/AppText';
import { AppButton } from '@/components/atoms/AppButton';
import { AppInput } from '@/components/atoms/AppInput';
import { AppTextArea } from '@/components/atoms/AppTextArea';
import { StatusBadge } from '@/components/atoms/StatusBadge';
import { ExternalSourceLink } from '@/components/molecules/ExternalSourceLink';
import { formatModerationBadge } from '@/components/organisms/SourceSuggestions';
import { useGrants } from '@/api/hooks/useGrants';
import type { Bounty } from '@/connected/api';
import { useConnectedSession } from '@/connected/ConnectedSessionProvider';
import { setBountyVersion } from '@/connected/serverVersions';
import {
  mapBackendBountyToSourceSuggestion,
  moderateConnectedBounty,
} from '@/connected/workspaceSync';
import { useTheme } from '@/hooks/useTheme';
import {
  hydrateSourceSuggestions,
  useSourceSuggestionStore,
} from '@/store/useSourceSuggestionStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { isBountyComplete } from '@/utils/sourceSuggestions';
import { styles } from './workspacePageStyles';
import { EmptyStateLayout } from '@/components/templates/EmptyStateLayout';

export default function AdminScreen() {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const { isApiMode, api, session } = useConnectedSession();
  const grantsQuery = useGrants();
  const adminQueue = useWorkspaceStore((state) => state.adminQueue);
  const adminAuditLog = useWorkspaceStore((state) => state.adminAuditLog);
  const resolveAdminQueueItem = useWorkspaceStore((state) => state.resolveAdminQueueItem);
  const localSourceEntries = useSourceSuggestionStore((state) => state.entries);
  const staffBountiesQuery = useQuery({
    queryKey: ['connected', 'staff-bounties'],
    queryFn: async () => {
      if (!api) return [];
      const rows = await api.get<Bounty[]>('/staff/bounties');
      for (const bounty of rows) {
        setBountyVersion(bounty.id, bounty.version);
      }
      return rows.map(mapBackendBountyToSourceSuggestion);
    },
    enabled: isApiMode && Boolean(api) && Boolean(session?.staff),
    staleTime: 0,
  });
  const sourceEntries = isApiMode ? (staffBountiesQuery.data ?? []) : localSourceEntries;
  const moderateSource = useSourceSuggestionStore((state) => state.moderate);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [grantIdInput, setGrantIdInput] = useState('');
  const [grantTitleInput, setGrantTitleInput] = useState('');
  const [grantFunderInput, setGrantFunderInput] = useState('');
  const [grantDeadlineInput, setGrantDeadlineInput] = useState('');
  const [grantAmountInput, setGrantAmountInput] = useState('');
  const [grantRegionInput, setGrantRegionInput] = useState('Global');
  const [grantCategoryInput, setGrantCategoryInput] = useState('Technology');
  const [grantStageInput, setGrantStageInput] = useState('Prototype / Pilot');
  const [grantParticipationInput, setGrantParticipationInput] = useState('Either');
  const [grantTeamSizeInput, setGrantTeamSizeInput] = useState('1-3');
  const [grantSummaryInput, setGrantSummaryInput] = useState('');
  const [grantReqsInput, setGrantReqsInput] = useState('Mission, Solution, Budget');
  const [grantCriteriaInput, setGrantCriteriaInput] = useState('');

  useEffect(() => {
    void hydrateSourceSuggestions();
  }, []);

  if (isApiMode && !session?.staff)
    return (
      <ScreenContainer insetEdges={[]}>
        <EmptyStateLayout
          title="Staff access required"
          description="Only authorized Grantum staff members can access administration tools."
        />
      </ScreenContainer>
    );

  const handleModerate = async (
    entryId: string,
    title: string,
    decision: 'accepted' | 'changes-requested' | 'declined',
    note: string
  ) => {
    if (isApiMode && api) {
      setBusy(true);
      setError('');
      try {
        await moderateConnectedBounty(api, entryId, decision, note);
        await queryClient.invalidateQueries({ queryKey: ['connected', 'staff-bounties'] });
        setNotice(`Updated "${title}" (${decision}).`);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Unable to moderate submission.');
      } finally {
        setBusy(false);
      }
      return;
    }
    const err = moderateSource(entryId, decision, note);
    setNotice(err ?? `Updated "${title}" (${decision}).`);
  };

  const handlePublishGrant = async () => {
    if (!api || busy) return;
    const reqs = grantReqsInput
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const criteria = grantCriteriaInput
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.staffCreateGrant({
        id: grantIdInput.trim(),
        title: grantTitleInput.trim(),
        funder: grantFunderInput.trim(),
        deadline: grantDeadlineInput.trim(),
        amount: grantAmountInput.trim(),
        region: grantRegionInput.trim(),
        category: grantCategoryInput.trim(),
        stage: grantStageInput.trim(),
        participation: grantParticipationInput.trim(),
        teamSize: grantTeamSizeInput.trim(),
        summary: grantSummaryInput.trim(),
        requirements: reqs.length > 0 ? reqs : ['Mission', 'Solution'],
        eligibilityCriteria: criteria,
      });
      setGrantIdInput('');
      setGrantTitleInput('');
      setGrantFunderInput('');
      setGrantDeadlineInput('');
      setGrantAmountInput('');
      setGrantSummaryInput('');
      await queryClient.invalidateQueries({ queryKey: ['grants'] });
      setNotice('Published opportunity to catalog.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to publish opportunity.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteGrant = async (id: string, title: string) => {
    if (!api || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.staffDeleteGrant(id);
      await queryClient.invalidateQueries({ queryKey: ['grants'] });
      setNotice(`Removed "${title}" from catalog.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to remove opportunity.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <ScreenContainer insetEdges={[]}>
      <View style={styles.pageContent}>
        <AppText variant="h1">Staff administration</AppText>
        <AppText color="muted">
          {isApiMode
            ? 'Review Bounty Hunt submissions and manage published opportunities.'
            : 'Staff queue updates locally until live publishing services connect.'}
        </AppText>
        {error ? (
          <AppText accessibilityRole="alert" color="failureText">
            {error}
          </AppText>
        ) : null}
        {notice ? (
          <AppText accessibilityLiveRegion="polite" color="verified">
            {notice}
          </AppText>
        ) : null}
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <AppText variant="h3">Needs attention</AppText>
          <AppText variant="caption" color="muted">
            Review pending jobs and catalog requests. Actions update the queue and activity log.
          </AppText>
          {adminQueue.map((item) => (
            <View key={item.id} style={[styles.checkItem, { borderColor: theme.border }]}>
              <View style={styles.rowBetween}>
                <AppText variant="body">{item.title}</AppText>
                <StatusBadge
                  label={`${item.category} · ${item.status.toUpperCase()}`}
                  variant={item.status === 'pending' ? 'pending' : 'verified'}
                />
              </View>
              <AppText variant="caption" color="muted">
                {item.detail}
              </AppText>
              {item.sourceUrl ? (
                <AppText variant="caption" color="muted" selectable>
                  Source: {item.sourceUrl}
                </AppText>
              ) : null}
              {item.lastCheckedAt ? (
                <AppText variant="caption" color="muted">
                  Last checked: {item.lastCheckedAt.slice(0, 19).replace('T', ' ')}
                </AppText>
              ) : null}
              {item.failureContext ? (
                <AppText variant="caption" color="muted">
                  Context: {item.failureContext}
                </AppText>
              ) : null}
              <View style={styles.rowWrap}>
                {item.category === 'failed-job' && (
                  <AppButton
                    size="sm"
                    label="Retry Job"
                    disabled={item.status !== 'pending'}
                    onPress={() => {
                      resolveAdminQueueItem(item.id, 'retried');
                      setNotice('Job marked for retry.');
                    }}
                  />
                )}
                {item.category !== 'failed-job' && (
                  <>
                    <AppButton
                      size="sm"
                      label="Approve request"
                      disabled={item.status !== 'pending'}
                      onPress={() => {
                        resolveAdminQueueItem(item.id, 'approved');
                        setNotice('Request approved.');
                      }}
                    />
                    <AppButton
                      size="sm"
                      variant="danger"
                      label="Reject"
                      disabled={item.status !== 'pending'}
                      onPress={() => {
                        resolveAdminQueueItem(item.id, 'rejected');
                        setNotice(`Rejected "${item.title}".`);
                      }}
                    />
                  </>
                )}
              </View>
            </View>
          ))}
        </View>

        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <AppText variant="h3">Activity log</AppText>
          {adminAuditLog.map((entry) => (
            <View key={entry.id} style={[styles.checkItem, { borderColor: theme.border }]}>
              <AppText variant="body">
                {entry.action} — {entry.targetTitle}
              </AppText>
              <AppText variant="caption" color="muted">
                Actor: {entry.actor} · {entry.timestamp.slice(0, 19).replace('T', ' ')}
              </AppText>
            </View>
          ))}
        </View>

        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <AppText variant="h3">Bounty Hunt submissions ({sourceEntries.length})</AppText>
          <AppText variant="caption" color="muted">
            Entries submitted in Discovery wait here for staff verification and Tier 1 award
            approval.
          </AppText>
          {sourceEntries.length === 0 ? (
            <AppText variant="caption" color="muted">
              No source suggestions saved yet.
            </AppText>
          ) : (
            sourceEntries.map((entry) => {
              const badge = formatModerationBadge(entry);
              const canAward =
                entry.moderationStatus !== 'accepted' &&
                !entry.rewardGranted &&
                isBountyComplete(entry);
              const canModerate =
                entry.moderationStatus === 'pending-review' ||
                (!isApiMode && entry.moderationStatus === 'changes-requested');
              return (
                <View key={entry.id} style={[styles.checkItem, { borderColor: theme.border }]}>
                  <View style={styles.rowBetween}>
                    <AppText variant="body">{entry.title}</AppText>
                    <StatusBadge label={badge.label} variant={badge.variant} />
                  </View>
                  <ExternalSourceLink
                    url={entry.url}
                    accessibilityLabel={`Open submitted source ${entry.url}`}
                    onError={setNotice}
                  />
                  {entry.region ? (
                    <AppText variant="caption" color="muted">
                      Location / region: {entry.region}
                    </AppText>
                  ) : null}
                  {entry.prizePool ? (
                    <AppText variant="caption" color="muted">
                      Prize pool: {entry.prizePool}
                    </AppText>
                  ) : null}
                  {entry.mission ? (
                    <AppText variant="caption" color="muted">
                      Mission: {entry.mission}
                    </AppText>
                  ) : null}
                  {entry.note ? (
                    <AppText variant="caption" color="muted">
                      Note: {entry.note}
                    </AppText>
                  ) : null}
                  {entry.receiptId ? (
                    <AppText variant="caption" color="muted">
                      Receipt: {entry.receiptId}
                    </AppText>
                  ) : null}
                  {canModerate ? (
                    <View style={styles.rowWrap}>
                      <AppButton
                        size="sm"
                        variant="gold"
                        label="Accept & award Tier 1"
                        disabled={!canAward || busy}
                        onPress={() =>
                          void handleModerate(
                            entry.id,
                            entry.title,
                            'accepted',
                            'Source verified and Tier 1 reward recorded.'
                          )
                        }
                      />
                      <AppButton
                        size="sm"
                        variant="outline"
                        label="Request changes"
                        disabled={busy}
                        onPress={() =>
                          void handleModerate(
                            entry.id,
                            entry.title,
                            'changes-requested',
                            'Clarify eligibility notes or direct call URL.'
                          )
                        }
                      />
                      <AppButton
                        size="sm"
                        variant="danger"
                        label="Decline"
                        disabled={busy}
                        onPress={() =>
                          void handleModerate(
                            entry.id,
                            entry.title,
                            'declined',
                            'Could not confirm official funding source.'
                          )
                        }
                      />
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </View>

        {isApiMode && session?.staff ? (
          <View
            testID="staff-catalog-card"
            style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <AppText variant="h3">Opportunity catalog ({(grantsQuery.data ?? []).length})</AppText>
            {(grantsQuery.data ?? []).map((item) => (
              <View key={item.id} style={[styles.checkItem, { borderColor: theme.border }]}>
                <View style={styles.rowBetween}>
                  <AppText variant="body">
                    {item.title} ({item.id})
                  </AppText>
                  <AppButton
                    size="sm"
                    variant="danger"
                    label="Delete"
                    disabled={busy}
                    onPress={() => void handleDeleteGrant(item.id, item.title)}
                  />
                </View>
                <AppText variant="caption" color="muted">
                  {item.funder} · {item.region} · {item.amount} · {item.deadline}
                </AppText>
              </View>
            ))}
            <AppInput label="Grant slug / ID" value={grantIdInput} onChangeText={setGrantIdInput} />
            <AppInput label="Title" value={grantTitleInput} onChangeText={setGrantTitleInput} />
            <AppInput label="Funder" value={grantFunderInput} onChangeText={setGrantFunderInput} />
            <AppInput
              label="Deadline"
              value={grantDeadlineInput}
              onChangeText={setGrantDeadlineInput}
            />
            <AppInput label="Amount" value={grantAmountInput} onChangeText={setGrantAmountInput} />
            <AppInput label="Region" value={grantRegionInput} onChangeText={setGrantRegionInput} />
            <AppInput
              label="Category"
              value={grantCategoryInput}
              onChangeText={setGrantCategoryInput}
            />
            <AppInput label="Stage" value={grantStageInput} onChangeText={setGrantStageInput} />
            <AppInput
              label="Participation"
              value={grantParticipationInput}
              onChangeText={setGrantParticipationInput}
            />
            <AppInput
              label="Team size"
              value={grantTeamSizeInput}
              onChangeText={setGrantTeamSizeInput}
            />
            <AppTextArea
              label="Summary"
              value={grantSummaryInput}
              onChangeText={setGrantSummaryInput}
            />
            <AppInput
              label="Required sections (comma or newline separated)"
              value={grantReqsInput}
              onChangeText={setGrantReqsInput}
            />
            <AppInput
              label="Eligibility criteria (optional, comma or newline separated)"
              value={grantCriteriaInput}
              onChangeText={setGrantCriteriaInput}
            />
            <AppButton
              label="Publish opportunity"
              variant="primary"
              isLoading={busy}
              disabled={
                busy || !grantIdInput.trim() || !grantTitleInput.trim() || !grantFunderInput.trim()
              }
              onPress={() => void handlePublishGrant()}
            />
          </View>
        ) : null}
      </View>
    </ScreenContainer>
  );
}
