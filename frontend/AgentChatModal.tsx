import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  Modal,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  useColorScheme,
  Image,
  Keyboard,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { useAction, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { useTheme } from '@/src/styles/theme';
import * as Haptics from 'expo-haptics';
import { CinemaMovieModal } from './modals/CinemaMovieModal';
import type { Doc } from '@/convex/_generated/dataModel';

type BaseMessage = {
  id: string;
  role: 'user' | 'assistant';
  timestamp: number;
};

interface TextMessage extends BaseMessage {
  kind: 'text';
  content: string;
}

interface ToolMessage extends BaseMessage {
  kind: 'tool';
  toolName: string;
  payload: any;
}

type Message = TextMessage | ToolMessage;

interface ToolResultDTO {
  toolCallId: string;
  toolName: string;
  input: any;
  output: any;
}

const truncateText = (value?: string, maxChars: number = 180) => {
  if (!value) return '';
  const trimmed = value.trim();
  if (trimmed.length <= maxChars) {
    return trimmed;
  }
  return `${trimmed.slice(0, maxChars - 1).trim()}…`;
};

const getPosterUrl = (tmdbPosterPath?: string | null, imageUrl?: string | null): string | null => {
  if (tmdbPosterPath) {
    return `https://image.tmdb.org/t/p/w500${tmdbPosterPath}`;
  }
  if (imageUrl) {
    return imageUrl;
  }
  return null;
};

const stripMarkdown = (text: string): string => {
  if (!text) return '';
  
  let cleaned = text;
  
  // Remove headers (# Header)
  cleaned = cleaned.replace(/^#{1,6}\s+(.+)$/gm, '$1');
  
  // Remove bold (**text** or __text__)
  cleaned = cleaned.replace(/\*\*(.+?)\*\*/g, '$1');
  cleaned = cleaned.replace(/__(.+?)__/g, '$1');
  
  // Remove italic (*text* or _text_)
  cleaned = cleaned.replace(/\*(.+?)\*/g, '$1');
  cleaned = cleaned.replace(/_(.+?)_/g, '$1');
  
  // Remove code (`text`)
  cleaned = cleaned.replace(/`(.+?)`/g, '$1');
  
  // Remove links ([text](url))
  cleaned = cleaned.replace(/\[(.+?)\]\(.+?\)/g, '$1');
  
  // Remove strikethrough (~~text~~)
  cleaned = cleaned.replace(/~~(.+?)~~/g, '$1');
  
  // Remove list markers (- item or * item)
  cleaned = cleaned.replace(/^[\s]*[-*+]\s+(.+)$/gm, '$1');
  
  // Remove numbered list markers (1. item)
  cleaned = cleaned.replace(/^\d+\.\s+(.+)$/gm, '$1');
  
  // Remove horizontal rules (--- or ***)
  cleaned = cleaned.replace(/^[-*]{3,}$/gm, '');
  
  // Remove blockquotes (> text)
  cleaned = cleaned.replace(/^>\s+(.+)$/gm, '$1');
  
  return cleaned.trim();
};

interface AgentChatModalProps {
  visible: boolean;
  onClose: () => void;
  userLocation?: {
    latitude: number;
    longitude: number;
  } | null;
}

export function AgentChatModal({ visible, onClose, userLocation }: AgentChatModalProps) {
  const theme = useTheme();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const insets = useSafeAreaInsets();

  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [threadId, setThreadId] = useState<string | null>(null);
  const scrollViewRef = useRef<ScrollView>(null);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  const baseInputPaddingBottom = Math.max(12, insets.bottom + (Platform.OS === 'ios' ? 6 : 4));
  const inputPaddingBottom = isKeyboardVisible ? 12 : baseInputPaddingBottom;
  const messagesBottomPadding = (isKeyboardVisible ? 24 : inputPaddingBottom + 40);
  const keyboardAvoidingOffset = Platform.OS === 'ios' ? insets.bottom + 20 : 0;

  // Modal state
  const [selectedMovieTitle, setSelectedMovieTitle] = useState<string | null>(null);
  const [selectedCinemaName, setSelectedCinemaName] = useState<string | null>(null);
  const [modalView, setModalView] = useState<'movie' | 'cinema'>('movie');
  const [isDetailModalVisible, setIsDetailModalVisible] = useState(false);

  const startConversation = useAction(api.agentActions.startConversation);
  const sendMessage = useAction(api.agentActions.sendMessage);

  // Fetch movie/cinema data for modal
  const selectedMovie = useQuery(
    api.movies.getByTitle,
    selectedMovieTitle ? { title: selectedMovieTitle } : 'skip'
  );
  const selectedCinema = useQuery(
    api.cinemas.getByName,
    selectedCinemaName ? { name: selectedCinemaName } : 'skip'
  );
  const selectedCinemaShowings = useQuery(
    api.cinemas.getShowings,
    selectedCinema?._id ? { cinemaId: selectedCinema._id } : 'skip'
  );

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, () => setIsKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setIsKeyboardVisible(false));

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (visible && messages.length === 0) {
      // Show welcome message when modal opens
      setMessages([
        {
          id: 'welcome',
          role: 'assistant',
          kind: 'text',
          content: 'Γεια σου! 👋 Είμαι ο Ποπ. Πώς μπορώ να σε βοηθήσω;',
          timestamp: Date.now(),
        },
      ]);
    }
  }, [visible]);

  useEffect(() => {
    // Auto-scroll to bottom when new messages arrive
    if (messages.length > 0) {
      setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }, 100);
    }
  }, [messages]);

  const buildToolMessages = useCallback((toolResults?: ToolResultDTO[]) => {
    if (!toolResults?.length) {
      return [];
    }
    const timestamp = Date.now();
    // Only create tool messages for tools we know how to render
    const supportedTools = ['listNearbyShowings', 'searchMovies'];
    return toolResults
      .filter((toolResult) => supportedTools.includes(toolResult.toolName))
      .map((toolResult, index) => ({
        id: `tool-${toolResult.toolCallId}-${timestamp + index}`,
        role: 'assistant' as const,
        kind: 'tool' as const,
        toolName: toolResult.toolName,
        payload: toolResult.output,
        timestamp: timestamp + index,
      }));
  }, []);

  const appendAssistantResponse = useCallback(
    (responseText: string | undefined, toolResults?: ToolResultDTO[]) => {
      const trimmed = responseText?.trim();
      const toolMessages = buildToolMessages(toolResults);
      setMessages((prev) => {
        const next = [...prev];
        if (!toolMessages.length && trimmed) {
          next.push({
            id: `assistant-${Date.now()}`,
            role: 'assistant',
            kind: 'text',
            content: trimmed,
            timestamp: Date.now(),
          });
        }
        if (toolMessages.length) {
          next.push(...toolMessages);
        }
        return next;
      });
    },
    [buildToolMessages],
  );

  const handleSend = useCallback(async () => {
    if (!inputText.trim() || isLoading) return;

    const userMessage = inputText.trim();
    setInputText('');
    setIsLoading(true);

    if (Platform.OS === 'ios') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }

    // Add user message to UI
    const newUserMessage: TextMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      kind: 'text',
      content: userMessage,
      timestamp: Date.now(),
    };
    setMessages((prev) => [...prev, newUserMessage]);

    try {
      if (!threadId) {
        // Start new conversation
        const result = await startConversation({
          initialMessage: userMessage,
          userLocation: userLocation || undefined,
        });
        setThreadId(result.threadId);
        
        appendAssistantResponse(result.response, result.toolResults);
      } else {
        // Continue existing conversation
        const result = await sendMessage({
          threadId,
          message: userMessage,
          userLocation: userLocation || undefined,
        });
        
        appendAssistantResponse(result.response, result.toolResults);
      }
    } catch (error) {
      console.error('Error sending message:', error);
      const errorMessage: TextMessage = {
        id: `error-${Date.now()}`,
        role: 'assistant',
        kind: 'text',
        content: 'Συγγνώμη, κάτι πήγε στραβά. Παρακαλώ δοκίμασε ξανά.\n\nSorry, something went wrong. Please try again.',
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
    }
  }, [appendAssistantResponse, inputText, isLoading, threadId, userLocation, startConversation, sendMessage]);

  const handleClose = useCallback(() => {
    if (Platform.OS === 'ios') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    onClose();
  }, [onClose]);

  const handleNewChat = useCallback(() => {
    if (Platform.OS === 'ios') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    setMessages([
      {
        id: 'welcome-new',
        role: 'assistant',
        kind: 'text',
        content: 'Γεια σου! 👋 Είμαι ο Ποπ. Πώς μπορώ να σε βοηθήσω;',
        timestamp: Date.now(),
      },
    ]);
    setThreadId(null);
    setInputText('');
  }, []);

  const handleMoviePress = useCallback((movieTitle: string) => {
    if (Platform.OS === 'ios') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    setSelectedMovieTitle(movieTitle);
    setModalView('movie');
    setIsDetailModalVisible(true);
  }, []);

  const handleCinemaPress = useCallback((cinemaName: string) => {
    if (Platform.OS === 'ios') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    setSelectedCinemaName(cinemaName);
    setModalView('cinema');
    setIsDetailModalVisible(true);
  }, []);

  const handleCloseDetailModal = useCallback(() => {
    setIsDetailModalVisible(false);
    setSelectedMovieTitle(null);
    setSelectedCinemaName(null);
  }, []);

  const renderToolMessage = useCallback(
    (message: ToolMessage) => {
      const renderNearbyCinemas = () => {
        const cinemas = Array.isArray(message.payload?.cinemas)
          ? message.payload.cinemas
          : [];
        if (!cinemas.length) {
          return (
            <Text style={[styles.messageText, { color: theme.text }]}>
              {message.payload?.message ||
                'Δεν εντοπίσαμε κοντινούς κινηματογράφους για τα φίλτρα σου.'}
            </Text>
          );
        }

        return cinemas.slice(0, 5).map((cinema: any, index: number) => {
          const movies = Array.isArray(cinema.movies) ? cinema.movies : [];
          const featuredMovies = movies.slice(0, 3);

          return (
            <TouchableOpacity
              key={`${message.id}-cinema-${index}`}
              style={[
                styles.structuredItem,
                {
                  backgroundColor: theme.cardBackground,
                },
              ]}
              onPress={() => handleCinemaPress(cinema.cinemaName)}
              activeOpacity={0.7}
            >
              <View>
                <Text style={[styles.cinemaName, { color: theme.text }]}>
                  {cinema.cinemaName}
                </Text>
                {cinema.cinemaAddress ? (
                  <Text style={[styles.cinemaAddress, { color: theme.subText }]}>
                    {cinema.cinemaAddress}
                  </Text>
                ) : null}
              </View>
              {featuredMovies.length > 0 && (
                <View
                  style={[
                    styles.movieListContainer,
                    { borderTopColor: theme.border },
                  ]}
                >
                  {featuredMovies.map((movie: any, movieIndex: number) => {
                const showtimes = Array.isArray(movie.showtimes)
                  ? movie.showtimes.slice(0, 2).join(' • ')
                  : '';
                const rowText = truncateText(
                  showtimes ? `${movie.title} • ${showtimes}` : movie.title,
                  80,
                );
                const posterUrl = getPosterUrl(movie.tmdbPosterPath, movie.imageUrl);
                return (
                  <TouchableOpacity
                    key={`${message.id}-movie-${movieIndex}`}
                    style={styles.cinemaMovieRow}
                    onPress={() => handleMoviePress(movie.title)}
                    activeOpacity={0.7}
                  >
                    {posterUrl ? (
                      <Image
                        source={{ uri: posterUrl }}
                        style={styles.cinemaMoviePoster}
                        resizeMode="cover"
                      />
                    ) : (
                      <View style={[styles.cinemaMoviePosterPlaceholder, { backgroundColor: theme.secondaryBackground }]}>
                        <MaterialIcons name="movie" size={20} color={theme.mutedText} />
                      </View>
                    )}
                    <View style={styles.cinemaMovieInfo}>
                      <Text
                        style={[styles.cinemaMovieTitle, { color: theme.text }]}
                        numberOfLines={1}
                      >
                        {movie.title}
                      </Text>
                      {showtimes ? (
                        <Text
                          style={[styles.cinemaMovieShowtimes, { color: theme.subText }]}
                          numberOfLines={1}
                        >
                          {showtimes}
                        </Text>
                      ) : null}
                    </View>
                  </TouchableOpacity>
                );
              })}
                </View>
              )}
              {movies.length > featuredMovies.length ? (
                <Text
                  style={[
                    styles.moreLabel,
                    { color: theme.primary, borderTopColor: theme.border },
                  ]}
                >
                  {`+${movies.length - featuredMovies.length} ακόμη προβολές`}
                </Text>
              ) : null}
            </TouchableOpacity>
          );
        });
      };

      const renderMovieResults = () => {
        const movies = Array.isArray(message.payload?.results)
          ? message.payload.results
          : [];
        if (!movies.length) {
          return (
            <Text style={[styles.messageText, { color: theme.text }]}>
              {message.payload?.message ||
                'Δεν βρέθηκαν ταινίες για τα συγκεκριμένα κριτήρια.'}
            </Text>
          );
        }

        return movies.slice(0, 5).map((movie: any, index: number) => {
          const showings = Array.isArray(movie.showings) ? movie.showings : [];
          const showtimePreview = showings
            .map((showing: any) => {
              const times = Array.isArray(showing.showtimes)
                ? showing.showtimes.slice(0, 2).join(', ')
                : '';
              return `${showing.cinemaName || 'Cinema'}${times ? `: ${times}` : ''}`;
            })
            .filter(Boolean)
            .slice(0, 2)
            .join('\n');

          const genres = Array.isArray(movie.genres)
            ? movie.genres.slice(0, 3)
            : [];
          const overview = truncateText(movie.overview, 120);
          const posterUrl = getPosterUrl(movie.tmdbPosterPath, movie.imageUrl);
          const showtimeEntries = showings.slice(0, 2).map((showing: any, idx: number) => ({
            id: `${movie.id || movie.title}-showing-${idx}`,
            cinemaName: showing.cinemaName || showing.cinema?.name || 'Cinema',
            showtimes: Array.isArray(showing.showtimes) ? showing.showtimes.slice(0, 3) : [],
          }));

          return (
            <TouchableOpacity
              key={`${message.id}-movie-result-${index}`}
              style={[
                styles.movieCard,
                {
                  backgroundColor: theme.cardBackground,
                  borderColor: theme.border,
                },
              ]}
              onPress={() => handleMoviePress(movie.title)}
              activeOpacity={0.7}
            >
              {posterUrl ? (
                <Image
                  source={{ uri: posterUrl }}
                  style={styles.moviePoster}
                  resizeMode="cover"
                />
              ) : (
                <View style={[styles.moviePosterPlaceholder, { backgroundColor: theme.secondaryBackground }]}>
                  <MaterialIcons name="movie" size={40} color={theme.mutedText} />
                </View>
              )}
              <View style={styles.movieCardContent}>
                <View style={styles.movieCardHeader}>
                  <Text style={[styles.movieCardTitle, { color: theme.text }]} numberOfLines={2}>
                    {movie.title}
                  </Text>
                  {movie.rating ? (
                    <View style={[styles.ratingBadge, { backgroundColor: theme.primary }]}>
                      <Text style={styles.ratingBadgeText}>{movie.rating}</Text>
                    </View>
                  ) : null}
                </View>
                {genres.length > 0 ? (
                  <View style={styles.genreRow}>
                    {genres.map((genre: string, genreIndex: number) => (
                      <View
                        key={`${message.id}-${genre}-${genreIndex}`}
                        style={[
                          styles.genreChip,
                          { backgroundColor: theme.secondaryBackground },
                        ]}
                      >
                        <Text style={[styles.genreText, { color: theme.subText }]} numberOfLines={1}>
                          {genre}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
                {overview ? (
                  <Text
                    style={[styles.movieCardOverview, { color: theme.text }]}
                    numberOfLines={3}
                  >
                    {overview}
                  </Text>
                ) : null}
                {showtimeEntries.length ? (
                  <View style={styles.movieShowtimeList}>
                    {showtimeEntries.map((entry: { id: string; cinemaName: string; showtimes: string[] }) => (
                      <View key={entry.id} style={styles.movieShowtimeRow}>
                        <MaterialIcons
                          name="place"
                          size={14}
                          color={theme.primary}
                          style={styles.movieShowtimeIcon}
                        />
                        <View style={styles.movieShowtimeInfo}>
                          <Text
                            style={[styles.movieShowtimeCinema, { color: theme.text }]}
                            numberOfLines={1}
                          >
                            {entry.cinemaName}
                          </Text>
                          {entry.showtimes.length ? (
                            <Text
                              style={[styles.movieShowtimeTimes, { color: theme.subText }]}
                              numberOfLines={1}
                            >
                              {entry.showtimes.join(' • ')}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    ))}
                  </View>
                ) : showtimePreview ? (
                  <View style={styles.showtimeRow}>
                    <MaterialIcons name="schedule" size={14} color={theme.primary} />
                    <Text
                      style={[styles.showtimeText, { color: theme.subText }]}
                      numberOfLines={2}
                    >
                      {showtimePreview}
                    </Text>
                  </View>
                ) : null}
              </View>
            </TouchableOpacity>
          );
        });
      };

      const renderHorizontalList = (items: React.ReactNode[]) => (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.horizontalList}
        >
          {items.length ? (
            items
          ) : (
            <View
              style={[
                styles.structuredItem,
                {
                  backgroundColor: theme.cardBackground,
                  width: 260,
                  justifyContent: 'center',
                },
              ]}
            >
              <Text style={[styles.messageText, { color: theme.subText }]}>
                Δεν υπάρχουν διαθέσιμα δεδομένα.
              </Text>
            </View>
          )}
        </ScrollView>
      );

      const cards =
        message.toolName === 'listNearbyShowings'
          ? renderNearbyCinemas()
          : renderMovieResults();

      return (
        <View key={message.id} style={styles.toolMessageWrapper}>
          {message.payload?.message ? (
            <View
              style={[
                styles.messageBubble,
                styles.assistantMessage,
                {
                  backgroundColor: theme.cardBackground,
                  alignSelf: 'flex-start',
                },
              ]}
            >
              <Text style={[styles.messageText, { color: theme.text }]}>
                {stripMarkdown(message.payload.message)}
              </Text>
            </View>
          ) : null}
          <View
            style={[
              styles.toolMessageContainer,
              { backgroundColor: 'transparent' },
            ]}
          >
            {renderHorizontalList(cards)}
          </View>
        </View>
      );
    },
    [theme, handleMoviePress, handleCinemaPress],
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleClose}
    >
      <SafeAreaView
        edges={['top', 'left', 'right']}
        style={[styles.container, { backgroundColor: theme.background }]}
      >
        {/* Header */}
        <View style={[styles.header, { backgroundColor: theme.secondaryBackground, borderBottomColor: theme.border }]}>
          <View style={styles.headerLeft}>
            <MaterialIcons name="auto-awesome" size={24} color={theme.primary} />
            <Text style={[styles.headerTitle, { color: theme.text }]}>Movie Assistant</Text>
          </View>
          <View style={styles.headerRight}>
            <TouchableOpacity onPress={handleNewChat} style={styles.headerButton}>
              <MaterialIcons name="refresh" size={24} color={theme.text} />
            </TouchableOpacity>
            <TouchableOpacity onPress={handleClose} style={styles.headerButton}>
              <MaterialIcons name="close" size={24} color={theme.text} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Messages */}
        <ScrollView
          ref={scrollViewRef}
          style={styles.messagesContainer}
          contentContainerStyle={[
            styles.messagesContent,
            { paddingBottom: messagesBottomPadding },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {messages.map((message) => {
            if (message.kind === 'tool') {
              const toolElement = renderToolMessage(message);
              return toolElement ? <React.Fragment key={message.id}>{toolElement}</React.Fragment> : null;
            }
            return (
              <View
                key={message.id}
                style={[
                  styles.messageBubble,
                  message.role === 'user' ? styles.userMessage : styles.assistantMessage,
                  {
                    backgroundColor:
                      message.role === 'user'
                        ? theme.primary
                        : theme.cardBackground,
                    alignSelf: message.role === 'user' ? 'flex-end' : 'flex-start',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.messageText,
                    {
                      color: message.role === 'user' ? '#ffffff' : theme.text,
                    },
                  ]}
                >
                  {message.role === 'assistant' ? stripMarkdown(message.content) : message.content}
                </Text>
              </View>
            );
          })}
          {isLoading && (
            <View style={[styles.loadingBubble, { backgroundColor: theme.cardBackground }]}>
              <ActivityIndicator size="small" color={theme.primary} />
              <Text style={[styles.loadingText, { color: theme.subText }]}>Σκέφτομαι...</Text>
            </View>
          )}
        </ScrollView>

        {/* Input */}
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={keyboardAvoidingOffset}
        >
          <View
            style={[
              styles.inputContainer,
              {
                backgroundColor: theme.secondaryBackground,
                borderTopColor: theme.border,
                paddingBottom: inputPaddingBottom,
              },
            ]}
          >
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: theme.cardBackground,
                  color: theme.text,
                  borderColor: theme.border,
                },
              ]}
              placeholder="Ρώτα για ταινίες και σινεμά..."
              placeholderTextColor={theme.mutedText}
              value={inputText}
              onChangeText={setInputText}
              onSubmitEditing={handleSend}
              returnKeyType="send"
              multiline
              maxLength={500}
              editable={!isLoading}
            />
            <TouchableOpacity
              onPress={handleSend}
              disabled={!inputText.trim() || isLoading}
              style={[
                styles.sendButton,
                {
                  backgroundColor: inputText.trim() && !isLoading ? theme.primary : theme.border,
                },
              ]}
            >
              <MaterialIcons
                name="send"
                size={20}
                color={inputText.trim() && !isLoading ? '#ffffff' : theme.mutedText}
              />
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
      <CinemaMovieModal
        selectedCinema={selectedCinema || null}
        selectedMovie={selectedMovie || null}
        showings={selectedCinemaShowings}
        modalView={modalView}
        visible={
          isDetailModalVisible &&
          ((modalView === 'movie' && selectedMovie !== undefined) ||
            (modalView === 'cinema' && selectedCinema !== undefined))
        }
        onClose={handleCloseDetailModal}
        onBackToMovies={handleCloseDetailModal}
        showMovieDetails={true}
        showVenueActions={true}
      />
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerButton: {
    padding: 4,
  },
  messagesContainer: {
    flex: 1,
  },
  messagesContent: {
    padding: 16,
    gap: 12,
  },
  messageBubble: {
    maxWidth: '80%',
    padding: 12,
    borderRadius: 16,
    marginVertical: 4,
  },
  userMessage: {
    borderBottomRightRadius: 4,
  },
  assistantMessage: {
    borderBottomLeftRadius: 4,
  },
  messageText: {
    fontSize: 15,
    lineHeight: 20,
  },
  loadingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    padding: 12,
    borderRadius: 16,
    borderBottomLeftRadius: 4,
    gap: 8,
    marginVertical: 4,
  },
  loadingText: {
    fontSize: 14,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    paddingTop: 12,
    gap: 8,
    borderTopWidth: 1,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 100,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    borderWidth: 1,
    fontSize: 15,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolMessageContainer: {
    alignSelf: 'stretch',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 16,
    marginVertical: 4,
    gap: 8,
    marginHorizontal: -16,
  },
  toolMessageWrapper: {
    gap: 8,
    alignSelf: 'stretch',
  },
  horizontalList: {
    gap: 12,
    paddingVertical: 4,
  },
  structuredItem: {
    borderRadius: 16,
    padding: 16,
    marginTop: 8,
    gap: 8,
    width: 300,
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  cinemaName: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
    lineHeight: 22,
  },
  cinemaAddress: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 8,
  },
  movieListContainer: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    gap: 4,
  },
  cinemaMovieRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  cinemaMoviePoster: {
    width: 50,
    height: 75,
    borderRadius: 8,
    backgroundColor: '#f0f0f0',
  },
  cinemaMoviePosterPlaceholder: {
    width: 50,
    height: 75,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cinemaMovieInfo: {
    flex: 1,
    gap: 4,
  },
  cinemaMovieTitle: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 18,
  },
  cinemaMovieShowtimes: {
    fontSize: 12,
    lineHeight: 16,
  },
  movieRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  movieRowIcon: {
    marginTop: 3,
  },
  movieRowText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  movieTitle: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 22,
    marginBottom: 4,
  },
  movieShowtimes: {
    fontSize: 13,
    marginTop: 4,
    lineHeight: 18,
  },
  movieGenres: {
    fontSize: 13,
  },
  movieOverview: {
    fontSize: 13,
    marginTop: 10,
    lineHeight: 20,
  },
  moreLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  genericPayloadText: {
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace' }),
    fontSize: 12,
    marginTop: 4,
    minWidth: 240,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 6,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  badge: {
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignSelf: 'flex-start',
    minWidth: 50,
    alignItems: 'center',
  },
  badgeText: {
    fontSize: 12,
    color: '#ffffff',
    fontWeight: '700',
  },
  genreRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
    marginBottom: 4,
  },
  genreChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  genreText: {
    fontSize: 12,
    fontWeight: '500',
  },
  movieCard: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
    marginTop: 8,
    gap: 12,
    width: 320,
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  moviePoster: {
    width: 100,
    height: 150,
    borderRadius: 12,
    backgroundColor: '#f0f0f0',
  },
  moviePosterPlaceholder: {
    width: 100,
    height: 150,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  movieCardContent: {
    flex: 1,
    gap: 8,
  },
  movieCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  movieCardTitle: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 22,
    flex: 1,
  },
  ratingBadge: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    minWidth: 40,
    alignItems: 'center',
  },
  ratingBadgeText: {
    fontSize: 12,
    color: '#ffffff',
    fontWeight: '700',
  },
  movieCardOverview: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 4,
  },
  showtimeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: 8,
  },
  showtimeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
  },
  movieShowtimeList: {
    marginTop: 8,
    gap: 8,
  },
  movieShowtimeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  movieShowtimeIcon: {
    marginTop: 2,
  },
  movieShowtimeInfo: {
    flex: 1,
    gap: 2,
  },
  movieShowtimeCinema: {
    fontSize: 13,
    fontWeight: '600',
  },
  movieShowtimeTimes: {
    fontSize: 12,
  },
});

