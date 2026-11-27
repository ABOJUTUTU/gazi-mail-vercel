import { context, route } from "@/lib/server";
import { importHistory } from "@/lib/server-mail";

export async function POST(request: Request) {
  return route(async () => importHistory(await context(request, true)));
}

