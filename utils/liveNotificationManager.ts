import { getChannelOtherLive, getLiveChannels } from './fetchChannels';
import { dedupeLiveItems, type LiveChannelItem } from './liveFeed';
import {
	buildLiveNotification,
	findNewLiveItems,
	normalizeKnownVideoIds,
	type LiveNotificationData,
} from './liveNotificationCore';
import {
	clearNotificationSeedingPending,
	getKnownLiveVideoIds,
	isNotificationSeedingPending,
	isNotificationsEnabled,
	saveKnownLiveVideoIds,
} from './notificationPreferences';

export interface LiveNotificationCheckResult {
	liveCount: number;
	newCount: number;
	notifiedCount: number;
	skipped: boolean;
}

export interface LiveFeedFetchResult {
	items: LiveChannelItem[];
	complete: boolean;
}

export type LiveNotificationSender = (
	notification: LiveNotificationData
) => Promise<void>;

interface ProcessLiveItemsOptions {
	send: LiveNotificationSender;
	complete?: boolean;
}

export async function fetchLiveItemsForNotifications(): Promise<LiveFeedFetchResult> {
	const results = await Promise.allSettled([
		getLiveChannels(),
		getChannelOtherLive(),
	]);

	const items: LiveChannelItem[] = [];
	const failures: unknown[] = [];
	let complete = true;

	for (const result of results) {
		if (result.status === 'fulfilled') {
			items.push(...result.value.items);
			if (result.value.failedCount > 0) {
				complete = false;
			}
		} else {
			failures.push(result.reason);
			complete = false;
		}
	}

	if (failures.length === results.length) {
		throw failures[0];
	}

	return {
		items: dedupeLiveItems(items),
		complete,
	};
}

let notificationQueue: Promise<unknown> = Promise.resolve();

async function runProcessLiveItems(
	items: readonly LiveChannelItem[],
	options: ProcessLiveItemsOptions
): Promise<LiveNotificationCheckResult> {
	const liveCount = items.length;

	if (!(await isNotificationsEnabled())) {
		return { liveCount, newCount: 0, notifiedCount: 0, skipped: true };
	}

	const seedingPending = await isNotificationSeedingPending();

	if (seedingPending) {
		if (!options.complete) {
			return { liveCount, newCount: 0, notifiedCount: 0, skipped: true };
		}

		const knownVideoIds = await getKnownLiveVideoIds();
		const seededIds = normalizeKnownVideoIds([
			...knownVideoIds,
			...items.map((item) => item.VideoId),
		]);
		await saveKnownLiveVideoIds(seededIds);
		await clearNotificationSeedingPending();
		return { liveCount, newCount: 0, notifiedCount: 0, skipped: false };
	}

	const knownVideoIds = await getKnownLiveVideoIds();
	const newItems = findNewLiveItems(items, knownVideoIds);
	let notifiedCount = 0;
	const notifiedVideoIds: string[] = [];

	for (const item of newItems) {
		if (!(await isNotificationsEnabled())) {
			break;
		}

		try {
			await options.send(buildLiveNotification(item));
			notifiedVideoIds.push(item.VideoId.trim());
			notifiedCount += 1;
		} catch (error) {
			console.error('Error showing live notification:', error);
		}
	}

	if (notifiedVideoIds.length > 0) {
		await saveKnownLiveVideoIds(
			normalizeKnownVideoIds([...knownVideoIds, ...notifiedVideoIds])
		);
	}

	return { liveCount, newCount: newItems.length, notifiedCount, skipped: false };
}

export function processLiveItemsForNotifications(
	items: readonly LiveChannelItem[],
	options: ProcessLiveItemsOptions
): Promise<LiveNotificationCheckResult> {
	const task = notificationQueue.then(
		() => runProcessLiveItems(items, options),
		() => runProcessLiveItems(items, options)
	);
	notificationQueue = task.catch(() => undefined);
	return task;
}

export async function processLiveChannelNotifications(options: {
	send: LiveNotificationSender;
}): Promise<LiveNotificationCheckResult> {
	const result = await fetchLiveItemsForNotifications();
	return processLiveItemsForNotifications(result.items, {
		send: options.send,
		complete: result.complete,
	});
}
