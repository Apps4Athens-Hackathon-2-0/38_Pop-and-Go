import React, { useState, useMemo, useCallback, memo, useLayoutEffect, useEffect, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  useColorScheme,
  Image,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery } from 'convex-helpers/react/cache/hooks';
import { useAction } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { Doc } from '@/convex/_generated/dataModel';
import { MaterialIcons } from '@expo/vector-icons';
import { smartSearch } from '@/src/utils';
import type { MovieWithShowings } from '@/src/hooks/useMoviesWithFilters';
import { MovieCinemasModal, CinemaMovieModal, AgentChatModal } from '@/src/components';
import { useNavigation } from 'expo-router';
import { calculateDistance } from '@/src/utils/distance';
import { useLocation } from '@/src/hooks';
import * as Haptics from 'expo-haptics';

type SearchTab = 'all' | 'movies' | 'cinemas';

interface ShowingWithMovie extends Doc<'showings'> {
  movie: Doc<'movies'> | null;
}

function SearchScreen() {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTab, setSelectedTab] = useState<SearchTab>('all');
  const [selectedMovie, setSelectedMovie] = useState<MovieWithShowings | null>(null);
  const [selectedCinema, setSelectedCinema] = useState<Doc<'cinemas'> | null>(null);
  const [selectedCinemaMovie, setSelectedCinemaMovie] = useState<MovieWithShowings | null>(null);
  const [modalView, setModalView] = useState<'cinema' | 'movie'>('cinema');
  const [useAISearch, setUseAISearch] = useState(true);
  const [parsedFilters, setParsedFilters] = useState<any>(null);
  const [isParsingQuery, setIsParsingQuery] = useState(false);
  const [aiSearchError, setAiSearchError] = useState<string | null>(null);
  const [isAgentChatVisible, setIsAgentChatVisible] = useState(false);

  const { userLocation } = useLocation();
  const parseQuery = useAction(api.searchActions.parseNaturalLanguageQueryWithRAG);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Lazy-load Expo UI Pickers per platform to avoid cross-platform resolution
  const SwiftUIHost: any = Platform.OS === 'ios'
    ? // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('@expo/ui/swift-ui').Host
    : null;
  const SwiftUIPicker: any = Platform.OS === 'ios'
    ? // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('@expo/ui/swift-ui').Picker
    : null;
  const JetpackPicker: any = Platform.OS === 'android'
    ? // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('@expo/ui/jetpack-compose').Picker
    : null;

  // Connect to native search bar
  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        onChangeText: (event: any) => {
          setSearchQuery(event.nativeEvent.text);
        },
      },
    });
  }, [navigation]);

  // Fetch data
  const allMovies = useQuery(api.movies.list) as MovieWithShowings[] | undefined;
  const movies = useMemo(() => (allMovies || []).filter(movie => movie.showings && movie.showings.length > 0), [allMovies]);
  const cinemas = useQuery(api.cinemas.list) as Doc<'cinemas'>[] | undefined;
  const showings = useQuery(
    api.cinemas.getShowings,
    selectedCinema ? { cinemaId: selectedCinema._id } : 'skip'
  ) as ShowingWithMovie[] | undefined;

  // AI search results with RAG semantic search
  const aiSearchResults = useQuery(
    api.search.searchWithRAG,
    useAISearch && parsedFilters && searchQuery.trim() !== ''
      ? {
          filters: parsedFilters,
          userLocation: userLocation,
        }
      : 'skip'
  ) as MovieWithShowings[] | undefined;

  const isLoading = !allMovies || !cinemas;

  // Debounced AI query parsing
  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    // Only use AI search if query is longer than 7 characters
    if (!useAISearch || !searchQuery.trim() || searchQuery.trim().length <= 5) {
      setParsedFilters(null);
      setIsParsingQuery(false);
      setAiSearchError(null);
      return;
    }

    setIsParsingQuery(true);
    setAiSearchError(null);

    debounceTimerRef.current = setTimeout(async () => {
      try {
        const filters = await parseQuery({
          query: searchQuery,
          userLocation: userLocation,
        });
        setParsedFilters(filters);
        setIsParsingQuery(false);
      } catch (error) {
        console.error('Error parsing query:', error);
        setAiSearchError('Αποτυχία ανάλυσης ερωτήματος');
        setIsParsingQuery(false);
        setParsedFilters(null);
      }
    }, 300);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [searchQuery, useAISearch, userLocation, parseQuery]);

  // AI recommendations - separate from regular search
  const aiRecommendations = useMemo(() => {
    if (!useAISearch || !searchQuery || searchQuery.trim().length <= 5) {
      return null;
    }
    
    // If we're parsing or waiting for results, return loading state
    if (isParsingQuery || (parsedFilters && !aiSearchResults)) {
      return null;
    }
    
    // Return AI search results if available
    if (aiSearchResults && aiSearchResults.length > 0) {
      return aiSearchResults;
    }
    
    return null;
  }, [useAISearch, searchQuery, aiSearchResults, parsedFilters, isParsingQuery]);

  // Standard fuzzy search results
  const filteredMovies = useMemo(() => {
    if (!movies) return [];

    // If no search query, return all movies
    if (!searchQuery || typeof searchQuery !== 'string' || searchQuery.trim() === '') {
      return movies;
    }

    // Always use fuzzy search for regular results
    return smartSearch(movies, searchQuery, ['title'], {
      strategy: 'fuzzy',
      fuzzyOptions: {
        threshold: 0.3,
        normalizeText: true,
      }
    });
  }, [movies, searchQuery]);

  const filteredCinemas = useMemo(() => {
    if (!cinemas) return [];

    let result = cinemas;

    // Apply search filter if query exists
    if (searchQuery && typeof searchQuery === 'string' && searchQuery.trim() !== '') {
      result = smartSearch(cinemas, searchQuery, ['name', 'address'], {
        strategy: 'fuzzy',
        fuzzyOptions: {
          threshold: 0.3,
          normalizeText: true,
        }
      });
    }

    // Sort by distance if user location is available
    if (userLocation) {
      return [...result].sort((a, b) => {
        const distanceA = a.latitude && a.longitude
          ? calculateDistance(userLocation.latitude, userLocation.longitude, a.latitude, a.longitude)
          : Infinity;
        const distanceB = b.latitude && b.longitude
          ? calculateDistance(userLocation.latitude, userLocation.longitude, b.latitude, b.longitude)
          : Infinity;
        return distanceA - distanceB;
      });
    }

    return result;
  }, [cinemas, searchQuery, userLocation]);

  const handleMoviePress = useCallback((movie: MovieWithShowings) => {
    setSelectedMovie(movie);
  }, []);

  const handleCinemaPress = useCallback((cinema: Doc<'cinemas'>) => {
    setSelectedCinema(cinema);
    setModalView('cinema');
  }, []);

  const handleMovieDetailsClose = useCallback(() => {
    setSelectedMovie(null);
  }, []);

  const handleModalClose = useCallback(() => {
    setSelectedCinema(null);
    setSelectedCinemaMovie(null);
    setModalView('cinema');
  }, []);

  // No-op: we switch tabs instead of toggling show-all

  const themeColors = {
    background: isDark ? '#121212' : '#ffffff',
    cardBackground: isDark ? '#1e1e1e' : '#f5f5f5',
    text: isDark ? '#ffffff' : '#1a1a1a',
    subtext: isDark ? '#bbb' : '#666',
    border: isDark ? '#333' : '#e0e0e0',
    tabActive: '#df0000',
    tabInactive: isDark ? '#666' : '#999',
  };

  const renderMovieCard = (movie: MovieWithShowings, index: number) => (
    <TouchableOpacity
      key={movie._id}
      style={[
        styles.card,
        { backgroundColor: themeColors.cardBackground },
        index === 0 && styles.firstCard
      ]}
      onPress={() => handleMoviePress(movie)}
    >
      {movie.imageUrl && (
        <Image
          source={{ uri: movie.imageUrl }}
          style={styles.movieImage}
          resizeMode="cover"
        />
      )}
      <View style={styles.cardContent}>
        <Text style={[styles.cardTitle, { color: themeColors.text }]} numberOfLines={2}>
          {movie.title}
        </Text>
        <View style={styles.cardMeta}>
          <MaterialIcons name="theaters" size={14} color={themeColors.subtext} />
          <Text style={[styles.cardMetaText, { color: themeColors.subtext }]}>
            {movie.cinemaCount} σινεμά
          </Text>
        </View>
      </View>
      <MaterialIcons name="chevron-right" size={24} color={themeColors.subtext} />
    </TouchableOpacity>
  );

  const renderCinemaCard = (cinema: Doc<'cinemas'>, index: number) => {
    let distance: number | undefined;
    if (userLocation && cinema.latitude && cinema.longitude) {
      distance = calculateDistance(
        userLocation.latitude,
        userLocation.longitude,
        cinema.latitude,
        cinema.longitude
      );
    }

    return (
      <TouchableOpacity
        key={cinema._id}
        style={[
          styles.card,
          { backgroundColor: themeColors.cardBackground },
          index === 0 && styles.firstCard
        ]}
        onPress={() => handleCinemaPress(cinema)}
      >
        <View style={[styles.cinemaIconContainer, { backgroundColor: themeColors.tabActive }]}>
          <MaterialIcons name="event-seat" size={24} color="#ffffff" />
        </View>
        <View style={styles.cardContent}>
          <Text style={[styles.cardTitle, { color: themeColors.text }]} numberOfLines={2}>
            {cinema.name}
          </Text>
          {cinema.address && (
            <View style={styles.cardMeta}>
              <MaterialIcons name="location-on" size={14} color={themeColors.subtext} />
              <Text style={[styles.cardMetaText, { color: themeColors.subtext }]} numberOfLines={1}>
                {cinema.address}
              </Text>
            </View>
          )}
          {distance !== undefined && (
            <View style={styles.cardMeta}>
              <MaterialIcons name="directions" size={14} color={themeColors.tabActive} />
              <Text style={[styles.cardMetaText, { color: themeColors.tabActive }]}>
                {distance.toFixed(1)} km
              </Text>
            </View>
          )}
        </View>
        <MaterialIcons name="chevron-right" size={24} color={themeColors.subtext} />
      </TouchableOpacity>
    );
  };
  

  // Render filter chips for AI search
  const renderFilterChips = useCallback(() => {
    if (!useAISearch || !parsedFilters) return null;

    const chips: React.ReactNode[] = [];

    if (parsedFilters.movieTitle) {
      chips.push(
        <View
          key="title"
          style={[
            styles.filterChip,
            {
              backgroundColor: themeColors.tabActive + '15',
              borderColor: themeColors.tabActive + '30',
            }
          ]}
        >
          <MaterialIcons name="movie" size={14} color={themeColors.tabActive} />
          <Text style={[styles.filterChipText, { color: themeColors.tabActive }]}>
            {parsedFilters.movieTitle}
          </Text>
        </View>
      );
    }

    if (parsedFilters.genres && parsedFilters.genres.length > 0) {
      parsedFilters.genres.forEach((genre: string, idx: number) => {
        chips.push(
          <View
            key={`genre-${idx}`}
            style={[
              styles.filterChip,
              {
                backgroundColor: themeColors.tabActive + '15',
                borderColor: themeColors.tabActive + '30',
              }
            ]}
          >
            <MaterialIcons name="category" size={14} color={themeColors.tabActive} />
            <Text style={[styles.filterChipText, { color: themeColors.tabActive }]}>
              {genre}
            </Text>
          </View>
        );
      });
    }

    if (parsedFilters.timeFilter) {
      const timeLabels: Record<string, string> = {
        today: 'Σήμερα',
        tonight: 'Απόψε',
        weekend: 'Σαββατοκύριακο',
        timeRange: 'Χρονικό διάστημα',
      };
      const timeIcons: Record<string, string> = {
        today: 'today',
        tonight: 'nightlight-round',
        weekend: 'weekend',
        timeRange: 'schedule',
      };
      chips.push(
        <View
          key="time"
          style={[
            styles.filterChip,
            {
              backgroundColor: themeColors.tabActive + '15',
              borderColor: themeColors.tabActive + '30',
            }
          ]}
        >
          <MaterialIcons
            name={timeIcons[parsedFilters.timeFilter.type] as any || 'schedule'}
            size={14}
            color={themeColors.tabActive}
          />
          <Text style={[styles.filterChipText, { color: themeColors.tabActive }]}>
            {timeLabels[parsedFilters.timeFilter.type] || parsedFilters.timeFilter.type}
          </Text>
        </View>
      );
    }

    if (parsedFilters.locationFilter) {
      const locationLabels: Record<string, string> = {
        nearMe: 'Κοντά μου',
        area: parsedFilters.locationFilter.areaName || 'Περιοχή',
      };
      chips.push(
        <View
          key="location"
          style={[
            styles.filterChip,
            {
              backgroundColor: themeColors.tabActive + '15',
              borderColor: themeColors.tabActive + '30',
            }
          ]}
        >
          <MaterialIcons name="location-on" size={14} color={themeColors.tabActive} />
          <Text style={[styles.filterChipText, { color: themeColors.tabActive }]}>
            {locationLabels[parsedFilters.locationFilter.type] || 'Τοποθεσία'}
          </Text>
        </View>
      );
    }

    if (parsedFilters.cinemaName) {
      chips.push(
        <View
          key="cinema"
          style={[
            styles.filterChip,
            {
              backgroundColor: themeColors.tabActive + '15',
              borderColor: themeColors.tabActive + '30',
            }
          ]}
        >
          <MaterialIcons name="theaters" size={14} color={themeColors.tabActive} />
          <Text style={[styles.filterChipText, { color: themeColors.tabActive }]}>
            {parsedFilters.cinemaName}
          </Text>
        </View>
      );
    }

    if (chips.length === 0) return null;

    return (
      <View style={styles.filterChipsContainer}>
        <View style={styles.filterChipsHeader}>
          <MaterialIcons name="filter-alt" size={16} color={themeColors.subtext} />
          <Text style={[styles.filterChipsLabel, { color: themeColors.subtext }]}>
            Φίλτρα:
          </Text>
        </View>
        <View style={styles.filterChipsRow}>
          {chips}
        </View>
      </View>
    );
  }, [useAISearch, parsedFilters, themeColors]);

  const tabsHeader = useMemo(() => {
    const background = isDark ? '#121212' : '#ffffff';
    const border = isDark ? '#333' : '#e0e0e0';
    const tabActive = '#df0000';
    const tabInactive = isDark ? '#666' : '#999';

    const selectedIndex = selectedTab === 'all' ? 0 : selectedTab === 'movies' ? 1 : 2;
    const options = ['Όλα', 'Ταινίες', 'Σινεμά'];
    const onIndexChange = ({ nativeEvent: { index } }: { nativeEvent: { index: number } }) => {
      if (index === 0) setSelectedTab('all');
      else if (index === 1) setSelectedTab('movies');
      else setSelectedTab('cinemas');
    };

    if (Platform.OS === 'ios' && SwiftUIHost && SwiftUIPicker) {
      return (
        <View style={[styles.segmentContainer, { backgroundColor: background }]}>
          <SwiftUIHost matchContents>
            <SwiftUIPicker
              options={options}
              selectedIndex={selectedIndex}
              onOptionSelected={onIndexChange}
              variant="segmented"
            />
          </SwiftUIHost>
        </View>
      );
    }

    if (Platform.OS === 'android' && JetpackPicker) {
      return (
        <View style={[styles.segmentContainer, { backgroundColor: background }]}>
          <JetpackPicker
            options={options}
            selectedIndex={selectedIndex}
            onOptionSelected={onIndexChange}
            color="#df0000"
            elementColors={{ activeContentColor: '#df0000' }}
            variant="segmented"
          />
        </View>
      );
    }

    return (
      <View style={[
        styles.tabContainer,
        {
          borderBottomColor: border,
          backgroundColor: background,
        }
      ]}>
        {(['all', 'movies', 'cinemas'] as const).map((tab) => (
          <TouchableOpacity
            key={tab}
            style={[
              styles.tabButton,
              selectedTab === tab && { borderBottomColor: tabActive, borderBottomWidth: 2 }
            ]}
            onPress={() => setSelectedTab(tab)}
          >
            <Text
              style={[
                styles.tabButtonText,
                { color: selectedTab === tab ? tabActive : tabInactive }
              ]}
            >
              {tab === 'all' ? 'Όλα' : tab === 'movies' ? 'Ταινίες' : 'Σινεμά'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    );
  }, [isDark, selectedTab]);

  const renderContent = () => {
    if (isLoading) {
      return (
        <ScrollView
          style={styles.resultsContainer}
          contentContainerStyle={{ paddingBottom: Platform.OS === 'android' ? insets.bottom + 16 : 0 }}
          showsVerticalScrollIndicator
          contentInsetAdjustmentBehavior="automatic"
        >
          {tabsHeader}
          <View style={styles.centerContainer}>
            <ActivityIndicator size="large" color={themeColors.tabActive} />
          </View>
        </ScrollView>
      );
    }

    const hasMovies = filteredMovies.length > 0;
    const hasCinemas = filteredCinemas.length > 0;
    const hasAiMovies = !!aiRecommendations && aiRecommendations.length > 0;

    // Show "no results" only when actively searching and nothing found,
    // including no AI recommendations
    if (
      searchQuery &&
      searchQuery.trim() !== '' &&
      !hasMovies &&
      !hasCinemas &&
      !hasAiMovies &&
      !isParsingQuery
    ) {
      return (
        <ScrollView
          style={styles.resultsContainer}
          contentContainerStyle={{ paddingBottom: Platform.OS === 'android' ? insets.bottom + 16 : 0 }}
          showsVerticalScrollIndicator
          contentInsetAdjustmentBehavior="automatic"
        >
          {tabsHeader}
          <View style={styles.centerContainer}>
            <MaterialIcons name="search-off" size={64} color={themeColors.subtext} />
            <Text style={[styles.emptyText, { color: themeColors.subtext }]}>
              Δεν βρέθηκαν αποτελέσματα
            </Text>
            <Text style={[styles.emptySubtext, { color: themeColors.subtext }]}>
              Δοκιμάστε διαφορετικούς όρους αναζήτησης
            </Text>
          </View>
        </ScrollView>
      );
    }

    const MAX_PER_CATEGORY = 3;
    const moviesToShow = selectedTab === 'all'
      ? filteredMovies.slice(0, MAX_PER_CATEGORY)
      : filteredMovies;
    const cinemasToShow = selectedTab === 'all'
      ? filteredCinemas.slice(0, MAX_PER_CATEGORY)
      : filteredCinemas;

    const hasMoreMovies = filteredMovies.length > MAX_PER_CATEGORY && selectedTab === 'all';
    const hasMoreCinemas = filteredCinemas.length > MAX_PER_CATEGORY && selectedTab === 'all';

    return (
      <ScrollView
        style={styles.resultsContainer}
        contentContainerStyle={{ paddingBottom: Platform.OS === 'android' ? insets.bottom + 16 : 0 }}
        showsVerticalScrollIndicator
        contentInsetAdjustmentBehavior="automatic"
      >
        {tabsHeader}
        
        {/* AI Recommendations Section */}
        {isParsingQuery && searchQuery.trim().length > 5 && (
          <View style={[styles.section, { alignItems: 'center' }]}>
            <ActivityIndicator size="small" color={themeColors.tabActive} />
            <Text
              style={[
                styles.sectionTitle,
                {
                  color: themeColors.subtext,
                  textAlign: 'center',
                  marginTop: 8,
                }
              ]}
            >
              Αναζητούμε καλύτερα αποτελέσματα...
            </Text>
          </View>
        )}
        
        {aiRecommendations && aiRecommendations.length > 0 && (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <MaterialIcons name="auto-awesome" size={20} color={themeColors.tabActive} style={{ marginRight: 8 }} />
              <Text style={[styles.sectionTitle, { color: themeColors.text }]}>
                Προτάσεις
              </Text>
              <View style={[styles.countBadge, { backgroundColor: themeColors.tabActive }]}>
                <Text style={styles.countBadgeText}>{aiRecommendations.length}</Text>
              </View>
            </View>
            {aiRecommendations.map((movie, index) => renderMovieCard(movie, index))}
          </View>
        )}
        
        {aiSearchError && searchQuery.trim().length > 5 && (
          <View style={styles.section}>
            <View style={[styles.sectionHeader, { opacity: 0.7 }]}>
              <MaterialIcons name="error-outline" size={18} color="#ff6b6b" style={{ marginRight: 8 }} />
              <Text style={[styles.sectionTitle, { color: '#ff6b6b', fontSize: 14 }]}>
                {aiSearchError}
              </Text>
            </View>
          </View>
        )}

        {(selectedTab === 'all' || selectedTab === 'movies') && hasMovies && (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: themeColors.text }]}>
                Ταινίες
              </Text>
              <View style={[styles.countBadge, { backgroundColor: themeColors.tabActive }]}>
                <Text style={styles.countBadgeText}>{filteredMovies.length}</Text>
              </View>
            </View>
            {moviesToShow.map((movie, index) => renderMovieCard(movie, index))}
            {hasMoreMovies && (
              <TouchableOpacity
                style={[styles.showMoreButton, { backgroundColor: themeColors.cardBackground }]}
                onPress={() => setSelectedTab('movies')}
              >
                <Text style={[styles.showMoreText, { color: themeColors.tabActive }]}>Προβολή όλων</Text>
                <MaterialIcons name="chevron-right" size={20} color={themeColors.tabActive} />
              </TouchableOpacity>
            )}
          </View>
        )}

        {(selectedTab === 'all' || selectedTab === 'cinemas') && hasCinemas && (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: themeColors.text }]}>
                Σινεμά
              </Text>
              <View style={[styles.countBadge, { backgroundColor: themeColors.tabActive }]}>
                <Text style={styles.countBadgeText}>{filteredCinemas.length}</Text>
              </View>
            </View>
            {cinemasToShow.map((cinema, index) => renderCinemaCard(cinema, index))}
            {hasMoreCinemas && (
              <TouchableOpacity
                style={[styles.showMoreButton, { backgroundColor: themeColors.cardBackground }]}
                onPress={() => setSelectedTab('cinemas')}
              >
                <Text style={[styles.showMoreText, { color: themeColors.tabActive }]}>Προβολή όλων</Text>
                <MaterialIcons name="chevron-right" size={20} color={themeColors.tabActive} />
              </TouchableOpacity>
            )}
          </View>
        )}
      </ScrollView>
    );
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: themeColors.background }]} edges={[]}>
      {renderContent()}

      <MovieCinemasModal
        movie={selectedMovie}
        visible={!!selectedMovie}
        onClose={handleMovieDetailsClose}
      />

      <CinemaMovieModal
        key={selectedCinema?._id}
        selectedCinema={selectedCinema}
        selectedMovie={selectedCinemaMovie}
        modalView={modalView}
        showings={showings}
        visible={!!selectedCinema}
        onClose={handleModalClose}
        onBackToMovies={() => {
          setModalView('cinema');
          setSelectedCinemaMovie(null);
        }}
        onMoviePress={(movieId: string) => {
          const movie = movies.find((m) => m._id.toString() === movieId) || null;
          if (movie) {
            setSelectedCinemaMovie(movie);
            setModalView('movie');
          }
        }}
        showMovieDetails={true}
      />

      <AgentChatModal
        visible={isAgentChatVisible}
        onClose={() => setIsAgentChatVisible(false)}
        userLocation={userLocation}
      />

      {/* Floating Action Button for Agent Chat */}
      <TouchableOpacity
        style={[
          styles.fab,
          {
            backgroundColor: themeColors.tabActive,
            bottom: insets.bottom + 20,
          },
        ]}
        onPress={() => {
          if (Platform.OS === 'ios') {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          }
          setIsAgentChatVisible(true);
        }}
        activeOpacity={0.8}
      >
        <MaterialIcons name="chat" size={24} color="#ffffff" />
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  segmentContainer: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
  },
  tabContainer: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
  },
  tabButton: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    marginRight: 8,
  },
  tabButtonText: {
    fontSize: 16,
    fontWeight: '600',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  emptyText: {
    fontSize: 18,
    fontWeight: '600',
    marginTop: 16,
    textAlign: 'center',
  },
  emptySubtext: {
    fontSize: 14,
    marginTop: 8,
    textAlign: 'center',
  },
  resultsContainer: {
    flex: 1,
  },
  section: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '700',
    marginRight: 8,
  },
  countBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
    minWidth: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countBadgeText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    marginBottom: 8,
  },
  firstCard: {
    marginTop: 0,
  },
  movieImage: {
    width: 60,
    height: 90,
    borderRadius: 8,
    marginRight: 12,
  },
  cinemaIconContainer: {
    width: 60,
    height: 60,
    borderRadius: 30,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  cardContent: {
    flex: 1,
    marginRight: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 4,
  },
  cardMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  cardMetaText: {
    fontSize: 13,
    marginLeft: 4,
  },
  genreText: {
    fontSize: 12,
    marginTop: 4,
  },
  showMoreButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    borderRadius: 12,
    marginTop: 4,
    marginBottom: 8,
  },
  showMoreText: {
    fontSize: 15,
    fontWeight: '600',
    marginRight: 4,
  },
  aiSearchHeader: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flexWrap: 'wrap',
  },
  aiToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
    gap: 8,
  },
  aiToggleText: {
    fontSize: 14,
    fontWeight: '600',
  },
  activeBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 4,
  },
  parsingIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  parsingText: {
    fontSize: 12,
    fontWeight: '500',
  },
  errorContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '500',
  },
  filterChipsContainer: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  filterChipsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  filterChipsLabel: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  filterChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    gap: 4,
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  aiSuggestion: {
    alignItems: 'center',
    marginTop: 8,
  },
  enableAIButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 24,
    gap: 8,
  },
  enableAIButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  fab: {
    position: 'absolute',
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 5,
  },
});

export default memo(SearchScreen);