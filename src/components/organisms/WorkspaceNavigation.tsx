import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { AppButton } from '@/components/atoms/AppButton';
import { useTheme } from '@/hooks/useTheme';
import { SPACING } from '@/config/theme';
import { normalizePathname } from '@/utils/navigationHistory';

const WORKSPACE_TABS = [
  ['/form-templates', 'Form templates'],
  ['/my-works', 'My Works'],
  ['/project-profile', 'Project Profile'],
] as const;
type WorkspaceTab = (typeof WORKSPACE_TABS)[number][0];

export function WorkspaceNavigation() {
  const pathname = normalizePathname(usePathname());
  const router = useRouter();
  const { attemptId } = useGlobalSearchParams<{ attemptId?: string | string[] }>();
  return (
    <WorkspacePageNavigation
      current={pathname}
      onSelect={(href) => {
        if (pathname === href) return;
        if (href === '/form-templates' && typeof attemptId === 'string') {
          router.push({ pathname: href, params: { attemptId } });
        } else {
          router.push(href);
        }
      }}
    />
  );
}

export function WorkspacePageNavigation({
  current,
  onSelect,
  children,
}: {
  current?: string;
  onSelect: (href: WorkspaceTab) => void;
  children?: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.navigation, { borderBottomColor: theme.border }]}>
      {WORKSPACE_TABS.map(([href, label]) => {
        const selected = current === href;
        return (
          <AppButton
            key={href}
            label={label}
            size="sm"
            variant="ghost"
            selected={selected}
            style={{
              borderRadius: 0,
              borderBottomWidth: 2,
              borderBottomColor: selected ? theme.primary : 'transparent',
            }}
            onPress={() => onSelect(href)}
          />
        );
      })}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  navigation: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: SPACING.sm,
    padding: SPACING.sm,
    borderBottomWidth: 1,
  },
});
