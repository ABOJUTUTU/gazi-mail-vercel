import { context, route } from "@/lib/server";
import { checkConnection } from "@/lib/server-mail";

export async function POST(request: Request) {
  return route(async () => checkConnection(await context(request, true)));
}

