import { query } from "./_generated/server";
import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { api } from "./_generated/api";

/**
 * Time parsing utilities for converting natural language time constraints to time ranges
 */
function parseTimeFilter(
  timeFilterType: string,
  startTime?: string,
  endTime?: string
): { startHour: number; endHour: number } | null {
  const now = new Date();
  const currentHour = now.getHours();
  const currentMinute = now.getMinutes();

  switch (timeFilterType) {
    case "today":
      // All showtimes from now until end of day (23:59)
      return {
        startHour: currentHour * 60 + currentMinute,
        endHour: 23 * 60 + 59,
      };
    case "tonight":
      // Evening showtimes: 18:00 (6 PM) to 23:59
      return {
        startHour: 18 * 60,
        endHour: 23 * 60 + 59,
      };
    case "weekend":
      // Weekend showtimes: Friday evening to Sunday night
      const dayOfWeek = now.getDay();
      if (dayOfWeek >= 5) {
        // Friday (5) or Saturday (6) or Sunday (0)
        return {
          startHour: dayOfWeek === 5 ? 18 * 60 : 10 * 60, // Friday evening, Sat/Sun morning
          endHour: 23 * 60 + 59,
        };
      }
      // If not weekend yet, return null
      return null;
    case "timeRange":
      if (startTime && endTime) {
        const parseTime = (timeStr: string): number => {
          const [hours, minutes] = timeStr.split(":").map(Number);
          return (hours || 0) * 60 + (minutes || 0);
        };
        return {
          startHour: parseTime(startTime),
          endHour: parseTime(endTime),
        };
      }
      return null;
    default:
      return null;
  }
}

/**
 * Check if a showtime string matches the time filter
 */
function matchesTimeFilter(
  showtime: string,
  timeFilter: { startHour: number; endHour: number } | null
): boolean {
  if (!timeFilter) return true;

  const parseShowtime = (timeStr: string): number => {
    const [hours, minutes] = timeStr.split(":").map(Number);
    return (hours || 0) * 60 + (minutes || 0);
  };

  const showtimeMinutes = parseShowtime(showtime);
  return (
    showtimeMinutes >= timeFilter.startHour &&
    showtimeMinutes <= timeFilter.endHour
  );
}

/**
 * Calculate distance between two coordinates using Haversine formula
 */
function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371; // Earth's radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Search movies with structured filters
 */
