export interface LiveChannelItem {
	VideoId: string;
	ChannelID: string;
	channelTitle: string;
	channelThumbnail: string;
}

export interface SavedChannel {
	id: string;
	name: string;
	thumbnail: string;
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

export function getString(value: unknown): string {
	return typeof value === 'string' ? value : '';
}

function stringOrFallback(value: unknown, fallback: string): string {
	const text = getString(value);
	return text.trim() ? text : fallback;
}

export function normalizeHolodexLive(
	json: unknown,
	savedChannels: SavedChannel[]
): LiveChannelItem[] {
	if (!Array.isArray(json)) return [];

	const savedById = new Map(savedChannels.map((channel) => [channel.id, channel]));
	const items: LiveChannelItem[] = [];

	for (const rawVideo of json) {
		const video = asRecord(rawVideo);
		if (!video) continue;

		const videoId = getString(video.id).trim();
		if (!videoId) continue;
		if (video.status !== 'live') continue;

		const channel = asRecord(video.channel);
		const channelId =
			getString(video.channel_id).trim() || getString(channel?.id).trim();
		const savedChannel =
			savedById.get(channelId) ??
			(!channelId && savedChannels.length === 1 ? savedChannels[0] : undefined);

		items.push({
			VideoId: videoId,
			ChannelID: channelId || savedChannel?.id || '',
			channelTitle:
				stringOrFallback(channel?.name, savedChannel?.name || ''),
			channelThumbnail:
				stringOrFallback(channel?.photo, savedChannel?.thumbnail || ''),
		});
	}

	return items;
}

export function filterYouTubeLiveItems(
	json: unknown,
	savedChannel: SavedChannel
): LiveChannelItem[] {
	const items: LiveChannelItem[] = [];
	const root = asRecord(json);
	const rawItems = root?.items;
	if (!Array.isArray(rawItems)) return items;

	for (const rawItem of rawItems) {
		const item = asRecord(rawItem);
		const snippet = asRecord(item?.snippet);
		if (!snippet || snippet.liveBroadcastContent !== 'live') continue;

		const id = asRecord(item?.id);
		const videoId = getString(id?.videoId).trim();
		if (!videoId) continue;

		const thumbnails = asRecord(snippet.thumbnails);
		const medium = asRecord(thumbnails?.medium);
		const defaultThumbnail = asRecord(thumbnails?.default);

		items.push({
			channelTitle: stringOrFallback(snippet.channelTitle, savedChannel.name || ''),
			channelThumbnail: stringOrFallback(
				medium?.url,
				stringOrFallback(defaultThumbnail?.url, savedChannel.thumbnail || '')
			),
			VideoId: videoId,
			ChannelID: stringOrFallback(snippet.channelId, savedChannel.id || ''),
		});
	}

	return items;
}

export function dedupeLiveItems(items: LiveChannelItem[]): LiveChannelItem[] {
	const seen = new Set<string>();
	const result: LiveChannelItem[] = [];

	for (const item of items) {
		const videoId = typeof item.VideoId === 'string' ? item.VideoId.trim() : '';
		const channelId =
			typeof item.ChannelID === 'string' ? item.ChannelID.trim() : '';
		const key = videoId ? `video:${videoId}` : `channel:${channelId}`;
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(item);
	}

	return result;
}
