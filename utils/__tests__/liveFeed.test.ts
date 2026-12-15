/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test';
import {
	dedupeLiveItems,
	filterYouTubeLiveItems,
	normalizeHolodexLive,
} from '../liveFeed';

const savedChannel = {
	id: 'UC1',
	name: 'Saved Channel',
	thumbnail: 'https://example.com/saved.jpg',
};

const secondSavedChannel = {
	id: 'UC2',
	name: 'Second Channel',
	thumbnail: 'https://example.com/second.jpg',
};

describe('normalizeHolodexLive', () => {
	test('skips entries with missing or blank VideoId', () => {
		const result = normalizeHolodexLive(
			[
				null,
				'not-an-object',
				{ status: 'live', channel_id: 'UC1' },
				{ id: '   ', status: 'live', channel_id: 'UC1' },
				{ id: 123, status: 'live', channel_id: 'UC1' },
				{
					id: 'video-1',
					status: 'live',
					channel_id: 'UC1',
					channel: { name: 'Live Name', photo: 'https://example.com/live.jpg' },
				},
			],
			[savedChannel]
		);

		expect(result).toHaveLength(1);
		expect(result[0].VideoId).toBe('video-1');
	});

	test('rejects non-live status and requires status to be exactly live', () => {
		const result = normalizeHolodexLive(
			[
				{ id: 'upcoming', status: 'upcoming', channel_id: 'UC1' },
				{ id: 'past', status: 'past', channel_id: 'UC1' },
				{ id: 'missing', channel_id: 'UC1' },
				{ id: 'blank', status: '', channel_id: 'UC1' },
				{ id: 'live-video', status: 'live', channel_id: 'UC1' },
			],
			[savedChannel]
		);

		expect(result.map((item) => item.VideoId)).toEqual(['live-video']);
	});

	test('resolves channel_id null from nested channel.id and rejects upcoming videos', () => {
		const result = normalizeHolodexLive(
			[
				{
					id: 'live-video',
					status: 'live',
					channel_id: null,
					channel: {
						id: 'UC1',
						name: 'Nested Name',
						photo: 'https://example.com/nested.jpg',
					},
				},
				{
					id: 'upcoming-video',
					status: 'upcoming',
					channel_id: null,
					channel: {
						id: 'UC1',
						name: 'Nested Name',
						photo: 'https://example.com/nested.jpg',
					},
				},
				{
					id: 'past-video',
					status: 'past',
					channel_id: null,
					channel: {
						id: 'UC1',
						name: 'Nested Name',
						photo: 'https://example.com/nested.jpg',
					},
				},
			],
			[savedChannel]
		);

		expect(result).toEqual([
			{
				VideoId: 'live-video',
				ChannelID: 'UC1',
				channelTitle: 'Nested Name',
				channelThumbnail: 'https://example.com/nested.jpg',
			},
		]);
	});

	test('returns [] for malformed json', () => {
		expect(normalizeHolodexLive(null, [savedChannel])).toEqual([]);
		expect(normalizeHolodexLive(undefined, [savedChannel])).toEqual([]);
		expect(normalizeHolodexLive('bad', [savedChannel])).toEqual([]);
		expect(normalizeHolodexLive({}, [savedChannel])).toEqual([]);
		expect(normalizeHolodexLive({ id: 'video-1' }, [savedChannel])).toEqual([]);
	});

	test('falls back to the single saved channel when channel_id is missing', () => {
		const result = normalizeHolodexLive(
			[{ id: 'video-1', status: 'live' }],
			[savedChannel]
		);

		expect(result).toEqual([
			{
				VideoId: 'video-1',
				ChannelID: 'UC1',
				channelTitle: 'Saved Channel',
				channelThumbnail: 'https://example.com/saved.jpg',
			},
		]);
	});

	test('does not guess a saved channel when multiple channels are saved', () => {
		const result = normalizeHolodexLive(
			[
				{
					id: 'video-1',
					status: 'live',
					channel: { name: 'API Name', photo: 'https://example.com/api.jpg' },
				},
			],
			[savedChannel, secondSavedChannel]
		);

		expect(result).toEqual([
			{
				VideoId: 'video-1',
				ChannelID: '',
				channelTitle: 'API Name',
				channelThumbnail: 'https://example.com/api.jpg',
			},
		]);
	});

	test('uses saved channel metadata when API metadata is absent', () => {
		const result = normalizeHolodexLive(
			[{ id: 'video-2', status: 'live', channel_id: 'UC2' }],
			[savedChannel, secondSavedChannel]
		);

		expect(result).toEqual([
			{
				VideoId: 'video-2',
				ChannelID: 'UC2',
				channelTitle: 'Second Channel',
				channelThumbnail: 'https://example.com/second.jpg',
			},
		]);
	});
});

