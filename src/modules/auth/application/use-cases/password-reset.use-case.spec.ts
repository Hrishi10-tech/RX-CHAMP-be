import { OtherDevicesSignedOutEvent } from '@shared/events/other-devices-signed-out.event';
import { PasswordResetRecord } from '../../domain/password-reset.repository';
import { LoginAttempts } from '../login-attempts.service';
import {
  RESET_CODE_MAX_TRIES,
  RESET_CODE_TTL_MIN,
  cleanResetCode,
  hashResetCode,
  newResetCode,
  resetCodeEmail,
  resetCodeMatches,
} from '../password-reset.rules';
import { RequestPasswordResetUseCase } from './request-password-reset.use-case';
import { ResetPasswordUseCase } from './reset-password.use-case';

const NOW = new Date('2026-11-30T10:00:00Z');

function person(active = true) {
  return {
    id: 'u1',
    email: 'uma@acme.test',
    firstName: 'Uma',
    isActive: () => active,
    setPasswordHash: jest.fn(),
  };
}

function openCode(code: string, over: Partial<PasswordResetRecord> = {}): PasswordResetRecord {
  return {
    id: 'r1',
    userId: 'u1',
    codeHash: hashResetCode('u1', code),
    expiresAt: new Date(NOW.getTime() + 10 * 60_000),
    attempts: 0,
    usedAt: null,
    createdAt: NOW,
    ...over,
  };
}

describe('password reset rules (4.2)', () => {
  it('makes 6-digit codes, leading zeros kept', () => {
    for (let i = 0; i < 50; i += 1) expect(newResetCode()).toMatch(/^\d{6}$/);
  });

  it('reads a code typed with spaces', () => {
    expect(cleanResetCode(' 482 913 ')).toBe('482913');
  });

  it('binds the hash to the person', () => {
    expect(hashResetCode('u1', '123456')).not.toBe(hashResetCode('u2', '123456'));
    expect(resetCodeMatches(hashResetCode('u1', '123456'), 'u1', '123456')).toBe(true);
    expect(resetCodeMatches(hashResetCode('u1', '123456'), 'u1', '123457')).toBe(false);
  });

  it('puts the code and how long it works in the email, with no dash characters', () => {
    const mail = resetCodeEmail('uma@acme.test', 'Uma', '012345');
    expect(mail.to).toBe('uma@acme.test');
    expect(mail.subject).toContain('012345');
    expect(mail.text).toContain('012345');
    expect(mail.text).toContain(`${RESET_CODE_TTL_MIN} minutes`);
    expect(mail.html).toContain('012345');
    expect(`${mail.subject}${mail.text}${mail.html}`).not.toMatch(/[–—]/);
  });
});

