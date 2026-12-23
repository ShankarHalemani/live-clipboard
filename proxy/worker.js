// Cloudflare Worker: forwards everything (REST, storage, realtime websocket) to Supabase.
// Deploy on workers.dev (free), then set SUPABASE_URL in config.js to the worker URL.
// Set the UPSTREAM variable (Settings > Variables) to https://YOUR-PROJECT.supabase.co
export default {
  async fetch(request, env) {
    const up = new URL(env.UPSTREAM);
    const url = new URL(request.url);
    url.protocol = up.protocol;
    url.host = up.host;
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: cors(request) });
    }
    const res = await fetch(new Request(url, request));
    if (res.status === 101) return res; // websocket upgrade
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors(request))) out.headers.set(k, v);
    return out;
  }
};
function cors(req) {
  return {
    "Access-Control-Allow-Origin": req.headers.get("Origin") || "*",
    "Access-Control-Allow-Headers": req.headers.get("Access-Control-Request-Headers") || "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS"
  };
}
