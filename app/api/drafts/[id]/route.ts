import { context, route } from "@/lib/server";
import { deleteDraft } from "@/lib/server-mail";

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return route(async () => deleteDraft(await context(request, true), (await params).id));
}

