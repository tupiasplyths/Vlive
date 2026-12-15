import { GetChannelList, type Channel } from './storage';
import { HOLODEX_API_KEY, GG_API_KEY } from '@env';
import {
	asRecord,
	filterYouTubeLiveItems,
	getString,
	normalizeHolodexLive,
	type LiveChannelItem,
} from './liveFeed';

export type { LiveChannelItem } from './liveFeed';

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_CHANNEL_REQUEST_CONCURRENCY = 4;
const YOUTUBE_SEARCH_URL = 'https://www.googleapis.com/youtube/v3/search';
const YOUTUBE_CHANNELS_URL = 'https://www.googleapis.com/youtube/v3/channels';
const HOLODEX_LIVE_URL = 'https://holodex.net/api/v2/users/live';

interface ChannelSearchItem {
	channelTitle: string;
	channelThumbnail: string;
	ChannelIDs: string;
}

export interface LiveChannelResult {
	items: LiveChannelItem[];
	failedCount: number;
}

export function formatMissingApiKeysMessage(missingKeys: readonly string[]): string {
	const keyList = missingKeys.join(', ');
	const isSingular = missingKeys.length === 1;
	return `Live feed is not configured: ${keyList} ${
		isSingular ? 'is' : 'are'
	} missing. Copy .env.example to .env and add your key${isSingular ? '' : 's'}.`;
}

export class LiveFeedConfigurationError extends Error {
	readonly missingKeys: string[];

	constructor(missingKeys: string[]) {
		super(formatMissingApiKeysMessage(missingKeys));
		this.name = 'LiveFeedConfigurationError';
		this.missingKeys = missingKeys;
	}
}

export function isLiveFeedConfigurationError(
	error: unknown
): error is LiveFeedConfigurationError {
	return error instanceof LiveFeedConfigurationError;
}

function hasApiKey(value: string | undefined): boolean {
	return typeof value === 'string' && value.trim() !== '';
}

function assertApiKeysConfigured(
	requiredKeys: Array<{ name: string; value: string | undefined }>
): void {
	const missingKeys = requiredKeys
		.filter(({ value }) => !hasApiKey(value))
		.map(({ name }) => name);
	if (missingKeys.length > 0) {
		throw new LiveFeedConfigurationError(missingKeys);
	}
}

function updateQueryStringParameters(uri: string, params: Record<string, string>): string {
	let result = uri;
	const hasQueryString = uri.indexOf('?') !== -1;
	let separator = hasQueryString ? "&" : "?";

	Object.entries(params).forEach(([key, value]) => {
		const encodedValue = encodeURIComponent(value);
		const re = new RegExp("([?&])" + key + "=.*?(&|$)", "i");
		if (result.match(re)) {
			result = result.replace(
				re,
				(_match, prefix: string, suffix: string) =>
					`${prefix}${key}=${encodedValue}${suffix}`
			);
		} else {
			result += separator + key + "=" + encodedValue;
			separator = "&";
		}
	});

	return result;
}

async function fetchJson(url: string, headers?: Record<string, string>): Promise<unknown> {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

	try {
		const response = await fetch(url, {
			method: 'GET',
			headers,
			signal: controller.signal,
		});
		if (!response.ok) {
			throw new Error(`HTTP error! status: ${response.status}`);
		}
		return await response.json();
	} catch (error) {
		if (controller.signal.aborted) {
			throw new Error(`Request timed out after ${REQUEST_TIMEOUT_MS / 1000}s`);
		}
		throw error;
	} finally {
		clearTimeout(timeoutId);
	}
}

async function mapWithConcurrency<T, R>(
	items: T[],
	concurrency: number,
	worker: (item: T) => Promise<R>
): Promise<Array<
	| { status: 'fulfilled'; value: R }
	| { status: 'rejected'; reason: unknown }
>> {
	const results: Array<
		| { status: 'fulfilled'; value: R }
		| { status: 'rejected'; reason: unknown }
	> = new Array(items.length);
	let nextIndex = 0;

	const runWorker = async (): Promise<void> => {
		while (true) {
			const index = nextIndex;
			nextIndex += 1;
			if (index >= items.length) return;

			try {
				results[index] = { status: 'fulfilled', value: await worker(items[index]) };
			} catch (reason) {
				results[index] = { status: 'rejected', reason };
			}
		}
	};

	const workerCount = Math.min(Math.max(1, concurrency), items.length);
	await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
	return results;
}

function hasChannelId(channel: Channel): boolean {
	return typeof channel.id === 'string' && channel.id.trim() !== '';
}

