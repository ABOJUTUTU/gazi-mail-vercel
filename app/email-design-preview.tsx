"use client";

import { useMemo, useState } from "react";
import { Monitor, Smartphone } from "lucide-react";
import type { MailSettings } from "@/lib/types";
import { renderEmailHtml } from "@/lib/email-template";

export function EmailDesignPreview({ settings, subject, body }: { settings: MailSettings; subject: string; body: string }) {
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const html = useMemo(() => renderEmailHtml(settings, subject, body), [settings, subject, body]);
  return <section className="email-design" aria-label="Email appearance">
    <div className="email-design-toolbar"><span>Gazi Dev email design</span><div role="group" aria-label="Preview size">
      <button type="button" aria-label="Desktop email preview" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}><Monitor size={15} /></button>
      <button type="button" aria-label="Mobile email preview" aria-pressed={device === "mobile"} onClick={() => setDevice("mobile")}><Smartphone size={15} /></button>
    </div></div>
    <div className="email-design-canvas"><iframe className={device === "mobile" ? "email-design-mobile" : ""} title="Email design preview" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={html} /></div>
    <p className="email-design-note">Your message keeps this design. Spacing may vary between email apps.</p>
  </section>;
}
