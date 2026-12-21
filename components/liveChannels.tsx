import { View, Text, FlatList,TouchableOpacity,Image ,StyleSheet, RefreshControl} from 'react-native';
import { useState,useCallback,useEffect,useRef } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
	getLiveChannels,
	getChannelOtherLive,
	formatMissingApiKeysMessage,
	isLiveFeedConfigurationError,
	type LiveChannelItem,
} from '../utils/fetchChannels';
import { dedupeLiveItems } from '../utils/liveFeed';
import { openYouTubeVideo } from '../utils/Redirect';
import { handleDelete } from '../utils/ResponseHelper';
import { handleLiveFeedUpdate } from '../utils/pushNotifications';

const FOCUS_REFRESH_THROTTLE_MS = 60_000;

const LiveChannels = (): React.JSX.Element => {
	const [refreshing, setRefreshing] = useState(false);
	const [items, setOtherLive] = useState<LiveChannelItem[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [warning, setWarning] = useState<string | null>(null);
	const lastRefreshAtRef = useRef(0);
	const requestIdRef = useRef(0);
	const mountedRef = useRef(true);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	const loadData = useCallback(async (force = false) => {
		if (!mountedRef.current) return;
		const now = Date.now();
		if (!force && now - lastRefreshAtRef.current < FOCUS_REFRESH_THROTTLE_MS) {
			return;
		}
		lastRefreshAtRef.current = now;
		const requestId = ++requestIdRef.current;
		const isCurrentRequest = () =>
			mountedRef.current && requestIdRef.current === requestId;

		setRefreshing(true);
		setError(null);
		setWarning(null);
		try {
			const [holodexResult, youtubeResult] = await Promise.allSettled([
				getLiveChannels(),
				getChannelOtherLive(),
			]);
			if (!isCurrentRequest()) return;

			const failedSources: string[] = [];
			const missingKeys = new Set<string>();
			const recordFailure = (source: string, reason: unknown) => {
				if (isLiveFeedConfigurationError(reason)) {
					reason.missingKeys.forEach((key) => missingKeys.add(key));
				} else {
					failedSources.push(source);
				}
			};
			if (holodexResult.status === 'rejected') {
				console.error("Lỗi khi tải dữ liệu Holodex:", holodexResult.reason);
				recordFailure('Holodex', holodexResult.reason);
			}
			if (youtubeResult.status === 'rejected') {
				console.error("Lỗi khi tải dữ liệu YouTube:", youtubeResult.reason);
				recordFailure('YouTube', youtubeResult.reason);
			}

			const holodexData =
				holodexResult.status === 'fulfilled' ? holodexResult.value.items : [];
			const youtubeData =
				youtubeResult.status === 'fulfilled' ? youtubeResult.value.items : [];
			const youtubeFailedCount =
				youtubeResult.status === 'fulfilled' ? youtubeResult.value.failedCount : 0;

			const liveItems = dedupeLiveItems([...holodexData, ...youtubeData]);
			const feedComplete =
				holodexResult.status === 'fulfilled' &&
				youtubeResult.status === 'fulfilled' &&
				youtubeResult.value.failedCount === 0;
			setOtherLive(liveItems);
			void handleLiveFeedUpdate(liveItems, feedComplete);
			const errorMessages: string[] = [];
			if (missingKeys.size > 0) {
				errorMessages.push(formatMissingApiKeysMessage(Array.from(missingKeys)));
			}
			if (failedSources.length > 0) {
				errorMessages.push(
					`Couldn't load live channels from ${failedSources.join(' and ')}. Pull down to try again.`
				);
			}
			setError(errorMessages.length > 0 ? errorMessages.join(' ') : null);
			setWarning(
				youtubeFailedCount > 0
					? `Couldn't load ${youtubeFailedCount} YouTube channel${youtubeFailedCount === 1 ? '' : 's'}. Pull down to try again.`
					: null
			);
		} catch (error) {
			console.error("Lỗi khi tải dữ liệu:", error);
			if (!isCurrentRequest()) return;
			setError("Couldn't load live channels. Pull down to try again.");
		} finally {
			if (isCurrentRequest()) {
				setRefreshing(false);
			}
		}
	}, []);

	const renderChannelItem = ({ item }: { item: LiveChannelItem }) => {
		const canRemove = typeof item.ChannelID === 'string' && item.ChannelID.trim() !== '';
		return (
			<View style={styles.channelItemContainer}>
				<TouchableOpacity
					style={styles.channelTouchableArea}
					onPress={() => openYouTubeVideo(item.VideoId)}
				>
					<Image
						source={{ uri: item.channelThumbnail }}
						style={styles.thumbnail}
					/>
					<View style={styles.channelInfo}>
						<Text style={styles.channelTitle}>{item.channelTitle}</Text>
					</View>
				</TouchableOpacity>

				{canRemove && (
					<View style={styles.actionButtonsContainer}>
						<TouchableOpacity
							style={styles.actionButton}
							onPress={() => handleDelete(item.ChannelID, () => loadData(true))}
						>
							<Text style={styles.actionButtonText}>Remove channel</Text>
						</TouchableOpacity>
					</View>
				)}
			</View>
		);
	};

    useFocusEffect(
        useCallback(() => {
            loadData();
        }, [loadData])
    );
	return (
		<View style={styles.container}>
            {error && (
                <View style={styles.errorContainer}>
                    <Text style={styles.errorText}>{error}</Text>
                </View>
            )}
            {warning && (
                <View style={styles.warningContainer}>
                    <Text style={styles.warningText}>{warning}</Text>
                </View>
            )}
            <FlatList
                data={items}
                renderItem={renderChannelItem}
                keyExtractor={(item, index) => item.VideoId || `video-${index}`}
                ListEmptyComponent={
                    !refreshing && items.length === 0 && !error ? (
                        <Text style={styles.emptyText}>No live channels available right now.</Text>
                    ) : null
                }
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={() => loadData(true)}
                    />
                }
            />
        </View>
	)
} 
const styles = StyleSheet.create({
    channelItemContainer: {
        flexDirection: 'row', 
        padding: 10,
        borderBottomWidth: 1,
        borderBottomColor: '#ccc',
        alignItems: 'center', 
    },
    channelTouchableArea: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1, 
    },
    actionButtonsContainer: {
        flexDirection: 'row', 
    },
    actionButton: {
        paddingHorizontal: 10,
        paddingVertical: 5,
        marginLeft: 10, 
        backgroundColor: '#f0f0f0',
        borderRadius: 5,
    },
    actionButtonText: {
        fontSize: 14,
    },
	add: {
		backgroundColor: '#0000ff',
		paddingHorizontal: 12,
		height:30,
		paddingVertical: 6,
		borderRadius: 4,
		marginLeft: 'auto',
		justifyContent: 'center',
		alignItems: 'center',
	  },
	addText: {
		color: 'white',
		fontWeight: 'bold',
	  },
	container: {
	  flex: 1,
	  padding: 16,
	  backgroundColor: '#f5f5f5',
	},
	searchContainer: {
	  flexDirection: 'row',
	  marginBottom: 16,
	},
	searchInput: {
	  flex: 1,
	  height: 50,
	  borderWidth: 1,
	  borderColor: '#ddd',
	  borderRadius: 8,
	  paddingHorizontal: 16,
	  fontSize: 16,
	  backgroundColor: '#fff',
	},
	searchButton: {
	  width: 100,
	  height: 50,
	  backgroundColor: '#FF0000',
	  justifyContent: 'center',
	  alignItems: 'center',
	  borderRadius: 8,
	  marginLeft: 8,
	},
	searchButtonText: {
	  color: '#fff',
	  fontSize: 16,
	  fontWeight: 'bold',
	},
	channelItem: {
	  flexDirection: 'row',
	  padding: 12,
	  backgroundColor: '#fff',
	  borderRadius: 8,
	  marginBottom: 12,
	  shadowColor: '#000',
	  shadowOpacity: 0.1,
	  shadowOffset: { width: 0, height: 2 },
	  shadowRadius: 4,
	  elevation: 2,
	},
	thumbnail: {
	  width: 128,
	  height: 72,
	  borderRadius: 8,
	},
	channelInfo: {
	  flex: 1,
	  marginLeft: 12,
	  justifyContent: 'center',
	},
	channelTitle: {
	  fontSize: 16,
	  fontWeight: 'bold',
	  marginBottom: 4,
	},
	channelDescription: {
	  fontSize: 14,
	  color: '#666',
	},
	loaderContainer: {
	  padding: 20,
	  alignItems: 'center',
	},
	errorContainer: {
	  padding: 16,
	  backgroundColor: '#ffeeee',
	  borderRadius: 8,
	  marginBottom: 16,
	},
	errorText: {
	  color: '#cc0000',
	  textAlign: 'center',
	},
	warningContainer: {
	  padding: 16,
	  backgroundColor: '#fff4e0',
	  borderRadius: 8,
	  marginBottom: 16,
	},
	warningText: {
	  color: '#b45309',
	  textAlign: 'center',
	},
	emptyText: {
	  textAlign: 'center',
	  padding: 20,
	  color: '#666',
	},
  });
  

export default LiveChannels;
