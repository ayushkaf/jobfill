export type Mail = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

/** One interface, two drivers (`console` for dev, `smtp` for prod). Swapping in
 *  a transactional-email API later means adding a third driver, nothing more. */
export interface Mailer {
  readonly name: string;
  send(mail: Mail): Promise<void>;
}
