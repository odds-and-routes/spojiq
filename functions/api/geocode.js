/**
 * Cloudflare Pages Function – same-origin geocoding proxy for SpojIQ.
 * Photon is the primary source; Open-Meteo is a server-side fallback.
 * Edge caching keeps repeated place searches cheap.
 */
function openMeteoToGeoJson(data) {
  const features = (data.results || [])
    .filter(item => String(item.country_code || "").toUpperCase() === "CZ")
    .filter(item => Number.isFinite(Number(item.latitude)) && Number.isFinite(Number(item.longitude)))
    .map(item => {
      const featureCode = String(item.feature_code || "");
      const placeType = featureCode.startsWith("PPLC") || featureCode.startsWith("PPLA") ? "city" : "village";
      return {
        type: "Feature",
        properties: {
          name: item.name || "",
          city: item.name || "",
          district: item.admin2 || item.admin3 || "",
          county: item.admin2 || item.admin3 || "",
          state: item.admin1 || "",
          country: item.country || "Česko",
          osm_key: "place",
          osm_value: placeType,
          type: placeType,
          source: "open-meteo"
        },
        geometry: {
          type: "Point",
          coordinates: [Number(item.longitude), Number(item.latitude)]
        }
      };
    });
  return { type: "FeatureCollection", features };
}

async function fetchOpenMeteo(query, language, limit) {
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.searchParams.set("name", query);
  url.searchParams.set("count", String(Math.max(10, limit)));
  url.searchParams.set("language", language);
  url.searchParams.set("format", "json");
  const response = await fetch(url.toString(), {
    headers: { "Accept": "application/json" },
    cf: { cacheTtl: 3600, cacheEverything: true }
  });
  if (!response.ok) throw new Error(`Open-Meteo vrátilo HTTP ${response.status}.`);
  return openMeteoToGeoJson(await response.json());
}

export async function onRequestGet(context) {
  const request = context.request;
  const requestUrl = new URL(request.url);
  const query = (requestUrl.searchParams.get("q") || "").trim();
  if (query.length < 2 || query.length > 100) {
    return Response.json({ error: "Parametr q musí mít 2 až 100 znaků." }, {
      status: 400,
      headers: { "Cache-Control": "no-store" }
    });
  }

  const limitValue = Number(requestUrl.searchParams.get("limit") || 10);
  const limit = Number.isFinite(limitValue) ? Math.max(1, Math.min(10, Math.floor(limitValue))) : 10;
  const language = requestUrl.searchParams.get("lang") === "en" ? "en" : "cs";

  const photonUrl = new URL("https://photon.komoot.io/api/");
  photonUrl.searchParams.set("q", query);
  photonUrl.searchParams.set("limit", String(limit));
  photonUrl.searchParams.set("lang", language);
  photonUrl.searchParams.set("lat", "49.8");
  photonUrl.searchParams.set("lon", "15.5");
  photonUrl.searchParams.set("zoom", "6");

  const cacheKeyUrl = new URL("/api/geocode", requestUrl.origin);
  cacheKeyUrl.searchParams.set("q", query.toLocaleLowerCase("cs-CZ"));
  cacheKeyUrl.searchParams.set("limit", String(limit));
  cacheKeyUrl.searchParams.set("lang", language);
  const cacheKey = new Request(cacheKeyUrl.toString(), { method: "GET" });

  try {
    const cached = await caches.default.match(cacheKey);
    if (cached) return cached;
  } catch {
    // Edge cache is an optimization; the upstream request can still proceed.
  }

  let payload = null;
  let geocoderSource = "photon";
  let photonError = null;

  try {
    const upstream = await fetch(photonUrl.toString(), {
      headers: {
        "Accept": "application/geo+json, application/json",
        "User-Agent": "SpojIQ/1.1 (public transport journey planner)"
      },
      cf: { cacheTtl: 3600, cacheEverything: true }
    });
    if (!upstream.ok) throw new Error(`Photon vrátil HTTP ${upstream.status}.`);
    const data = await upstream.json();
    if (!Array.isArray(data.features)) throw new Error("Photon vrátil neplatnou odpověď.");
    if (data.features.length) payload = data;
  } catch (error) {
    photonError = error;
  }

  if (!payload) {
    try {
      payload = await fetchOpenMeteo(query, language, limit);
      geocoderSource = "open-meteo";
    } catch (fallbackError) {
      return Response.json({
        error: "Našeptávač je dočasně nedostupný.",
        photon: String(photonError?.message || "Photon nevrátil žádné místo").slice(0, 160),
        fallback: String(fallbackError?.message || fallbackError).slice(0, 160)
      }, {
        status: 502,
        headers: { "Cache-Control": "no-store" }
      });
    }
  }

  const response = new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      "Content-Type": "application/geo+json; charset=utf-8",
      "Cache-Control": "public, max-age=60",
      "CDN-Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
      "X-SpojIQ-Geocoder": geocoderSource
    }
  });

  try {
    if (typeof context.waitUntil === "function") {
      context.waitUntil(caches.default.put(cacheKey, response.clone()));
    }
  } catch {
    // Return the valid response even if cache storage is unavailable.
  }
  return response;
}
