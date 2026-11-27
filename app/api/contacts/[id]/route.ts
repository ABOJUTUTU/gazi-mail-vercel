import { context, route, payload } from "@/lib/server";
import { patchContact, deleteContact } from "@/lib/server-mail";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return route(async () => patchContact(await context(request, true), (await params).id, await payload(request)));
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return route(async () => deleteContact(await context(request, true), (await params).id));
}