export const searchWithFilters = query({
  args: {
    filters: v.object({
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
    userLocation: v.union(
      v.object({ latitude: v.number(), longitude: v.number() }),
      v.null()
    ),
  },
  returns: v.array(
    v.object({
      _id: v.id("movies"),
      _creationTime: v.number(),
      title: v.string(),
      rating: v.optional(v.string()),
      imageUrl: v.optional(v.string()),
      genres: v.array(v.string()),
      tmdbId: v.optional(v.number()),
      tmdbPosterPath: v.optional(v.string()),
      tmdbBackdropPath: v.optional(v.string()),
      overview: v.optional(v.string()),
      releaseDate: v.optional(v.string()),
      isUpcoming: v.optional(v.boolean()),
      upcomingReleaseDate: v.optional(v.string()),
      director: v.optional(v.string()),
      availableSince: v.optional(v.number()),
      showings: v.array(
        v.object({
          cinema: v.union(
            v.object({
              _id: v.id("cinemas"),
              name: v.string(),
              slug: v.string(),
              address: v.optional(v.string()),
              latitude: v.optional(v.number()),
              longitude: v.optional(v.number()),
              phoneNumber: v.optional(v.string()),
              priceInfo: v.optional(v.string()),
            }),
            v.null()
          ),
          showtimes: v.array(v.string()),
        })
      ),
      cinemaCount: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    console.log("searchWithFilters called with:", JSON.stringify(args.filters, null, 2));
    
    // Get all movies (exclude upcoming)
    const allMovies = await ctx.db.query("movies").collect();
    const movies = allMovies.filter((m) => !m.isUpcoming);

    // Get all showings
    const allShowings = await ctx.db.query("showings").collect();

    // Get all cinemas
    const allCinemas = await ctx.db.query("cinemas").collect();
    const cinemaMap = new Map<string, Doc<"cinemas">>();
    allCinemas.forEach((cinema) => {
      cinemaMap.set(cinema._id.toString(), cinema);
    });

    // Parse time filter
    const timeFilterRange =
      args.filters.timeFilter &&
      parseTimeFilter(
        args.filters.timeFilter.type,
        args.filters.timeFilter.startTime,
        args.filters.timeFilter.endTime
      );

    // Filter cinemas by location if needed
    let filteredCinemaIds = new Set<string>(
      allCinemas.map((c) => c._id.toString())
    );

    if (args.filters.locationFilter) {
      if (args.filters.locationFilter.type === "nearMe" && args.userLocation) {
        // Filter by distance
        const maxDistance =
          args.filters.locationFilter.maxDistanceKm || 10; // Default 10km
        filteredCinemaIds = new Set(
          allCinemas
            .filter((cinema) => {
              if (!cinema.latitude || !cinema.longitude) return false;
              const distance = calculateDistance(
                args.userLocation!.latitude,
                args.userLocation!.longitude,
                cinema.latitude,
                cinema.longitude
              );
              return distance <= maxDistance;
            })
            .map((c) => c._id.toString())
        );
      } else if (
        args.filters.locationFilter.type === "area" &&
        args.filters.locationFilter.areaName
      ) {
        // Filter by area name (fuzzy match on address)
        const areaNameLower = args.filters.locationFilter.areaName.toLowerCase();
        filteredCinemaIds = new Set(
          allCinemas
            .filter((cinema) => {
              if (!cinema.address) return false;
              return cinema.address.toLowerCase().includes(areaNameLower);
            })
            .map((c) => c._id.toString())
        );
      }
    }

    // Filter by cinema name if specified
    if (args.filters.cinemaName) {
      const cinemaNameLower = args.filters.cinemaName.toLowerCase();
      const matchingCinemas = allCinemas
        .filter((cinema) =>
          cinema.name.toLowerCase().includes(cinemaNameLower)
        )
        .map((c) => c._id.toString());
      filteredCinemaIds = new Set(
        Array.from(filteredCinemaIds).filter((id) =>
          matchingCinemas.includes(id)
        )
      );
    }

    // Filter movies by title/director and genres
    let filteredMovies = movies.filter((movie) => {
      // Filter by title or director (simple substring match)
      if (args.filters.movieTitle) {
        const titleLower = movie.title.toLowerCase();
        const queryLower = args.filters.movieTitle.toLowerCase();
        const directorLower = movie.director
          ? movie.director.toLowerCase()
          : "";

        if (
          !titleLower.includes(queryLower) &&
          !directorLower.includes(queryLower)
        ) {
          return false;
        }
      }

      // Filter by genres
      if (args.filters.genres.length > 0) {
        const movieGenresLower = movie.genres.map((g) => g.toLowerCase());
        const hasMatchingGenre = args.filters.genres.some((genre) =>
          movieGenresLower.includes(genre.toLowerCase())
        );
        if (!hasMatchingGenre) {
          return false;
        }
      }

      return true;
    });

    console.log(`After genre/title filter: ${filteredMovies.length} movies (from ${movies.length} total)`);
    console.log(`Filtered cinema IDs: ${filteredCinemaIds.size} cinemas`);

    // Filter showings by cinema and time
    const filteredShowings = allShowings.filter((showing) => {
      // Must be in filtered cinemas
      if (!filteredCinemaIds.has(showing.cinemaId.toString())) {
        return false;
      }

      // Filter by time if specified
      if (timeFilterRange) {
        const hasMatchingShowtime = showing.showtimes.some((showtime) =>
          matchesTimeFilter(showtime, timeFilterRange)
        );
        if (!hasMatchingShowtime) {
          return false;
        }
      }

      return true;
    });

    console.log(`After showings/cinema filter: ${filteredShowings.length} showings`);

    // Group showings by movie
    const showingsByMovie = new Map<string, typeof allShowings>();
    filteredShowings.forEach((showing) => {
      const movieId = showing.movieId.toString();
      if (!showingsByMovie.has(movieId)) {
        showingsByMovie.set(movieId, []);
      }
      showingsByMovie.get(movieId)!.push(showing);
    });

    // Build result with only movies that have matching showings
    const moviesWithShowings = filteredMovies
      .filter((movie) => showingsByMovie.has(movie._id.toString()))
      .map((movie) => {
        const movieShowings = showingsByMovie.get(movie._id.toString()) || [];
        const uniqueCinemaIds = [
          ...new Set(movieShowings.map((s) => s.cinemaId.toString())),
        ];

        // Filter showtimes by time if needed
        const showingsWithCinemas = movieShowings.map((showing) => {
          const cinema = cinemaMap.get(showing.cinemaId.toString());
          let filteredShowtimes = showing.showtimes;

          if (timeFilterRange) {
            filteredShowtimes = showing.showtimes.filter((showtime) =>
              matchesTimeFilter(showtime, timeFilterRange)
            );
          }

          return {
            cinema: cinema
              ? {
                  _id: cinema._id,
                  name: cinema.name,
                  slug: cinema.slug,
                  address: cinema.address,
                  latitude: cinema.latitude,
                  longitude: cinema.longitude,
                  phoneNumber: cinema.phoneNumber,
                  priceInfo: cinema.priceInfo,
                }
              : null,
            showtimes: filteredShowtimes,
          };
        });

        return {
          ...movie,
          showings: showingsWithCinemas.filter(
            (s) => s.showtimes.length > 0
          ),
          cinemaCount: uniqueCinemaIds.length,
        };
      })
      .filter((movie) => movie.showings.length > 0);

    console.log(`Final result: ${moviesWithShowings.length} movies with showings`);
    
    // Sort by cinema count (most popular first)
    return moviesWithShowings.sort((a, b) => b.cinemaCount - a.cinemaCount);
  },
});

/**
 * Enhanced search that integrates RAG semantic search results with structured filters
 * This provides better results by combining semantic understanding with precise filtering
 */
export const searchWithRAG = query({
  args: {
    filters: v.object({
      movieTitle: v.optional(v.string()),
      movieIds: v.optional(v.array(v.string())), // RAG-matched movie IDs as strings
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
    userLocation: v.union(
      v.object({ latitude: v.number(), longitude: v.number() }),
      v.null()
    ),
  },
  returns: v.array(
    v.object({
      _id: v.id("movies"),
      _creationTime: v.number(),
      title: v.string(),
      rating: v.optional(v.string()),
      imageUrl: v.optional(v.string()),
      genres: v.array(v.string()),
      tmdbId: v.optional(v.number()),
      tmdbPosterPath: v.optional(v.string()),
      tmdbBackdropPath: v.optional(v.string()),
      overview: v.optional(v.string()),
      releaseDate: v.optional(v.string()),
      isUpcoming: v.optional(v.boolean()),
      upcomingReleaseDate: v.optional(v.string()),
      director: v.optional(v.string()),
      availableSince: v.optional(v.number()),
      showings: v.array(
        v.object({
          cinema: v.union(
            v.object({
              _id: v.id("cinemas"),
              name: v.string(),
              slug: v.string(),
              address: v.optional(v.string()),
              latitude: v.optional(v.number()),
              longitude: v.optional(v.number()),
              phoneNumber: v.optional(v.string()),
              priceInfo: v.optional(v.string()),
            }),
            v.null()
          ),
          showtimes: v.array(v.string()),
        })
      ),
      cinemaCount: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    console.log("searchWithRAG called with:", JSON.stringify(args.filters, null, 2));
    
    // Get all movies (exclude upcoming)
    const allMovies = await ctx.db.query("movies").collect();
    const movies = allMovies.filter((m) => !m.isUpcoming);

    // Get all showings
    const allShowings = await ctx.db.query("showings").collect();

    // Get all cinemas
    const allCinemas = await ctx.db.query("cinemas").collect();
    const cinemaMap = new Map<string, Doc<"cinemas">>();
    allCinemas.forEach((cinema) => {
      cinemaMap.set(cinema._id.toString(), cinema);
    });

    // Parse time filter
    const timeFilterRange =
      args.filters.timeFilter &&
      parseTimeFilter(
        args.filters.timeFilter.type,
        args.filters.timeFilter.startTime,
        args.filters.timeFilter.endTime
      );

    // Filter cinemas by location if needed
    let filteredCinemaIds = new Set<string>(
      allCinemas.map((c) => c._id.toString())
    );

    if (args.filters.locationFilter) {
      if (args.filters.locationFilter.type === "nearMe" && args.userLocation) {
        const maxDistance =
          args.filters.locationFilter.maxDistanceKm || 10;
        filteredCinemaIds = new Set(
          allCinemas
            .filter((cinema) => {
              if (!cinema.latitude || !cinema.longitude) return false;
              const distance = calculateDistance(
                args.userLocation!.latitude,
                args.userLocation!.longitude,
                cinema.latitude,
                cinema.longitude
              );
              return distance <= maxDistance;
            })
            .map((c) => c._id.toString())
        );
      } else if (
        args.filters.locationFilter.type === "area" &&
        args.filters.locationFilter.areaName
      ) {
        const areaNameLower = args.filters.locationFilter.areaName.toLowerCase();
        filteredCinemaIds = new Set(
          allCinemas
            .filter((cinema) => {
              if (!cinema.address) return false;
              return cinema.address.toLowerCase().includes(areaNameLower);
            })
            .map((c) => c._id.toString())
        );
      }
    }

    // Filter by cinema name if specified
    if (args.filters.cinemaName) {
      const cinemaNameLower = args.filters.cinemaName.toLowerCase();
      const matchingCinemas = allCinemas
        .filter((cinema) =>
          cinema.name.toLowerCase().includes(cinemaNameLower)
        )
        .map((c) => c._id.toString());
      filteredCinemaIds = new Set(
        Array.from(filteredCinemaIds).filter((id) =>
          matchingCinemas.includes(id)
        )
      );
    }

    // Filter movies - prioritize RAG results if available
    let filteredMovies: Doc<"movies">[];
    
    if (args.filters.movieIds && args.filters.movieIds.length > 0) {
      // Use RAG-matched movie IDs as the primary filter
      // movieIds come as strings from the action, so we can compare directly
      const ragMovieIdSet = new Set(args.filters.movieIds);
      filteredMovies = movies.filter((movie) =>
        ragMovieIdSet.has(movie._id.toString())
      );
      
      console.log(`RAG matched ${filteredMovies.length} movies from ${args.filters.movieIds.length} IDs`);
    } else {
      // Fall back to title/director matching if no RAG results
      filteredMovies = movies.filter((movie) => {
        if (args.filters.movieTitle) {
          const titleLower = movie.title.toLowerCase();
          const queryLower = args.filters.movieTitle.toLowerCase();
          const directorLower = movie.director
            ? movie.director.toLowerCase()
            : "";

          if (
            !titleLower.includes(queryLower) &&
            !directorLower.includes(queryLower)
          ) {
            return false;
          }
        }
        return true;
      });
    }

    // Apply genre filter
    if (args.filters.genres.length > 0) {
      filteredMovies = filteredMovies.filter((movie) => {
        const movieGenresLower = movie.genres.map((g) => g.toLowerCase());
        const hasMatchingGenre = args.filters.genres.some((genre) =>
          movieGenresLower.includes(genre.toLowerCase())
        );
        return hasMatchingGenre;
      });
    }

    console.log(`After genre/title/RAG filter: ${filteredMovies.length} movies (from ${movies.length} total)`);
    console.log(`Filtered cinema IDs: ${filteredCinemaIds.size} cinemas`);

    // Filter showings by cinema and time
    const filteredShowings = allShowings.filter((showing) => {
      if (!filteredCinemaIds.has(showing.cinemaId.toString())) {
        return false;
      }

      if (timeFilterRange) {
        const hasMatchingShowtime = showing.showtimes.some((showtime) =>
          matchesTimeFilter(showtime, timeFilterRange)
        );
        if (!hasMatchingShowtime) {
          return false;
        }
      }

      return true;
    });

    console.log(`After showings/cinema filter: ${filteredShowings.length} showings`);

    // Group showings by movie
    const showingsByMovie = new Map<string, typeof allShowings>();
    filteredShowings.forEach((showing) => {
      const movieId = showing.movieId.toString();
      if (!showingsByMovie.has(movieId)) {
        showingsByMovie.set(movieId, []);
      }
      showingsByMovie.get(movieId)!.push(showing);
    });

    // Build result with only movies that have matching showings
    const moviesWithShowings = filteredMovies
      .filter((movie) => showingsByMovie.has(movie._id.toString()))
      .map((movie) => {
        const movieShowings = showingsByMovie.get(movie._id.toString()) || [];
        const uniqueCinemaIds = [
          ...new Set(movieShowings.map((s) => s.cinemaId.toString())),
        ];

        const showingsWithCinemas = movieShowings.map((showing) => {
          const cinema = cinemaMap.get(showing.cinemaId.toString());
          let filteredShowtimes = showing.showtimes;

          if (timeFilterRange) {
            filteredShowtimes = showing.showtimes.filter((showtime) =>
              matchesTimeFilter(showtime, timeFilterRange)
            );
          }

          return {
            cinema: cinema
              ? {
                  _id: cinema._id,
                  name: cinema.name,
                  slug: cinema.slug,
                  address: cinema.address,
                  latitude: cinema.latitude,
                  longitude: cinema.longitude,
                  phoneNumber: cinema.phoneNumber,
                  priceInfo: cinema.priceInfo,
                }
              : null,
            showtimes: filteredShowtimes,
          };
        });

        return {
          ...movie,
          showings: showingsWithCinemas.filter(
            (s) => s.showtimes.length > 0
          ),
          cinemaCount: uniqueCinemaIds.length,
        };
      })
      .filter((movie) => movie.showings.length > 0);

    console.log(`Final result: ${moviesWithShowings.length} movies with showings`);
    
    // Sort by cinema count (most popular first)
    // If RAG results are present, prioritize them by maintaining their order
    if (args.filters.movieIds && args.filters.movieIds.length > 0) {
      const ragOrderMap = new Map<string, number>();
      args.filters.movieIds.forEach((id, index) => {
        ragOrderMap.set(id, index);
      });
      
      return moviesWithShowings.sort((a, b) => {
        const aOrder = ragOrderMap.get(a._id.toString()) ?? Infinity;
        const bOrder = ragOrderMap.get(b._id.toString()) ?? Infinity;
        
        // If both are in RAG results, maintain RAG order
        if (aOrder !== Infinity && bOrder !== Infinity) {
          return aOrder - bOrder;
        }
        // Otherwise, sort by cinema count
        return b.cinemaCount - a.cinemaCount;
      });
    }
    
    return moviesWithShowings.sort((a, b) => b.cinemaCount - a.cinemaCount);
  },
});
