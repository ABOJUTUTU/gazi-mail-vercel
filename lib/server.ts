import { getDatabase, type Database } from "./database";
import { getCurrentUser } from "./auth";
import { ApiError } from "./validation";

export type Context = { db: Database; ownerId: string; apiKey?: string };
export async function context(request: Request, mutation = false): Promise<Context> {
  const user = await getCurrentUser();
  if (!user) throw new ApiError(401, "Sign in with the verified owner account to use your private mail workspace.");
  if (mutation) {
    const origin = request.headers.get("origin");
    if (!origin || origin !== new URL(request.url).origin || request.headers.get("sec-fetch-site") === "cross-site") throw new ApiError(403, "This request must come from your mail workspace.");
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new ApiError(415, "Use application/json for this request.");
  }
  return { db: getDatabase(), ownerId: user.userId, apiKey: process.env.BREVO_API_KEY };
}
export async function payload(request: Request): Promise<unknown> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > 2900000) throw new ApiError(413, "The request is too large. PDFs must be at most 2 MB.");
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, "A JSON request body is required.");
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2900000) { await reader.cancel(); throw new ApiError(413, "The request is too large. PDFs must be at most 2 MB."); }
    chunks.push(value);
  }
  const all = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(all)); } catch { throw new ApiError(400, "The request body is not valid JSON."); }
}
export async function route(run: () => Promise<unknown>, success = 200): Promise<Response> {
  try { return Response.json(await run(), { status: success, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } }); }
  catch (error) {
    const known = error instanceof ApiError;
    // Do not expose D1 errors, headers, provider payloads, or server secrets.
    return Response.json({ error: known ? error.message : "The request could not be completed. Please try again or check the workspace setup." }, { status: known ? error.status : 500, headers: { "cache-control": "no-store" } });
  }
}
