import { env } from '@/lib/env';
import { consoleMailer } from './console-driver';
import { smtpMailer } from './smtp-driver';
import type { Mailer } from './types';

export type { Mail, Mailer } from './types';

let cached: Mailer | null = null;

export function mailer(): Mailer {
  if (cached) return cached;
  cached = env().MAIL_DRIVER === 'smtp' ? smtpMailer : consoleMailer;
  return cached;
}

const BRAND = 'JobFill';

function shell(bodyLines: string[]): string {
  return [`${BRAND}`, '', ...bodyLines, '', '—', `${BRAND} · ${env().APP_URL}`].join('\n');
}

const PURPOSE_COPY = {
  signup: {
    subject: `${BRAND} — confirm your email`,
    lead: 'Welcome. Enter this code to finish creating your account:',
  },
  login: {
    subject: `${BRAND} — your sign-in code`,
    lead: 'Enter this code to finish signing in:',
  },
  reset: {
    subject: `${BRAND} — password reset code`,
    lead: 'Enter this code to reset your password:',
  },
} as const;

export async function sendOtpEmail(
  to: string,
  code: string,
  purpose: keyof typeof PURPOSE_COPY,
): Promise<void> {
  const copy = PURPOSE_COPY[purpose];

  await mailer().send({
    to,
    subject: copy.subject,
    text: shell([
      copy.lead,
      '',
      `    ${code}`,
      '',
      'It expires in 10 minutes and can be used once.',
      "If you didn't request this, you can ignore this email.",
    ]),
  });
}

/**
 * Sent when someone tries to register an email that already has a verified
 * account. Registration itself still returns the generic "check your email"
 * response, so an attacker probing addresses learns nothing — but the real
 * owner gets told what happened.
 */
export async function sendAccountExistsEmail(to: string): Promise<void> {
  await mailer().send({
    to,
    subject: `${BRAND} — you already have an account`,
    text: shell([
      'Someone just tried to register an account with this email address.',
      '',
      'You already have one, so we did not create a second. Sign in instead:',
      `${env().APP_URL}/login`,
      '',
      "If that wasn't you, no action is needed — but consider changing your password.",
    ]),
  });
}

export async function sendPasswordChangedEmail(to: string): Promise<void> {
  await mailer().send({
    to,
    subject: `${BRAND} — your password was changed`,
    text: shell([
      'Your password was just changed.',
      '',
      "If this wasn't you, reset your password immediately:",
      `${env().APP_URL}/login`,
    ]),
  });
}
