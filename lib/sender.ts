import type { Connection } from "./types";

const FREE_DOMAINS = new Set(["gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "aol.com", "icloud.com", "me.com", "mac.com", "proton.me", "protonmail.com", "pm.me", "zoho.com", "mail.com", "gmx.com", "gmx.net", "yandex.com"]);

export function usesBrevoRewrite(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@")[1] ?? "";
  return FREE_DOMAINS.has(domain) || /^(?:yahoo|outlook|hotmail|live|gmx)\.[a-z.]+$/.test(domain);
}

export function senderConnectionDetails(email: string): Pick<Connection, "senderMode" | "warning"> {
  return usesBrevoRewrite(email)
    ? { senderMode: "brevo_rewrite", warning: "Brevo may replace this requested sender with an address on its managed domain, such as @...t-sender-sib.com. Replies use your Reply-to address. This does not authenticate Gmail or guarantee inbox placement." }
    : { senderMode: "authenticated_domain", warning: null };
}

export function connectionReady(connection: Connection): boolean {
  return connection.configured && connection.senderVerified && !connection.error &&
    (connection.senderMode === "brevo_rewrite" || connection.domainAuthenticated);
}
