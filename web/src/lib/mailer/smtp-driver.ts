import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '@/lib/env';
import type { Mail, Mailer } from './types';

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (transporter) return transporter;

  const cfg = env();
  transporter = nodemailer.createTransport({
    host: cfg.SMTP_HOST,
    port: cfg.SMTP_PORT,
    secure: cfg.SMTP_SECURE,
    auth: cfg.SMTP_USER ? { user: cfg.SMTP_USER, pass: cfg.SMTP_PASS } : undefined,
  });

  return transporter;
}

export const smtpMailer: Mailer = {
  name: 'smtp',
  async send(mail: Mail): Promise<void> {
    await getTransporter().sendMail({
      from: env().MAIL_FROM,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
  },
};
