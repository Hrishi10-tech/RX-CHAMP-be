import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, Transporter } from 'nodemailer';
import { AppConfig } from '@shared/config/configuration';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** What became of a message: sent over SMTP, or only written to the log (no SMTP set up). */
export type MailOutcome = 'SENT' | 'LOGGED';

/**
 * 4.2: outgoing email over SMTP (Gmail with an app password, or any SMTP server).
 *
 * With no SMTP_HOST, nothing is sent and the message is written to the log instead,
 * so a developer's machine can run the whole forgot-password flow without an account.
 * That log carries the code, which is fine on a laptop and is why production must set
 * SMTP_HOST: a production log never should.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly mail: AppConfig['mail'];
  private transporter: Transporter | null = null;

  constructor(config: ConfigService) {
    this.mail = config.get<AppConfig['mail']>('mail') ?? {
      host: '',
      port: 465,
      secure: true,
      user: '',
      pass: '',
      from: '',
    };
  }

  /** Whether SMTP is set up, i.e. messages really leave the server. */
  get enabled(): boolean {
    return this.mail.host.length > 0;
  }

  async send(message: MailMessage): Promise<MailOutcome> {
    if (!this.enabled) {
      this.logger.warn(
        `SMTP_HOST is not set, so this email was not sent.\n` +
          `To: ${message.to}\nSubject: ${message.subject}\n\n${message.text}`,
      );
      return 'LOGGED';
    }
    await this.transport().sendMail({
      from: this.mail.from || this.mail.user,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    return 'SENT';
  }

  /** One pooled connection, made on first use so a server without mail never dials out. */
  private transport(): Transporter {
    if (!this.transporter) {
      this.transporter = createTransport({
        host: this.mail.host,
        port: this.mail.port,
        secure: this.mail.secure,
        auth: this.mail.user ? { user: this.mail.user, pass: this.mail.pass } : undefined,
        pool: true,
        maxConnections: 2,
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 30_000,
      });
    }
    return this.transporter;
  }
}
