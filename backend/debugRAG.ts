"use node";

import { action } from "./_generated/server";
import { v } from "convex/values";
import { api } from "./_generated/api";
import { RAG } from "@convex-dev/rag";
import { components } from "./_generated/api";
import { openai } from "@ai-sdk/openai";

// Initialize RAG component
const RAG_NAMESPACE = "movies_v2";

const rag = new RAG(components.rag, {
  embeddingDimension: 1536,
  textEmbeddingModel: openai.embedding("text-embedding-3-small"),
  filterNames: ["movieId", "director"],
});

/**
 * Debug function to test RAG search and see what's actually indexed
 */
export const debugRAGSearch = action({
  args: {
    query: v.string(),
  },
  returns: v.any(),
  handler: async (ctx, args): Promise<any> => {
    console.log("=== RAG Debug Info ===");
    console.log(`Query: "${args.query}"`);
    
    // Get a few movies from the database
    const movies: any[] = await ctx.runQuery(api.movies.listSimple, {});
    const firstFewMovies = movies.slice(0, 5);
    console.log("\nFirst 5 movies in database:");
    firstFewMovies.forEach((m: any) => {
      console.log(`  - ${m.title} (ID: ${m._id})`);
    });
    
    // Try RAG search
    try {
    const searchResults = await rag.search(ctx, {
      namespace: RAG_NAMESPACE,
        query: args.query,
        limit: 5,
      });
      
      console.log(`\nRAG search returned ${searchResults.results.length} results:`);
      searchResults.results.forEach((result, i) => {
        console.log(`  ${i + 1}. ID: ${result.entryId}`);
        console.log(`     Score: ${result.score}`);
        console.log(`     Text preview: ${result.content[0]?.text?.substring(0, 100)}...`);
      });
      
      // Check if any of the returned IDs match actual movies
      const returnedIds = searchResults.results.map((r) => r.entryId as string);
      const movieIds = movies.map((m: any) => m._id.toString());
      const matches = returnedIds.filter((id) => movieIds.includes(id));
      
      console.log(`\n${matches.length} out of ${returnedIds.length} returned IDs match actual movies`);
      if (matches.length > 0) {
        console.log("Matching IDs:", matches);
      }
      
      return {
        query: args.query,
        ragResultCount: searchResults.results.length,
        ragResults: searchResults.results.map((r) => ({
          id: r.entryId,
          score: r.score,
          textPreview: r.content[0]?.text?.substring(0, 200),
        })),
        totalMoviesInDB: movies.length,
        matchingMovies: matches.length,
      };
    } catch (error) {
      console.error("Error in RAG search:", error);
      return {
        error: String(error),
      };
    }
  },
});

/**
 * Test if a specific movie is indexed
 */
export const testMovieIndexed = action({
  args: {
    movieTitle: v.string(),
  },
  returns: v.any(),
  handler: async (ctx, args): Promise<any> => {
    // Find the movie in the database
    const movies: any[] = await ctx.runQuery(api.movies.listSimple, {});
    const movie: any = movies.find((m: any) => 
      m.title.toLowerCase().includes(args.movieTitle.toLowerCase())
    );
    
    if (!movie) {
      return { error: `Movie "${args.movieTitle}" not found in database` };
    }
    
    console.log(`Found movie: ${movie.title} (ID: ${movie._id})`);
    
    // Search for it in RAG
    const searchResults = await rag.search(ctx, {
      namespace: RAG_NAMESPACE,
      query: movie.title,
      limit: 10,
    });
    
    const foundInRAG = searchResults.results.some(
      (r) => r.entryId === movie._id.toString()
    );
    
    return {
      movie: {
        id: movie._id,
        title: movie.title,
        overview: movie.overview?.substring(0, 100),
      },
      foundInRAG,
      ragResultCount: searchResults.results.length,
      ragResults: searchResults.results.map((r) => ({
        id: r.entryId,
        matchesThisMovie: r.entryId === movie._id.toString(),
      })),
    };
  },
});

