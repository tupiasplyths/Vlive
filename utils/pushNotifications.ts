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

const WEB_POLL_INTERVAL_MS = 2 * 60 * 1000;

function isMobileBrowser(): boolean {
	if (typeof navigator === 'undefined') return false;

	const userAgent = navigator.userAgent || '';
	if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(userAgent)) {
		return true;
	}

	// iPadOS reports a Macintosh user agent with touch support.
	return (
		/Macintosh/i.test(userAgent) && (navigator.maxTouchPoints ?? 0) > 1
	);
}

function isBrowserNotificationSupported(): boolean {
	return (
		typeof window !== 'undefined' &&
		typeof navigator !== 'undefined' &&
		typeof Notification !== 'undefined' &&
		!isMobileBrowser()
	);
}

function getBrowserPermission(): PushPermissionStatus {
	if (!isBrowserNotificationSupported()) return 'unsupported';

	switch (Notification.permission) {
		case 'granted':
			return 'granted';
		case 'denied':
			return 'denied';
		default:
			return 'undetermined';
	}
}

function openVideoInBrowser(videoId: string): void {
	if (typeof window === 'undefined') return;
	const url = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
	window.open(url, '_blank', 'noopener,noreferrer');
}

async function sendWebNotification(notification: LiveNotificationData): Promise<void> {
	if (!isBrowserNotificationSupported()) {
		throw new Error('Desktop browser notifications are not supported in this browser.');
	}
	if (Notification.permission !== 'granted') {
		throw new Error('Notification permission is not granted.');
	}

	const browserNotification = new Notification(notification.title, {
		body: notification.body,
		tag: `live-${notification.videoId}`,
		data: { videoId: notification.videoId },
	});

	browserNotification.onclick = () => {
		if (typeof window !== 'undefined') {
			window.focus();
		}
		openVideoInBrowser(notification.videoId);
		browserNotification.close();
	};
}

export async function getNotificationStatus(): Promise<PushNotificationStatus> {
	const permission = getBrowserPermission();
	const [enabled, seedingPending] = await Promise.all([
		isNotificationsEnabled(),
		isNotificationSeedingPending(),
	]);

	return {
		enabled,
		permission,
		supported: isBrowserNotificationSupported(),
		backgroundSupported: false,
		backgroundRegistered: false,
		seedingPending: enabled && seedingPending,
	};
}

export async function enableLiveNotifications(): Promise<PushNotificationStatus> {
	if (!isBrowserNotificationSupported()) {
		throw new Error('Desktop browser notifications are not supported in this browser.');
	}

	let permission = Notification.permission;
	if (permission === 'default') {
		permission = await Notification.requestPermission();
	}

	if (permission !== 'granted') {
		try {
			await setNotificationsEnabled(false);
		} catch (error) {
			console.warn('Could not save disabled notification preference:', error);
		}
		return getNotificationStatus();
	}

	await enableNotificationsPendingSeed();

	try {
		await processLiveChannelNotifications({ send: sendWebNotification });
	} catch (error) {
		console.warn('Could not seed current live channels for notifications:', error);
	}

	return getNotificationStatus();
}

export async function disableLiveNotifications(): Promise<PushNotificationStatus> {
	await setNotificationsEnabled(false);
	return getNotificationStatus();
}

export async function sendTestNotification(): Promise<boolean> {
	if (!isBrowserNotificationSupported() || Notification.permission !== 'granted') {
		return false;
	}

	try {
		const testNotification = new Notification('Vlive test notification', {
			body: 'Live channel alerts are working in this browser.',
			tag: 'vlive-test',
		});
		testNotification.onclick = () => testNotification.close();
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
	if (getBrowserPermission() !== 'granted') return;

	try {
		await processLiveItemsForNotifications(items, {
			send: sendWebNotification,
			complete,
		});
	} catch (error) {
		console.warn('Error processing live feed notifications:', error);
	}
}

export function subscribeToNotificationTaps(
	_onVideoId: (videoId: string) => void
): () => void {
	return () => undefined;
}

export function startNotificationWatcher(): () => void {
	if (typeof window === 'undefined' || typeof document === 'undefined') {
		return () => undefined;
	}

	let stopped = false;
	let inFlight = false;

	const run = async () => {
		if (stopped || inFlight) return;
		inFlight = true;
		try {
			if (!(await isNotificationsEnabled())) return;
			if (getBrowserPermission() !== 'granted') return;
			await processLiveChannelNotifications({ send: sendWebNotification });
		} catch (error) {
			console.warn('Browser live notification check failed:', error);
		} finally {
			inFlight = false;
		}
	};

	const intervalId = setInterval(() => {
		void run();
	}, WEB_POLL_INTERVAL_MS);

	const handleVisibilityChange = () => {
		if (document.visibilityState === 'visible') {
			void run();
		}
	};
	document.addEventListener('visibilitychange', handleVisibilityChange);

	if (document.visibilityState === 'visible') {
		void run();
	}

	return () => {
		stopped = true;
		clearInterval(intervalId);
		document.removeEventListener('visibilitychange', handleVisibilityChange);
	};
}
