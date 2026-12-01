import { Global, Module } from '@nestjs/common';
import { MailService } from './mail.service';

/** 4.2: outgoing email, available to every module. */
@Global()
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
