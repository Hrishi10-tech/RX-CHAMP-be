import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailService } from './mail.service';

const sendMail = jest.fn();
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail })),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createTransport } = require('nodemailer') as { createTransport: jest.Mock };

function service(mail: Record<string, unknown>): MailService {
  const config = { get: jest.fn().mockReturnValue(mail) } as unknown as ConfigService;
  return new MailService(config);
}

const message = { to: 'uma@acme.test', subject: 'Code', text: 'Your code is 123456.' };

describe('MailService (4.2)', () => {
  beforeEach(() => {
    sendMail.mockReset().mockResolvedValue({ messageId: 'm1' });
    createTransport.mockClear();
  });

  it('with no SMTP host: sends nothing and writes the email to the log', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const mail = service({ host: '', port: 465, secure: true, user: '', pass: '', from: '' });
    expect(mail.enabled).toBe(false);
    await expect(mail.send(message)).resolves.toBe('LOGGED');
    expect(createTransport).not.toHaveBeenCalled();
    expect(warn.mock.calls[0][0]).toContain('123456');
    warn.mockRestore();
  });

  it('with Gmail set up: sends over SMTP from MAIL_FROM, logging in with the app password', async () => {
    const mail = service({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      user: 'rx@gmail.com',
      pass: 'abcdefghijklmnop',
      from: 'RX Vision <rx@gmail.com>',
    });
    await expect(mail.send(message)).resolves.toBe('SENT');
    await mail.send(message);
    expect(createTransport).toHaveBeenCalledTimes(1);
    expect(createTransport.mock.calls[0][0]).toMatchObject({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user: 'rx@gmail.com', pass: 'abcdefghijklmnop' },
    });
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ from: 'RX Vision <rx@gmail.com>', to: 'uma@acme.test' }),
    );
  });

  it('a send that fails reaches the caller', async () => {
    sendMail.mockRejectedValue(new Error('Invalid login'));
    const mail = service({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      user: 'rx@gmail.com',
      pass: 'x',
      from: '',
    });
    await expect(mail.send(message)).rejects.toThrow('Invalid login');
  });
});
