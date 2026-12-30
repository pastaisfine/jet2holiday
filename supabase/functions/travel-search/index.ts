import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  handleCors,
  jsonResponse,
  requireAuth,
} from "../_shared/auth.ts";

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const CACHE_MAX_ENTRIES = 200;
const cache = new Map<string, { expiresAt: number; payload: unknown }>();

function getCached(key: string): unknown | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.payload;
}

function setCached(key: string, payload: unknown) {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
}

function getTodayString(): string {
  return new Date().toISOString().split("T")[0];
}

function addDays(dateStr: string, days: number): string {
  try {
    const d = new Date(dateStr);
    d.setDate(d.getDate() + days);
    return d.toISOString().split("T")[0];
  } catch {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().split("T")[0];
  }
}

Deno.serve(async (req: Request) => {
  const cors = handleCors(req);
  if (cors) return cors;

  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  const SERP_API_KEY = Deno.env.get("SERP_API_KEY");
  if (!SERP_API_KEY) {
    return jsonResponse(
      { error: "SERP_API_KEY not configured on server" },
      503,
    );
  }

  try {
    const payload = await req.json().catch(() => ({}));
    const {
      type = "flights",
      q = "",
      departure_id = "",
      arrival_id = "",
      outbound_date = "",
      return_date = "",
      check_in_date = "",
      check_out_date = "",
      adults = 1,
      travel_class = 1,
      currency = "USD",
      rating = "",
      amenities = "",
    } = payload;

    const cacheKey = JSON.stringify({
      type,
      q: String(q).trim().toLowerCase(),
      departure_id: String(departure_id).trim().toUpperCase(),
      arrival_id: String(arrival_id).trim().toUpperCase(),
      outbound_date,
      return_date,
      check_in_date,
      check_out_date,
      adults,
      travel_class,
      currency,
      rating,
      amenities,
    });

    const cached = getCached(cacheKey);
    if (cached) {
      return jsonResponse(cached, 200, {
        "Cache-Control": "private, max-age=300",
        "X-Cache": "HIT",
      });
    }

    if (type === "flights") {
      const today = getTodayString();
      let validOutbound = outbound_date;
      let validReturn = return_date;

      if (!validOutbound || validOutbound < today) {
        validOutbound = addDays(today, 14);
        if (validReturn) {
          validReturn = addDays(today, 21);
        }
      } else if (validReturn && validReturn < validOutbound) {
        validReturn = addDays(validOutbound, 7);
      }

      const params = new URLSearchParams({
        engine: "google_flights",
        api_key: SERP_API_KEY,
        currency: currency || "USD",
        adults: String(adults || 1),
      });

      if (departure_id) params.set("departure_id", departure_id);
      if (arrival_id) params.set("arrival_id", arrival_id);
      params.set("outbound_date", validOutbound);
      if (validReturn) params.set("return_date", validReturn);
      if (travel_class) params.set("travel_class", String(travel_class));

      const res = await fetch(`https://serpapi.com/search.json?${params}`, {
        signal: AbortSignal.timeout(15_000),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        return jsonResponse(
          { error: data.error || "SerpApi flights search error" },
          res.status === 429 || res.status >= 500 ? 503 : 502,
        );
      }

      const allFlights = [
        ...(data.best_flights || []),
        ...(data.other_flights || []),
      ];

      const flights = allFlights.map((item: any, idx: number) => {
        const firstFlight = item.flights?.[0] || {};
        const lastFlight =
          item.flights?.[item.flights.length - 1] || firstFlight;
        const airline = firstFlight.airline || "Airline";
        const flightNumber = firstFlight.flight_number || "";
        const depTime = firstFlight.departure_airport?.time || "08:00";
        const arrTime = lastFlight.arrival_airport?.time || "12:00";
        const depAirport =
          firstFlight.departure_airport?.id || departure_id || "DEP";
        const arrAirport =
          lastFlight.arrival_airport?.id || arrival_id || "ARR";
        const totalDuration = item.total_duration
          ? `${Math.floor(item.total_duration / 60)}h ${item.total_duration % 60}m`
          : "2h 30m";
        const stopsCount = (item.flights?.length || 1) - 1;
        const stopsText =
          stopsCount === 0
            ? "Nonstop"
            : `${stopsCount} stop${stopsCount > 1 ? "s" : ""}`;
        const price = item.price
          ? `${currency === "MYR" ? "RM " : currency === "EUR" ? "€" : "$"}${item.price}`
          : "Check price";

        return {
          id: `flight-serp-${idx}-${depAirport}-${arrAirport}`,
          name: `${airline} · ${stopsText.toLowerCase()}`,
          airline,
          flightNumber,
          logo: firstFlight.airline_logo || "",
          dep: depTime,
          arr: arrTime,
          depAirport,
          arrAirport,
          dur: totalDuration,
          stops: stopsText,
          stopsCount,
          price,
          rawPrice: item.price || 0,
          currency: currency || "USD",
          carbonEmission: item.carbon_emissions?.this_flight
            ? `${Math.round(item.carbon_emissions.this_flight / 1000)} kg CO2e`
            : null,
          extensions: item.extensions || [],
          note: `${airline} flight ${depAirport} → ${arrAirport}`,
        };
      });

      const result = {
        flights,
        priceInsights: data.price_insights || null,
      };
      setCached(cacheKey, result);

      return jsonResponse(result, 200, {
        "Cache-Control": "private, max-age=300",
        "X-Cache": "MISS",
      });
    }

    if (type === "hotels" || type === "rentals") {
      const today = getTodayString();
      let validCheckIn = check_in_date;
      let validCheckOut = check_out_date;

      if (!validCheckIn || validCheckIn < today) {
        validCheckIn = addDays(today, 7);
        validCheckOut = addDays(today, 10);
      } else if (!validCheckOut || validCheckOut <= validCheckIn) {
        validCheckOut = addDays(validCheckIn, 3);
      }

      const isRentals = type === "rentals";
      const params = new URLSearchParams({
        engine: "google_hotels",
        api_key: SERP_API_KEY,
        q: q || (isRentals ? "vacation rentals" : "hotels"),
        currency: currency || "USD",
        adults: String(adults || 1),
      });

      if (isRentals) {
        params.set("vacation_rentals", "true");
      }
      params.set("check_in_date", validCheckIn);
      params.set("check_out_date", validCheckOut);
      if (rating) params.set("rating", rating);
      if (amenities) params.set("amenities", amenities);

      const res = await fetch(`https://serpapi.com/search.json?${params}`, {
        signal: AbortSignal.timeout(15_000),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        return jsonResponse(
          { error: data.error || "SerpApi hotels search error" },
          res.status === 429 || res.status >= 500 ? 503 : 502,
        );
      }

      const properties = (data.properties || []).map((item: any, idx: number) => {
        const ratePerNight =
          item.rate_per_night?.lowest ||
          item.rate_per_night?.extracted_lowest ||
          item.price ||
          "";
        const numericPrice =
          typeof ratePerNight === "number"
            ? ratePerNight
            : parseInt(String(ratePerNight).replace(/[^0-9]/g, ""), 10) || 0;
        const currencyPrefix =
          currency === "MYR" ? "RM " : currency === "EUR" ? "€" : "$";
        const formattedPrice = numericPrice
          ? `${isRentals ? "Avg " : ""}${currencyPrefix}${numericPrice}`
          : ratePerNight || "Check rates";
        const images = (item.images || [])
          .map((img: any) =>
            typeof img === "string"
              ? img
              : img.thumbnail || img.original_image || "",
          )
          .filter(Boolean);
        const mainImage = images[0] || item.thumbnail || "";

        return {
          id: `stay-serp-${type}-${idx}`,
          name: item.name || (isRentals ? "Vacation Rental" : "Hotel"),
          type: isRentals ? "rental" : "hotel",
          rate: String(item.overall_rating || item.rating || "4.5"),
          reviews: item.reviews || item.total_reviews || 0,
          price: formattedPrice,
          rawPrice: numericPrice,
          currency: currency || "USD",
          img: mainImage,
          images: images.length > 0 ? images : mainImage ? [mainImage] : [],
          area: item.neighborhood || item.location || "",
          dealBadge:
            item.deal || (item.overall_rating >= 4.5 ? "GREAT PRICE" : null),
          amenities: item.amenities || [],
          specs: isRentals
            ? {
                propertyType: item.property_type || "Apartment",
                sleeps: item.extracted_hotel_class || 2,
                bedrooms: 1,
                bathrooms: 1,
              }
            : null,
          note:
            item.description ||
            (isRentals
              ? "Entire rental unit with modern amenities"
              : `${item.hotel_class || 3}-star property with quality service`),
          link: item.link || "",
        };
      });

      const result = {
        properties,
        total: properties.length,
      };
      setCached(cacheKey, result);

      return jsonResponse(result, 200, {
        "Cache-Control": "private, max-age=300",
        "X-Cache": "MISS",
      });
    }

    return jsonResponse({ error: `Unknown type '${type}'` }, 400);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : String(err) },
      502,
    );
  }
});
