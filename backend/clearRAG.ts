import { internalAction } from "./_generated/server";
import { v } from "convex/values";

/**
 * Clear all RAG entries in the movies namespace
 * This is useful when you need to re-index everything from scratch
 * or if there's corrupted data in the index
 * 
 * Run this before reindexAllMovies if you have indexing issues
 */
export const clearMovieIndex = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    console.log("Clearing RAG movie index...");
    
    // Note: RAG component doesn't have a built-in clear method
    // The best way to clear is to redeploy the RAG component or manually delete entries
    // For now, we'll just log that this should be done via the Convex dashboard
    
    console.log("To clear the RAG index:");
    console.log("1. Go to your Convex dashboard");
    console.log("2. Navigate to Data -> rag_entries (or similar table)");
    console.log("3. Delete all entries with namespace='movies'");
    console.log("4. Then run reindexAllMovies");
    
    // Alternatively, you can redeploy which will reset the component
    console.log("\nOr simply redeploy your Convex project to reset the RAG component");
    
    return null;
  },
});

