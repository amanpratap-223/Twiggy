import { NextResponse } from "next/server";
import { getAuthenticatedUser, revokeToken, SESSION_COOKIE_NAME } from "@/lib/auth";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = await getAuthenticatedUser(request);
  if (auth) {
    revokeToken(auth.token);
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE_NAME);
  return res;
}

