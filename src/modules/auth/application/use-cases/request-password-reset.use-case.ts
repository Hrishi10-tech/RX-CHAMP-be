import { Inject, Injectable, Logger } from '@nestjs/common';
import { MailService } from '@shared/mail/mail.service';
import {
  USER_REPOSITORY,
  UserRepository,
} from '@modules/users/domain/repositories/user.repository';
import {
  PASSWORD_RESET_REPOSITORY,
  PasswordResetRepository,
} from '../../domain/password-reset.repository';
import {
  RESET_CODES_PER_HOUR,
  RESET_CODE_TTL_MIN,
  hashResetCode,
  newResetCode,
  resetCodeEmail,
} from '../password-reset.rules';

/**
 * 4.2 "Forgot password", step 1: email a 6-digit code.
 *
 * Answers the same way whatever happens (unknown address, account turned off, over
 * the hourly limit), so the page cannot be used to find out who has an account. The
 * email is sent without waiting for it, so the answer also takes about the same time.
 */
@Injectable()
export class RequestPasswordResetUseCase {
  private readonly logger = new Logger(RequestPasswordResetUseCase.name);

  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(PASSWORD_RESET_REPOSITORY) private readonly resets: PasswordResetRepository,
    private readonly mail: MailService,
  ) {}

  async execute(email: string, ip: string | null, now = new Date()): Promise<void> {
    const address = (email ?? '').toLowerCase().trim();
    if (!address) return;
    const user = await this.users.findByEmail(address);
    if (!user || !user.isActive()) return;

    const hourAgo = new Date(now.getTime() - 60 * 60_000);
    if ((await this.resets.countSince(user.id, hourAgo)) >= RESET_CODES_PER_HOUR) {
      this.logger.warn(`reset code limit reached for user ${user.id}`);
      return;
    }

    const code = newResetCode();
    await this.resets.create({
      userId: user.id,
      codeHash: hashResetCode(user.id, code),
      expiresAt: new Date(now.getTime() + RESET_CODE_TTL_MIN * 60_000),
      ip,
    });

    void this.mail.send(resetCodeEmail(user.email, user.firstName, code)).catch((err) => {
      this.logger.error(`reset code email to user ${user.id} failed: ${(err as Error).message}`);
    });
  }
}
