import { context, route, payload } from "@/lib/server";
import { createContact } from "@/lib/server-mail";

export async function POST(request: Request) {
  return route(async () => createContact(await context(request, true), await payload(request)));
}

