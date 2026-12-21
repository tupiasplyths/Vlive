import { AppState, Platform } from 'react-native';
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';

import { isLiveFeedConfigurationError } from './fetchChannels';
import type { LiveChannelItem } from './liveFeed';
import {
	processLiveChannelNotifications,
	processLiveItemsForNotifications,
} from './liveNotificationManager';
import type { LiveNotificationData } from './liveNotificationCore';
import {
	enableNotificationsPendingSeed,
	isNotificationSeedingPending,
	isNotificationsEnabled,
	setNotificationsEnabled,
} from './notificationPreferences';
import type {
	PushNotificationStatus,
	PushPermissionStatus,
} from './pushNotificationTypes';

const LIVE_CHANNEL_CHANNEL_ID = 'live-channels';
const LIVE_NOTIFICATION_TASK = 'vlive-live-channel-check';
const BACKGROUND_CHECK_INTERVAL_MINUTES = 15;
const FOREGROUND_POLL_INTERVAL_MS = 5 * 60 * 1000;
const FOREGROUND_CHECK_THROTTLE_MS = 60 * 1000;
const TAP_DEDUPE_WINDOW_MS = 2_000;

Notifications.setNotificationHandler({
	handleNotification: async () => ({
		shouldShowBanner: true,
		shouldShowList: true,
		shouldPlaySound: true,
		shouldSetBadge: false,
	}),
});

async function ensureAndroidChannel(): Promise<void> {
	if (Platform.OS !== 'android') return;

	await Notifications.setNotificationChannelAsync(LIVE_CHANNEL_CHANNEL_ID, {
		name: 'Live channel alerts',
		description: 'Alerts when your saved channels go live',
		importance: Notifications.AndroidImportance.HIGH,
		vibrationPattern: [0, 250, 250, 250],
		lightColor: '#DC2626',
		sound: 'default',
		enableVibrate: true,
		showBadge: false,
	});
}

function mapNativePermission(
	settings: Notifications.NotificationPermissionsStatus
): PushPermissionStatus {
	if (settings.granted) return 'granted';

	if (Platform.OS === 'ios') {
		const iosStatus = settings.ios?.status;
		if (
			iosStatus === Notifications.IosAuthorizationStatus.AUTHORIZED ||
			iosStatus === Notifications.IosAuthorizationStatus.PROVISIONAL ||
			iosStatus === Notifications.IosAuthorizationStatus.EPHEMERAL
		) {
			return 'granted';
		}
	}

	if (settings.status === 'denied') return 'denied';
	return settings.canAskAgain ? 'undetermined' : 'denied';
}

async function getNativePermission(): Promise<PushPermissionStatus> {
	const settings = await Notifications.getPermissionsAsync();
	return mapNativePermission(settings);
}

async function getBackgroundState(): Promise<{
	supported: boolean;
	registered: boolean;
}> {
	let supported = false;
	try {
		supported =
			(await BackgroundTask.getStatusAsync()) ===
			BackgroundTask.BackgroundTaskStatus.Available;
	} catch (error) {
		console.warn('Background tasks are unavailable:', error);
	}

	let registered = false;
	try {
		registered = await TaskManager.isTaskRegisteredAsync(LIVE_NOTIFICATION_TASK);
	} catch (error) {
		console.warn('Could not read background task registration:', error);
	}

	return { supported, registered };
}

async function presentNativeNotification(content: {
	title: string;
	body: string;
	data: Record<string, unknown>;
}): Promise<void> {
	await ensureAndroidChannel();
	await Notifications.scheduleNotificationAsync({
		content: {
			title: content.title,
			body: content.body,
			data: content.data,
			sound: 'default',
			...(Platform.OS === 'android'
				? {
						color: '#DC2626',
						priority: Notifications.AndroidNotificationPriority.HIGH,
					}
				: {}),
		},
		trigger:
			Platform.OS === 'android'
				? { channelId: LIVE_CHANNEL_CHANNEL_ID }
				: null,
	});
}

async function sendNativeNotification(
	notification: LiveNotificationData
): Promise<void> {
	await presentNativeNotification({
		title: notification.title,
		body: notification.body,
		data: {
			videoId: notification.videoId,
			channelId: notification.channelId,
		},
	});
}

async function registerBackgroundCheck(): Promise<void> {
	try {
		const status = await BackgroundTask.getStatusAsync();
		if (status !== BackgroundTask.BackgroundTaskStatus.Available) return;
		await BackgroundTask.registerTaskAsync(LIVE_NOTIFICATION_TASK, {
			minimumInterval: BACKGROUND_CHECK_INTERVAL_MINUTES,
		});
	} catch (error) {
		console.warn('Failed to register background live check:', error);
	}
}

async function unregisterBackgroundCheck(): Promise<void> {
	try {
		await BackgroundTask.unregisterTaskAsync(LIVE_NOTIFICATION_TASK);
	} catch (error) {
		console.warn('Failed to unregister background live check:', error);
	}
}

