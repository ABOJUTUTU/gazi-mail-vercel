import { context, route } from "@/lib/server";
import { workspace } from "@/lib/server-mail";

export async function GET(request: Request) {
  return route(async () => workspace(await context(request, false)));
}

