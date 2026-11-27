import { context, route, payload } from "@/lib/server";
import { saveDraft } from "@/lib/server-mail";

export async function POST(request: Request) {
  return route(async () => saveDraft(await context(request, true), await payload(request)));
}

