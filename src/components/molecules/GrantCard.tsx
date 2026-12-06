import React, { memo } from 'react';
import { View, StyleSheet } from 'react-native';
import Star from 'lucide-react-native/icons/star';
import { AppText } from '../atoms/AppText';
import { AppButton } from '../atoms/AppButton';
import { IconButton } from '../atoms/IconButton';
import { StatusBadge } from '../atoms/StatusBadge';
import { PressableBadge } from './PressableBadge';
import { useThemeStore } from '@/store/useThemeStore';
import { PALETTE, RADIUS, SPACING } from '@/config/theme';
import { BREAKPOINTS } from '@/config/layout';
import { useLayoutMetrics } from '@/hooks/useLayoutMetrics';
import { GRANT_CARD_COPY } from '@/config/copy';
import { matchTier } from '@/utils/scoring';
import { deadlineMetricColor } from '@/utils/presentation';
import { extractGrantTags, isGrantTagHighlighted, type GrantFilters } from '@/utils/filters';
import type { Grant } from '@/types/grant';

export interface GrantCardProps {
  grant: Grant;
  matchScore?: number | null;
  onSelect: (grant: Grant) => void;
  onCompare?: (grant: Grant) => void;
  onApply: (grant: Grant) => void;
  activeFilters?: GrantFilters;
  saved?: boolean;
  onToggleSave?: (grant: Grant) => void;
  hideUnknownFacets?: boolean;
}

export const GrantCard = memo(function GrantCard({
  grant,
  matchScore,
  onSelect,
  onCompare,
  onApply,
  activeFilters,
  saved = false,
  onToggleSave,
  hideUnknownFacets,
}: GrantCardProps) {
  const mode = useThemeStore((state) => state.mode);
  const theme = PALETTE[mode];
  const { effectiveWidth: width } = useLayoutMetrics();
  const facetTags = extractGrantTags(grant).filter(
    (tag) => !hideUnknownFacets || tag.value !== 'Unspecified'
  );
  const resolvedScore = matchScore === undefined ? grant.matchPct : matchScore;
  const hasComputedMatch = resolvedScore !== null && Number.isFinite(resolvedScore);

  return (
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={styles.header}>
        <AppText
          variant="caption"
          numberOfLines={1}
          ellipsizeMode="tail"
          style={styles.funder}
          color="muted"
        >
          {grant.funder}
        </AppText>
        <View style={styles.headerActions}>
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
          <PressableBadge
            label={
              hasComputedMatch
                ? GRANT_CARD_COPY.matchLabel(resolvedScore)
                : 'Complete profile to match'
            }
            variant={hasComputedMatch ? matchTier(resolvedScore) : 'neutral'}
            actionLabel="Compare project"
            onPress={() => (onCompare ?? onSelect)(grant)}
          />
        </View>
      </View>
      <AppText variant="h3" style={styles.title}>
        {grant.title}
      </AppText>
      <View style={styles.metricsGrid}>
        <View style={[styles.metricColumn, { backgroundColor: theme.subtle }]}>
          <AppText variant="caption" color="muted">
            {GRANT_CARD_COPY.funding}
          </AppText>
          <AppText variant="metric-sm" color="verified" align="center">
            {grant.amount}
          </AppText>
        </View>
        <View style={[styles.metricColumn, { backgroundColor: theme.subtle }]}>
          <AppText variant="caption" color="muted">
            {GRANT_CARD_COPY.deadline}
          </AppText>
          <AppText variant="metric-sm" color={deadlineMetricColor(grant.deadline)} align="center">
            {grant.deadline}
          </AppText>
        </View>
      </View>
      {facetTags.length > 0 && (
        <View testID={`grant-card-tags-${grant.id}`} style={styles.tagsRow}>
          {facetTags.map((tag) => (
            <StatusBadge
              key={tag.facet}
              label={tag.label}
              variant={isGrantTagHighlighted(tag, activeFilters) ? 'brand' : 'neutral'}
            />
          ))}
        </View>
      )}
      <View
        style={[
          styles.footer,
          width < BREAKPOINTS.sm && styles.footerStacked,
          { borderTopColor: theme.border },
        ]}
      >
        <AppText variant="caption" color="muted" style={styles.region}>
          {grant.region}
        </AppText>
        <View style={[styles.actions, width < BREAKPOINTS.sm && styles.actionsStacked]}>
          <AppButton
            label={GRANT_CARD_COPY.details}
            variant="ghost"
            size="sm"
            onPress={() => onSelect(grant)}
          />
          <AppButton
            label={GRANT_CARD_COPY.apply}
            variant="primary"
            size="sm"
            onPress={() => onApply(grant)}
          />
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    width: '100%',
    minWidth: 0,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: SPACING.lg,
    marginBottom: SPACING.lg,
  },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  funder: { flex: 1, minWidth: 96 },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    flexShrink: 0,
  },
  title: { textAlign: 'center', marginBottom: SPACING.md, flexShrink: 1 },
  metricsGrid: {
    flexDirection: 'row',
    gap: SPACING.md,
    marginBottom: SPACING.md,
  },
  metricColumn: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: SPACING.xs,
    marginBottom: SPACING.md,
  },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
  },
  footerStacked: { flexDirection: 'column', alignItems: 'stretch' },
  region: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  // Actions own the right edge in both layouts: auto margin on a wrapped row, an explicit full
  // width with flex-end when stacked. No flexWrap, so the two buttons always stay one aligned row.
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginLeft: 'auto',
    gap: SPACING.sm,
  },
  actionsStacked: { alignSelf: 'stretch', width: '100%', marginLeft: 0 },
});
