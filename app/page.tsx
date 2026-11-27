import { getCurrentUser } from "../lib/auth";
import { redirect } from "next/navigation";
import MailWorkspace from "./workspace";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await getCurrentUser();
  if(!user)redirect("/login");
  return <MailWorkspace accountEmail={user.email} />;
}
