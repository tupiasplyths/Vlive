import React, { useEffect, useState } from 'react';
import {
    ActivityIndicator,
    FlatList,
    Image,
    Pressable,
    StyleSheet,
    Text,
    TextInput,
    useWindowDimensions,
    View,
} from 'react-native';

import { handleAdd, ChannelData } from '../utils/ResponseHelper';
import { getChannelID } from '../utils/fetchChannels';

type Platform = 'holodex' | 'youtube';

type SearchResult = {
    ChannelIDs: string;
    channelTitle: string;
    channelThumbnail: string;
    key: string;
};

const PLATFORMS: Record<
    Platform,
    { label: string; color: string; soft: string; border: string; text: string }
> = {
    holodex: {
        label: 'Holodex',
        color: '#2563EB',
        soft: '#EFF6FF',
        border: '#BFDBFE',
        text: '#1D4ED8',
    },
    youtube: {
        label: 'YouTube',
        color: '#DC2626',
        soft: '#FEF2F2',
        border: '#FECACA',
        text: '#B91C1C',
    },
};

function MagnifierIcon({
    size = 18,
    color = '#9CA3AF',
}: {
    size?: number;
    color?: string;
}) {
    const diameter = size * 0.64;
    const radius = diameter / 2;
    const stroke = Math.max(1.5, size * 0.095);
    const handleLength = size * 0.3;
    const overlap = stroke * 0.35;
    const handleBoxLength = handleLength + overlap;
    const diagonal = Math.SQRT1_2;
    const extent = radius + (radius + handleLength + stroke * 0.5) * diagonal;
    const offset = (size - extent) / 2;
    const center = offset + radius;
    const handleMidpoint = center + (radius + (handleLength - overlap) / 2) * diagonal;

    return (
        <View style={{ width: size, height: size }} pointerEvents="none">
            <View
                style={{
                    position: 'absolute',
                    top: offset,
                    left: offset,
                    width: diameter,
                    height: diameter,
                    borderRadius: radius,
                    borderWidth: stroke,
                    borderColor: color,
                }}
            />
            <View
                style={{
                    position: 'absolute',
                    top: handleMidpoint - handleBoxLength / 2,
                    left: handleMidpoint - stroke / 2,
                    width: stroke,
                    height: handleBoxLength,
                    borderRadius: stroke / 2,
                    backgroundColor: color,
                    transform: [{ rotate: '-45deg' }],
                }}
            />
        </View>
    );
}

function ChannelAvatar({ uri, name }: { uri: string; name: string }) {
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setFailed(false);
    }, [uri]);

    const initial = name.trim().charAt(0).toUpperCase() || '?';

    if (!uri || failed) {
        return (
            <View style={[styles.avatar, styles.avatarFallback]}>
                <Text style={styles.avatarFallbackText}>{initial}</Text>
            </View>
        );
    }

    return (
        <Image
            source={{ uri }}
            style={styles.avatar}
            onError={() => setFailed(true)}
        />
    );
}

