import { createHash, randomInt, timingSafeEqual } from 'crypto';
import { MailMessage } from '@shared/mail/mail.service';

/** 4.2: how long an emailed code works. */
export const RESET_CODE_TTL_MIN = 15;
/** Wrong tries before a code stops working. */
export const RESET_CODE_MAX_TRIES = 5;
/** Codes one person can ask for in an hour. */
export const RESET_CODES_PER_HOUR = 3;
/** Codes are deleted this long after they were made. */
export const RESET_CODE_RETENTION_DAYS = 1;

/** A random 6-digit code, leading zeros kept. */
export function newResetCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** Digits only: "482 913" and " 482913 " are the same code. */
export function cleanResetCode(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\D+/g, '');
}

/** The stored form: bound to the person, so the same code for two people hashes apart. */
export function hashResetCode(userId: string, code: string): string {
  return createHash('sha256').update(`${userId}:${code}`).digest('hex');
}

export function resetCodeMatches(storedHash: string, userId: string, code: string): boolean {
  const a = Buffer.from(storedHash, 'hex');
  const b = Buffer.from(hashResetCode(userId, code), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The email with the code. Plain text first; the HTML says the same. */
export function resetCodeEmail(to: string, firstName: string, code: string): MailMessage {
  const hello = firstName ? `Hi ${firstName},` : 'Hi,';
  const text = [
    hello,
    '',
    `Your RX Vision password reset code is ${code}.`,
    '',
    `Enter it on the Forgot password page within ${RESET_CODE_TTL_MIN} minutes. It works once.`,
    '',
    'If you did not ask to reset your password, ignore this email. Your password stays the same.',
    '',
    'RX Vision',
  ].join('\n');
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#1f2937;max-width:480px">
<p>${escapeHtml(hello)}</p>
<p>Your RX Vision password reset code is:</p>
<p style="font-size:30px;font-weight:bold;letter-spacing:6px;margin:16px 0">${code}</p>
<p>Enter it on the Forgot password page within ${RESET_CODE_TTL_MIN} minutes. It works once.</p>
<p style="color:#6b7280;font-size:13px">If you did not ask to reset your password, ignore this email. Your password stays the same.</p>
<p>RX Vision</p>
</div>`;
  return { to, subject: `${code} is your RX Vision password reset code`, text, html };
}
