"use node";

import { action } from "./_generated/server";
import { v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { api } from "./_generated/api";
import { components } from "./_generated/api";
import { RAG } from "@convex-dev/rag";
import { openai } from "@ai-sdk/openai";
import OpenAI from "openai";

const RAG_NAMESPACE = "movies_v2";

// Initialize RAG component for semantic search
const rag = new RAG(components.rag, {
  embeddingDimension: 1536, // text-embedding-3-small dimension
  textEmbeddingModel: openai.embedding("text-embedding-3-small"),
  filterNames: ["movieId", "director"],
});

const openaiClient = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

const GENRE_KEYWORDS: Array<{ genre: string; keywords: string[] }> = [
  { genre: "Οικογενειακή", keywords: ["family", "οικογεν", "kids", "children", "παιδικ"] },
  { genre: "Τρόμου", keywords: ["horror", "scary", "τρομου", "θριλερ", "φοβ", "τρομακ"] },
  { genre: "Δράσης", keywords: ["action", "δράση", "περιπέτεια", "εκρηκ", "αγωνια"] },
  { genre: "Κωμωδία", keywords: ["comedy", "κωμωδ", "funny", "αστει", "γελιο"] },
  { genre: "Δραματική", keywords: ["drama", "δράμα", "συγκιν", "τραγ"] },
];

function inferGenresFromQuery(query: string): string[] {
  const lower = query.toLowerCase();
  const matches = new Set<string>();
  for (const { genre, keywords } of GENRE_KEYWORDS) {
    if (keywords.some((kw) => lower.includes(kw))) {
      matches.add(genre);
    }
  }
  return Array.from(matches);
}

function extractDirectorName(query: string): string | undefined {
  const englishMatch = query.match(/movies?\s+by\s+([a-zÀ-ÿ\s'.-]+)/i);
  if (englishMatch) {
    return englishMatch[1].trim();
  }
  const greekMatch = query.match(/ταιν(?:ίες|ια)\s+του\s+([\p{L}\s'.-]+)/iu);
  if (greekMatch) {
    return greekMatch[1].trim();
  }
  return undefined;
}

/**
 * Parse natural language query using OpenAI GPT-4
 */
export const parseNaturalLanguageQuery = action({
  args: {
    query: v.string(),
    userLocation: v.union(
      v.object({ latitude: v.number(), longitude: v.number() }),
      v.null()
    ),
  },
  returns: v.object({
    movieTitle: v.optional(v.string()),
    genres: v.array(v.string()),
    timeFilter: v.union(
      v.object({
        type: v.union(
          v.literal("today"),
          v.literal("tonight"),
          v.literal("weekend"),
          v.literal("timeRange")
        ),
        startTime: v.optional(v.string()),
        endTime: v.optional(v.string()),
      }),
      v.null()
    ),
    locationFilter: v.union(
      v.object({
        type: v.union(v.literal("nearMe"), v.literal("area")),
        maxDistanceKm: v.optional(v.number()),
        areaName: v.optional(v.string()),
      }),
      v.null()
    ),
    cinemaName: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    if (!process.env.OPENAI_API_KEY) {
      // Return empty filters if API key is not configured
      return {
        movieTitle: undefined,
        genres: [],
        timeFilter: null,
        locationFilter: null,
        cinemaName: undefined,
      };
    }

    const queryText = args.query.trim();
    if (!queryText) {
      return {
        movieTitle: undefined,
        genres: [],
        timeFilter: null,
        locationFilter: null,
        cinemaName: undefined,
      };
    }

    // Get available genres and cinema names for context
    const allMovies = await ctx.runQuery(api.movies.listSimple, {});
    const allCinemas = await ctx.runQuery(api.cinemas.list, {});

    const availableGenres = new Set<string>();
    allMovies.forEach((movie: Doc<"movies">) => {
      movie.genres.forEach((genre) => availableGenres.add(genre));
    });

    const cinemaNames = allCinemas.map((cinema: Doc<"cinemas">) => cinema.name);
    const genresList = Array.from(availableGenres).join(", ");

    const systemPrompt = `You are a movie search assistant for a Greek cinema app. Parse the user's natural language query and extract structured filters.

**CRITICAL: You MUST use ONLY the EXACT genre names from this list. Do not translate, modify, or invent genres:**
Available genres: ${genresList}

Available cinemas: ${cinemaNames.slice(0, 20).join(", ")}

Common Greek/English patterns to help you match (but always return the EXACT name from the available genres list above):
- User says "τρόμου" or "φρίκης" or "horror" → Find the matching genre in the list (e.g., "Τρόμου" or "Horror")
- User says "κωμωδία" or "κωμωδίες" or "comedy" → Find the matching genre in the list
- User says "δράμα" or "drama" → Find the matching genre in the list  
- User says "δράση" or "δρασης" or "action" → Find the matching genre in the list
- And so on for other genres - match user intent to the closest genre name in the available list

Extract these fields from the user query:
1. **movieTitle** (string or undefined): Extract either:
   - A SPECIFIC movie name, when the user mentions a title, or
   - A director name, when the user clearly asks for "movies by <director>" (e.g. "ταινίες του Νόλαν", "movies by Nolan").
   NEVER extract generic words like "ταινίες", "movies", "ταινια", "movie", "film", etc. as the title.

2. **genres** (array of strings): 
   - Identify what genre(s) the user is looking for
   - Match to EXACT genre names from the available genres list above
   - Use exact capitalization and spelling from the list
   - If user says "ταινιες τρόμου", only extract the genre (τρόμου → find "Τρόμου" or "Horror" in list), NOT "ταινίες"
   - Case-insensitive matching is OK for finding the genre, but return the exact name from the list

3. **timeFilter**: Extract time constraints like:
   - "today", "tonight", "weekend"
   - OR specific time ranges with startTime/endTime in "HH:MM" format

4. **locationFilter**: Extract location preferences:
   - "nearMe" with optional maxDistanceKm (number in kilometers, default is 10)
   - OR "area" with areaName (string)
   - Do NOT include location filter unless user explicitly mentions location

5. **cinemaName** (string or undefined): Only if user mentions a specific cinema

Return JSON in this EXACT format (use null, not undefined):
{
  "movieTitle": null,
  "genres": ["Exact Genre Name From List"],
  "timeFilter": null,
  "locationFilter": null,
  "cinemaName": null
}

Example with location:
{
  "movieTitle": null,
  "genres": ["Κωμωδία"],
  "timeFilter": {"type": "tonight"},
  "locationFilter": {"type": "nearMe", "maxDistanceKm": 5},
  "cinemaName": null
}

Return ONLY valid JSON, no explanation. Do not invent fields like "coordinates".`;

    try {
      const completion = await openaiClient.chat.completions.create({
        // Use the smaller, faster model to improve latency
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: `Query: "${queryText}"${args.userLocation ? `\nUser location: ${args.userLocation.latitude}, ${args.userLocation.longitude}` : ""}`,
          },
        ],
        response_format: { type: "json_object" },
        temperature: 0.3,
      });

      const content = completion.choices[0]?.message?.content;
      if (!content) {
        throw new Error("No content in OpenAI response");
      }

      const parsed = JSON.parse(content);
      console.log("AI parsed query:", queryText, "→", JSON.stringify(parsed, null, 2));

      // Validate and normalize the response
      const result = {
        movieTitle:
          typeof parsed.movieTitle === "string" &&
          parsed.movieTitle.trim().length > 0
            ? parsed.movieTitle.trim()
            : undefined,
        genres: Array.isArray(parsed.genres)
          ? parsed.genres
              .filter((g: any) => typeof g === "string")
              .map((g: string) => g.trim())
              .filter((g: string) => g.length > 0)
          : [],
        timeFilter:
          parsed.timeFilter &&
          typeof parsed.timeFilter === "object" &&
          ["today", "tonight", "weekend", "timeRange"].includes(
            parsed.timeFilter.type
          )
            ? {
                type: parsed.timeFilter.type,
                startTime:
                  typeof parsed.timeFilter.startTime === "string"
                    ? parsed.timeFilter.startTime
                    : undefined,
                endTime:
                  typeof parsed.timeFilter.endTime === "string"
                    ? parsed.timeFilter.endTime
                    : undefined,
              }
            : null,
        locationFilter:
          parsed.locationFilter &&
          typeof parsed.locationFilter === "object" &&
          ["nearMe", "area"].includes(parsed.locationFilter.type)
            ? {
                type: parsed.locationFilter.type,
                maxDistanceKm:
                  typeof parsed.locationFilter.maxDistanceKm === "number"
                    ? parsed.locationFilter.maxDistanceKm
                    : undefined,
                areaName:
                  typeof parsed.locationFilter.areaName === "string" &&
                  parsed.locationFilter.areaName.trim().length > 0
                    ? parsed.locationFilter.areaName.trim()
                    : undefined,
              }
            : null, // Don't auto-add location filter - let user query determine it
        cinemaName:
          typeof parsed.cinemaName === "string" &&
          parsed.cinemaName.trim().length > 0
            ? parsed.cinemaName.trim()
            : undefined,
      };

      console.log("Final result after validation:", JSON.stringify(result, null, 2));
      return result;
    } catch (error) {
      console.error("Error parsing natural language query:", error);
      // Return empty filters on error
      return {
        movieTitle: undefined,
        genres: [],
        timeFilter: null,
        locationFilter: args.userLocation
          ? { type: "nearMe" as const, maxDistanceKm: undefined, areaName: undefined }
          : null,
        cinemaName: undefined,
      };
    }
  },
});

/**
 * Search movies using RAG semantic search
 * This provides better results for natural language queries by understanding meaning
 * rather than just exact text matches
 */
export const searchMoviesWithRAG = action({
  args: {
    query: v.string(),
    limit: v.optional(v.number()),
    genreFilters: v.optional(v.array(v.string())),
    directorFilter: v.optional(v.string()),
  },
  returns: v.array(
    v.object({
      movieId: v.string(), // Using string instead of v.id to avoid validation errors from corrupted data
      score: v.number(),
      text: v.string(),
    })
  ),
  handler: async (ctx, args) => {
    if (!process.env.OPENAI_API_KEY) {
      // Return empty results if API key is not configured
      return [];
    }

    const queryText = args.query.trim();
    if (!queryText) {
      return [];
    }

    // Build filters for RAG search
    const filters: Array<{ name: string; value: string }> = [];

    if (args.directorFilter) {
      filters.push({
        name: "director",
        value: args.directorFilter.trim().toLowerCase(),
      });
    }

    try {
      // Perform semantic search using RAG
      const searchResults = await rag.search(ctx, {
        namespace: RAG_NAMESPACE,
        query: queryText,
        limit: args.limit || 20,
        filters: filters.length > 0 ? filters : undefined,
      });

      // Map entryId -> key (which stores the movieId we provided to rag.add)
      const entryIdToKey = new Map<string, string>();
      for (const entry of searchResults.entries) {
        if (entry.key) {
          entryIdToKey.set(entry.entryId as string, entry.key);
        }
      }

      // Map results to our return format
      // RAG search returns { results: Array<{ entryId, score, content: Array<{ text }> }> }
      return searchResults.results
        .map((result) => {
          const entryIdStr = result.entryId as string;
          const text = result.content[0]?.text || "";
          const key = entryIdToKey.get(entryIdStr);
          if (!key) {
            return null;
          }

          return {
            movieId: key, // Return the movieId string that we used as the RAG entry key
            score: result.score,
            text,
          };
        })
        .filter((result): result is { movieId: string; score: number; text: string } => result !== null);
    } catch (error) {
      console.error("Error performing RAG search:", error);
      return [];
    }
  },
});

/**
 * Enhanced natural language query parser that uses RAG for better movie title matching
 * Combines structured parsing with semantic search for improved results
 */
export const parseNaturalLanguageQueryWithRAG = action({
  args: {
    query: v.string(),
    userLocation: v.union(
      v.object({ latitude: v.number(), longitude: v.number() }),
      v.null()
    ),
  },
  returns: v.object({
    movieTitle: v.optional(v.string()),
    movieIds: v.array(v.string()), // RAG-matched movie IDs as strings
    genres: v.array(v.string()),
    timeFilter: v.union(
      v.object({
        type: v.union(
          v.literal("today"),
          v.literal("tonight"),
          v.literal("weekend"),
          v.literal("timeRange")
        ),
        startTime: v.optional(v.string()),
        endTime: v.optional(v.string()),
      }),
      v.null()
    ),
    locationFilter: v.union(
      v.object({
        type: v.union(v.literal("nearMe"), v.literal("area")),
        maxDistanceKm: v.optional(v.number()),
        areaName: v.optional(v.string()),
      }),
      v.null()
    ),
    cinemaName: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    if (!process.env.OPENAI_API_KEY) {
      // Return empty filters if API key is not configured
      return {
        movieTitle: undefined,
        movieIds: [],
        genres: [],
        timeFilter: null,
        locationFilter: null,
        cinemaName: undefined,
      };
    }

    const queryText = args.query.trim();
    if (!queryText) {
      return {
        movieTitle: undefined,
        movieIds: [],
        genres: [],
        timeFilter: null,
        locationFilter: null,
        cinemaName: undefined,
      };
    }

    const inferredGenres = inferGenresFromQuery(queryText);
    const directorHint = extractDirectorName(queryText);

    // First, try to parse structured filters using the existing parser
    const structuredFilters: {
      movieTitle?: string;
      genres: string[];
      timeFilter: any;
      locationFilter: any;
      cinemaName?: string;
    } = await ctx.runAction(
      api.searchActions.parseNaturalLanguageQuery,
      {
        query: queryText,
        userLocation: args.userLocation,
      }
    );

    const combinedGenres = Array.from(
      new Set([...structuredFilters.genres, ...inferredGenres]),
    );

    // Avoid forcing near-me when we don't have location access
    // Location filtering disabled for now
    const locationFilter = null;

    // If a specific movie title was extracted, use RAG to find matching movies
    let ragMovieIds: string[] = [];
    if (structuredFilters.movieTitle) {
      try {
        const ragResults = await ctx.runAction(api.searchActions.searchMoviesWithRAG, {
          query: structuredFilters.movieTitle,
          limit: 10,
          genreFilters: combinedGenres.length > 0 ? combinedGenres : undefined,
          directorFilter: directorHint,
        });
        ragMovieIds = ragResults.map((r: { movieId: string }) => r.movieId);
      } catch (error) {
        console.error("Error in RAG search for movie title:", error);
      }
    }

    // Also try RAG search on the full query to catch semantic matches
    // (e.g., "scary movies" → horror genre movies)
    if (!structuredFilters.movieTitle && ragMovieIds.length === 0) {
      try {
        const ragResults = await ctx.runAction(api.searchActions.searchMoviesWithRAG, {
          query: queryText,
          limit: 10,
          genreFilters: combinedGenres.length > 0 ? combinedGenres : undefined,
          directorFilter: directorHint,
        });
        ragMovieIds = ragResults.map((r: { movieId: string }) => r.movieId);
      } catch (error) {
        console.error("Error in RAG search for full query:", error);
      }
    }

    return {
      movieTitle: structuredFilters.movieTitle ?? directorHint,
      movieIds: ragMovieIds,
      genres: combinedGenres,
      timeFilter: structuredFilters.timeFilter,
      locationFilter,
      cinemaName: structuredFilters.cinemaName,
    };
  },
});
