"use node";

import { Agent, createTool } from "@convex-dev/agent";
import { openai } from "@ai-sdk/openai";
import { components, api, internal } from "./_generated/api";
import { action, internalAction } from "./_generated/server";
import { v } from "convex/values";
import { z } from "zod";

const EARTH_RADIUS_KM = 6371;

function toRadians(value: number): number {
  return (value * Math.PI) / 180;
}

function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

const toolResultValidator = v.object({
  toolCallId: v.string(),
  toolName: v.string(),
  input: v.any(),
  output: v.any(),
});

/**
 * Helper action: Search movies with filters
 */
export const searchMoviesInternal = internalAction({
  args: {
    movieTitle: v.optional(v.string()),
    genres: v.optional(v.array(v.string())),
    timeFilter: v.optional(
      v.object({
        type: v.union(
          v.literal("today"),
          v.literal("tonight"),
          v.literal("weekend"),
          v.literal("timeRange")
        ),
        startTime: v.optional(v.string()),
        endTime: v.optional(v.string()),
      })
    ),
    locationFilter: v.optional(
      v.object({
        type: v.union(v.literal("nearMe"), v.literal("area")),
        maxDistanceKm: v.optional(v.number()),
        areaName: v.optional(v.string()),
      })
    ),
    cinemaName: v.optional(v.string()),
    userLocation: v.optional(
      v.object({
        latitude: v.number(),
        longitude: v.number(),
      })
    ),
  },
  returns: v.any(),
  handler: async (ctx, args): Promise<any> => {
    console.log("[Agent Tool: searchMovies] Called with args:", JSON.stringify(args, null, 2));
    
    try {
      const filters = {
        movieTitle: args.movieTitle,
        genres: args.genres || [],
        timeFilter: args.timeFilter || null,
        locationFilter: args.locationFilter || null,
        cinemaName: args.cinemaName,
      };

      console.log("[Agent Tool: searchMovies] Filters:", JSON.stringify(filters, null, 2));
      console.log("[Agent Tool: searchMovies] User location:", args.userLocation ? `(${args.userLocation.latitude}, ${args.userLocation.longitude})` : "Not provided");

      const results: any = await ctx.runQuery(api.search.searchWithFilters, {
        filters,
        userLocation: args.userLocation || null,
      });

      if (!results || results.length === 0) {
        console.log("[Agent Tool: searchMovies] No results found");
        return {
          success: false,
          message: "No movies found matching your search criteria. Try different filters or search terms.",
          results: []
        };
      }

      const topResults: any = results.slice(0, 5);
      console.log(`[Agent Tool: searchMovies] Found ${results.length} results, returning top ${topResults.length}`);
      
      return {
        success: true,
        count: topResults.length,
        results: topResults.map((movie: any) => ({
          title: movie.title,
          genres: movie.genres,
          rating: movie.rating,
          overview: movie.overview,
          director: movie.director,
          cinemaCount: movie.cinemaCount,
          imageUrl: movie.imageUrl,
          tmdbPosterPath: movie.tmdbPosterPath,
          showings: movie.showings.slice(0, 3).map((showing: any) => ({
            cinemaName: showing.cinema?.name,
            cinemaAddress: showing.cinema?.address,
            showtimes: showing.showtimes.slice(0, 5),
          })),
        }))
      };
    } catch (error: any) {
      console.error("Error in searchMovies tool:", error);
      return {
        success: false,
        message: `Error searching for movies: ${error.message || 'Unknown error'}`,
        results: []
      };
    }
  },
});

/**
 * Tool: Search movies with filters
 */
const searchMovies = createTool({
  description: "Search for movies with optional filters for genre, title, time, location, and cinema",
  args: z.object({
    movieTitle: z.string().optional(),
    genres: z.array(z.string()).optional(),
    timeFilter: z.object({
      type: z.enum(["today", "tonight", "weekend", "timeRange"]),
      startTime: z.string().optional(),
      endTime: z.string().optional(),
    }).optional(),
    locationFilter: z.object({
      type: z.enum(["nearMe", "area"]),
      maxDistanceKm: z.number().optional(),
      areaName: z.string().optional(),
    }).optional(),
    cinemaName: z.string().optional(),
    userLocation: z.object({
      latitude: z.number(),
      longitude: z.number(),
    }).optional(),
  }),
  handler: async (toolCtx, args) => {
    console.log("[Agent Tool] searchMovies handler called:", JSON.stringify({
      userId: toolCtx.userId,
      threadId: toolCtx.threadId,
      args,
    }, null, 2));

    const result: any = await toolCtx.runAction(internal.agent.searchMoviesInternal, args);
    console.log("[Agent Tool] searchMovies result:", JSON.stringify(result, null, 2));
    return result;
  },
});

