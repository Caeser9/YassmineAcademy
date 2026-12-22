import { join } from 'node:path';

/** The white logo, sent inside the email: it shows even when the site cannot be reached. */
export const emailLogo = { filename: 'logo.png', path: join(__dirname, '../../assets/logo.png'), cid: 'logo@yassmine-academy', contentDisposition: 'inline' as const };

export type EmailContent = {
  language: 'fr' | 'en';
  title: string;
  /** "Bonjour Sami," */
  greeting?: string;
  lines: string[];
  button: { label: string; url: string };
  /** Shows the address under the button, for the emails that are useless without it. */
  showLink?: boolean;
  /** Smaller text at the end: how long a link lasts, what to do when nothing was asked. */
  notes?: string[];
};

// The colours of the site (apps/web/src/app/globals.css).
const color = { navy: '#103087', red: '#d8131d', ink: '#111111', muted: '#5e6068', white: '#ffffff', surface: '#edf2ff', border: '#e6eaf2' };
const font = "font-family:Arial,'Helvetica Neue',sans-serif;";
const words = {
  fr: { fallback: 'Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :', signature: (name: string) => `L'équipe ${name}`, reason: (name: string) => `Vous recevez cet e-mail car votre adresse est utilisée sur ${name}.` },
  en: { fallback: 'If the button does not work, copy this link into your browser:', signature: (name: string) => `The ${name} team`, reason: (name: string) => `You receive this email because your address is used on ${name}.` },
};

/** Names and messages come from users: everything is escaped here, and only here. */
const escape = (value: string) => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

/** "Prix : 30 DT" puts its label in bold. A longer beginning is a sentence, not a label. */
function line(value: string) {
  const labelled = /^([^:.«]{2,24}) : (.+)$/s.exec(value);
  return labelled ? `<strong style="color:${color.navy};">${escape(labelled[1]!)} :</strong> ${escape(labelled[2]!)}` : escape(value);
}

/**
 * The look shared by every email. Tables and inline styles on purpose: Gmail and Outlook
 * ignore most of what a web page can use.
 */
export function renderEmail(content: EmailContent, brand: { name: string; url: string }) {
  const text = words[content.language];
  const url = escape(content.button.url);
  const paragraph = (html: string, style = '') => `<p style="margin:0 0 14px;${font}font-size:16px;line-height:1.55;color:${color.ink};${style}">${html}</p>`;
  const small = `font-size:14px;color:${color.muted};`;

  const html = `<!doctype html>
<html lang="${content.language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escape(content.title)}</title>
</head>
<body style="margin:0;padding:0;background-color:${color.surface};">
<div style="display:none;max-height:0;overflow:hidden;">${escape((content.lines[0] ?? content.title).slice(0, 140))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${color.surface}">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
<tr><td align="center" bgcolor="${color.navy}" style="padding:26px 24px;border-radius:16px 16px 0 0;">
<a href="${escape(brand.url)}" style="${font}font-size:24px;font-weight:bold;color:${color.white};text-decoration:none;"><img src="cid:${emailLogo.cid}" width="230" alt="${escape(brand.name)}" style="display:block;width:230px;max-width:100%;height:auto;border:0;color:${color.white};"></a>
</td></tr>
<tr><td height="4" bgcolor="${color.red}" style="height:4px;font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td bgcolor="${color.white}" style="padding:32px 28px 18px;">
<h1 style="margin:0 0 20px;${font}font-size:24px;line-height:1.25;letter-spacing:-0.02em;color:${color.navy};">${escape(content.title)}</h1>
${content.greeting ? paragraph(escape(content.greeting)) : ''}
${content.lines.map((value) => paragraph(line(value).replace(/\n/g, '<br>'))).join('\n')}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0;">
<tr><td align="center" bgcolor="${color.red}" style="border-radius:20px;"><a href="${url}" style="display:inline-block;padding:13px 30px;${font}font-size:16px;font-weight:bold;color:${color.white};text-decoration:none;border-radius:20px;">${escape(content.button.label)}</a></td></tr>
</table>
${content.showLink ? paragraph(`${text.fallback}<br><a href="${url}" style="color:${color.navy};word-break:break-all;">${url}</a>`, small) : ''}
${(content.notes ?? []).map((value) => paragraph(escape(value), small)).join('\n')}
</td></tr>
<tr><td bgcolor="${color.white}" style="padding:0 28px 26px;border-radius:0 0 16px 16px;">
<p style="margin:0;padding-top:18px;border-top:1px solid ${color.border};${font}font-size:14px;line-height:1.5;color:${color.muted};">${escape(text.signature(brand.name))}</p>
</td></tr>
<tr><td align="center" style="padding:18px 24px;${font}font-size:12px;line-height:1.5;color:${color.muted};">${escape(text.reason(brand.name))}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  const colon = content.language === 'fr' ? ' :' : ':';
  const plain = [content.greeting, content.lines.join('\n'), `${content.button.label}${colon} ${content.button.url}`, ...(content.notes ?? []), text.signature(brand.name)]
    .filter(Boolean).join('\n\n');
  return { html, text: plain };
}
