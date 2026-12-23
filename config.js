// Runtime config. Edit this file per deployment; no rebuild needed.
// The anon key is public by design (access is controlled by the RLS policies in supabase/schema.sql).
window.APP_CONFIG = {
  APP_NAME: "LiveClip",
  // Direct Supabase URL, or a same-domain proxy path/URL (see README "Proxy") if the VDI blocks supabase.co.
  SUPABASE_URL: "https://xmpvljggmpzsjwahcfmm.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_Ozps8BwZXQjvJ1iVpEsK4g_15LGGGFx",
  BUCKET: "clips",
  MAX_FILE_MB: 50
};