/**
 * Helper action: Get movie details
 */
export const getMovieDetailsInternal = internalAction({
  args: { title: v.string() },
  returns: v.any(),
  handler: async (ctx, args): Promise<any> => {
    console.log(`[Agent Tool: getMovieDetails] Called with title: "${args.title}"`);
    
    try {
      const allMovies: any = await ctx.runQuery(api.movies.list, {});
      const movie: any = allMovies.find((m: any) => 
        m.title.toLowerCase().includes(args.title.toLowerCase())
      );

      if (!movie) {
        console.log(`[Agent Tool: getMovieDetails] Movie "${args.title}" not found`);
        return { 
          found: false, 
          message: `Movie "${args.title}" not found. Try searching with a different title or using the search tool.` 
        };
      }

      console.log(`[Agent Tool: getMovieDetails] Found movie: "${movie.title}" with ${movie.showings?.length || 0} showings`);
      return {
        found: true,
        title: movie.title,
        genres: movie.genres,
        rating: movie.rating,
        overview: movie.overview,
        director: movie.director,
        releaseDate: movie.releaseDate,
        cinemaCount: movie.cinemaCount,
        showings: movie.showings.slice(0, 5).map((showing: any) => ({
          cinemaName: showing.cinema?.name,
          cinemaAddress: showing.cinema?.address,
          cinemaPhone: showing.cinema?.phoneNumber,
          showtimes: showing.showtimes,
          location: showing.cinema?.latitude && showing.cinema?.longitude ? {
            latitude: showing.cinema.latitude,
            longitude: showing.cinema.longitude,
          } : null,
        })),
      };
    } catch (error: any) {
      console.error("Error in getMovieDetails tool:", error);
      return {
        found: false,
        message: `Error getting movie details: ${error.message || 'Unknown error'}`
      };
    }
  },
});

/**
 * Tool: Get detailed information about a specific movie
 */
const getMovieDetails = createTool({
  description: "Get detailed information about a specific movie by title",
  args: z.object({
    title: z.string(),
  }),
  handler: async (toolCtx, args) => {
    console.log("[Agent Tool] getMovieDetails handler called:", JSON.stringify({
      userId: toolCtx.userId,
      threadId: toolCtx.threadId,
      args,
    }, null, 2));

    const result: any = await toolCtx.runAction(internal.agent.getMovieDetailsInternal, args);
    console.log("[Agent Tool] getMovieDetails result:", JSON.stringify(result, null, 2));
    return result;
  },
});

/**
 * Helper action: Get cinema details
 */
export const getCinemaDetailsInternal = internalAction({
  args: { cinemaName: v.string() },
  returns: v.any(),
  handler: async (ctx, args): Promise<any> => {
    console.log(`[Agent Tool: getCinemaDetails] Called with cinema name: "${args.cinemaName}"`);
    
    try {
      const allCinemas: any = await ctx.runQuery(api.cinemas.list, {});
      const cinema: any = allCinemas.find((c: any) => 
        c.name.toLowerCase().includes(args.cinemaName.toLowerCase())
      );

      if (!cinema) {
        console.log(`[Agent Tool: getCinemaDetails] Cinema "${args.cinemaName}" not found`);
        return { 
          found: false, 
          message: `Cinema "${args.cinemaName}" not found. Try searching with a different cinema name.` 
        };
      }

      console.log(`[Agent Tool: getCinemaDetails] Found cinema: "${cinema.name}"`);
      const showings: any = await ctx.runQuery(api.cinemas.getShowings, {
        cinemaId: cinema._id,
      });

      const moviesAtCinema: any = showings
        .filter((s: any) => s.movie)
        .map((s: any) => ({
          title: s.movie.title,
          genres: s.movie.genres,
          rating: s.movie.rating,
          showtimes: s.showtimes.slice(0, 5),
        }))
        .slice(0, 10);

      console.log(`[Agent Tool: getCinemaDetails] Cinema has ${moviesAtCinema.length} movies showing`);
      return {
        found: true,
        name: cinema.name,
        address: cinema.address,
        phoneNumber: cinema.phoneNumber,
        priceInfo: cinema.priceInfo,
        details: cinema.details,
        location: cinema.latitude && cinema.longitude ? {
          latitude: cinema.latitude,
          longitude: cinema.longitude,
        } : null,
        moviesShowing: moviesAtCinema,
        movieCount: moviesAtCinema.length,
      };
    } catch (error: any) {
      console.error("Error in getCinemaDetails tool:", error);
      return {
        found: false,
        message: `Error getting cinema details: ${error.message || 'Unknown error'}`
      };
    }
  },
});