export async function getLiveChannels(): Promise<LiveChannelResult> {
	const savedChannels = (await GetChannelList()).filter(
		(channel): channel is Channel => channel.type === 'holodex' && hasChannelId(channel)
	);
	if (savedChannels.length === 0) {
		return { items: [], failedCount: 0 };
	}

	assertApiKeysConfigured([
		{ name: 'HOLODEX_API_KEY', value: HOLODEX_API_KEY },
	]);

	const url = updateQueryStringParameters(HOLODEX_LIVE_URL, {
		channels: savedChannels.map((channel) => channel.id).join(','),
	});

	try {
		const json = await fetchJson(url, {
			'X-APIKEY': HOLODEX_API_KEY,
		});
		return {
			items: normalizeHolodexLive(json, savedChannels),
			failedCount: 0,
		};
	} catch (error) {
		console.error('Error fetching Holodex live channels:', error);
		throw error;
	}
}

export async function getChannelOtherLive(): Promise<LiveChannelResult> {
	const savedChannels = (await GetChannelList()).filter(
		(channel): channel is Channel => channel.type === 'youtube' && hasChannelId(channel)
	);
	if (savedChannels.length === 0) {
		return { items: [], failedCount: 0 };
	}

	assertApiKeysConfigured([{ name: 'GG_API_KEY', value: GG_API_KEY }]);

	const results = await mapWithConcurrency(
		savedChannels,
		MAX_CHANNEL_REQUEST_CONCURRENCY,
		async (channel) => {
			const url = updateQueryStringParameters(YOUTUBE_SEARCH_URL, {
				part: 'snippet',
				channelId: channel.id,
				type: 'video',
				eventType: 'live',
				key: GG_API_KEY,
			});
			const json = await fetchJson(url);
			return filterYouTubeLiveItems(json, channel);
		}
	);

	const items: LiveChannelItem[] = [];
	let failureCount = 0;

	results.forEach((result, index) => {
		if (result.status === 'fulfilled') {
			items.push(...result.value);
		} else {
			failureCount += 1;
			console.error(
				`Error fetching live status for channel ${savedChannels[index].id}:`,
				result.reason
			);
		}
	});

	if (failureCount === savedChannels.length) {
		throw new Error('Failed to fetch live status for all YouTube channels');
	}

	return { items, failedCount: failureCount };
}

export async function getChannelID(channelName: string): Promise<ChannelSearchItem[]> {
	assertApiKeysConfigured([{ name: 'GG_API_KEY', value: GG_API_KEY }]);

	const url = updateQueryStringParameters(YOUTUBE_SEARCH_URL, {
		part: 'snippet',
		q: channelName,
		type: 'channel',
		key: GG_API_KEY,
	});
	const json = await fetchJson(url);
	return filterId(json);
}

export async function getChannelInfo(channelId: string): Promise<{ id: string; name: string; thumbnail: string } | null> {
	assertApiKeysConfigured([{ name: 'GG_API_KEY', value: GG_API_KEY }]);

	try {
		const url = updateQueryStringParameters(YOUTUBE_CHANNELS_URL, {
			part: 'snippet',
			id: channelId,
			key: GG_API_KEY,
		});
		const json = await fetchJson(url);
		const root = asRecord(json);
		const rawItems = root?.items;
		if (!Array.isArray(rawItems)) return null;

		for (const rawItem of rawItems) {
			const item = asRecord(rawItem);
			const snippet = asRecord(item?.snippet);
			if (!item || !snippet) continue;

			const thumbnails = asRecord(snippet.thumbnails);
			const medium = asRecord(thumbnails?.medium);
			const defaultThumbnail = asRecord(thumbnails?.default);

			return {
				id: getString(item.id),
				name: getString(snippet.title),
				thumbnail: getString(medium?.url) || getString(defaultThumbnail?.url) || '',
			};
		}
		return null;
	} catch (error) {
		console.error('Error fetching channel info:', error);
		return null;
	}
}

function filterId(json: unknown): ChannelSearchItem[] {
	const items: ChannelSearchItem[] = [];
	const root = asRecord(json);
	const rawItems = root?.items;
	if (!Array.isArray(rawItems)) return items;

	for (const rawItem of rawItems) {
		const item = asRecord(rawItem);
		const snippet = asRecord(item?.snippet);
		if (!snippet) continue;

		const thumbnails = asRecord(snippet.thumbnails);
		const medium = asRecord(thumbnails?.medium);
		const defaultThumbnail = asRecord(thumbnails?.default);

		items.push({
			channelTitle: getString(snippet.channelTitle),
			channelThumbnail: getString(medium?.url) || getString(defaultThumbnail?.url) || '',
			ChannelIDs: getString(snippet.channelId),
		});
	}
	return items;
}
