import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { UsersModule } from '@modules/users/users.module';
import { LoginUserUseCase } from './application/use-cases/login-user.use-case';
import { EnrollAgentUseCase } from './application/use-cases/enroll-agent.use-case';
import { RefreshTokenUseCase } from './application/use-cases/refresh-token.use-case';
import { LogoutUserUseCase } from './application/use-cases/logout-user.use-case';
import { FailedLoginsByAddress } from './application/failed-logins-by-address.service';
import { LoginAttempts } from './application/login-attempts.service';
import { ChangePasswordUseCase } from './application/use-cases/change-password.use-case';
import { RequestPasswordResetUseCase } from './application/use-cases/request-password-reset.use-case';
import { ResetPasswordUseCase } from './application/use-cases/reset-password.use-case';
import { PASSWORD_RESET_REPOSITORY } from './domain/password-reset.repository';
import { PrismaPasswordResetRepository } from './infrastructure/prisma-password-reset.repository';
import { SignOutOnAccessChangeSubscriber } from './application/sign-out-on-access-change.subscriber';
import { RefreshTokenCleanupJob } from './application/jobs/refresh-token-cleanup.job';
import { AuthController } from './presentation/auth.controller';
import { AuthCookieService } from './presentation/auth-cookie.service';
import { JwtStrategy } from './infrastructure/jwt.strategy';
import { AUTH_USER_READER } from './domain/auth-user-reader.port';
import { PrismaAuthUserReader } from './infrastructure/prisma-auth-user-reader';
import { REFRESH_TOKEN_REPOSITORY } from './domain/refresh-token.repository';
import { PrismaRefreshTokenRepository } from './infrastructure/prisma-refresh-token.repository';

@Module({
  imports: [UsersModule, PassportModule],
  controllers: [AuthController],
  providers: [
    LoginAttempts,
    FailedLoginsByAddress,
    LoginUserUseCase,
    EnrollAgentUseCase,
    RefreshTokenUseCase,
    LogoutUserUseCase,
    ChangePasswordUseCase,
    RequestPasswordResetUseCase,
    ResetPasswordUseCase,
    SignOutOnAccessChangeSubscriber,
    RefreshTokenCleanupJob,
    AuthCookieService,
    JwtStrategy,
    { provide: AUTH_USER_READER, useClass: PrismaAuthUserReader },
    { provide: REFRESH_TOKEN_REPOSITORY, useClass: PrismaRefreshTokenRepository },
    { provide: PASSWORD_RESET_REPOSITORY, useClass: PrismaPasswordResetRepository },
  ],
  // 4.0: key sign-out (signout-keys module) ends the agent's sessions.
  exports: [REFRESH_TOKEN_REPOSITORY],
})
export class AuthModule {}
