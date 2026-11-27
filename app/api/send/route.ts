import { context, route, payload } from "@/lib/server";
import { sendMessage } from "@/lib/server-mail";

export async function POST(request: Request) {
  return route(async () => sendMessage(await context(request, true), await payload(request)));
}

