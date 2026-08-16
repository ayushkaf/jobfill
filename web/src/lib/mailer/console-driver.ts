import type { Mail, Mailer } from './types';

/** Dev driver: prints the message to the terminal running `npm run dev`. */
export const consoleMailer: Mailer = {
  name: 'console',
  async send(mail: Mail): Promise<void> {
    const line = '─'.repeat(68);
    console.log(
      [
        '',
        line,
        '  JobFill — outgoing email (console driver, nothing actually sent)',
        line,
        `  To:      ${mail.to}`,
        `  Subject: ${mail.subject}`,
        line,
        mail.text
          .split('\n')
          .map((l) => `  ${l}`)
          .join('\n'),
        line,
        '',
      ].join('\n'),
    );
  },
};
