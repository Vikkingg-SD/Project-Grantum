import React, { memo, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { Grant } from '@/types/grant';
import type { GrantFilters } from '@/utils/filters';
import { GrantCard } from '../molecules/GrantCard';
import { AppText } from '../atoms/AppText';
import { useLayoutMetrics } from '@/hooks/useLayoutMetrics';
import { SPACING } from '@/config/theme';

export interface GrantDiscoveryGridProps {
  grants: Grant[];
  matchScores?: Readonly<Record<string, number | null>>;
  onSelect: (grant: Grant) => void;
  onCompare?: (grant: Grant) => void;
  onApply: (grant: Grant) => void;
  activeFilters?: GrantFilters;
  savedGrantIds?: readonly string[];
  onToggleSave?: (grant: Grant) => void;
  tabletColumns?: boolean;
  hideUnknownFacets?: boolean;
}

export const GrantDiscoveryGrid = memo(function GrantDiscoveryGrid({
  grants,
  matchScores,
  onSelect,
  onCompare,
  onApply,
  activeFilters,
  savedGrantIds,
  onToggleSave,
  tabletColumns = false,
  hideUnknownFacets,
}: GrantDiscoveryGridProps) {
  const { desktop, mobile } = useLayoutMetrics();
  const columns = desktop || (tabletColumns && !mobile);
  const savedSet = useMemo(() => new Set(savedGrantIds ?? []), [savedGrantIds]);
  if (!grants.length) {
    return (
      <View style={styles.empty}>
        <AppText variant="h3" color="muted" align="center">
          No matching grant opportunities
        </AppText>
        <AppText variant="body" color="muted" align="center" style={styles.emptySub}>
          Adjust regional parameters or check search filters.
        </AppText>
      </View>
    );
  }

  return (
    <View style={[styles.container, columns && styles.columns]}>
      {grants.map((grant) => (
        <View key={grant.id} style={columns ? styles.column : styles.fullWidth}>
          <GrantCard
            grant={grant}
            matchScore={matchScores ? matchScores[grant.id] : undefined}
            onSelect={onSelect}
            onCompare={onCompare}
            onApply={onApply}
            activeFilters={activeFilters}
            hideUnknownFacets={hideUnknownFacets}
            saved={savedSet.has(grant.id)}
            onToggleSave={onToggleSave}
          />
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  columns: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: SPACING.md,
  },
  column: { width: '49%', flexShrink: 1 },
  fullWidth: { width: '100%' },
  empty: {
    padding: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptySub: {
    marginTop: 6,
  },
});
