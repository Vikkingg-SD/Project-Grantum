import React, { useMemo, useState } from 'react';
import { Platform, View, StyleSheet, ScrollView } from 'react-native';
import Star from 'lucide-react-native/icons/star';
import { Grant } from '@/types/grant';
import { AppText } from '../atoms/AppText';
import { AppButton } from '../atoms/AppButton';
import { IconButton } from '../atoms/IconButton';
import { StatusBadge } from '../atoms/StatusBadge';
import { useThemeStore } from '@/store/useThemeStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { PALETTE, RADIUS, SPACING } from '@/config/theme';
import { MODAL_COPY } from '@/config/copy';
import { ENV } from '@/config/env';
import { LAYOUT } from '@/config/layout';
import { matchTier } from '@/utils/scoring';
import { deadlineMetricColor } from '@/utils/presentation';
import { buildProfileComparison } from '@/utils/workspace';
import type { ComparisonAlignmentStatus } from '@/types/workspace';

export type GrantDetailTab = 'overview' | 'compare';

export interface GrantDetailModalSheetProps {
  grant: Grant | null;
  initialTab?: GrantDetailTab;
  onApply: (grant: Grant) => void;
  onOpenProfile?: () => void;
  saved?: boolean;
  onToggleSave?: (grant: Grant) => void;
}

function comparisonStatusBadge(status: ComparisonAlignmentStatus): {
  label: string;
  variant: 'verified' | 'pending' | 'failure' | 'neutral';
} {
  switch (status) {
    case 'aligned':
      return { label: 'Aligned', variant: 'verified' };
    case 'mismatch':
      return { label: 'Mismatch', variant: 'failure' };
    case 'missing':
      return { label: 'Missing', variant: 'failure' };
    case 'review':
    default:
      return { label: 'Needs review', variant: 'pending' };
  }
}