describe('RequestPasswordResetUseCase (4.2)', () => {
  function setup(user: ReturnType<typeof person> | null = person(), sentThisHour = 0) {
    const users = { findByEmail: jest.fn().mockResolvedValue(user) };
    const resets = {
      countSince: jest.fn().mockResolvedValue(sentThisHour),
      create: jest.fn().mockResolvedValue(undefined),
    };
    const mail = { send: jest.fn().mockResolvedValue('SENT') };
    const useCase = new RequestPasswordResetUseCase(users as never, resets as never, mail as never);
    return { useCase, users, resets, mail };
  }

  it('stores only a hash and emails the code, valid for 15 minutes', async () => {
    const { useCase, users, resets, mail } = setup();
    await useCase.execute('  Uma@Acme.test ', '10.0.0.1', NOW);
    expect(users.findByEmail).toHaveBeenCalledWith('uma@acme.test');
    const stored = resets.create.mock.calls[0][0];
    const sent = mail.send.mock.calls[0][0];
    const code = /is (\d{6})\./.exec(sent.text)?.[1] as string;
    expect(code).toMatch(/^\d{6}$/);
    expect(stored.codeHash).toBe(hashResetCode('u1', code));
    expect(stored.codeHash).not.toContain(code);
    expect(stored.expiresAt).toEqual(new Date(NOW.getTime() + RESET_CODE_TTL_MIN * 60_000));
    expect(stored.ip).toBe('10.0.0.1');
    expect(sent.to).toBe('uma@acme.test');
  });

  it('does nothing, quietly, for an unknown email', async () => {
    const { useCase, resets, mail } = setup(null);
    await expect(useCase.execute('nobody@acme.test', null, NOW)).resolves.toBeUndefined();
    expect(resets.create).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('does nothing, quietly, for an account that is turned off', async () => {
    const { useCase, resets, mail } = setup(person(false));
    await expect(useCase.execute('uma@acme.test', null, NOW)).resolves.toBeUndefined();
    expect(resets.create).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('stops at 3 codes an hour', async () => {
    const { useCase, resets, mail } = setup(person(), 3);
    await expect(useCase.execute('uma@acme.test', null, NOW)).resolves.toBeUndefined();
    expect(resets.create).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('a failed email never fails the request', async () => {
    const { useCase, mail } = setup();
    mail.send.mockRejectedValue(new Error('smtp down'));
    await expect(useCase.execute('uma@acme.test', null, NOW)).resolves.toBeUndefined();
  });
});

describe('ResetPasswordUseCase (4.2)', () => {
  function setup(open: PasswordResetRecord | null = openCode('482913'), user = person()) {
    const users = {
      findByEmail: jest.fn().mockResolvedValue(user),
      save: jest.fn().mockResolvedValue(user),
      raiseAuthEpoch: jest.fn().mockResolvedValue(undefined),
    };
    const resets = {
      latestOpen: jest.fn().mockResolvedValue(open),
      addAttempt: jest.fn().mockResolvedValue((open?.attempts ?? 0) + 1),
      markUsed: jest.fn().mockResolvedValue(true),
    };
    const hasher = { hash: jest.fn().mockResolvedValue('new-hash') };
    const refreshTokens = { revokeAllForUser: jest.fn().mockResolvedValue(2) };
    const events = { publish: jest.fn().mockResolvedValue(undefined), subscribe: jest.fn() };
    const attempts = new LoginAttempts();
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const useCase = new ResetPasswordUseCase(
      users as never,
      resets as never,
      hasher as never,
      refreshTokens as never,
      events as never,
      attempts,
      audit as never,
    );
    return { useCase, user, users, resets, refreshTokens, events, attempts, audit };
  }

  it('sets the new password and signs the person out everywhere', async () => {
    const { useCase, user, users, resets, refreshTokens, events, audit } = setup();
    await useCase.execute('uma@acme.test', '482 913', 'new-password', NOW);
    expect(resets.markUsed).toHaveBeenCalledWith('r1', NOW);
    expect(user.setPasswordHash).toHaveBeenCalledWith('new-hash');
    expect(users.save).toHaveBeenCalledWith(user);
    expect(refreshTokens.revokeAllForUser).toHaveBeenCalledWith('u1');
    expect(users.raiseAuthEpoch).toHaveBeenCalledWith('u1');
    const [name, event] = events.publish.mock.calls[0] as [string, OtherDevicesSignedOutEvent];
    expect(name).toBe(OtherDevicesSignedOutEvent.eventName);
    expect(event.userId).toBe('u1');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_PASSWORD_RESET', entityId: 'u1' }),
    );
  });

  it('lifts a sign-in pause from earlier wrong passwords', async () => {
    const { useCase, attempts } = setup();
    for (let i = 0; i < LoginAttempts.MAX_FAILURES; i += 1) attempts.recordFailure('uma@acme.test');
    expect(() => attempts.assertAllowed('uma@acme.test')).toThrow();
    await useCase.execute('uma@acme.test', '482913', 'new-password', NOW);
    expect(() => attempts.assertAllowed('uma@acme.test')).not.toThrow();
  });

  it('a wrong code counts a try and changes nothing', async () => {
    const { useCase, user, resets } = setup();
    await expect(
      useCase.execute('uma@acme.test', '000000', 'new-password', NOW),
    ).rejects.toMatchObject({ status: 400, code: 'RESET_CODE_INVALID' });
    expect(resets.addAttempt).toHaveBeenCalledWith('r1');
    expect(resets.markUsed).not.toHaveBeenCalled();
    expect(user.setPasswordHash).not.toHaveBeenCalled();
  });

  it('the fifth wrong try ends the code', async () => {
    const { useCase } = setup(openCode('482913', { attempts: RESET_CODE_MAX_TRIES - 1 }));
    await expect(
      useCase.execute('uma@acme.test', '000000', 'new-password', NOW),
    ).rejects.toMatchObject({ code: 'RESET_TOO_MANY_TRIES' });
  });

  it('after 5 wrong tries even the right code is refused', async () => {
    const { useCase, user } = setup(openCode('482913', { attempts: RESET_CODE_MAX_TRIES }));
    await expect(
      useCase.execute('uma@acme.test', '482913', 'new-password', NOW),
    ).rejects.toMatchObject({ code: 'RESET_TOO_MANY_TRIES' });
    expect(user.setPasswordHash).not.toHaveBeenCalled();
  });

  it('no open code (expired, used or never sent): refused', async () => {
    const { useCase } = setup(null);
    await expect(
      useCase.execute('uma@acme.test', '482913', 'new-password', NOW),
    ).rejects.toMatchObject({ code: 'RESET_CODE_INVALID' });
  });

  it('an unknown email gets the same answer as a wrong code', async () => {
    const { useCase, users } = setup();
    users.findByEmail.mockResolvedValue(null);
    await expect(
      useCase.execute('nobody@acme.test', '482913', 'new-password', NOW),
    ).rejects.toMatchObject({ code: 'RESET_CODE_INVALID' });
  });

  it('an account turned off since the email cannot reset', async () => {
    const { useCase, user } = setup(openCode('482913'), person(false));
    await expect(
      useCase.execute('uma@acme.test', '482913', 'new-password', NOW),
    ).rejects.toMatchObject({ code: 'RESET_CODE_INVALID' });
    expect(user.setPasswordHash).not.toHaveBeenCalled();
  });

  it('the same code used twice at once: only one goes through', async () => {
    const { useCase, user, resets } = setup();
    resets.markUsed.mockResolvedValue(false);
    await expect(
      useCase.execute('uma@acme.test', '482913', 'new-password', NOW),
    ).rejects.toMatchObject({ code: 'RESET_CODE_INVALID' });
    expect(user.setPasswordHash).not.toHaveBeenCalled();
  });

  it('a short password is refused before the code is looked at', async () => {
    const { useCase, resets } = setup();
    await expect(useCase.execute('uma@acme.test', '482913', 'short', NOW)).rejects.toMatchObject({
      code: 'WEAK_PASSWORD',
    });
    expect(resets.latestOpen).not.toHaveBeenCalled();
  });
});
