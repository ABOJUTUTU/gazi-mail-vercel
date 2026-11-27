import { context, route, payload } from "@/lib/server";
import { saveSettings } from "@/lib/server-mail";

export async function PUT(request: Request) {
  return route(async () => saveSettings(await context(request, true), await payload(request)));
}

