import AuthPanel from "@/components/AuthPanel";
import HoshinoDashboard from "@/components/HoshinoDashboard";
import SetupNotice from "@/components/SetupNotice";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function Home() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return <SetupNotice />;
  }

  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();

  if (error || !user) {
    return <AuthPanel />;
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, username, avatar_path, mood")
    .eq("id", user.id)
    .maybeSingle();

  return (
    <HoshinoDashboard
      user={{
        id: user.id,
        email: user.email ?? "",
        username: profile?.username ?? user.user_metadata?.username ?? "new_user",
        avatarPath: profile?.avatar_path ?? "/avatars/penguin.jpg",
        mood: profile?.mood ?? "Just exploring"
      }}
    />
  );
}