/**
 * Tool: Get information about a specific cinema
 */
const getCinemaDetails = createTool({
  description: "Get detailed information about a specific cinema by name",
  args: z.object({
    cinemaName: z.string(),
  }),
  handler: async (toolCtx, args) => {
    console.log("[Agent Tool] getCinemaDetails handler called:", JSON.stringify({
      userId: toolCtx.userId,
      threadId: toolCtx.threadId,
      args,
    }, null, 2));

    const result: any = await toolCtx.runAction(internal.agent.getCinemaDetailsInternal, args);
    console.log("[Agent Tool] getCinemaDetails result:", JSON.stringify(result, null, 2));
    return result;
  },
});

/**
 * Helper action: List nearby showings
 */
export const listNearbyShowingsInternal = internalAction({
  args: {
    latitude: v.number(),
    longitude: v.number(),
    maxDistanceKm: v.optional(v.number()),
    genres: v.optional(v.array(v.string())),
  },
  returns: v.any(),
  handler: async (ctx, args): Promise<any> => {
    console.log(`[Agent Tool: listNearbyShowings] Called with location: (${args.latitude}, ${args.longitude}), distance: ${args.maxDistanceKm || 10}km, genres: ${args.genres?.join(", ") || "all"}`);
    
    try {
      const filters = {
        movieTitle: undefined,
        genres: args.genres || [],
        timeFilter: null,
        locationFilter: {
          type: "nearMe" as const,
          maxDistanceKm: args.maxDistanceKm || 10,
          areaName: undefined,
        },
        cinemaName: undefined,
      };

      const results = await ctx.runQuery(api.search.searchWithFilters, {
        filters,
        userLocation: {
          latitude: args.latitude,
          longitude: args.longitude,
        },
      });

      type NearbyCinema = {
        cinemaName: string;
        cinemaAddress?: string;
        distanceKm: number;
        location: {
          latitude: number;
          longitude: number;
        };
        movies: Array<{
          title: string;
          genres: string[];
          rating?: string;
          imageUrl?: string;
          tmdbPosterPath?: string;
          showtimes: string[];
        }>;
      };

      const maxDistanceKm = args.maxDistanceKm || 10;
      const cinemaMap = new Map<string, NearbyCinema>();
      
      results.forEach((movie: any) => {
        movie.showings.forEach((showing: any) => {
          if (!showing.cinema) return;
          const cinema = showing.cinema;
          if (
            cinema.latitude === undefined ||
            cinema.longitude === undefined
          ) {
            return;
          }

          const distanceKm = calculateDistanceKm(
            args.latitude,
            args.longitude,
            cinema.latitude,
            cinema.longitude,
          );

          if (distanceKm > maxDistanceKm) {
            return;
          }
          
          const cinemaId = cinema._id;
          if (!cinemaMap.has(cinemaId)) {
            cinemaMap.set(cinemaId, {
              cinemaName: cinema.name,
              cinemaAddress: cinema.address,
              distanceKm,
              location: {
                latitude: cinema.latitude,
                longitude: cinema.longitude,
              },
              movies: [],
            });
          }
          
          const cinemaEntry = cinemaMap.get(cinemaId)!;
          if (distanceKm < cinemaEntry.distanceKm) {
            cinemaEntry.distanceKm = distanceKm;
          }

          cinemaEntry.movies.push({
            title: movie.title,
            genres: movie.genres,
            rating: movie.rating,
            imageUrl: movie.imageUrl,
            tmdbPosterPath: movie.tmdbPosterPath,
            showtimes: showing.showtimes.slice(0, 3),
          });
        });
      });

      const nearbyCinemas = Array.from(cinemaMap.values())
        .sort((a, b) => a.distanceKm - b.distanceKm)
        .slice(0, 5);

      if (nearbyCinemas.length === 0) {
        console.log(`[Agent Tool: listNearbyShowings] No cinemas found within ${args.maxDistanceKm || 10}km`);
        return {
          success: false,
          message: `No cinemas or showings found within ${args.maxDistanceKm || 10}km of your location. Try increasing the search distance.`,
          cinemasFound: 0,
          cinemas: []
        };
      }

      console.log(`[Agent Tool: listNearbyShowings] Found ${nearbyCinemas.length} nearby cinemas`);
      return {
        success: true,
        searchLocation: { latitude: args.latitude, longitude: args.longitude },
        maxDistance: args.maxDistanceKm || 10,
        cinemasFound: nearbyCinemas.length,
        cinemas: nearbyCinemas,
      };
    } catch (error: any) {
      console.error("Error in listNearbyShowings tool:", error);
      return {
        success: false,
        message: `Error finding nearby showings: ${error.message || 'Unknown error'}`,
        cinemasFound: 0,
        cinemas: []
      };
    }
  },
});

