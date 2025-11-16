import { internalMutation, internalAction } from "./_generated/server";
import { v } from "convex/values";
import { RAG } from "@convex-dev/rag";
import { components } from "./_generated/api";
import { openai } from "@ai-sdk/openai";
import { internal } from "./_generated/api";
import { api } from "./_generated/api";

// Initialize RAG component
const rag = new RAG(components.rag, {
  embeddingDimension: 1536, // text-embedding-3-small dimension
  textEmbeddingModel: openai.embedding("text-embedding-3-small"),
  filterNames: ["movieId", "director"], // metadata we attach to each entry
});

const RAG_NAMESPACE = "movies_v2";

/**
 * Index a single movie into RAG for semantic search
 * Note: This must be an action (not mutation) because RAG calls OpenAI's API
 */
export const indexMovie = internalAction({
  args: {
    movieId: v.id("movies"),
    title: v.string(),
    overview: v.optional(v.string()),
    genres: v.array(v.string()),
    director: v.optional(v.string()),
    rating: v.optional(v.string()),
    releaseDate: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    // Build searchable text content for the movie
    const textParts: string[] = [];
    
    // Add title (most important)
    textParts.push(args.title);
    
    // Add director if available
    if (args.director) {
      textParts.push(`Directed by ${args.director}`);
    }
    
    // Add genres
    if (args.genres.length > 0) {
      textParts.push(`Genres: ${args.genres.join(", ")}`);
    }
    
    // Add overview/description if available
    if (args.overview) {
      textParts.push(args.overview);
    }
    
    // Add rating if available
    if (args.rating) {
      textParts.push(`Rating: ${args.rating}`);
    }
    
    // Add release date if available
    if (args.releaseDate) {
      textParts.push(`Released: ${args.releaseDate}`);
    }
    
    const searchableText = textParts.join("\n\n");
    
    // Build filter metadata for more precise searches
    const directorValue =
      args.director?.trim().toLowerCase() ?? "__no_director__";

    const filterValues: Array<{ name: string; value: string }> = [
      { name: "movieId", value: args.movieId.toString() },
      { name: "director", value: directorValue },
    ];

    // Index the movie entry
    await rag.add(ctx, {
      namespace: RAG_NAMESPACE,
      key: args.movieId.toString(),
      text: searchableText,
      filterValues,
    });
    
    return null;
  },
});

/**
 * Re-index all movies (useful for initial setup or updates)
 */
export const reindexAllMovies = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const movies: any[] = await ctx.runQuery(api.movies.listSimple, {});
    
    // Filter out upcoming movies
    const availableMovies = movies.filter((m: any) => !m.isUpcoming);
    
    console.log(`Indexing ${availableMovies.length} movies into RAG...`);
    
    // Index each movie (indexMovie is an action, so we call it as an action)
    for (const movie of availableMovies) {
      await ctx.runAction(internal.movieRAG.indexMovie, {
        movieId: movie._id,
        title: movie.title,
        overview: movie.overview,
        genres: movie.genres,
        director: movie.director,
        rating: movie.rating,
        releaseDate: movie.releaseDate,
      });
    }
    
    console.log(`Successfully indexed ${availableMovies.length} movies`);
    return null;
  },
});

/**
 * Remove a movie from RAG index (when deleted or marked as upcoming)
 * Note: RAG entries are automatically filtered out during search if movies are marked as upcoming,
 * so removal is optional but helps keep the index clean.
 * Must be an action (not mutation) because RAG may call OpenAI's API
 */
export const removeMovieFromIndex = internalAction({
  args: {
    movieId: v.id("movies"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    // RAG component doesn't have a remove method - entries are managed by re-adding
    // Since we filter upcoming movies in search queries anyway, we can skip removal
    // If you need to remove entries, you would need to re-add them with empty content
    // or use a different approach. For now, we'll just log that it should be removed.
    console.log(`Movie ${args.movieId} marked for removal from RAG index (filtered in search)`);
    return null;
  },
});

