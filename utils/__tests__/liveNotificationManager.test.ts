/// <reference types="bun-types" />
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { LiveChannelItem } from '../liveFeed';

type LiveResult = {
	items: LiveChannelItem[];
	failedCount: number;
};

type NotificationPayload = {
	title: string;
	body: string;
	videoId: string;
	channelId: string;
};

const prefs = {
	enabled: false,
	seedingPending: false,
	knownVideoIds: [] as string[],
	failKnownSave: false,
};

let holodexImpl: () => Promise<LiveResult>;
let youtubeImpl: () => Promise<LiveResult>;

const utilsDir = path.resolve(import.meta.dir, '..');

mock.module(path.join(utilsDir, 'fetchChannels.ts'), () => ({
	getLiveChannels: () => holodexImpl(),
	getChannelOtherLive: () => youtubeImpl(),
}));

mock.module(path.join(utilsDir, 'notificationPreferences.ts'), () => ({
	isNotificationsEnabled: async () => prefs.enabled,
	setNotificationsEnabled: async (enabled: boolean) => {
		prefs.enabled = enabled;
		prefs.seedingPending = false;
	},
	enableNotificationsPendingSeed: async () => {
		prefs.enabled = true;
		prefs.seedingPending = true;
	},
	isNotificationSeedingPending: async () => prefs.seedingPending,
	clearNotificationSeedingPending: async () => {
		prefs.seedingPending = false;
	},
	getKnownLiveVideoIds: async () => [...prefs.knownVideoIds],
	saveKnownLiveVideoIds: async (ids: readonly string[]) => {
		if (prefs.failKnownSave) {
			throw new Error('storage write failed');
		}
		prefs.knownVideoIds = [...ids];
	},
}));

const manager = await import('../liveNotificationManager');

const liveItem = (videoId: string, channelTitle = 'Saved Channel'): LiveChannelItem => ({
	VideoId: videoId,
	ChannelID: 'UC1',
	channelTitle,
	channelThumbnail: 'https://example.com/thumb.jpg',
});

const emptyFeed = async (): Promise<LiveResult> => ({ items: [], failedCount: 0 });

const collectSender = () => {
	const sent: NotificationPayload[] = [];
	const send = async (notification: NotificationPayload) => {
		sent.push(notification);
	};
	return { sent, send };
};

beforeEach(() => {
	prefs.enabled = false;
	prefs.seedingPending = false;
	prefs.knownVideoIds = [];
	prefs.failKnownSave = false;
	holodexImpl = emptyFeed;
	youtubeImpl = emptyFeed;
});

