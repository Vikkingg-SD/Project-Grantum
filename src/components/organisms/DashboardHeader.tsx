import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from '@/components/atoms/AppText';
import { CenteredHeading } from '@/components/molecules/CenteredHeading';
import { ProductRoadmapTrack } from '@/components/organisms/ProductRoadmapTrack';
import { SPACING } from '@/config/theme';
import { useLayoutMetrics } from '@/hooks/useLayoutMetrics';

export function DashboardHeader({
  greeting,
  mobileTitle = 'Your workspace',
  notifications,
}: {
  greeting: string;
  mobileTitle?: string;
  notifications: ReactNode;
}) {
  const { mobile, effectiveWidth } = useLayoutMetrics();
  return mobile ? (
    <View style={styles.mobile}>
      <CenteredHeading title={mobileTitle} variant="h1" leading={notifications} />
      <ProductRoadmapTrack compact />
    </View>
  ) : (
    <View testID="dashboard-hero-band" style={styles.band}>
      <View style={styles.greeting}>
        {notifications}
        <AppText variant={effectiveWidth >= 1024 ? 'display' : 'h1'} style={styles.heading}>
          {greeting}
        </AppText>
      </View>
      <View style={styles.roadmap}>
        <ProductRoadmapTrack />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  mobile: { gap: SPACING.md },
  band: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.xl,
  },
  greeting: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  heading: { flex: 1, minWidth: 0 },
  roadmap: { flex: 1.25, minWidth: 320, maxWidth: 600 },
});
