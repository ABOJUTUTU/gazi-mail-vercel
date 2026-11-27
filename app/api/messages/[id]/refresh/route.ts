import { context, route } from "@/lib/server";
import { refreshMessage } from "@/lib/server-mail";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return route(async () => refreshMessage(await context(request, true), (await params).id));
}