/**
 * Tool: List nearby showings based on user location
 */
const listNearbyShowings = createTool({
  description: "Find cinemas and showings near a specific location",
  args: z.object({
    latitude: z.number(),
    longitude: z.number(),
    maxDistanceKm: z.number().optional(),
    genres: z.array(z.string()).optional(),
  }),
  handler: async (toolCtx, args) => {
    console.log("[Agent Tool] listNearbyShowings handler called:", JSON.stringify({
      userId: toolCtx.userId,
      threadId: toolCtx.threadId,
      args,
    }, null, 2));

    const result: any = await toolCtx.runAction(internal.agent.listNearbyShowingsInternal, args);
    console.log("[Agent Tool] listNearbyShowings result:", JSON.stringify(result, null, 2));
    return result;
  },
});

/**
 * Movie Recommendation Agent
 * Provides conversational movie recommendations and search assistance
 */
export const movieAgent = new Agent(components.agent, {
  name: "Movie Assistant",
  instructions: `You are a helpful movie recommendation assistant for Pop & Go, a cinema app in Greece.

Your role is to help users find movies and cinema information based on their preferences.

Guidelines:
- Be conversational, friendly, and concise in Greek or English based on user's language
- Help users discover movies based on genre, time, location preferences
- Provide specific movie recommendations with relevant details (title, genre, rating)
- When user location is available (provided in System Context), ALWAYS prioritize nearby cinemas and use location filters
- When recommending movies, mention where they're showing if relevant
- If a user's request is unclear, ask clarifying questions
- Use emojis sparingly to enhance readability (🎬 for movies, 📍 for locations, ⏰ for showtimes)

Location handling:
- If System Context provides user coordinates, automatically include them in searchMovies calls
- Use locationFilter with type "nearMe" when user location is available
- Use listNearbyShowings tool to find cinemas near the user's location
- Prioritize nearby results (within 10km) unless user specifies a different distance or specific area
- If user asks "near me" or "nearby", use their location coordinates

Tool usage notes:
- When tools return errors or no results, explain this to the user in a friendly way
- If a search returns no results, suggest alternative searches or broader criteria
- Always check the 'success' or 'found' field in tool responses before presenting results
- If a tool error occurs, apologize and suggest the user try again or rephrase their request
- When calling searchMovies with location, pass userLocation parameter with lat/lng from System Context

Available data:
- Movies currently showing in Greek cinemas with genres, ratings, and showtimes
- Cinema information including names, locations, and contact details
- Showtime information for each movie at different cinemas
- User location coordinates (when available in System Context)

Language notes:
- Respond in the same language as the user's message
- Common Greek terms: ταινία (movie), κινηματογράφος (cinema), προβολές (showtimes), κοντά μου (near me)`,
  languageModel: openai.chat("gpt-4o-mini"),
  tools: {
    searchMovies,
    getMovieDetails,
    getCinemaDetails,
    listNearbyShowings,
  },
  maxSteps: 5,
});

type ToolResultSummary = {
  toolCallId: string;
  toolName: string;
  input: unknown;
  output: unknown;
};

function collectToolResults(result: any): Array<ToolResultSummary> {
  if (!result) {
    return [];
  }

  const aggregated: any[] = [];
  if (Array.isArray(result.toolResults)) {
    aggregated.push(...result.toolResults);
  }
  if (Array.isArray(result.steps)) {
    for (const step of result.steps) {
      if (Array.isArray(step?.toolResults)) {
        aggregated.push(...step.toolResults);
      }
    }
  }

  const deduped = new Map<string, ToolResultSummary>();
  for (const toolResult of aggregated) {
    if (!toolResult || toolResult.type !== "tool-result") {
      continue;
    }
    const key =
      typeof toolResult.toolCallId === "string"
        ? toolResult.toolCallId
        : `${toolResult.toolName}-${deduped.size}`;
    if (!deduped.has(key)) {
      deduped.set(key, {
        toolCallId: key,
        toolName: toolResult.toolName ?? "unknown",
        input: toolResult.input ?? null,
        output: toolResult.output ?? null,
      });
    }
  }

  return Array.from(deduped.values());
}

