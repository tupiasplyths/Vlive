import { GetChannelList, type Channel } from './storage';
import { HOLODEX_API_KEY, GG_API_KEY } from '@env';

export interface LiveChannelItem {
	VideoId: string;
	ChannelID: string;
	channelTitle: string;
	channelThumbnail: string;
}

function updateQueryStringParameters(uri: string, params: Record<string, string>): string {
	let result = uri;
	const hasQueryString = uri.indexOf('?') !== -1;
	let separator = hasQueryString ? "&" : "?";

	Object.entries(params).forEach(([key, value]) => {
		const re = new RegExp("([?&])" + key + "=.*?(&|$)", "i");
		if (result.match(re)) {
			result = result.replace(re, '$1' + key + "=" + value + '$2');
		} else {
			result += separator + key + "=" + value;
			separator = "&";
		}
	});

	return result;
}

export async function getLiveChannels(): Promise<LiveChannelItem[]> {
	const savedChannels = (await GetChannelList()).filter(
		(channel): channel is Channel => channel.type === 'holodex'
	);
	const channelIDs = savedChannels.map((channel) => channel.id).filter(Boolean);
	if (channelIDs.length === 0) return [];

	const url = updateQueryStringParameters(
		'https://holodex.net/api/v2/users/live', {
		channels: channelIDs.join(',')
	}
	);

	try {
		const response = await fetch(url, {
			method: 'GET',
			headers: {
				'Content-Type': 'application/json',
				'X-APIKEY': HOLODEX_API_KEY,
			}
		});
		if (!response.ok) {
			throw new Error(`HTTP error! status: ${response.status}`);
		}
		const json = await response.json();
		return normalizeHolodexLive(json, savedChannels);
	} catch (error) {
		console.error('Error fetching Holodex live channels:', error);
		return [];
	}
}

export async function getChannelOtherLive(): Promise<LiveChannelItem[]> {
	const savedChannels = (await GetChannelList()).filter(
		(channel): channel is Channel => channel.type === 'youtube'
	);
	const gg_url = "https://www.googleapis.com/youtube/v3/search";
	const items: LiveChannelItem[] = [];

	for (const channel of savedChannels) {
		try {
			const url = updateQueryStringParameters(gg_url, {
				part: 'snippet',
				channelId: channel.id,
				type: 'video',
				eventType: 'live',
				key: GG_API_KEY,
			});
			const response = await fetch(url, {
				method: 'GET',
				headers: {
					'Content-Type': 'application/json',
				}
			});
			if (!response.ok) {
				throw new Error(`HTTP error! status: ${response.status}`);
			}
			const json = await response.json();
			const channelItems = filterData(json, channel);
			items.push(...channelItems);
		} catch (error) {
			console.error(`Error fetching live status for channel ${channel.id}:`, error);
		}
	}
	return items;
}

export async function getChannelID(channelName: string) {
	const gg_url = "https://www.googleapis.com/youtube/v3/search"
	var channels: any[] = [];
	try {
		let url = updateQueryStringParameters(gg_url, {
			part: 'snippet',
			q: channelName,
			type: 'channel',
			key: GG_API_KEY,
		});
		const response = await fetch(url, {
			method: 'GET',
			headers: {
				'Content-Type': 'application/json',
			}
		});
		if (!response.ok) {
			throw new Error(`HTTP error! status: ${response.status}`);
		}
		const json = await response.json();
		const channelItems = filterId(json);
		channels = [...channels, ...channelItems]

	} catch (error) {
		console.error(error);
	}
	return channels;
}

export async function getChannelInfo(channelId: string): Promise<{ id: string; name: string; thumbnail: string } | null> {
	const gg_url = "https://www.googleapis.com/youtube/v3/channels";
	try {
		let url = updateQueryStringParameters(gg_url, {
			part: 'snippet',
			id: channelId,
			key: GG_API_KEY,
		});
		const response = await fetch(url, {
			method: 'GET',
			headers: {
				'Content-Type': 'application/json',
			}
		});
		if (!response.ok) {
			throw new Error(`HTTP error! status: ${response.status}`);
		}
		const json = await response.json();
		if (json.items && json.items.length > 0) {
			const item = json.items[0];
			return {
				id: item.id,
				name: item.snippet.title,
				thumbnail: item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url || '',
			};
		}
		return null;
	} catch (error) {
		console.error('Error fetching channel info:', error);
		return null;
	}
}
function normalizeHolodexLive(json: any, savedChannels: Channel[]): LiveChannelItem[] {
	if (!Array.isArray(json)) return [];

	const savedById = new Map(savedChannels.map((channel) => [channel.id, channel]));
	const items: LiveChannelItem[] = [];

	for (const video of json) {
		if (!video || typeof video.id !== 'string' || !video.id.trim()) continue;
		if (video.status && video.status !== 'live') continue;

		const channelId: string = video.channel_id || video.channel?.id || '';
		const savedChannel = savedById.get(channelId)
			|| (channelId ? undefined : savedChannels.length === 1 ? savedChannels[0] : undefined);

		items.push({
			VideoId: video.id,
			ChannelID: channelId || savedChannel?.id || '',
			channelTitle: video.channel?.name || savedChannel?.name || '',
			channelThumbnail: video.channel?.photo || savedChannel?.thumbnail || '',
		});
	}
	return items;
}

function filterData(json: any, savedChannel: Channel): LiveChannelItem[] {
	const items: LiveChannelItem[] = [];
	if (!Array.isArray(json?.items)) return items;

	json.items.forEach((item: any) => {
		if (item?.snippet && item.snippet.liveBroadcastContent === 'live') {
			const videoId = item.id?.videoId;
			if (typeof videoId !== 'string' || !videoId.trim()) return;
			items.push({
				channelTitle: item.snippet.channelTitle || savedChannel.name || '',
				channelThumbnail: item.snippet.thumbnails?.medium?.url
					|| item.snippet.thumbnails?.default?.url
					|| savedChannel.thumbnail
					|| '',
				VideoId: videoId,
				ChannelID: item.snippet.channelId || savedChannel.id || '',
			});
		}
	});
	return items;
}
function filterId(json: any): Array<any> {
	let items: Array<any> = [];
	if (!Array.isArray(json?.items)) return items;
	json.items.forEach((item: any) => {
		if (item?.snippet) {
			items.push({
				channelTitle: item.snippet.channelTitle,
				channelThumbnail: item.snippet.thumbnails?.medium?.url
					|| item.snippet.thumbnails?.default?.url
					|| '',
				ChannelIDs: item.snippet.channelId
			});
		}
	});
	return items;
}