describe('liveNotificationManager', () => {
	test('seeds current live videos on a complete fetch without notifying', async () => {
		prefs.enabled = true;
		prefs.seedingPending = true;
		prefs.knownVideoIds = ['old-video'];
		holodexImpl = async () => ({
			items: [liveItem('holodex-1'), liveItem('holodex-2')],
			failedCount: 0,
		});
		youtubeImpl = async () => ({
			items: [liveItem('youtube-1')],
			failedCount: 0,
		});
		const { sent, send } = collectSender();

		const result = await manager.processLiveChannelNotifications({ send });

		expect(sent).toEqual([]);
		expect(result).toEqual({
			liveCount: 3,
			newCount: 0,
			notifiedCount: 0,
			skipped: false,
		});
		expect(prefs.seedingPending).toBe(false);
		expect(prefs.knownVideoIds).toEqual([
			'old-video',
			'holodex-1',
			'holodex-2',
			'youtube-1',
		]);
	});

	test('keeps seeding pending on an incomplete fetch and sends nothing', async () => {
		prefs.enabled = true;
		prefs.seedingPending = true;
		prefs.knownVideoIds = ['old-video'];
		holodexImpl = async () => ({
			items: [liveItem('holodex-1')],
			failedCount: 0,
		});
		youtubeImpl = async () => {
			throw new Error('network down');
		};
		const { sent, send } = collectSender();

		const result = await manager.processLiveChannelNotifications({ send });

		expect(sent).toEqual([]);
		expect(result.skipped).toBe(true);
		expect(prefs.seedingPending).toBe(true);
		expect(prefs.knownVideoIds).toEqual(['old-video']);
	});

	test('keeps seeding pending when a YouTube channel partially fails', async () => {
		prefs.enabled = true;
		prefs.seedingPending = true;
		holodexImpl = emptyFeed;
		youtubeImpl = async () => ({
			items: [liveItem('youtube-1')],
			failedCount: 1,
		});
		const { sent, send } = collectSender();

		const result = await manager.processLiveChannelNotifications({ send });

		expect(sent).toEqual([]);
		expect(result.skipped).toBe(true);
		expect(prefs.seedingPending).toBe(true);
		expect(prefs.knownVideoIds).toEqual([]);
	});

	test('throws and keeps seeding pending when both feeds fail', async () => {
		prefs.enabled = true;
		prefs.seedingPending = true;
		holodexImpl = async () => {
			throw new Error('holodex down');
		};
		youtubeImpl = async () => {
			throw new Error('youtube down');
		};
		const { sent, send } = collectSender();

		await expect(
			manager.processLiveChannelNotifications({ send })
		).rejects.toThrow('holodex down');
		expect(sent).toEqual([]);
		expect(prefs.seedingPending).toBe(true);
	});

	test('does not seed from a partial live feed update while pending', async () => {
		prefs.enabled = true;
		prefs.seedingPending = true;
		const { sent, send } = collectSender();

		const result = await manager.processLiveItemsForNotifications(
			[liveItem('video-1')],
			{ send, complete: false }
		);

		expect(result.skipped).toBe(true);
		expect(sent).toEqual([]);
		expect(prefs.seedingPending).toBe(true);
		expect(prefs.knownVideoIds).toEqual([]);
	});

	test('notifies only newly live videos after seeding is complete', async () => {
		prefs.enabled = true;
		prefs.seedingPending = false;
		prefs.knownVideoIds = ['known-video'];
		holodexImpl = async () => ({
			items: [liveItem('known-video'), liveItem('new-video')],
			failedCount: 0,
		});
		const { sent, send } = collectSender();

		const result = await manager.processLiveChannelNotifications({ send });

		expect(result.notifiedCount).toBe(1);
		expect(sent).toHaveLength(1);
		expect(sent[0].videoId).toBe('new-video');
		expect(prefs.knownVideoIds).toEqual(['known-video', 'new-video']);
	});

	test('retries a failed send on the next check because the ID was not persisted', async () => {
		prefs.enabled = true;
		prefs.seedingPending = false;
		holodexImpl = async () => ({
			items: [liveItem('video-1')],
			failedCount: 0,
		});

		const originalConsoleError = console.error;
		console.error = () => undefined;
		let firstRun;
		try {
			firstRun = await manager.processLiveChannelNotifications({
				send: async () => {
					throw new Error('notifications unavailable');
				},
			});
		} finally {
			console.error = originalConsoleError;
		}
		expect(firstRun.notifiedCount).toBe(0);
		expect(prefs.knownVideoIds).toEqual([]);

		const { sent, send } = collectSender();
		const secondRun = await manager.processLiveChannelNotifications({ send });

		expect(secondRun.notifiedCount).toBe(1);
		expect(sent.map((item) => item.videoId)).toEqual(['video-1']);
		expect(prefs.knownVideoIds).toEqual(['video-1']);
	});

	test('does not send when notifications are disabled', async () => {
		prefs.enabled = false;
		prefs.seedingPending = false;
		holodexImpl = async () => ({
			items: [liveItem('video-1')],
			failedCount: 0,
		});
		const { sent, send } = collectSender();

		const result = await manager.processLiveChannelNotifications({ send });

		expect(result.skipped).toBe(true);
		expect(sent).toEqual([]);
		expect(prefs.knownVideoIds).toEqual([]);
	});

	test('stops sending if notifications are disabled mid-check', async () => {
		prefs.enabled = true;
		prefs.seedingPending = false;
		holodexImpl = async () => ({
			items: [liveItem('video-1'), liveItem('video-2')],
			failedCount: 0,
		});

		const sent: NotificationPayload[] = [];
		const result = await manager.processLiveChannelNotifications({
			send: async (notification) => {
				sent.push(notification);
				prefs.enabled = false;
			},
		});

		expect(result.notifiedCount).toBe(1);
		expect(sent.map((item) => item.videoId)).toEqual(['video-1']);
		expect(prefs.knownVideoIds).toEqual(['video-1']);
	});

	test('serializes concurrent checks so the same video is only notified once', async () => {
		prefs.enabled = true;
		prefs.seedingPending = false;
		const items = [liveItem('video-1')];
		const { sent, send } = collectSender();

		await Promise.all([
			manager.processLiveItemsForNotifications(items, { send, complete: true }),
			manager.processLiveItemsForNotifications(items, { send, complete: true }),
		]);

		expect(sent).toHaveLength(1);
		expect(prefs.knownVideoIds).toEqual(['video-1']);
	});

	test('propagates known-ID save failures so the caller can retry', async () => {
		prefs.enabled = true;
		prefs.seedingPending = false;
		prefs.failKnownSave = true;
		holodexImpl = async () => ({
			items: [liveItem('video-1')],
			failedCount: 0,
		});
		const { sent, send } = collectSender();

		await expect(
			manager.processLiveChannelNotifications({ send })
		).rejects.toThrow('storage write failed');
		expect(sent).toHaveLength(1);
		expect(prefs.knownVideoIds).toEqual([]);
	});
});