function Search() {
    const { width } = useWindowDimensions();
    const isCompact = width < 560;

    const [searchQuery, setSearchQuery] = useState('');
    const [channels, setChannels] = useState<SearchResult[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [selectedType, setSelectedType] = useState<Platform>('youtube');
    const [hasSearched, setHasSearched] = useState(false);
    const [lastQuery, setLastQuery] = useState('');
    const [inputFocused, setInputFocused] = useState(false);
    const [addingKey, setAddingKey] = useState<string | null>(null);
    const [addedKeys, setAddedKeys] = useState<string[]>([]);

    const handleSearch = async () => {
        if (loading) return;

        const query = searchQuery.trim();
        if (!query) {
            setError('Please enter a channel name');
            return;
        }

        setLoading(true);
        setError(null);

        try {
            const rawChannelData = await getChannelID(query);

            if (!rawChannelData || !Array.isArray(rawChannelData) || rawChannelData.length === 0) {
                setChannels([]);
                setHasSearched(true);
                setLastQuery(query);
                return;
            }

            const channelsWithKeys: SearchResult[] = rawChannelData.map((channel, index) => ({
                ...channel,
                key: channel.ChannelIDs || `channel-${index}`,
            }));
            setChannels(channelsWithKeys);
            setHasSearched(true);
            setLastQuery(query);
        } catch (error) {
            console.error('Error fetching channel data:', error);
            setError(error instanceof Error && error.message ? error.message : 'Failed to fetch channels');
            setChannels([]);
            setHasSearched(false);
            setLastQuery('');
        } finally {
            setLoading(false);
        }
    };

    const handleQueryChange = (text: string) => {
        setSearchQuery(text);
        if (error) setError(null);
    };

    const handleClearQuery = () => {
        setSearchQuery('');
        setError(null);
    };

    const onAddChannel = async (item: SearchResult) => {
        const key = `${selectedType}:${item.ChannelIDs}`;
        if (addingKey || addedKeys.includes(key)) return;

        const channelData: ChannelData = {
            id: item.ChannelIDs,
            name: item.channelTitle,
            thumbnail: item.channelThumbnail,
        };

        setAddingKey(key);
        try {
            await handleAdd(channelData, selectedType);
            setAddedKeys((previous) => (previous.includes(key) ? previous : [...previous, key]));
        } finally {
            setAddingKey(null);
        }
    };

    const renderChannelItem = ({ item }: { item: SearchResult }) => {
        const selectedTheme = PLATFORMS[selectedType];
        const itemKey = `${selectedType}:${item.ChannelIDs}`;
        const isAdded = addedKeys.includes(itemKey);
        const isAdding = addingKey === itemKey;

        return (
            <View style={styles.channelCard}>
                <ChannelAvatar uri={item.channelThumbnail} name={item.channelTitle} />
                <View style={styles.channelInfo}>
                    <Text style={styles.channelTitle} numberOfLines={2}>
                        {item.channelTitle || 'Untitled channel'}
                    </Text>
                    {item.ChannelIDs ? (
                        <Text style={styles.channelId} numberOfLines={1}>
                            {item.ChannelIDs}
                        </Text>
                    ) : null}
                </View>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={isAdded ? `${item.channelTitle} added` : `Add ${item.channelTitle}`}
                    disabled={isAdding || isAdded}
                    onPress={() => onAddChannel(item)}
                    style={({ pressed }) => [
                        styles.addButton,
                        { backgroundColor: selectedTheme.color, borderColor: selectedTheme.color },
                        pressed && !isAdded && !isAdding && styles.addButtonPressed,
                        isAdding && styles.addButtonBusy,
                        isAdded && styles.addButtonAdded,
                    ]}
                >
                    {isAdding ? (
                        <ActivityIndicator size="small" color="#fff" />
                    ) : (
                        <Text style={[styles.addButtonText, isAdded && styles.addButtonTextAdded]}>
                            {isAdded ? '✓ Added' : '+ Add'}
                        </Text>
                    )}
                </Pressable>
            </View>
        );
    };

    const emptyTitle = hasSearched ? 'No channels found' : 'Start with a channel name';
    const emptyMessage = hasSearched
        ? `We couldn't find anything for “${lastQuery}”. Check the spelling or try another name.`
        : 'Search YouTube by name, then add the channels you want to follow.';

    return (
        <View style={styles.container}>
            <View style={[styles.page, isCompact && styles.pageCompact]}>
                <View style={styles.hero}>
                    <View style={styles.heroIcon}>
                        <MagnifierIcon size={24} color="#4F46E5" />
                    </View>
                    <View style={styles.heroText}>
                        <Text style={[styles.heroTitle, isCompact && styles.heroTitleCompact]}>
                            Discover channels
                        </Text>
                        <Text style={styles.heroSubtitle}>
                            Search by name and add channels to your Holodex or YouTube list.
                        </Text>
                    </View>
                </View>

                <View style={styles.searchPanel}>
                    <View style={[styles.platformRow, isCompact && styles.platformRowCompact]}>
                        <Text style={[styles.fieldLabel, isCompact && styles.fieldLabelCompact]}>
                            SAVE RESULTS TO
                        </Text>
                        <View style={[styles.platformSelector, isCompact && styles.platformSelectorCompact]}>
                            {(['holodex', 'youtube'] as Platform[]).map((platform) => {
                                const platformTheme = PLATFORMS[platform];
                                const active = selectedType === platform;

                                return (
                                    <Pressable
                                        key={platform}
                                        accessibilityRole="button"
                                        accessibilityState={{ selected: active }}
                                        onPress={() => setSelectedType(platform)}
                                        style={[
                                            styles.platformButton,
                                            isCompact && styles.platformButtonCompact,
                                            active && {
                                                backgroundColor: platformTheme.soft,
                                                borderColor: platformTheme.border,
                                            },
                                        ]}
                                    >
                                        <View
                                            style={[styles.platformDot, { backgroundColor: platformTheme.color }]}
                                        />
                                        <Text
                                            style={[
                                                styles.platformButtonText,
                                                active && { color: platformTheme.text },
                                            ]}
                                        >
                                            {platformTheme.label}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                    </View>

                    <View style={styles.searchRow}>
                        <View style={[styles.searchField, inputFocused && styles.searchFieldFocused]}>
                            <MagnifierIcon size={18} color={inputFocused ? '#6366F1' : '#9CA3AF'} />
                            <TextInput
                                style={styles.searchInput}
                                placeholder={isCompact ? 'Search by name...' : 'Search YouTube channels...'}
                                placeholderTextColor="#9CA3AF"
                                value={searchQuery}
                                onChangeText={handleQueryChange}
                                onSubmitEditing={handleSearch}
                                onFocus={() => setInputFocused(true)}
                                onBlur={() => setInputFocused(false)}
                                returnKeyType="search"
                                autoCapitalize="none"
                                autoCorrect={false}
                                accessibilityLabel="Channel search query"
                            />
                            {searchQuery.length > 0 && (
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel="Clear search"
                                    hitSlop={8}
                                    onPress={handleClearQuery}
                                    style={({ pressed }) => [
                                        styles.clearButton,
                                        pressed && styles.clearButtonPressed,
                                    ]}
                                >
                                    <Text style={styles.clearButtonText}>×</Text>
                                </Pressable>
                            )}
                        </View>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Search channels"
                            onPress={handleSearch}
                            disabled={loading}
                            style={({ pressed }) => [
                                styles.searchButton,
                                isCompact && styles.searchButtonCompact,
                                pressed && !loading && styles.searchButtonPressed,
                                loading && styles.searchButtonDisabled,
                            ]}
                        >
                            {loading ? (
                                <ActivityIndicator size="small" color="#fff" />
                            ) : (
                                <Text style={styles.searchButtonText}>Search</Text>
                            )}
                        </Pressable>
                    </View>
                </View>

                {error && (
                    <View style={styles.errorBanner}>
                        <View style={styles.errorBadge}>
                            <Text style={styles.errorBadgeText}>!</Text>
                        </View>
                        <Text style={styles.errorText}>{error}</Text>
                    </View>
                )}

                {loading ? (
                    <View style={styles.loadingState}>
                        <ActivityIndicator size="small" color="#4F46E5" />
                        <Text style={styles.loadingText}>Searching for channels...</Text>
                    </View>
                ) : (
                    <FlatList
                        data={channels}
                        renderItem={renderChannelItem}
                        keyExtractor={(item) => item.key}
                        style={styles.list}
                        contentContainerStyle={[
                            styles.listContent,
                            channels.length === 0 && styles.emptyListContent,
                        ]}
                        keyboardShouldPersistTaps="handled"
                        showsVerticalScrollIndicator={false}
                        ListHeaderComponent={
                            channels.length > 0 ? (
                                <View style={styles.resultsHeader}>
                                    <Text style={styles.resultsTitle}>Results</Text>
                                    <View style={styles.resultsCount}>
                                        <Text style={styles.resultsCountText}>{channels.length}</Text>
                                    </View>
                                    {lastQuery ? (
                                        <Text style={styles.resultsQuery} numberOfLines={1}>
                                            for “{lastQuery}”
                                        </Text>
                                    ) : null}
                                </View>
                            ) : null
                        }
                        ListEmptyComponent={
                            !error ? (
                                <View style={styles.emptyState}>
                                    <View style={styles.emptyIcon}>
                                        <MagnifierIcon size={28} color="#6366F1" />
                                    </View>
                                    <Text style={styles.emptyTitle}>{emptyTitle}</Text>
                                    <Text style={styles.emptyText}>{emptyMessage}</Text>
                                </View>
                            ) : null
                        }
                    />
                )}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#F5F6F8',
    },
    page: {
        flex: 1,
        width: '100%',
        maxWidth: 840,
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
    searchPanel: {
        backgroundColor: '#FFFFFF',
        borderRadius: 18,
        borderWidth: 1,
        borderColor: '#E5E7EB',
        padding: 16,
        marginBottom: 18,
        shadowColor: '#111827',
        shadowOpacity: 0.05,
        shadowOffset: { width: 0, height: 6 },
        shadowRadius: 16,
        elevation: 2,
    },
    platformRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 14,
    },
    platformRowCompact: {
        flexDirection: 'column',
        alignItems: 'stretch',
    },
    fieldLabel: {
        fontSize: 11,
        lineHeight: 14,
        fontWeight: '700',
        letterSpacing: 0.8,
        color: '#6B7280',
        marginRight: 12,
    },
    fieldLabelCompact: {
        marginRight: 0,
        marginBottom: 8,
    },
    platformSelector: {
        flexDirection: 'row',
        backgroundColor: '#F3F4F6',
        borderRadius: 12,
        padding: 4,
        gap: 4,
    },
    platformSelectorCompact: {
        width: '100%',
    },
    platformButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: 'transparent',
        minWidth: 104,
    },
    platformButtonCompact: {
        flex: 1,
        minWidth: 0,
        paddingHorizontal: 10,
    },
    platformDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        marginRight: 7,
    },
    platformButtonText: {
        fontSize: 14,
        lineHeight: 18,
        fontWeight: '600',
        color: '#6B7280',
    },
    searchRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    searchField: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        height: 48,
        backgroundColor: '#F9FAFB',
        borderWidth: 1,
        borderColor: '#E5E7EB',
        borderRadius: 12,
        paddingHorizontal: 14,
    },
    searchFieldFocused: {
        backgroundColor: '#FFFFFF',
        borderColor: '#A5B4FC',
        shadowColor: '#6366F1',
        shadowOpacity: 0.12,
        shadowOffset: { width: 0, height: 0 },
        shadowRadius: 6,
        elevation: 1,
    },
    searchInput: {
        flex: 1,
        minWidth: 0,
        height: '100%',
        marginLeft: 10,
        fontSize: 15,
        color: '#111827',
        paddingVertical: 0,
        outlineColor: 'transparent',
        outlineStyle: 'solid',
        outlineWidth: 0,
    },
    clearButton: {
        width: 26,
        height: 26,
        borderRadius: 13,
        backgroundColor: '#E5E7EB',
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: 8,
    },
    clearButtonPressed: {
        backgroundColor: '#D1D5DB',
    },
    clearButtonText: {
        fontSize: 18,
        lineHeight: 20,
        color: '#6B7280',
        fontWeight: '500',
        marginTop: -1,
    },
    searchButton: {
        height: 48,
        minWidth: 104,
        paddingHorizontal: 20,
        borderRadius: 12,
        backgroundColor: '#111827',
        alignItems: 'center',
        justifyContent: 'center',
    },
    searchButtonCompact: {
        minWidth: 88,
        paddingHorizontal: 16,
    },
    searchButtonPressed: {
        backgroundColor: '#030712',
    },
    searchButtonDisabled: {
        opacity: 0.75,
    },
    searchButtonText: {
        color: '#FFFFFF',
        fontSize: 15,
        lineHeight: 20,
        fontWeight: '700',
    },
    errorBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#FEF2F2',
        borderWidth: 1,
        borderColor: '#FECACA',
        borderRadius: 12,
        paddingVertical: 12,
        paddingHorizontal: 14,
        marginBottom: 16,
    },
    errorBadge: {
        width: 22,
        height: 22,
        borderRadius: 11,
        backgroundColor: '#DC2626',
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 10,
    },
    errorBadgeText: {
        color: '#FFFFFF',
        fontSize: 13,
        fontWeight: '800',
        lineHeight: 16,
    },
    errorText: {
        flex: 1,
        color: '#991B1B',
        fontSize: 14,
        lineHeight: 20,
        fontWeight: '500',
    },
    loadingState: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingBottom: 48,
        gap: 10,
    },
    loadingText: {
        fontSize: 14,
        lineHeight: 20,
        fontWeight: '500',
        color: '#6B7280',
    },
    list: {
        flex: 1,
    },
    listContent: {
        paddingBottom: 32,
    },
    emptyListContent: {
        flexGrow: 1,
        justifyContent: 'center',
        paddingBottom: 64,
    },
    resultsHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 12,
    },
    resultsTitle: {
        fontSize: 15,
        lineHeight: 20,
        fontWeight: '700',
        color: '#111827',
    },
    resultsCount: {
        marginLeft: 8,
        minWidth: 24,
        height: 22,
        paddingHorizontal: 7,
        borderRadius: 11,
        backgroundColor: '#E0E7FF',
        alignItems: 'center',
        justifyContent: 'center',
    },
    resultsCountText: {
        fontSize: 12,
        lineHeight: 14,
        fontWeight: '700',
        color: '#4338CA',
    },
    resultsQuery: {
        flex: 1,
        marginLeft: 8,
        fontSize: 13,
        lineHeight: 18,
        color: '#6B7280',
    },
    channelCard: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#FFFFFF',
        borderWidth: 1,
        borderColor: '#E5E7EB',
        borderRadius: 14,
        paddingVertical: 12,
        paddingHorizontal: 16,
        marginBottom: 10,
    },
    avatar: {
        width: 52,
        height: 52,
        borderRadius: 26,
        backgroundColor: '#F3F4F6',
        borderWidth: 1,
        borderColor: '#EEF0F3',
    },
    avatarFallback: {
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#EEF2FF',
        borderColor: '#E0E7FF',
    },
    avatarFallbackText: {
        fontSize: 20,
        fontWeight: '700',
        color: '#4F46E5',
    },
    channelInfo: {
        flex: 1,
        marginLeft: 12,
        marginRight: 12,
        minWidth: 0,
    },
    channelTitle: {
        fontSize: 15,
        lineHeight: 20,
        fontWeight: '600',
        color: '#111827',
    },
    channelId: {
        marginTop: 3,
        fontSize: 12,
        lineHeight: 16,
        color: '#9CA3AF',
    },
    addButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: 88,
        height: 38,
        paddingHorizontal: 14,
        borderRadius: 10,
        borderWidth: 1,
    },
    addButtonPressed: {
        opacity: 0.85,
        transform: [{ scale: 0.98 }],
    },
    addButtonBusy: {
        opacity: 0.8,
    },
    addButtonAdded: {
        backgroundColor: '#ECFDF5',
        borderColor: '#A7F3D0',
    },
    addButtonText: {
        color: '#FFFFFF',
        fontSize: 14,
        lineHeight: 18,
        fontWeight: '700',
    },
    addButtonTextAdded: {
        color: '#047857',
    },
    emptyState: {
        alignItems: 'center',
        paddingHorizontal: 24,
        paddingVertical: 24,
    },
    emptyIcon: {
        width: 64,
        height: 64,
        borderRadius: 32,
        backgroundColor: '#EEF2FF',
        borderWidth: 1,
        borderColor: '#E0E7FF',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 16,
    },
    emptyTitle: {
        fontSize: 18,
        lineHeight: 24,
        fontWeight: '700',
        color: '#111827',
        marginBottom: 6,
        textAlign: 'center',
    },
    emptyText: {
        maxWidth: 360,
        textAlign: 'center',
        fontSize: 14,
        lineHeight: 20,
        color: '#6B7280',
    },
});

export { Search };
