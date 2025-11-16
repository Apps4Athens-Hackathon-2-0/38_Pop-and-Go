"use node";

import { action } from "./_generated/server";
import { v } from "convex/values";
import { api } from "./_generated/api";

const toolResultValidator = v.object({
  toolCallId: v.string(),
  toolName: v.string(),
  input: v.any(),
  output: v.any(),
});

/**
 * Start a new conversation with the movie assistant
 */
export const startConversation = action({
  args: {
    initialMessage: v.string(),
    userLocation: v.optional(
      v.object({
        latitude: v.number(),
        longitude: v.number(),
      })
    ),
    userId: v.optional(v.string()),
  },
  returns: v.object({
    threadId: v.string(),
    response: v.string(),
    toolResults: v.array(toolResultValidator),
  }),
  handler: async (ctx, args): Promise<{ threadId: string; response: string; toolResults: Array<{ toolCallId: string; toolName: string; input: any; output: any }> }> => {
    // Create a new thread with the agent
    const result: { threadId: string; response?: string; toolResults?: Array<{ toolCallId: string; toolName: string; input: any; output: any }> } = await ctx.runAction(api.agent.createMovieThread, {
      initialMessage: args.initialMessage,
      userLocation: args.userLocation,
    });

    // Store thread metadata in database for tracking
    if (result.threadId) {
      await ctx.runMutation(api.agentThreads.saveThread, {
        threadId: result.threadId,
        userId: args.userId,
        lastMessageAt: Date.now(),
      });
    }

    return {
      threadId: result.threadId,
      response: result.response || "Hello! I'm here to help you find movies. What are you looking for?",
      toolResults: result.toolResults ?? [],
    };
  },
});

/**
 * Send a message to an existing conversation thread
 */
export const sendMessage = action({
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
    toolResults: v.array(toolResultValidator),
  }),
  handler: async (ctx, args): Promise<{ response: string; toolResults: Array<{ toolCallId: string; toolName: string; input: any; output: any }> }> => {
    // Continue the conversation thread
    const result: { response: string; toolResults?: Array<{ toolCallId: string; toolName: string; input: any; output: any }> } = await ctx.runAction(api.agent.continueMovieThread, {
      threadId: args.threadId,
      message: args.message,
      userLocation: args.userLocation,
    });

    // Update thread metadata
    await ctx.runMutation(api.agentThreads.updateThreadTimestamp, {
      threadId: args.threadId,
      lastMessageAt: Date.now(),
    });

    return {
      response: result.response,
      toolResults: result.toolResults ?? [],
    };
  },
});

/**
 * Get conversation history for a thread
 */
export const getConversationHistory = action({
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
  handler: async (ctx, args): Promise<Array<{ role: string; content: string; timestamp: number }>> => {
    // Get thread history from the agent
    const history: Array<{ role: string; content: string; timestamp: number }> = await ctx.runAction(api.agent.getThreadHistory, {
      threadId: args.threadId,
    });

    return history;
  },
});