export function GrantDetailModalSheet({
  grant,
  initialTab = 'overview',
  onApply,
  onOpenProfile,
  saved = false,
  onToggleSave,
}: GrantDetailModalSheetProps) {
  const mode = useThemeStore((state) => state.mode);
  const theme = PALETTE[mode];
  const workspace = useWorkspaceStore((state) => state.workspace);
  const activeProjectId = useWorkspaceStore((state) => state.activeProjectId);
  const profileAudits = useWorkspaceStore((state) => state.profileAudits);
  const [tabOverride, setTabOverride] = useState<{ key: string; tab: GrantDetailTab } | null>(null);
  const modalKey = `${grant?.id ?? ''}:${initialTab}`;
  const activeTab: GrantDetailTab = tabOverride?.key === modalKey ? tabOverride.tab : initialTab;
  const setActiveTab = (tab: GrantDetailTab) => setTabOverride({ key: modalKey, tab });

  const activeProject =
    workspace.projects.find((p) => p.id === activeProjectId) ?? workspace.projects[0];
  const activeRevision = workspace.revisions.find((r) => r.id === activeProject?.currentRevisionId);
  const activeAudit = activeProject ? profileAudits[activeProject.id] : undefined;

  const matchReport = useMemo(
    () =>
      grant && activeProject && activeRevision
        ? buildProfileComparison(grant, activeProject, activeRevision, [], activeAudit)
        : null,
    [activeAudit, activeProject, activeRevision, grant]
  );

  if (!grant) return null;

  const hasScore = matchReport?.computedScore !== null && matchReport?.computedScore !== undefined;
  const scoreValue = matchReport?.computedScore ?? null;

  return (
    <ScrollView
      style={styles.body}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <View style={styles.titleArea}>
          <View style={styles.titleRow}>
            <AppText variant="h2" style={styles.titleText}>
              {grant.title}
            </AppText>
            {onToggleSave ? (
              <IconButton
                label={saved ? `Remove ${grant.title} from saved` : `Save ${grant.title}`}
                active={saved}
                onPress={() => onToggleSave(grant)}
                icon={
                  <Star
                    size={18}
                    color={saved ? theme.goldText : theme.textMuted}
                    fill={saved ? theme.goldText : 'none'}
                  />
                }
              />
            ) : null}
          </View>
          <View style={styles.badgesRow}>
            <StatusBadge label={grant.funder} variant="neutral" />
            <StatusBadge
              label={
                hasScore && scoreValue !== null
                  ? `${scoreValue}% match`
                  : 'Complete profile to match'
              }
              variant={hasScore && scoreValue !== null ? matchTier(scoreValue) : 'neutral'}
            />
          </View>
        </View>
      </View>

      <View
        accessibilityRole="tablist"
        testID="grant-detail-tablist"
        style={[styles.tabRow, { borderBottomColor: theme.border }]}
      >
        <AppButton
          role="tab"
          id="grant-tab-overview"
          ariaControls="grant-panel-overview"
          tabIndex={activeTab === 'overview' ? 0 : -1}
          size="sm"
          variant={activeTab === 'overview' ? 'primary' : 'outline'}
          selected={activeTab === 'overview'}
          label="Grant overview"
          style={styles.tabButton}
          onPress={() => setActiveTab('overview')}
          onKeyDown={(e) => {
            const evt = e as { key?: string; preventDefault?: () => void };
            if (evt.key === 'ArrowRight' || evt.key === 'End') {
              evt.preventDefault?.();
              setActiveTab('compare');
              if (Platform.OS === 'web') {
                document.getElementById('grant-tab-compare')?.focus();
              }
            }
          }}
        />
        <AppButton
          role="tab"
          id="grant-tab-compare"
          ariaControls="grant-panel-compare"
          tabIndex={activeTab === 'compare' ? 0 : -1}
          size="sm"
          variant={activeTab === 'compare' ? 'primary' : 'outline'}
          selected={activeTab === 'compare'}
          label="Compare project"
          style={styles.tabButton}
          onPress={() => setActiveTab('compare')}
          onKeyDown={(e) => {
            const evt = e as { key?: string; preventDefault?: () => void };
            if (evt.key === 'ArrowLeft' || evt.key === 'Home') {
              evt.preventDefault?.();
              setActiveTab('overview');
              if (Platform.OS === 'web') {
                document.getElementById('grant-tab-overview')?.focus();
              }
            }
          }}
        />
      </View>

      {activeTab === 'overview' ? (
        <View
          nativeID="grant-panel-overview"
          role="tabpanel"
          aria-labelledby="grant-tab-overview"
          testID="grant-overview-panel"
          style={styles.panel}
        >
          <View style={styles.metaRow}>
            <View>
              <AppText variant="caption" color="muted">
                {MODAL_COPY.funding}
              </AppText>
              <AppText variant="metric-sm" color="verified">
                {grant.amount}
              </AppText>
            </View>
            <View>
              <AppText variant="caption" color="muted">
                {MODAL_COPY.deadline}
              </AppText>
              <AppText variant="metric-sm" color={deadlineMetricColor(grant.deadline)}>
                {grant.deadline}
              </AppText>
            </View>
            <View>
              <AppText variant="caption" color="muted">
                {MODAL_COPY.region}
              </AppText>
              <AppText variant="body" color="main">
                {grant.region}
              </AppText>
            </View>
            <View>
              <AppText variant="caption" color="muted">
                {MODAL_COPY.record}
              </AppText>
              <AppText variant="body">
                {ENV.DATA_SOURCE === 'mock' ? MODAL_COPY.mockRecord : MODAL_COPY.apiRecord}
              </AppText>
            </View>
            <View>
              <AppText variant="caption" color="muted">
                Project stage
              </AppText>
              <AppText variant="body">{grant.stage ?? 'Unspecified'}</AppText>
            </View>
            <View>
              <AppText variant="caption" color="muted">
                Participation format
              </AppText>
              <AppText variant="body">{grant.participation ?? 'Unspecified'}</AppText>
            </View>
            <View>
              <AppText variant="caption" color="muted">
                Team size
              </AppText>
              <AppText variant="body">{grant.teamSize ?? 'Unspecified'}</AppText>
            </View>
          </View>

          <View style={styles.sectionBlock}>
            <AppText variant="label">Grant mission & scope</AppText>
            <AppText variant="body" color="main" style={styles.summary}>
              {grant.summary}
            </AppText>
          </View>

          {grant.eligibilityCriteria && grant.eligibilityCriteria.length > 0 ? (
            <View
              style={[styles.sectionBlock, styles.dividerTop, { borderTopColor: theme.border }]}
            >
              <AppText variant="label">Published eligibility rules</AppText>
              {grant.eligibilityCriteria.map((criterion, idx) => (
                <AppText key={`crit-${idx}`} variant="caption" color="main">
                  • {criterion}
                </AppText>
              ))}
            </View>
          ) : null}
        </View>
      ) : (
        <View
          nativeID="grant-panel-compare"
          role="tabpanel"
          aria-labelledby="grant-tab-compare"
          testID="grant-compare-panel"
          style={[styles.reportBox, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          {matchReport ? (
            <>
              <View style={styles.gateHeader}>
                <AppText variant="h3" style={styles.compareHeading}>
                  {hasScore && scoreValue !== null
                    ? `Project comparison (${scoreValue}% match · ${matchReport.projectName})`
                    : `Project comparison · ${matchReport.projectName}`}
                </AppText>
                <StatusBadge
                  label={
                    hasScore && scoreValue !== null ? `${scoreValue}% match` : 'Incomplete profile'
                  }
                  variant={hasScore && scoreValue !== null ? matchTier(scoreValue) : 'pending'}
                />
              </View>
              <AppText variant="caption" color="muted">
                Profile revision {matchReport.profileRevisionId} · Updated:{' '}
                {matchReport.profileUpdatedAt} · Field comparison only; evidence and official
                eligibility have not been verified.
              </AppText>
              {!matchReport.profileComplete ? (
                <AppText variant="caption" color="pending">
                  Complete all Project Profile fields to unlock a criterion-based match percentage.
                </AppText>
              ) : null}

              {matchReport.sectionComparisons.map((item) => {
                const badge = comparisonStatusBadge(item.status);
                return (
                  <View
                    key={item.sectionTitle}
                    style={[styles.compareRow, { borderTopColor: theme.border }]}
                  >
                    <View style={styles.gateHeader}>
                      <AppText variant="label" style={styles.compareHeading}>
                        {item.sectionTitle}
                      </AppText>
                      <StatusBadge label={badge.label} variant={badge.variant} />
                    </View>
                    <View style={[styles.sideBlock, { backgroundColor: theme.subtle }]}>
                      <AppText variant="caption" color="muted">
                        Grant: {item.grantLabel}
                      </AppText>
                      <AppText variant="body" color="main">
                        {item.grantText}
                      </AppText>
                    </View>
                    <AppText variant="caption" color="primary" style={styles.arrowMarker}>
                      {'>>> vs. your project'}
                    </AppText>
                    <View style={[styles.sideBlock, { backgroundColor: theme.subtle }]}>
                      <AppText variant="caption" color="muted">
                        Yours: {item.projectLabel}
                      </AppText>
                      <AppText variant="body" color="main">
                        {item.projectText}
                      </AppText>
                    </View>
                  </View>
                );
              })}

              <View
                style={[styles.sectionBlock, styles.dividerTop, { borderTopColor: theme.border }]}
              >
                <AppText variant="label">Needs review</AppText>
                {matchReport.missingAreas.length === 0 ? (
                  <AppText variant="caption" color="main">
                    No missing fields were detected. This does not establish eligibility.
                  </AppText>
                ) : (
                  matchReport.missingAreas.map((item, idx) => (
                    <View key={`gap-${idx}`} style={styles.reportItem}>
                      <AppText variant="body">• {item.gap}</AppText>
                      <AppText variant="caption" color="pending">
                        Action: {item.targetAction}
                      </AppText>
                    </View>
                  ))
                )}
                {onOpenProfile ? (
                  <AppButton
                    size="sm"
                    variant="outline"
                    label="Open Project Profile Dossier to Address Gaps"
                    onPress={onOpenProfile}
                  />
                ) : null}
              </View>

              <View
                style={[styles.sectionBlock, styles.dividerTop, { borderTopColor: theme.border }]}
              >
                <AppText variant="label">Eligibility review</AppText>
                {matchReport.eligibilityGates.map((gate) => (
                  <View key={gate.rule} style={[styles.gateRow, { borderTopColor: theme.border }]}>
                    <View style={styles.gateHeader}>
                      <AppText variant="body" style={styles.compareHeading}>
                        {gate.rule}
                      </AppText>
                      <StatusBadge
                        label={gate.status.toUpperCase()}
                        variant={
                          gate.status === 'pass'
                            ? 'verified'
                            : gate.status === 'review'
                              ? 'pending'
                              : 'neutral'
                        }
                      />
                    </View>
                    <AppText variant="caption" color="muted">
                      {gate.detail}
                    </AppText>
                  </View>
                ))}
              </View>
            </>
          ) : (
            <AppText variant="body" color="muted">
              Select or create a Project Profile to compare against this opportunity.
            </AppText>
          )}
        </View>
      )}

      <View style={[styles.footer, { borderTopColor: theme.border }]}>
        {activeTab === 'overview' ? (
          <AppButton
            label="Compare project"
            variant="outline"
            style={styles.footerButton}
            onPress={() => setActiveTab('compare')}
          />
        ) : (
          <AppButton
            label="Grant overview"
            variant="ghost"
            style={styles.footerButton}
            onPress={() => setActiveTab('overview')}
          />
        )}
        <AppButton
          label={MODAL_COPY.apply}
          variant="primary"
          style={styles.footerButton}
          onPress={() => onApply(grant)}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
  },
  titleArea: {
    flex: 1,
    gap: SPACING.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  titleText: {
    flex: 1,
    minWidth: 0,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  tabRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
  },
  tabButton: {
    flex: 1,
    minWidth: 120,
    minHeight: LAYOUT.minTouchTarget,
  },
  panel: {
    gap: SPACING.md,
  },
  body: {
    flexGrow: 0,
  },
  content: { padding: SPACING.lg, paddingBottom: SPACING['2xl'], gap: SPACING.lg },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.lg,
    justifyContent: 'space-between',
  },
  sectionBlock: {
    gap: SPACING.xs,
  },
  dividerTop: {
    borderTopWidth: 1,
    paddingTop: SPACING.md,
  },
  summary: {
    flexShrink: 1,
  },
  reportBox: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: SPACING.md,
  },
  compareRow: {
    borderTopWidth: 1,
    paddingTop: SPACING.md,
    gap: SPACING.xs,
  },
  compareHeading: {
    flex: 1,
    minWidth: 0,
  },
  sideBlock: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    gap: SPACING.xs,
  },
  arrowMarker: {
    textAlign: 'center',
    fontWeight: '700',
  },
  reportItem: {
    gap: SPACING.xs,
  },
  gateRow: {
    paddingTop: SPACING.sm,
    borderTopWidth: 1,
    gap: SPACING.xs,
  },
  gateHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
    paddingTop: SPACING.lg,
    borderTopWidth: 1,
  },
  footerButton: {
    flex: 1,
    minWidth: 130,
  },
});
