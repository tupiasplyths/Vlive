import AsyncStorage from '@react-native-async-storage/async-storage';

const NOTIFICATIONS_ENABLED_KEY = 'notifications_enabled';
const NOTIFICATIONS_PENDING_SEED_KEY = 'notifications_pending_seed';
const KNOWN_LIVE_VIDEO_IDS_KEY = 'known_live_video_ids';

export async function isNotificationsEnabled(): Promise<boolean> {
	try {
		return (await AsyncStorage.getItem(NOTIFICATIONS_ENABLED_KEY)) === 'true';
	} catch (error) {
		console.error('Error reading notification preference:', error);
		return false;
	}
}

async function writeEnabledState(enabled: boolean, pendingSeed: boolean): Promise<void> {
	await AsyncStorage.multiSet([
		[NOTIFICATIONS_ENABLED_KEY, enabled ? 'true' : 'false'],
		[NOTIFICATIONS_PENDING_SEED_KEY, pendingSeed ? 'true' : 'false'],
	]);
}

export async function setNotificationsEnabled(enabled: boolean): Promise<void> {
	await writeEnabledState(enabled, false);
}

export async function enableNotificationsPendingSeed(): Promise<void> {
	await writeEnabledState(true, true);
}

export async function isNotificationSeedingPending(): Promise<boolean> {
	try {
		const raw = await AsyncStorage.getItem(NOTIFICATIONS_PENDING_SEED_KEY);
		// Missing marker is treated as pending so an enabled install never
		// notifies existing live streams before a successful full seed.
		return raw !== 'false';
	} catch (error) {
		console.error('Error reading notification seeding state:', error);
		return true;
	}
}

export async function clearNotificationSeedingPending(): Promise<void> {
	await AsyncStorage.setItem(NOTIFICATIONS_PENDING_SEED_KEY, 'false');
}

export async function getKnownLiveVideoIds(): Promise<string[]> {
	const raw = await AsyncStorage.getItem(KNOWN_LIVE_VIDEO_IDS_KEY);
	if (!raw) return [];

	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(
			(value): value is string => typeof value === 'string' && value.trim() !== ''
		);
	} catch (error) {
		console.error('Error parsing known live video IDs:', error);
		return [];
	}
}

export async function saveKnownLiveVideoIds(ids: readonly string[]): Promise<void> {
	await AsyncStorage.setItem(KNOWN_LIVE_VIDEO_IDS_KEY, JSON.stringify(ids));
}