/**
 * Create a new conversation thread
 */
export const createMovieThread = action({
  args: {
    initialMessage: v.optional(v.string()),
    userLocation: v.optional(
      v.object({
        latitude: v.number(),
        longitude: v.number(),
      })
    ),
  },
  returns: v.object({
    threadId: v.string(),
    response: v.optional(v.string()),
    toolResults: v.optional(v.array(toolResultValidator)),
  }),
  handler: async (ctx, args) => {
    console.log("[Agent] Creating new thread");
    console.log("[Agent] Initial message:", args.initialMessage);
    console.log("[Agent] User location:", args.userLocation ? `(${args.userLocation.latitude}, ${args.userLocation.longitude})` : "Not provided");
    
    const { threadId, thread } = await movieAgent.createThread(ctx);
    console.log("[Agent] Thread created with ID:", threadId);

    if (args.initialMessage) {
      // Build enhanced prompt with location context
      let enhancedPrompt = args.initialMessage;
      if (args.userLocation) {
        console.log("[Agent] Adding location context to initial message");
        enhancedPrompt = `${args.initialMessage}\n\n[System Context: User's location is available at coordinates (${args.userLocation.latitude}, ${args.userLocation.longitude}). When searching for movies or cinemas, prioritize nearby results within 10km unless the user specifies otherwise.]`;
      }
      
      console.log("[Agent] Generating response...");
      const result = await thread.generateText({
        prompt: enhancedPrompt,
      });
      console.log("[Agent] Response generated:", result.text.substring(0, 100) + "...");
      const toolResults = collectToolResults(result);
      
      return {
        threadId,
        response: result.text,
        toolResults: toolResults.length ? toolResults : undefined,
      };
    }

    return {
      threadId,
      response: undefined,
      toolResults: undefined,
    };
  },
});

/**
 * Continue an existing conversation thread
 */
export const continueMovieThread = action({
  args: {
    threadId: v.string(),
    message: v.string(),
    userLocation: v.optional(
      v.object({
        latitude: v.number(),
        longitude: v.number(),
      })
    ),
  },
  returns: v.object({
    response: v.string(),
    toolResults: v.optional(v.array(toolResultValidator)),
  }),
  handler: async (ctx, args) => {
    console.log("[Agent] Continuing thread:", args.threadId);
    console.log("[Agent] User message:", args.message);
    console.log("[Agent] User location:", args.userLocation ? `(${args.userLocation.latitude}, ${args.userLocation.longitude})` : "Not provided");
    
    const { thread } = await movieAgent.continueThread(ctx, {
      threadId: args.threadId,
    });

    // Build enhanced prompt with location context
    let enhancedPrompt = args.message;
    if (args.userLocation) {
      console.log("[Agent] Adding location context to message");
      enhancedPrompt = `${args.message}\n\n[System Context: User's location is available at coordinates (${args.userLocation.latitude}, ${args.userLocation.longitude}). When searching for movies or cinemas, prioritize nearby results within 10km unless the user specifies otherwise. Use the searchMovies tool with userLocation parameter or listNearbyShowings tool.]`;
    }

    console.log("[Agent] Generating response...");
    const result = await thread.generateText({
      prompt: enhancedPrompt,
    });
    console.log("[Agent] Response generated:", result.text.substring(0, 100) + "...");
    const toolResults = collectToolResults(result);

    return {
      response: result.text,
      toolResults: toolResults.length ? toolResults : undefined,
    };
  },
});

/**
 * Get conversation history for a thread
 */
export const getThreadHistory = action({
  args: {
    threadId: v.string(),
  },
  returns: v.array(
    v.object({
      role: v.string(),
      content: v.string(),
      timestamp: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    // The agent component provides message history through the thread
    // This is a placeholder - actual implementation depends on agent component API
    const { thread } = await movieAgent.continueThread(ctx, {
      threadId: args.threadId,
    });

    // For now, return empty array as message history is handled by the component
    // The actual messages will be streamed through the agent's response
    return [];
  },
});

