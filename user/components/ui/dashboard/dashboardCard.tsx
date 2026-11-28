import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AppTheme } from '../../../constants/theme';

interface DashboardCardProps {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  onPress: () => void;
  variant?: 'standard' | 'compact';
}

export const DashboardCard: React.FC<DashboardCardProps> = ({
  title,
  subtitle,
  icon,
  onPress,
  variant = 'standard',
}) => {
  if (variant === 'compact') {
    return (
      <Pressable onPress={onPress} style={({ pressed }) => [styles.compactCard, pressed && styles.pressed]}>
        <View style={styles.compactLeft}>
          <View style={styles.profileIconBox}>{icon}</View>
          <View style={styles.compactTextGroup}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.subtitle}>{subtitle}</Text>
          </View>
        </View>
        <Ionicons name="chevron-forward" size={16} color={AppTheme.colors.chevron} />
      </Pressable>
    );
  }

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.cardTopRow}>
        <View style={styles.iconBox}>{icon}</View>
        <Ionicons name="chevron-forward" size={16} color={AppTheme.colors.chevron} />
      </View>

      <View style={styles.textGroup}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle}>{subtitle}</Text>
      </View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  pressed: { opacity: 0.8 },
  
  card: {
    backgroundColor: AppTheme.colors.cardBg,
    borderRadius: AppTheme.radius.card,
    paddingTop: 18,
    paddingHorizontal: 18,
    paddingBottom: 20,
    width: '100%',
    marginBottom: AppTheme.spacing.cardGap,
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 26,
  },

  compactCard: {
    backgroundColor: AppTheme.colors.cardBg,
    borderRadius: AppTheme.radius.card,
    paddingHorizontal: 18,
    paddingVertical: 16,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: AppTheme.spacing.cardGap,
  },
  compactLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  iconBox: {
    width: 42,
    height: 42,
    borderRadius: AppTheme.radius.iconBox,
    backgroundColor: AppTheme.colors.cardIconBg,
    justifyContent: 'center',
    alignItems: 'center',
  },
  profileIconBox: {
    width: 44,
    height: 44,
    borderRadius: AppTheme.radius.pill,
    backgroundColor: AppTheme.colors.cardIconBg,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
  },

  textGroup: { gap: 4 },
  compactTextGroup: { gap: 2 },
  
  title: {
    color: AppTheme.colors.textMain,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  subtitle: {
    color: AppTheme.colors.textMuted,
    fontSize: 12,
    fontWeight: '400',
  },
});