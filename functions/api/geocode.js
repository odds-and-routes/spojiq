/**
 * Cloudflare Pages Function – same-origin geocoding proxy for SpojIQ.
 * Keeps Photon requests out of the visitor's browser and caches popular
 * Czech place searches at the edge for one hour.
 */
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
    const cache = caches.default;
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  } catch {
    // Edge cache is an optimization; the upstream request can still proceed.
  }

  try {
    const upstream = await fetch(photonUrl.toString(), {
      headers: {
        "Accept": "application/geo+json, application/json",
        "User-Agent": "SpojIQ/1.1 (public transport journey planner)"
      },
      cf: { cacheTtl: 3600, cacheEverything: true }
    });

    if (!upstream.ok) {
      return Response.json({ error: `Photon vrátil HTTP ${upstream.status}.` }, {
        status: 502,
        headers: { "Cache-Control": "no-store" }
      });
    }

    const body = await upstream.text();
    // Reject invalid upstream responses instead of caching an HTML error page.
    JSON.parse(body);
    const response = new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/geo+json; charset=utf-8",
        "Cache-Control": "public, max-age=60",
        "CDN-Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff"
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
  } catch (error) {
    return Response.json({
      error: "Zdroj našeptávače je dočasně nedostupný.",
      detail: String(error?.message || error).slice(0, 180)
    }, {
      status: 502,
      headers: { "Cache-Control": "no-store" }
    });
  }
}
