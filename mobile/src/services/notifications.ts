import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { request } from '@/lib/api';
import type { AppNotification } from '@/types';
import { logger } from '@/utilities/logger';

type RawNotification = Omit<AppNotification, 'timestamp'> & { createdAt: string };

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge:  true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export type NotificationSettings = {
  pushNotificationsEnabled: boolean;
  emailNotificationsEnabled: boolean;
  /** Promotional bulk emails — also needs emailNotificationsEnabled. Service announcements ignore it. */
  marketingEmailsEnabled: boolean;
  /** Promotional bulk SMS. */
  marketingSmsEnabled: boolean;
};

export const notificationService = {
  async getNotifications(): Promise<AppNotification[]> {
    const res = await request<RawNotification[]>('GET', '/api/notifications');
    return res.data.map((n) => ({ ...n, timestamp: n.createdAt }));
  },

  async markAsRead(id: string): Promise<void> {
    await request('PATCH', `/api/notifications/${id}/read`);
  },

  async markAllRead(): Promise<void> {
    await request('PATCH', '/api/notifications/read-all');
  },

  async markReadByRef(refId: string): Promise<void> {
    await request('PATCH', `/api/notifications/read-by-ref/${refId}`);
  },

  async getBadge(): Promise<{ count: number }> {
    const res = await request<{ count: number }>('GET', '/api/notifications/badge');
    return res.data;
  },

  async getSettings(): Promise<NotificationSettings> {
    const res = await request<NotificationSettings>('GET', '/api/notifications/settings');
    return res.data;
  },

  async updateSettings(data: Partial<NotificationSettings>): Promise<void> {
    await request('PUT', '/api/notifications/settings', data);
  },

  async registerPushToken(): Promise<void> {
    try {
      if (!Device.isDevice) return; // skip simulators

      const { status: existing } = await Notifications.getPermissionsAsync();
      const { status } = existing === 'granted'
        ? { status: existing }
        : await Notifications.requestPermissionsAsync();

      if (status !== 'granted') return;

      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('default', {
          name: 'default',
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 250, 250, 250],
        });
      }

      const tokenData = await Notifications.getExpoPushTokenAsync();
      await request('PUT', '/api/notifications/push-token', { token: tokenData.data });
    } catch (err) {
      // Common causes: FCM/APNs not configured for this build, no network,
      // or push-token endpoint rejecting the request — log so this isn't silent.
      logger.warn('[push] registerPushToken failed', { err });
    }
  },
};
