# Pop & Go - Apps4Athens Hackathon 2025

## Overview

Pop & Go is a mobile app that helps you find the best movies and cinemas near you.

## AI Features

Pop & Go leverages advanced AI technologies to provide an intelligent and conversational movie discovery experience.

### 🤖 Conversational AI Agent & NLP

Powered by **GPT-4o-mini** for conversations and **GPT-4** for query parsing, the AI agent provides intelligent natural language interactions to help users find movies and cinemas:

- **Natural Language Understanding**: Parses conversational queries and extracts structured search parameters automatically
- **Intent Recognition**: Understands user intent from natural language queries
- **Smart Filter Extraction**: Automatically extracts:
  - Movie titles or director names
  - Genre preferences (supports both Greek and English)
  - Time constraints (today, tonight, weekend, specific time ranges)
  - Location preferences (near me, specific areas)
  - Cinema names
- **Smart Genre Matching**: Maps user queries to exact genre names from available genres
- **Context-Aware Parsing**: Handles complex queries with multiple filters
- **Location-Aware Recommendations**: Automatically prioritizes nearby cinemas when user location is available
- **Contextual Understanding**: Maintains conversation context across multiple interactions

**Agent available Tools:**
- `searchMovies`: Search movies with filters for genre, title, time, location, and cinema
- `getMovieDetails`: Get detailed information about a specific movie
- `getCinemaDetails`: Get information about a specific cinema including movies showing
- `listNearbyShowings`: Find cinemas and showings near user's location

### 🔍 Semantic Search (RAG)

Implements **Retrieval-Augmented Generation** using OpenAI embeddings for intelligent movie discovery:

- **Semantic Understanding**: Uses `text-embedding-3-small` embeddings to understand movie content beyond keyword matching
- **Movie Indexing**: Indexes movies with rich metadata including:
  - Title and overview
  - Genres and director
  - Ratings and release dates
- **Meaning-Based Search**: Finds movies based on semantic similarity rather than exact text matches
- **Director Filtering**: Supports filtering movies by director using metadata filters
- **Hybrid Search**: Combines semantic search results with structured filters for optimal results

### 🎯 Enhanced Search Capabilities

The search system combines multiple AI technologies for superior results:

- **RAG-Enhanced Search**: Prioritizes semantically relevant movies from RAG results
- **Structured Filtering**: Applies precise filters for genres, time, location, and cinema
- **Location-Based Ranking**: Sorts results by proximity when location is available
- **Popularity Ranking**: Orders results by cinema count (most popular first)