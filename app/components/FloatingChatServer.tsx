import FloatingChat from "./FloatingChat";
import { getStoreViewer, viewerIsAdmin } from "@/lib/store-viewer";

export default async function FloatingChatServer() {
  const { client: supabase, user } = await getStoreViewer();
  if (!user) return null;

  const [{ data: unread }, isAdmin] = await Promise.all([
    supabase
      .from("notifications")
      .select("id,title,link")
      .eq("user_id", user.id)
      .is("read_at", null)
      .order("created_at", { ascending: false })
      .limit(100),
    viewerIsAdmin(),
  ]);

  return (
    <FloatingChat
      key={user.id}
      initialNotifications={unread ?? []}
      userId={user.id}
      isAdmin={isAdmin}
    />
  );
}