describe('filterYouTubeLiveItems', () => {
	test('keeps only live items with a valid VideoId', () => {
		const result = filterYouTubeLiveItems(
			{
				items: [
					{
						id: { videoId: 'live-1' },
						snippet: {
							liveBroadcastContent: 'live',
							channelTitle: 'YouTube Name',
							channelId: 'UCYT',
							thumbnails: { medium: { url: 'https://example.com/medium.jpg' } },
						},
					},
					{
						id: { videoId: 'upcoming-1' },
						snippet: { liveBroadcastContent: 'upcoming' },
					},
					{
						id: { videoId: 'none-1' },
						snippet: { liveBroadcastContent: 'none' },
					},
					{
						id: { videoId: '   ' },
						snippet: { liveBroadcastContent: 'live' },
					},
					{
						id: {},
						snippet: { liveBroadcastContent: 'live' },
					},
				],
			},
			savedChannel
		);

		expect(result).toEqual([
			{
				VideoId: 'live-1',
				ChannelID: 'UCYT',
				channelTitle: 'YouTube Name',
				channelThumbnail: 'https://example.com/medium.jpg',
			},
		]);
	});

	test('falls back to saved channel metadata for missing fields', () => {
		const result = filterYouTubeLiveItems(
			{
				items: [
					{
						id: { videoId: 'live-fallback' },
						snippet: { liveBroadcastContent: 'live' },
					},
					{
						id: { videoId: 'live-default-thumb' },
						snippet: {
							liveBroadcastContent: 'live',
							thumbnails: { default: { url: 'https://example.com/default.jpg' } },
						},
					},
				],
			},
			savedChannel
		);

		expect(result).toEqual([
			{
				VideoId: 'live-fallback',
				ChannelID: 'UC1',
				channelTitle: 'Saved Channel',
				channelThumbnail: 'https://example.com/saved.jpg',
			},
			{
				VideoId: 'live-default-thumb',
				ChannelID: 'UC1',
				channelTitle: 'Saved Channel',
				channelThumbnail: 'https://example.com/default.jpg',
			},
		]);
	});

	test('returns [] for malformed payloads', () => {
		expect(filterYouTubeLiveItems(null, savedChannel)).toEqual([]);
		expect(filterYouTubeLiveItems({}, savedChannel)).toEqual([]);
		expect(filterYouTubeLiveItems({ items: 'bad' }, savedChannel)).toEqual([]);
		expect(
			filterYouTubeLiveItems(
				{ items: [null, 'bad', { id: { videoId: 'x' }, snippet: null }] },
				savedChannel
			)
		).toEqual([]);
	});
});

describe('dedupeLiveItems', () => {
	const baseItem = {
		channelTitle: 'Channel',
		channelThumbnail: 'https://example.com/thumb.jpg',
	};

	test('preserves distinct videos from the same channel', () => {
		const items = [
			{ ...baseItem, VideoId: 'video-1', ChannelID: 'UC1' },
			{ ...baseItem, VideoId: 'video-2', ChannelID: 'UC1' },
		];

		expect(dedupeLiveItems(items).map((item) => item.VideoId)).toEqual([
			'video-1',
			'video-2',
		]);
	});

	test('removes duplicate VideoId entries', () => {
		const items = [
			{ ...baseItem, VideoId: 'video-1', ChannelID: 'UC1' },
			{ ...baseItem, VideoId: 'video-1', ChannelID: 'UC2' },
			{ ...baseItem, VideoId: 'video-2', ChannelID: 'UC1' },
		];

		expect(dedupeLiveItems(items).map((item) => item.VideoId)).toEqual([
			'video-1',
			'video-2',
		]);
	});

	test('falls back to ChannelID when VideoId is absent', () => {
		const items = [
			{ ...baseItem, VideoId: '', ChannelID: 'UC1' },
			{ ...baseItem, VideoId: '', ChannelID: 'UC1' },
			{ ...baseItem, VideoId: '', ChannelID: 'UC2' },
			{ ...baseItem, VideoId: 'video-1', ChannelID: 'UC1' },
		];

		const result = dedupeLiveItems(items);
		expect(result).toHaveLength(3);
		expect(result.map((item) => `${item.VideoId}:${item.ChannelID}`)).toEqual([
			':UC1',
			':UC2',
			'video-1:UC1',
		]);
	});
});
