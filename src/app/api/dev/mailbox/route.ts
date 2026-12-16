import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isDevMailboxEnabled } from "@/lib/env";

export async function GET(req: Request) {
  if (!isDevMailboxEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const url = new URL(req.url);
  const to = url.searchParams.get("to")?.trim().toLowerCase();

  const messages = await prisma.devEmailMessage.findMany({
    where: to ? { to } : undefined,
    orderBy: { createdAt: "desc" },
    take: 25,
  });

  return NextResponse.json({ messages });
}
