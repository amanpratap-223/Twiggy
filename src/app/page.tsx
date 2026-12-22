import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getUserByToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import { GenieWorkspace } from "@/components/GenieWorkspace";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE_NAME)?.value;
  const user = getUserByToken(token);

  if (!user) {
    redirect("/login");
  }

  return <GenieWorkspace initialUser={user} />;
}

