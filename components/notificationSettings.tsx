import React, { useCallback, useEffect, useState } from 'react';
import {
	ActivityIndicator,
	AppState,
	Platform,
	Pressable,
	ScrollView,
	StyleSheet,
	Switch,
	Text,
	useWindowDimensions,
	View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';

import {
	disableLiveNotifications,
	enableLiveNotifications,
	getNotificationStatus,
	sendTestNotification,
} from '../utils/pushNotifications';
import type {
	PushNotificationStatus,
	PushPermissionStatus,
} from '../utils/pushNotificationTypes';

type FeedbackMessage = {
	type: 'success' | 'error';
	text: string;
};

function getPlatformCopy(): { title: string; description: string; closedAppNote: string } {
	if (Platform.OS === 'android') {
		return {
			title: 'Android notifications',
			description:
				'Get system notifications when your saved channels go live. Vlive checks every 5 minutes while the app is open and periodically in the background (15+ minutes minimum).',
			closedAppNote:
				'Android decides exactly when background checks run. Battery optimization or restricted background data can delay alerts.',
		};
	}

	if (Platform.OS === 'ios') {
		return {
			title: 'iOS notifications',
			description:
				'Get system notifications when your saved channels go live. Vlive checks every 5 minutes while the app is open and asks iOS for best-effort background checks.',
			closedAppNote:
				'iOS background checks are opportunistic and heavily throttled by the system, so alerts may be delayed while the app is closed.',
		};
	}

	if (Platform.OS === 'web') {
		return {
			title: 'Desktop browser notifications',
			description:
				'Get browser notifications when your saved channels go live. Vlive checks every 2 minutes while this tab is open on desktop.',
			closedAppNote:
				'Browser notifications only fire while this tab is open. Notifying after the tab is closed requires a web push server.',
		};
	}

	return {
		title: 'Notifications',
		description: 'Get an alert when one of your saved channels goes live.',
		closedAppNote: 'Background checks may not be available on this platform.',
	};
}

function getPermissionLabel(
	permission: PushPermissionStatus,
	supported: boolean
): string {
	if (!supported || permission === 'unsupported') return 'Unsupported';
	switch (permission) {
		case 'granted':
			return 'Allowed';
		case 'denied':
			return 'Blocked';
		default:
			return 'Not requested';
	}
}

const NotificationSettings = (): React.JSX.Element => {
	const { width } = useWindowDimensions();
	const isCompact = width < 560;
	const platformCopy = getPlatformCopy();

	const [status, setStatus] = useState<PushNotificationStatus | null>(null);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState<'toggle' | 'test' | null>(null);
	const [feedback, setFeedback] = useState<FeedbackMessage | null>(null);

	const loadStatus = useCallback(async () => {
		try {
			const nextStatus = await getNotificationStatus();
			setStatus(nextStatus);
		} catch (error) {
			console.error('Error reading notification status:', error);
			setFeedback({
				type: 'error',
				text: 'Could not read notification settings on this device.',
			});
		} finally {
			setLoading(false);
		}
	}, []);

	useFocusEffect(
		useCallback(() => {
			void loadStatus();
		}, [loadStatus])
	);

	useEffect(() => {
		const subscription = AppState.addEventListener('change', (state) => {
			if (state === 'active') {
				void loadStatus();
			}
		});
		return () => subscription.remove();
	}, [loadStatus]);

	const active = Boolean(
		status && status.enabled && status.supported && status.permission === 'granted'
	);
	const permissionLabel = status
		? getPermissionLabel(status.permission, status.supported)
		: 'Checking...';

	const backgroundStatusLabel = (() => {
		if (!status) return 'Checking...';
		if (!active) return 'Off';
		if (Platform.OS === 'web') return 'Every 2 min while tab is open';
		if (status.backgroundRegistered) return 'Scheduled (15+ min)';
		if (!status.backgroundSupported) return 'Unavailable in this build';
		return 'Not scheduled';
	})();

	const handleToggle = async (nextValue: boolean) => {
		if (busy || !status) return;

		setBusy('toggle');
		setFeedback(null);

		try {
			const nextStatus = nextValue
				? await enableLiveNotifications()
				: await disableLiveNotifications();
			setStatus(nextStatus);

			if (!nextValue) {
				setFeedback({ type: 'success', text: 'Live notifications turned off.' });
			} else if (nextStatus.permission !== 'granted') {
				setFeedback({
					type: 'error',
					text: 'Notification permission was not granted. Allow notifications in your device or browser settings and try again.',
				});
			} else if (!nextStatus.enabled) {
				setFeedback({
					type: 'error',
					text: 'Could not save the notification setting. Check device storage and try again.',
				});
			} else if (nextStatus.seedingPending) {
				setFeedback({
					type: 'success',
					text: 'Notifications enabled. Alerts will start after the first complete live check marks current streams as seen.',
				});
			} else if (
				Platform.OS !== 'web' &&
				!nextStatus.backgroundSupported
			) {
				setFeedback({
					type: 'success',
					text: 'Notifications enabled. Background checks are unavailable in this build, so alerts only run while the app is open.',
				});
			} else if (
				Platform.OS !== 'web' &&
				!nextStatus.backgroundRegistered
			) {
				setFeedback({
					type: 'success',
					text: 'Notifications enabled. Background checks are not scheduled right now, so alerts may only run while the app is open.',
				});
			} else {
				setFeedback({
					type: 'success',
					text: 'Notifications enabled. Your saved channels will be checked for new live streams.',
				});
			}
		} catch (error) {
			console.error('Error updating notification preference:', error);
			setFeedback({
				type: 'error',
				text:
					error instanceof Error && error.message
						? error.message
						: 'Could not update notification settings.',
			});
			await loadStatus();
		} finally {
			setBusy(null);
		}
	};

	const handleSendTest = async () => {
		if (busy || !active) return;

		setBusy('test');
		setFeedback(null);

		try {
			const sent = await sendTestNotification();
			setFeedback(
				sent
					? { type: 'success', text: 'Test notification sent.' }
					: {
							type: 'error',
							text: 'Could not send a test notification. Check notification permissions and try again.',
						}
			);
		} catch (error) {
			console.error('Error sending test notification:', error);
			setFeedback({
				type: 'error',
				text: 'Could not send a test notification.',
			});
		} finally {
			setBusy(null);
		}
	};

	const permissionTone =
		status?.supported && status.permission === 'granted'
			? 'good'
			: status?.supported && status.permission === 'denied'
				? 'bad'
				: status?.supported && status.permission === 'undetermined'
					? 'warn'
					: 'muted';

	return (
		<View style={styles.container}>
			<ScrollView
				style={styles.scroll}
				contentContainerStyle={styles.scrollContent}
				showsVerticalScrollIndicator={false}
			>
				<View style={[styles.page, isCompact && styles.pageCompact]}>
					<View style={styles.hero}>
						<View style={styles.heroIcon}>
							<Text style={styles.heroIconText}>🔔</Text>
						</View>
						<View style={styles.heroText}>
							<Text style={[styles.heroTitle, isCompact && styles.heroTitleCompact]}>
								Live notifications
							</Text>
							<Text style={styles.heroSubtitle}>
								Get an alert when one of your saved channels goes live.
							</Text>
						</View>
					</View>

					<View style={styles.card}>
						<View style={styles.cardHeaderRow}>
							<View style={styles.cardHeaderText}>
								<Text style={styles.cardTitle}>{platformCopy.title}</Text>
								<Text style={styles.cardDescription}>{platformCopy.description}</Text>
							</View>
							{loading ? (
								<ActivityIndicator size="small" color="#4F46E5" />
							) : (
								<Switch
									accessibilityLabel="Enable live channel notifications"
									value={active}
									onValueChange={handleToggle}
									disabled={!status?.supported || busy !== null}
									trackColor={{ false: '#D1D5DB', true: '#A5B4FC' }}
									thumbColor={active ? '#4F46E5' : '#F9FAFB'}
								/>
							)}
						</View>

						<View style={styles.statusList}>
							<View style={styles.statusRow}>
								<Text style={styles.statusLabel}>Permission</Text>
								<View
									style={[
										styles.statusPill,
										permissionTone === 'good' && styles.statusPillGood,
										permissionTone === 'bad' && styles.statusPillBad,
										permissionTone === 'warn' && styles.statusPillWarn,
									]}
								>
									<Text
										style={[
											styles.statusPillText,
											permissionTone === 'good' && styles.statusPillTextGood,
											permissionTone === 'bad' && styles.statusPillTextBad,
											permissionTone === 'warn' && styles.statusPillTextWarn,
										]}
									>
										{permissionLabel}
									</Text>
								</View>
							</View>

							{status?.enabled && active && (
								<View style={styles.statusRow}>
									<Text style={styles.statusLabel}>Alert setup</Text>
									<Text style={styles.statusValue}>
										{status.seedingPending
											? 'Waiting for complete check'
											: 'Ready'}
									</Text>
								</View>
							)}

							<View style={styles.statusRow}>
								<Text style={styles.statusLabel}>
									{Platform.OS === 'web' ? 'While tab is open' : 'Background checks'}
								</Text>
								<Text style={styles.statusValue}>{backgroundStatusLabel}</Text>
							</View>

							<View style={[styles.statusRow, styles.statusRowLast]}>
								<Text style={styles.statusLabel}>Delivery</Text>
								<Text style={styles.statusValue}>
									{active ? 'On' : busy === 'toggle' ? 'Updating...' : 'Off'}
								</Text>
							</View>
						</View>

						{status?.enabled &&
							status.supported &&
							status.permission !== 'granted' && (
								<View style={styles.warningBanner}>
									<Text style={styles.warningText}>
										Notifications are turned on in Vlive, but permission is blocked in{' '}
										{Platform.OS === 'web' ? 'this browser' : 'system settings'}. Allow
										notifications there, then recheck.
									</Text>
									<Pressable
										accessibilityRole="button"
										accessibilityLabel="Recheck notification permission"
										onPress={() => {
											void loadStatus();
										}}
										style={({ pressed }) => [
											styles.linkButton,
											pressed && styles.linkButtonPressed,
										]}
									>
										<Text style={styles.linkButtonText}>Recheck</Text>
									</Pressable>
								</View>
							)}
					</View>

					{feedback && (
						<View
							style={[
								styles.feedbackBanner,
								feedback.type === 'error'
									? styles.feedbackBannerError
									: styles.feedbackBannerSuccess,
							]}
						>
							<Text
								style={[
									styles.feedbackText,
									feedback.type === 'error'
										? styles.feedbackTextError
										: styles.feedbackTextSuccess,
								]}
							>
								{feedback.text}
							</Text>
						</View>
					)}

					<View style={styles.actionCard}>
						<View style={styles.actionText}>
							<Text style={styles.actionTitle}>Test it</Text>
							<Text style={styles.actionDescription}>
								Send a notification to make sure alerts reach this device.
							</Text>
						</View>
						<Pressable
							accessibilityRole="button"
							accessibilityLabel="Send test notification"
							disabled={!active || busy !== null}
							onPress={handleSendTest}
							style={({ pressed }) => [
								styles.testButton,
								(!active || busy !== null) && styles.testButtonDisabled,
								pressed && active && busy === null && styles.testButtonPressed,
							]}
						>
							{busy === 'test' ? (
								<ActivityIndicator size="small" color="#fff" />
							) : (
								<Text style={styles.testButtonText}>Send test</Text>
							)}
						</Pressable>
					</View>

					<View style={styles.infoCard}>
						<Text style={styles.infoTitle}>How it works</Text>
						<Text style={styles.infoItem}>
							• Only channels saved in My Channels are checked for live streams.
						</Text>
						<Text style={styles.infoItem}>
							• Streams that are already live when you turn notifications on are marked as
							seen, so you will not get a burst of old alerts.
						</Text>
						<Text style={styles.infoItem}>
							• Each newly live video triggers one notification. Tapping it opens YouTube.
						</Text>
						<Text style={styles.infoItem}>• {platformCopy.closedAppNote}</Text>
					</View>
				</View>
			</ScrollView>
		</View>
	);
};

const styles = StyleSheet.create({
	container: {
		flex: 1,
		backgroundColor: '#F5F6F8',
	},
	scroll: {
		flex: 1,
	},
	scrollContent: {
		paddingBottom: 32,
	},
	page: {
		width: '100%',
		maxWidth: 720,
		alignSelf: 'center',
		paddingHorizontal: 20,
		paddingTop: 24,
	},
	pageCompact: {
		paddingHorizontal: 16,
		paddingTop: 18,
	},
	hero: {
		flexDirection: 'row',
		alignItems: 'center',
		marginBottom: 20,
	},
	heroIcon: {
		width: 48,
		height: 48,
		borderRadius: 14,
		backgroundColor: '#EEF2FF',
		borderWidth: 1,
		borderColor: '#E0E7FF',
		alignItems: 'center',
		justifyContent: 'center',
		marginRight: 14,
	},
	heroIconText: {
		fontSize: 22,
	},
	heroText: {
		flex: 1,
	},
	heroTitle: {
		fontSize: 24,
		lineHeight: 30,
		fontWeight: '700',
		color: '#111827',
		letterSpacing: -0.4,
	},
	heroTitleCompact: {
		fontSize: 22,
		lineHeight: 28,
	},
	heroSubtitle: {
		marginTop: 3,
		fontSize: 14,
		lineHeight: 20,
		color: '#6B7280',
	},
	card: {
		backgroundColor: '#FFFFFF',
		borderRadius: 18,
		borderWidth: 1,
		borderColor: '#E5E7EB',
		padding: 18,
		marginBottom: 14,
		shadowColor: '#111827',
		shadowOpacity: 0.05,
		shadowOffset: { width: 0, height: 6 },
		shadowRadius: 16,
		elevation: 2,
	},
	cardHeaderRow: {
		flexDirection: 'row',
		alignItems: 'center',
		justifyContent: 'space-between',
	},
	cardHeaderText: {
		flex: 1,
		marginRight: 14,
	},
	cardTitle: {
		fontSize: 17,
		lineHeight: 22,
		fontWeight: '700',
		color: '#111827',
	},
	cardDescription: {
		marginTop: 4,
		fontSize: 13,
		lineHeight: 19,
		color: '#6B7280',
	},
	statusList: {
		marginTop: 16,
		borderTopWidth: 1,
		borderTopColor: '#F3F4F6',
		paddingTop: 4,
	},
	statusRow: {
		flexDirection: 'row',
		alignItems: 'center',
		justifyContent: 'space-between',
		paddingVertical: 11,
		borderBottomWidth: 1,
		borderBottomColor: '#F3F4F6',
	},
	statusRowLast: {
		borderBottomWidth: 0,
		paddingBottom: 0,
	},
	statusLabel: {
		fontSize: 13,
		lineHeight: 18,
		color: '#6B7280',
		fontWeight: '600',
	},
	statusValue: {
		flexShrink: 1,
		marginLeft: 12,
		textAlign: 'right',
		fontSize: 13,
		lineHeight: 18,
		color: '#111827',
		fontWeight: '600',
	},
	statusPill: {
		paddingHorizontal: 10,
		paddingVertical: 4,
		borderRadius: 999,
		backgroundColor: '#F3F4F6',
		marginLeft: 12,
	},
	statusPillGood: {
		backgroundColor: '#ECFDF5',
	},
	statusPillBad: {
		backgroundColor: '#FEF2F2',
	},
	statusPillWarn: {
		backgroundColor: '#FFFBEB',
	},
	statusPillText: {
		fontSize: 12,
		lineHeight: 16,
		fontWeight: '700',
		color: '#4B5563',
	},
	statusPillTextGood: {
		color: '#047857',
	},
	statusPillTextBad: {
		color: '#B91C1C',
	},
	statusPillTextWarn: {
		color: '#B45309',
	},
	warningBanner: {
		marginTop: 14,
		padding: 12,
		borderRadius: 12,
		backgroundColor: '#FFF7ED',
		borderWidth: 1,
		borderColor: '#FED7AA',
	},
	warningText: {
		fontSize: 13,
		lineHeight: 19,
		color: '#9A3412',
	},
	linkButton: {
		alignSelf: 'flex-start',
		marginTop: 8,
		paddingHorizontal: 10,
		paddingVertical: 5,
		borderRadius: 8,
		backgroundColor: '#FFFFFF',
		borderWidth: 1,
		borderColor: '#FDBA74',
	},
	linkButtonPressed: {
		opacity: 0.75,
	},
	linkButtonText: {
		fontSize: 12,
		fontWeight: '700',
		color: '#9A3412',
	},
	feedbackBanner: {
		borderRadius: 12,
		padding: 12,
		marginBottom: 14,
		borderWidth: 1,
	},
	feedbackBannerSuccess: {
		backgroundColor: '#ECFDF5',
		borderColor: '#A7F3D0',
	},
	feedbackBannerError: {
		backgroundColor: '#FEF2F2',
		borderColor: '#FECACA',
	},
	feedbackText: {
		fontSize: 13,
		lineHeight: 19,
	},
	feedbackTextSuccess: {
		color: '#047857',
	},
	feedbackTextError: {
		color: '#B91C1C',
	},
	actionCard: {
		backgroundColor: '#FFFFFF',
		borderRadius: 18,
		borderWidth: 1,
		borderColor: '#E5E7EB',
		padding: 18,
		marginBottom: 14,
		flexDirection: 'row',
		alignItems: 'center',
		justifyContent: 'space-between',
	},
	actionText: {
		flex: 1,
		marginRight: 14,
	},
	actionTitle: {
		fontSize: 15,
		lineHeight: 20,
		fontWeight: '700',
		color: '#111827',
	},
	actionDescription: {
		marginTop: 3,
		fontSize: 13,
		lineHeight: 19,
		color: '#6B7280',
	},
	testButton: {
		minWidth: 104,
		height: 42,
		paddingHorizontal: 16,
		borderRadius: 12,
		backgroundColor: '#4F46E5',
		alignItems: 'center',
		justifyContent: 'center',
	},
	testButtonPressed: {
		backgroundColor: '#4338CA',
	},
	testButtonDisabled: {
		backgroundColor: '#C7D2FE',
	},
	testButtonText: {
		color: '#FFFFFF',
		fontSize: 14,
		fontWeight: '700',
	},
	infoCard: {
		backgroundColor: '#FFFFFF',
		borderRadius: 18,
		borderWidth: 1,
		borderColor: '#E5E7EB',
		padding: 18,
	},
	infoTitle: {
		fontSize: 15,
		lineHeight: 20,
		fontWeight: '700',
		color: '#111827',
		marginBottom: 10,
	},
	infoItem: {
		fontSize: 13,
		lineHeight: 20,
		color: '#4B5563',
		marginBottom: 8,
	},
});

export default NotificationSettings;
