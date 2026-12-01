import { Inject, Injectable, Optional } from '@nestjs/common';
import { AuditLogService } from '@shared/audit/audit-log.service';
import { EVENT_BUS, EventBus } from '@shared/events/event-bus.port';
import { OtherDevicesSignedOutEvent } from '@shared/events/other-devices-signed-out.event';
import { ValidationError } from '@shared/exceptions/app.exception';
import { PASSWORD_HASHER, PasswordHasher } from '@shared/security/password-hasher.port';
import {
  USER_REPOSITORY,
  UserRepository,
} from '@modules/users/domain/repositories/user.repository';
import { MIN_PASSWORD_LENGTH } from '@modules/users/application/user.constants';
import {
  REFRESH_TOKEN_REPOSITORY,
  RefreshTokenRepository,
} from '../../domain/refresh-token.repository';
import {
  PASSWORD_RESET_REPOSITORY,
  PasswordResetRepository,
} from '../../domain/password-reset.repository';
import { LoginAttempts } from '../login-attempts.service';
import { RESET_CODE_MAX_TRIES, cleanResetCode, resetCodeMatches } from '../password-reset.rules';

const invalidCode = (): ValidationError =>
  new ValidationError(
    'That code is not right or has expired. Check the email, or ask for a new code.',
    'RESET_CODE_INVALID',
  );

const tooManyTries = (): ValidationError =>
  new ValidationError(
    'Too many wrong tries for that code. Ask for a new code.',
    'RESET_TOO_MANY_TRIES',
  );

/**
 * 4.2 "Forgot password", step 2: the emailed code and a new password.
 *
 * On success every session the person has ends (desktop app, phone, other browsers),
 * as with "Change password" and "sign out other devices": whoever forgot it may not be
 * the only one who knew it. Nobody is signed in by this; they sign in with the new
 * password, which also lifts any sign-in pause from earlier wrong passwords.
 */
@Injectable()
export class ResetPasswordUseCase {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(PASSWORD_RESET_REPOSITORY) private readonly resets: PasswordResetRepository,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasher,
    @Inject(REFRESH_TOKEN_REPOSITORY) private readonly refreshTokens: RefreshTokenRepository,
    @Inject(EVENT_BUS) private readonly events: EventBus,
    private readonly attempts: LoginAttempts,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  async execute(
    email: string,
    rawCode: string,
    newPassword: string,
    now = new Date(),
  ): Promise<void> {
    const next = newPassword ?? '';
    if (next.length < MIN_PASSWORD_LENGTH) {
      throw new ValidationError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`, 'WEAK_PASSWORD');
    }

    const address = (email ?? '').toLowerCase().trim();
    const user = address ? await this.users.findByEmail(address) : null;
    const open = user && user.isActive() ? await this.resets.latestOpen(user.id, now) : null;
    if (!user || !open) throw invalidCode();
    if (open.attempts >= RESET_CODE_MAX_TRIES) throw tooManyTries();

    if (!resetCodeMatches(open.codeHash, user.id, cleanResetCode(rawCode))) {
      const tries = await this.resets.addAttempt(open.id);
      throw tries >= RESET_CODE_MAX_TRIES ? tooManyTries() : invalidCode();
    }
    // Two requests with the right code at once: only one gets through.
    if (!(await this.resets.markUsed(open.id, now))) throw invalidCode();

    user.setPasswordHash(await this.hasher.hash(next));
    await this.users.save(user);
    await this.refreshTokens.revokeAllForUser(user.id);
    // Access tokens, socket tickets and the desktop app's token carry the epoch.
    await this.users.raiseAuthEpoch(user.id);
    this.attempts.recordSuccess(address);

    // Live sockets close and phones stop getting pushes.
    await this.events.publish(
      OtherDevicesSignedOutEvent.eventName,
      new OtherDevicesSignedOutEvent(user.id),
    );
    await this.audit?.record({
      actorId: user.id,
      action: 'USER_PASSWORD_RESET',
      entity: 'USER',
      entityId: user.id,
      metadata: { via: 'EMAIL_CODE' },
    });
  }
}
