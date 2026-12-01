import { cache } from "react";
import { createClient } from "./supabase/server";

// React memoizes these reads only inside the current server render.
export const getStoreViewer = cache(async () => {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  return { client, user, error };
});

export const viewerIsAdmin = cache(async () => {
  const { client, user } = await getStoreViewer();
  if (!user) return false;
  const { data, error } = await client.from("admins").select("role").eq("user_id", user.id).maybeSingle();
  return Boolean(!error && data && ["owner", "admin"].includes(data.role));
});