if (!TaskManager.isTaskDefined(LIVE_NOTIFICATION_TASK)) {
	TaskManager.defineTask(LIVE_NOTIFICATION_TASK, async () => {
		try {
			if (!(await isNotificationsEnabled())) {
				return BackgroundTask.BackgroundTaskResult.Success;
			}
			if ((await getNativePermission()) !== 'granted') {
				return BackgroundTask.BackgroundTaskResult.Success;
			}
			await processLiveChannelNotifications({
				send: sendNativeNotification,
			});
			return BackgroundTask.BackgroundTaskResult.Success;
		} catch (error) {
			if (isLiveFeedConfigurationError(error)) {
				console.warn('Live notifications are not configured:', error.message);
				return BackgroundTask.BackgroundTaskResult.Success;
			}
			console.error('Background live notification check failed:', error);
			return BackgroundTask.BackgroundTaskResult.Failed;
		}
	});
}

export async function getNotificationStatus(): Promise<PushNotificationStatus> {
	const [permission, enabled, seedingPending, background] = await Promise.all([
		getNativePermission(),
		isNotificationsEnabled(),
		isNotificationSeedingPending(),
		getBackgroundState(),
	]);

	return {
		enabled,
		permission,
		supported: true,
		backgroundSupported: background.supported,
		backgroundRegistered: background.registered,
		seedingPending: enabled && seedingPending,
	};
}

export async function enableLiveNotifications(): Promise<PushNotificationStatus> {
	await ensureAndroidChannel();

	let settings = await Notifications.getPermissionsAsync();
	if (!settings.granted && settings.canAskAgain) {
		settings = await Notifications.requestPermissionsAsync();
	}

	const permission = mapNativePermission(settings);
	if (permission !== 'granted') {
		try {
			await setNotificationsEnabled(false);
		} catch (error) {
			console.warn('Could not save disabled notification preference:', error);
		}
		await unregisterBackgroundCheck();
		return getNotificationStatus();
	}

	try {
		await enableNotificationsPendingSeed();
	} catch (error) {
		console.error('Error saving notification preference:', error);
		throw new Error('Could not save notification settings on this device.');
	}

	await registerBackgroundCheck();

	try {
		await processLiveChannelNotifications({
			send: sendNativeNotification,
		});
	} catch (error) {
		console.warn('Could not seed current live channels for notifications:', error);
	}

	return getNotificationStatus();
}

export async function disableLiveNotifications(): Promise<PushNotificationStatus> {
	await setNotificationsEnabled(false);
	await unregisterBackgroundCheck();
	return getNotificationStatus();
}

export async function sendTestNotification(): Promise<boolean> {
	if ((await getNativePermission()) !== 'granted') return false;

	try {
		await presentNativeNotification({
			title: 'Vlive test notification',
			body: 'Live channel alerts are working on this device.',
			data: { test: true },
		});
		return true;
	} catch (error) {
		console.warn('Failed to show test notification:', error);
		return false;
	}
}

export async function handleLiveFeedUpdate(
	items: readonly LiveChannelItem[],
	complete = false
): Promise<void> {
	if (!(await isNotificationsEnabled())) return;
	if ((await getNativePermission()) !== 'granted') return;

	try {
		await processLiveItemsForNotifications(items, {
			send: sendNativeNotification,
			complete,
		});
	} catch (error) {
		console.warn('Error processing live feed notifications:', error);
	}
}

export function subscribeToNotificationTaps(
	onVideoId: (videoId: string) => void
): () => void {
	const recentlyHandled = new Map<string, number>();

	const handleResponse = (response: Notifications.NotificationResponse) => {
		const request = response.notification.request;
		const now = Date.now();
		for (const [key, handledAt] of recentlyHandled) {
			if (now - handledAt > TAP_DEDUPE_WINDOW_MS) {
				recentlyHandled.delete(key);
			}
		}

		const responseKey = `${request.identifier}:${response.notification.date}:${response.actionIdentifier}`;
		if (recentlyHandled.has(responseKey)) return;
		recentlyHandled.set(responseKey, now);

		const data = request.content.data;
		const videoId = typeof data?.videoId === 'string' ? data.videoId : '';
		if (videoId) {
			onVideoId(videoId);
		}
	};

	const subscription =
		Notifications.addNotificationResponseReceivedListener(handleResponse);
	const lastResponse = Notifications.getLastNotificationResponse();

	if (lastResponse) {
		handleResponse(lastResponse);
		try {
			Notifications.clearLastNotificationResponse();
		} catch (error) {
			console.warn('Could not clear last notification response:', error);
		}
	}

	return () => subscription.remove();
}

export function startNotificationWatcher(): () => void {
	let stopped = false;
	let inFlight = false;
	let lastCheckAt = 0;

	const run = async (force = false) => {
		if (stopped || inFlight) return;
		inFlight = true;

		try {
			const now = Date.now();
			if (!force && now - lastCheckAt < FOREGROUND_CHECK_THROTTLE_MS) return;
			if (AppState.currentState !== 'active') return;
			if (!(await isNotificationsEnabled())) return;
			if ((await getNativePermission()) !== 'granted') return;
			if (stopped) return;

			lastCheckAt = now;
			await processLiveChannelNotifications({
				send: sendNativeNotification,
			});
		} catch (error) {
			console.warn('Foreground live notification check failed:', error);
		} finally {
			inFlight = false;
		}
	};

	const appStateSubscription = AppState.addEventListener('change', (state) => {
		if (state === 'active') {
			void run(true);
		}
	});

	const intervalId = setInterval(() => {
		void run();
	}, FOREGROUND_POLL_INTERVAL_MS);

	void run(true);

	return () => {
		stopped = true;
		clearInterval(intervalId);
		appStateSubscription.remove();
	};
}
