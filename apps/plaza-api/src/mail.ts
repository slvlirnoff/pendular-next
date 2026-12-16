/** Plaza's e-mails go by SMTP (Mailpit in the demo, where the panel shows them). */
import nodemailer from 'nodemailer';

export interface Mail {
  to: string;
  subject: string;
  html: string;
  text: string;
  basketId?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

export type Mailer = (m: Mail) => Promise<void>;

export function smtpMailer(url: string, from = 'Plaza demo <tickets@plaza.demo>'): Mailer {
  const t = nodemailer.createTransport(url);
  return async (m) => {
    await t.sendMail({ from, to: m.to, subject: m.subject, html: m.html, text: m.text, ...(m.basketId ? { headers: { 'X-Plaza-Basket': m.basketId } } : {}), ...(m.attachments ? { attachments: m.attachments } : {}) });
  };
}

/** Keeps the mails (tests, or no SMTP configured). */
export function memoryMailer(box: Mail[] = []): Mailer & { box: Mail[] } {
  const f = (async (m: Mail) => {
    box.push(m);
  }) as Mailer & { box: Mail[] };
  f.box = box;
  return f;
}
