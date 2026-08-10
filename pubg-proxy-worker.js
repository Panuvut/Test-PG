/**
 * Cloudflare Worker — PUBG API proxy
 * Hides the PUBG Developer API key server-side so it never reaches the browser.
 *
 * Setup:
 *   1. wrangler secret put PUBG_API_KEY   (or set it in the Cloudflare dashboard
 *      under Workers & Pages -> your worker -> Settings -> Variables -> "Encrypt")
 *   2. Update ALLOWED_ORIGIN below to your GitHub Pages URL.
 *   3. Deploy: `wrangler deploy` (or paste this into the dashboard editor and Save+Deploy).
 *
 * Usage from the scoreboard:
 *   GET https://<your-worker>.workers.dev/?player=SomeSteamName
 */

const ALLOWED_ORIGIN = "https://panuvut.github.io";
const PLATFORM = "steam"; // steam | xbox | psn | kakao | stadia

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const corsHeaders = {
      "Access-Control-Allow-Origin": origin === ALLOWED_ORIGIN ? ALLOWED_ORIGIN : "null",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Content-Type": "application/json",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(request.url);
    const playerName = url.searchParams.get("player");
    if (!playerName) {
      return new Response(JSON.stringify({ error: "missing ?player=name" }), {
        status: 400,
        headers: corsHeaders,
      });
    }

    const API_KEY = env.PUBG_API_KEY;
    const authHeaders = {
      Authorization: `Bearer ${API_KEY}`,
      Accept: "application/vnd.api+json",
    };

    try {
      // 1) Look up the player to get their playerId
      const playerRes = await fetch(
        `https://api.pubg.com/shards/${PLATFORM}/players?filter[playerNames]=${encodeURIComponent(playerName)}`,
        { headers: authHeaders }
      );
      if (playerRes.status === 404) {
        return new Response(JSON.stringify({ error: "ไม่พบผู้เล่นชื่อนี้ใน Steam" }), {
          status: 404,
          headers: corsHeaders,
        });
      }
      if (playerRes.status === 429) {
        return new Response(JSON.stringify({ error: "เรียก PUBG API ถี่เกินไป (rate limit) ลองใหม่อีกสักครู่" }), {
          status: 429,
          headers: corsHeaders,
        });
      }
      if (!playerRes.ok) {
        return new Response(JSON.stringify({ error: "PUBG API error", status: playerRes.status }), {
          status: playerRes.status,
          headers: corsHeaders,
        });
      }
      const playerJson = await playerRes.json();
      const playerId = playerJson?.data?.[0]?.id;
      if (!playerId) {
        return new Response(JSON.stringify({ error: "ไม่พบผู้เล่นชื่อนี้ใน Steam" }), {
          status: 404,
          headers: corsHeaders,
        });
      }

      // 2) Get the current season id (cache this in KV in production to save a request,
      //    but for a low-traffic tournament tool a live call each time is fine)
      const seasonsRes = await fetch(`https://api.pubg.com/shards/${PLATFORM}/seasons`, {
        headers: authHeaders,
      });
      const seasonsJson = await seasonsRes.json();
      const currentSeason = (seasonsJson?.data || []).find(s => s.attributes?.isCurrentSeason);
      const seasonId = currentSeason?.id;
      if (!seasonId) {
        return new Response(JSON.stringify({ error: "หา season ปัจจุบันไม่เจอ" }), {
          status: 500,
          headers: corsHeaders,
        });
      }

      // 3) Get season stats for that player
      const statsRes = await fetch(
        `https://api.pubg.com/shards/${PLATFORM}/players/${playerId}/seasons/${seasonId}`,
        { headers: authHeaders }
      );
      const statsJson = await statsRes.json();
      const gameModeStats = statsJson?.data?.attributes?.gameModeStats || {};

      return new Response(
        JSON.stringify({
          playerName,
          playerId,
          seasonId,
          platform: PLATFORM,
          gameModeStats, // contains solo / duo / squad (+ -fpp variants), each with wins, kills, damageDealt, roundsPlayed, top10s, etc.
        }),
        { headers: corsHeaders }
      );
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), {
        status: 500,
        headers: corsHeaders,
      });
    }
  },
};
