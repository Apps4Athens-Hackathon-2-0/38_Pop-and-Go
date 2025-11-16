import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

/**
 * Get user's recent conversation threads
 */
export const getUserThreads = query({
  args: {
    userId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.array(
    v.object({
      _id: v.id("agentThreads"),
      _creationTime: v.number(),
      threadId: v.string(),
      userId: v.optional(v.string()),
      lastMessageAt: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    if (!args.userId) {
      return [];
    }

    const threads = await ctx.db
      .query("agentThreads")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(args.limit || 10);

    return threads;
  },
});

/**
 * Save thread metadata (internal mutation)
 */
export const saveThread = mutation({
  args: {
    threadId: v.string(),
    userId: v.optional(v.string()),
    lastMessageAt: v.number(),
  },
  returns: v.id("agentThreads"),
  handler: async (ctx, args) => {
    // Check if thread already exists
    const existing = await ctx.db
      .query("agentThreads")
      .withIndex("by_threadId", (q) => q.eq("threadId", args.threadId))
      .first();

    if (existing) {
      // Update existing thread
      await ctx.db.patch(existing._id, {
        lastMessageAt: args.lastMessageAt,
      });
      return existing._id;
    }

    // Create new thread record
    return await ctx.db.insert("agentThreads", {
      threadId: args.threadId,
      userId: args.userId,
      lastMessageAt: args.lastMessageAt,
    });
  },
});

/**
 * Update thread timestamp (internal mutation)
 */
export const updateThreadTimestamp = mutation({
  args: {
    threadId: v.string(),
    lastMessageAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const thread = await ctx.db
      .query("agentThreads")
      .withIndex("by_threadId", (q) => q.eq("threadId", args.threadId))
      .first();

    if (thread) {
      await ctx.db.patch(thread._id, {
        lastMessageAt: args.lastMessageAt,
      });
    }

    return null;
  },
});

/**
 * Delete a conversation thread
 */
export const deleteThread = mutation({
  args: {
    threadId: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const thread = await ctx.db
      .query("agentThreads")
      .withIndex("by_threadId", (q) => q.eq("threadId", args.threadId))
      .first();

    if (thread) {
      await ctx.db.delete(thread._id);
    }

    return null;
  },
});

