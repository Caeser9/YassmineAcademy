import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

type EmailConfiguration = {
  transport: 'gmail' | 'outbox';
  outboxDir?: string;
  smtpUser: string;
  smtpAppPassword: string;
  senderName: string;
  publicUrl: string;
};

const smtpPort = Number(process.env.GMAIL_SMTP_PORT || 465);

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
      this.config = { transport: 'outbox', outboxDir, smtpUser: 'outbox', smtpAppPassword: '', senderName: 'Yassmine Academy', publicUrl };
      return;
    }
    const smtpUser = process.env.GMAIL_SMTP_USER?.trim();
    const smtpAppPassword = process.env.GMAIL_SMTP_APP_PASSWORD?.replace(/\s/g, '');
    const publicUrl = process.env.WEB_PUBLIC_URL?.trim();

    if (!smtpUser || !smtpAppPassword || !publicUrl) {
      this.config = null;
      return;
    }

    try {
      const url = new URL(publicUrl);
      if (!['http:', 'https:'].includes(url.protocol) || url.search || url.hash) throw new Error('Invalid public URL');
      this.config = {
        transport: 'gmail',
        smtpUser,
        smtpAppPassword,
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

  private async sendEmail(to: string, subject: string, html: string, text: string) {
    if (!this.config) {
      this.logger.error(JSON.stringify({ event: 'email_delivery_not_configured' }));
      throw new ServiceUnavailableException({ error: { code: 'EMAIL_DELIVERY_UNAVAILABLE', message: 'Email delivery is temporarily unavailable. Please try again later.' } });
    }
    if (this.config.transport === 'outbox') {
      const file = join(this.config.outboxDir!, `${Date.now()}-${randomUUID()}.json`);
      writeFileSync(file, JSON.stringify({ to, subject, text, sentAt: new Date().toISOString() }, null, 2));
      return;
    }
    try {
      const transport = nodemailer.createTransport({
        // Port 465 is encrypted from the start; 587 switches to encryption first (some hosts block 465).
        host: 'smtp.gmail.com', port: smtpPort, secure: smtpPort === 465, requireTLS: true,
        auth: { user: this.config.smtpUser, pass: this.config.smtpAppPassword },
      });
      await transport.sendMail({ from: { name: this.config.senderName, address: this.config.smtpUser }, to, subject, html, text });
    } catch {
      this.logger.error(JSON.stringify({ event: 'gmail_delivery_failed' }));
      throw new ServiceUnavailableException({ error: { code: 'EMAIL_DELIVERY_UNAVAILABLE', message: 'Email delivery is temporarily unavailable. Please try again later.' } });
    }
  }

  async sendVerificationEmail(to: string, token: string, expiresInHours: number) {
    const verificationUrl = `${this.config?.publicUrl}/verify-email#token=${token}`;
    const htmlContent = `<p>Welcome to Yassmine Academy.</p><p><a href="${verificationUrl}">Verify your email address</a></p><p>This link expires in ${expiresInHours} hours.</p>`;
    const textContent = `Welcome to Yassmine Academy. Verify your email address: ${verificationUrl}\n\nThis link expires in ${expiresInHours} hours.`;

    await this.sendEmail(to, 'Verify your Yassmine Academy email address', htmlContent, textContent);
  }

  async sendPasswordReset(to: string, token: string, expiresInMinutes: number) {
    // After the #, the token is never sent to a server or written in its logs.
    const url = `${this.config?.publicUrl}/reset-password#token=${token}`;
    const ignore = "Si vous n'avez rien demandé, ignorez cet e-mail : votre mot de passe ne change pas.";
    const html = `<p>Bonjour,</p><p>Vous avez demandé à changer le mot de passe de votre compte Yassmine Academy.</p><p><a href="${url}">Choisir un nouveau mot de passe</a></p><p>Ce lien fonctionne une seule fois, pendant ${expiresInMinutes} minutes.</p><p>${ignore}</p>`;
    const text = `Bonjour,\n\nVous avez demandé à changer le mot de passe de votre compte Yassmine Academy.\n\nChoisir un nouveau mot de passe : ${url}\n\nCe lien fonctionne une seule fois, pendant ${expiresInMinutes} minutes.\n\n${ignore}`;
    await this.sendEmail(to, 'Changer votre mot de passe - Yassmine Academy', html, text);
  }

  /** A short French message made of plain lines. Returns false when it could not be sent. */
  async sendUpdate(to: string, subject: string, name: string, lines: string[]) {
    if (!this.config) {
      this.logger.warn('Email not configured. Skipping a class update.');
      return false;
    }
    const escape = (value: string) => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
    const loginUrl = `${this.config.publicUrl}/login`;
    const html = `<p>Bonjour ${escape(name)},</p>${lines.map((line) => `<p>${escape(line)}</p>`).join('')}<p><a href="${loginUrl}">Ouvrir mon espace</a></p><p>— L'équipe Yassmine Academy</p>`;
    const text = `Bonjour ${name},\n\n${lines.join('\n')}\n\nOuvrir mon espace : ${loginUrl}\n\n— L'équipe Yassmine Academy`;
    try {
      // Names can come from users: a subject never contains a line break.
      await this.sendEmail(to, subject.replace(/\s+/g, ' '), html, text);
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
    const dashboardUrl = `${this.config.publicUrl}/dashboard`;

    const subject = `Votre cours d'anglais sur Google Meet avec ${teacherName} - Yassmine Academy`;
    const html = `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111111; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e6eaf2; border-radius: 8px;">
        <h2 style="color: #103087; margin-top: 0;">Votre cours d'anglais démarre sur Google Meet !</h2>
        <p>Bonjour <strong>${studentName}</strong>,</p>
        <p>Votre professeur <strong>${teacherName}</strong> a démarré la réunion en ligne pour votre leçon d'anglais prévue le <strong>${formattedDate}</strong> (${timeZone}).</p>
        <div style="margin: 32px 0; text-align: center;">
          <a href="${meetUrl}" target="_blank" rel="noreferrer" style="background-color: #103087; color: #ffffff; padding: 14px 28px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px; display: inline-block;">Rejoindre la réunion Google Meet</a>
        </div>
        <p style="font-size: 14px; color: #5e6068;">Si le bouton ne fonctionne pas, copiez-collez ce lien dans votre navigateur :<br /><a href="${meetUrl}" style="color: #103087; word-break: break-all;">${meetUrl}</a></p>
        <hr style="border: none; border-top: 1px solid #e6eaf2; margin: 24px 0;" />
        <p style="font-size: 13px; color: #5e6068;">Vous pouvez également retrouver vos notifications, vos devoirs et vos cours à venir sur votre <a href="${dashboardUrl}" style="color: #103087;">tableau de bord élève</a>.</p>
        <p style="font-size: 13px; color: #5e6068; margin-bottom: 0;">— L'équipe Yassmine Academy</p>
      </div>
    `;
    const text = `Bonjour ${studentName},\n\nVotre professeur ${teacherName} a démarré la réunion en ligne pour votre leçon d'anglais du ${formattedDate} (${timeZone}).\n\nRejoignez directement la réunion Google Meet ici : ${meetUrl}\n\nRetrouvez vos cours et devoirs sur votre tableau de bord : ${dashboardUrl}\n\n— L'équipe Yassmine Academy`;

    try {
      await this.sendEmail(to, subject, html, text);
      return true;
    } catch (error) {
      this.logger.error(`Failed to send Google Meet email to ${to}: ${error instanceof Error ? error.message : 'Unknown'}`);
      return false;
    }
  }
}
