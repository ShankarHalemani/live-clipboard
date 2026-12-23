# LiveClip

Real-time clipboard: rooms by code or QR, live text, saved clips, images, files up to 50 MB. Nothing expires; items stay until deleted. Static front end (no build step) plus Supabase (free tier) for database, realtime and storage.

## Setup
1. Create a free project at supabase.com.
2. SQL Editor: run `supabase/schema.sql`.
3. Edit `config.js`: set `SUPABASE_URL` and `SUPABASE_ANON_KEY` (Project Settings > API).
4. Test locally: `npx serve .`.

## Deploy to many domains
The app has no domain settings. Share links use whatever origin it is served from, so you can deploy the same folder anywhere:
- Netlify: drag the folder onto app.netlify.com/drop, or connect the repo. Repeat for more `*.netlify.app` names, or add domain aliases.
- Cloudflare Pages (`*.pages.dev`), Vercel (`*.vercel.app`), GitHub Pages (`*.github.io`): publish the folder as is.
- Your own domain: add it in the host's domain settings.

Each deployment can have its own `config.js`.

## If the VDI blocks supabase.co (Proxy)
Deploy `proxy/worker.js` as a Cloudflare Worker with variable `UPSTREAM=https://YOUR-PROJECT.supabase.co`, then set `SUPABASE_URL` to the worker URL. Use a different worker name per domain if needed.

## Notes
- Room code is the access secret. Files are in a public bucket under random UUID paths.
- Only the host (browser that created the room) can lock it. Locking blocks writes at the database level.
- Nothing expires. The Supabase free tier has 1 GB storage and 500 MB database, so delete old items occasionally (the Delete buttons remove the stored file too).
- Check your company policy before moving files out of a VDI.
