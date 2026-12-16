import { NextResponse } from "next/server";
import { clearSessionCookie, getCurrentSession } from "@/lib/auth";

export async function GET() {
  const auth = await getCurrentSession({ touchActivity: false });
  if (!auth) {
    const res = NextResponse.json({ authenticated: false }, { status: 401 });
    clearSessionCookie(res);
    return res;
  }

  return NextResponse.json({
    authenticated: true,
    user: auth.user,
    company: auth.company,
  });
}
