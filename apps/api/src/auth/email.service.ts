import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { emailLogo, renderEmail, type EmailContent } from './email-template';

type EmailConfiguration = {
  transport: 'smtp' | 'outbox';
  outboxDir?: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPassword: string;
  senderName: string;
  publicUrl: string;
};

/** The mailbox of the academy's own domain when SMTP_HOST is set, otherwise Gmail. */
function smtpSettings() {
  const smtpHost = process.env.SMTP_HOST?.trim();
  if (smtpHost) return {
    smtpHost, smtpPort: Number(process.env.SMTP_PORT || 465),
    smtpUser: process.env.SMTP_USER?.trim(), smtpPassword: process.env.SMTP_PASSWORD,
  };
  return {
    smtpHost: 'smtp.gmail.com', smtpPort: Number(process.env.GMAIL_SMTP_PORT || 465),
    // Google shows its app passwords with spaces.
    smtpUser: process.env.GMAIL_SMTP_USER?.trim(), smtpPassword: process.env.GMAIL_SMTP_APP_PASSWORD?.replace(/\s/g, ''),
  };
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly config: EmailConfiguration | null;

  constructor() {
    // `outbox` writes each email as a JSON file instead of sending it (local development and tests).
    if (process.env.EMAIL_TRANSPORT === 'outbox') {
      const outboxDir = process.env.EMAIL_OUTBOX_DIR?.trim();
      if (!outboxDir) throw new Error('EMAIL_OUTBOX_DIR is required when EMAIL_TRANSPORT=outbox.');
      mkdirSync(outboxDir, { recursive: true });
      const publicUrl = (process.env.WEB_PUBLIC_URL?.trim() || 'http://localhost:3000').replace(/\/$/, '');
      this.config = { transport: 'outbox', outboxDir, smtpHost: '', smtpPort: 0, smtpUser: 'outbox', smtpPassword: '', senderName: 'Yassmine Academy', publicUrl };
      return;
    }
    const { smtpHost, smtpPort, smtpUser, smtpPassword } = smtpSettings();
    const publicUrl = process.env.WEB_PUBLIC_URL?.trim();

    if (!smtpUser || !smtpPassword || !publicUrl) {
      this.config = null;
      return;
    }

    try {
      const url = new URL(publicUrl);
      if (!['http:', 'https:'].includes(url.protocol) || url.search || url.hash) throw new Error('Invalid public URL');
      this.config = {
        transport: 'smtp',
        smtpHost,
        smtpPort,
        smtpUser,
        smtpPassword,
        senderName: process.env.GMAIL_SENDER_NAME?.trim() || 'Yassmine Academy',
        publicUrl: url.toString().replace(/\/$/, ''),
      };
    } catch {
      this.config = null;
    }
  }

  get isConfigured() {
    return this.config !== null;
  }

  private async sendEmail(to: string, subject: string, content: EmailContent) {
    if (!this.config) {
      this.logger.error(JSON.stringify({ event: 'email_delivery_not_configured' }));
      throw new ServiceUnavailableException({ error: { code: 'EMAIL_DELIVERY_UNAVAILABLE', message: 'Email delivery is temporarily unavailable. Please try again later.' } });
    }
    const { html, text } = renderEmail(content, { name: this.config.senderName, url: this.config.publicUrl });
    if (this.config.transport === 'outbox') {
      const file = join(this.config.outboxDir!, `${Date.now()}-${randomUUID()}.json`);
      writeFileSync(file, JSON.stringify({ to, subject, text, html, sentAt: new Date().toISOString() }, null, 2));
      return;
    }
    try {
      const transport = nodemailer.createTransport({
        // Port 465 is encrypted from the start; 587 switches to encryption first (some hosts block 465).
        host: this.config.smtpHost, port: this.config.smtpPort, secure: this.config.smtpPort === 465, requireTLS: true,
        auth: { user: this.config.smtpUser, pass: this.config.smtpPassword },
      });
      await transport.sendMail({ from: { name: this.config.senderName, address: this.config.smtpUser }, to, subject, html, text, attachments: [emailLogo] });
    } catch {
      this.logger.error(JSON.stringify({ event: 'email_delivery_failed' }));
      throw new ServiceUnavailableException({ error: { code: 'EMAIL_DELIVERY_UNAVAILABLE', message: 'Email delivery is temporarily unavailable. Please try again later.' } });
    }
  }

  /** In the language chosen when signing up. The other emails are in French, like the notifications. */
  async sendVerificationEmail(to: string, token: string, expiresInHours: number, locale: 'fr' | 'en' = 'fr') {
    const url = `${this.config?.publicUrl}/verify-email#token=${token}`;
    if (locale === 'fr') return this.sendEmail(to, 'Confirmez votre adresse e-mail - Yassmine Academy', {
      language: 'fr',
      title: 'Confirmez votre adresse e-mail',
      greeting: 'Bonjour,',
      lines: ['Bienvenue à Yassmine Academy.', "Une dernière étape pour ouvrir votre compte : confirmez que cette adresse est bien la vôtre."],
      button: { label: 'Confirmer mon adresse', url },
      showLink: true,
      notes: [`Ce lien expire dans ${expiresInHours} heures.`],
    });
    await this.sendEmail(to, 'Verify your Yassmine Academy email address', {
      language: 'en',
      title: 'Verify your email address',
      lines: ['Welcome to Yassmine Academy.', 'One last step to open your account: confirm that this address is yours.'],
      button: { label: 'Verify my email address', url },
      showLink: true,
      notes: [`This link expires in ${expiresInHours} hours.`],
    });
  }

  async sendPasswordReset(to: string, token: string, expiresInMinutes: number) {
    await this.sendEmail(to, 'Changer votre mot de passe - Yassmine Academy', {
      language: 'fr',
      title: 'Changer votre mot de passe',
      greeting: 'Bonjour,',
      lines: ['Vous avez demandé à changer le mot de passe de votre compte Yassmine Academy.'],
      // After the #, the token is never sent to a server or written in its logs.
      button: { label: 'Choisir un nouveau mot de passe', url: `${this.config?.publicUrl}/reset-password#token=${token}` },
      showLink: true,
      notes: [
        `Ce lien fonctionne une seule fois, pendant ${expiresInMinutes} minutes.`,
        "Si vous n'avez rien demandé, ignorez cet e-mail : votre mot de passe ne change pas.",
      ],
    });
  }

  /** A short French message made of plain lines. Returns false when it could not be sent. */
  async sendUpdate(to: string, subject: string, name: string, lines: string[]) {
    if (!this.config) {
      this.logger.warn('Email not configured. Skipping a class update.');
      return false;
    }
    try {
      // Names can come from users: a subject never contains a line break.
      const title = subject.replace(/\s+/g, ' ');
      await this.sendEmail(to, title, {
        language: 'fr',
        title: title.replace(/ - Yassmine Academy$/, ''),
        greeting: `Bonjour ${name},`,
        lines,
        button: { label: 'Ouvrir mon espace', url: `${this.config.publicUrl}/login` },
      });
      return true;
    } catch {
      return false;
    }
  }

  async sendGoogleMeetNotification(
    to: string,
    studentName: string,
    meetUrl: string,
    startsAt: Date,
    timeZone: string,
    teacherName: string,
  ) {
    if (!this.config) {
      this.logger.warn(`Email not configured. Skipping Google Meet invite to ${to}`);
      return false;
    }
    const formattedDate = new Intl.DateTimeFormat('fr-FR', {
      timeZone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(startsAt);

    try {
      await this.sendEmail(to, `Votre cours d'anglais sur Google Meet avec ${teacherName} - Yassmine Academy`, {
        language: 'fr',
        title: "Votre cours d'anglais démarre sur Google Meet",
        greeting: `Bonjour ${studentName},`,
        lines: [
          `Votre professeur ${teacherName} a démarré la réunion en ligne.`,
          `Séance : ${formattedDate} (${timeZone})`,
        ],
        button: { label: 'Rejoindre la réunion', url: meetUrl },
        showLink: true,
        notes: [`Retrouvez vos cours et vos devoirs dans votre espace : ${this.config.publicUrl}/dashboard`],
      });
      return true;
    } catch (error) {
      this.logger.error(`Failed to send Google Meet email to ${to}: ${error instanceof Error ? error.message : 'Unknown'}`);
      return false;
    }
  }
}
