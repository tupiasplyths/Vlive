import type { LiveChannelItem } from './liveFeed';

export const MAX_KNOWN_LIVE_VIDEO_IDS = 500;

export interface LiveNotificationData {
	title: string;
	body: string;
	videoId: string;
	channelId: string;
}

export function normalizeKnownVideoIds(ids: readonly unknown[]): string[] {
	const seen = new Set<string>();
	const normalized: string[] = [];

	for (const value of ids) {
		if (typeof value !== 'string') continue;
		const id = value.trim();
		if (!id || seen.has(id)) continue;
		seen.add(id);
		normalized.push(id);
	}

	return normalized.slice(-MAX_KNOWN_LIVE_VIDEO_IDS);
}

export function findNewLiveItems(
	items: readonly LiveChannelItem[],
	knownVideoIds: readonly string[]
): LiveChannelItem[] {
	const known = new Set(normalizeKnownVideoIds(knownVideoIds));
	const newItems: LiveChannelItem[] = [];

	for (const item of items) {
		const videoId = typeof item.VideoId === 'string' ? item.VideoId.trim() : '';
		if (!videoId || known.has(videoId)) continue;
		known.add(videoId);
		newItems.push({
			...item,
			VideoId: videoId,
		});
	}

	return newItems;
}

export function buildLiveNotification(item: LiveChannelItem): LiveNotificationData {
	const channelName =
		(typeof item.channelTitle === 'string' ? item.channelTitle.trim() : '') ||
		'A saved channel';
	const videoId = typeof item.VideoId === 'string' ? item.VideoId.trim() : '';
	const channelId =
		typeof item.ChannelID === 'string' ? item.ChannelID.trim() : '';

	return {
		title: `🔴 ${channelName} is live`,
		body: 'Tap to watch the stream on YouTube.',
		videoId,
		channelId,
	};
}
