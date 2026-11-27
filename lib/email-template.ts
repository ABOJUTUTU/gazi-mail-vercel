import type { MailSettings } from "./types";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

function formatLine(line: string): string {
  let html = "", cursor = 0;
  for (const match of line.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const start = match.index!;
    let address = match[0].replace(/[.,!?;:]+$/, "");
    // Leave punctuation around a URL outside its link, while retaining balanced
    // parentheses used in real URL paths.
    let extraClosing = (address.match(/\)/g)?.length ?? 0) - (address.match(/\(/g)?.length ?? 0);
    while (extraClosing > 0 && address.endsWith(")")) { address = address.slice(0, -1); extraClosing--; }
    html += escapeHtml(line.slice(cursor, start));
    let valid = false;
    try { const url = new URL(address); valid = ["http:", "https:"].includes(url.protocol) && !url.username && !url.password; } catch { /* Render invalid links as text. */ }
    html += valid
      ? `<a href="${escapeHtml(address)}" target="_blank" rel="noopener noreferrer" style="color:#245d49;text-decoration:underline;text-underline-offset:3px;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(address)}</a>`
      : escapeHtml(address);
    cursor = start + address.length;
  }
  return html + escapeHtml(line.slice(cursor));
}

/** The same image-free, escaped HTML is used by the review and Brevo payload. */
export function renderEmailHtml(settings: MailSettings, subject: string, body: string): string {
  const paragraphs = body.replace(/\r\n?/g, "\n").split(/\n[\t ]*\n/);
  const content = paragraphs.map((paragraph, index) => `<p style="margin:0 0 ${index === paragraphs.length - 1 ? 0 : 20}px;font:16px/1.75 Arial,Helvetica,sans-serif;color:#31473e;overflow-wrap:anywhere;word-break:break-word;">${paragraph.split("\n").map(formatLine).join("<br>")}</p>`).join("\n");
  const preheader = escapeHtml(body.replace(/\s+/g, " ").trim().slice(0, 150));
  const replyHref = `mailto:${encodeURIComponent(settings.replyTo)}`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(subject)}</title>
  <style>
    body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
    table,td{mso-table-lspace:0pt;mso-table-rspace:0pt}
    @media only screen and (max-width:480px){.email-outer{padding:16px 8px!important}.email-padding{padding-left:24px!important;padding-right:24px!important}.email-title{font-size:25px!important;line-height:1.3!important}}
  </style>
</head>
<body style="margin:0;padding:0;width:100%;background-color:#f5f5ee;font-family:Arial,Helvetica,sans-serif;">
  <div style="display:none;font-size:1px;line-height:1px;color:#f5f5ee;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f5f5ee" style="width:100%;background-color:#f5f5ee;">
    <tr><td class="email-outer" align="center" style="padding:40px 16px;">
      <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #e0e6da;border-radius:12px;overflow:hidden;">
        <tr><td height="5" bgcolor="#ca623c" style="height:5px;line-height:5px;font-size:0;background-color:#ca623c;">&nbsp;</td></tr>
        <tr><td class="email-padding" bgcolor="#163d30" style="padding:27px 36px;background-color:#163d30;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td width="50" valign="middle" style="width:50px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="38" height="38" align="center" bgcolor="#dce6c5" style="width:38px;height:38px;border-radius:8px;background-color:#dce6c5;color:#163d30;font:bold 25px/38px Georgia,serif;">G</td></tr></table></td>
            <td valign="middle"><div style="font:bold 15px/1.4 Arial,Helvetica,sans-serif;letter-spacing:3px;color:#f6f7ee;">GAZI DEV</div><div style="margin-top:3px;font:11px/1.5 Arial,Helvetica,sans-serif;letter-spacing:1px;color:#c5d4c4;">${escapeHtml(settings.senderName)}</div></td>
          </tr></table>
        </td></tr>
        <tr><td class="email-padding" style="padding:34px 36px 25px;">
          <h1 class="email-title" style="margin:0;font:normal 29px/1.25 Arial,Helvetica,sans-serif;letter-spacing:-0.6px;color:#173c30;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(subject)}</h1>
          <table role="presentation" width="38" cellpadding="0" cellspacing="0" border="0" style="width:38px;margin-top:22px;"><tr><td height="3" bgcolor="#ca623c" style="height:3px;line-height:3px;font-size:0;background-color:#ca623c;">&nbsp;</td></tr></table>
        </td></tr>
        <tr><td class="email-padding" style="padding:0 36px 34px;">${content}</td></tr>
        <tr><td class="email-padding" bgcolor="#fafbf6" style="padding:21px 36px;border-top:1px solid #e7ebdf;background-color:#fafbf6;">
          <p style="margin:0 0 5px;font:10px/1.5 Arial,Helvetica,sans-serif;letter-spacing:1.4px;color:#71806c;">REPLY DIRECTLY</p>
          <a href="${escapeHtml(replyHref)}" style="font:13px/1.6 Arial,Helvetica,sans-serif;color:#245d49;text-decoration:none;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(settings.replyTo)}</a>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;
}
