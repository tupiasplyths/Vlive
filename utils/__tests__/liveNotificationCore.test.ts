/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test';
import {
	MAX_KNOWN_LIVE_VIDEO_IDS,
	buildLiveNotification,
	findNewLiveItems,
	normalizeKnownVideoIds,
} from '../liveNotificationCore';
import type { LiveChannelItem } from '../liveFeed';

const liveItem = (overrides: Partial<LiveChannelItem> = {}): LiveChannelItem => ({
	VideoId: 'video-1',
	ChannelID: 'UC1',
	channelTitle: 'Saved Channel',
	channelThumbnail: 'https://example.com/thumb.jpg',
	...overrides,
});

describe('normalizeKnownVideoIds', () => {
	test('trims, dedupes, and preserves order while dropping invalid values', () => {
		const result = normalizeKnownVideoIds([
			' video-1 ',
			'',
			'   ',
			null,
			42,
			'video-2',
			'video-1',
		]);

		expect(result).toEqual(['video-1', 'video-2']);
	});

	test('caps the stored list to the most recent IDs', () => {
		const ids = Array.from(
			{ length: MAX_KNOWN_LIVE_VIDEO_IDS + 5 },
			(_, index) => `video-${index}`
		);

		const result = normalizeKnownVideoIds(ids);

		expect(result).toHaveLength(MAX_KNOWN_LIVE_VIDEO_IDS);
		expect(result[0]).toBe('video-5');
		expect(result[result.length - 1]).toBe(
			`video-${MAX_KNOWN_LIVE_VIDEO_IDS + 4}`
		);
	});
});

describe('findNewLiveItems', () => {
	test('returns only unseen live videos with valid IDs', () => {
		const items = [
			liveItem({ VideoId: 'known-video' }),
			liveItem({ VideoId: ' new-video ', ChannelID: 'UC2' }),
			liveItem({ VideoId: '   ' }),
			liveItem({ VideoId: '' }),
		];

		const result = findNewLiveItems(items, ['known-video']);

		expect(result).toHaveLength(1);
		expect(result[0].VideoId).toBe('new-video');
		expect(result[0].ChannelID).toBe('UC2');
	});

	test('dedupes duplicate new video IDs within the same feed response', () => {
		const items = [
			liveItem({ VideoId: 'dupe-video', channelTitle: 'First' }),
			liveItem({ VideoId: ' dupe-video ', channelTitle: 'Second' }),
		];

		const result = findNewLiveItems(items, []);

		expect(result).toHaveLength(1);
		expect(result[0].channelTitle).toBe('First');
	});

	test('returns an empty list when every live video is already known', () => {
		const items = [
			liveItem({ VideoId: 'video-1' }),
			liveItem({ VideoId: 'video-2' }),
		];

		expect(findNewLiveItems(items, ['video-1', 'video-2', 'video-3'])).toEqual(
			[]
		);
	});
});

describe('buildLiveNotification', () => {
	test('builds a notification payload from the live channel item', () => {
		const notification = buildLiveNotification(
			liveItem({
				VideoId: ' video-1 ',
				ChannelID: ' UC1 ',
				channelTitle: ' Saved Channel ',
			})
		);

		expect(notification).toEqual({
			title: '🔴 Saved Channel is live',
			body: 'Tap to watch the stream on YouTube.',
			videoId: 'video-1',
			channelId: 'UC1',
		});
	});

	test('falls back to a generic channel name when the title is blank', () => {
		const notification = buildLiveNotification(
			liveItem({ channelTitle: '   ', ChannelID: '' })
		);

		expect(notification.title).toBe('🔴 A saved channel is live');
		expect(notification.channelId).toBe('');
	});

	test('handles malformed item fields without throwing', () => {
		const notification = buildLiveNotification({
			VideoId: undefined as unknown as string,
			ChannelID: 123 as unknown as string,
			channelTitle: null as unknown as string,
			channelThumbnail: '',
		});

		expect(notification).toEqual({
			title: '🔴 A saved channel is live',
			body: 'Tap to watch the stream on YouTube.',
			videoId: '',
			channelId: '',
		});
	});
});
