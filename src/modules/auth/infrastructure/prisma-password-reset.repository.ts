import { Injectable } from '@nestjs/common';
import { PrismaService } from '@shared/database/prisma.service';
import { PasswordResetRecord, PasswordResetRepository } from '../domain/password-reset.repository';

@Injectable()
export class PrismaPasswordResetRepository implements PasswordResetRepository {
  constructor(private readonly prisma: PrismaService) {}

  countSince(userId: string, since: Date): Promise<number> {
    return this.prisma.passwordReset.count({ where: { userId, createdAt: { gte: since } } });
  }

  async create(input: {
    userId: string;
    codeHash: string;
    expiresAt: Date;
    ip: string | null;
  }): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.passwordReset.updateMany({
        where: { userId: input.userId, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      }),
      this.prisma.passwordReset.create({ data: input }),
    ]);
  }

  latestOpen(userId: string, now: Date): Promise<PasswordResetRecord | null> {
    return this.prisma.passwordReset.findFirst({
      where: { userId, usedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        userId: true,
        codeHash: true,
        expiresAt: true,
        attempts: true,
        usedAt: true,
        createdAt: true,
      },
    });
  }

  async addAttempt(id: string): Promise<number> {
    const row = await this.prisma.passwordReset.update({
      where: { id },
      data: { attempts: { increment: 1 } },
      select: { attempts: true },
    });
    return row.attempts;
  }

  async markUsed(id: string, now: Date): Promise<boolean> {
    const { count } = await this.prisma.passwordReset.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: now },
    });
    return count === 1;
  }

  async purgeBefore(cutoff: Date): Promise<number> {
    const { count } = await this.prisma.passwordReset.deleteMany({
      where: { createdAt: { lt: cutoff } },
    });
    return count;
  }
}
