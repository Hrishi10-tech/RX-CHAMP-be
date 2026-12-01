export const PASSWORD_RESET_REPOSITORY = Symbol('PASSWORD_RESET_REPOSITORY');

/** 4.2: one emailed "forgot password" code. The code itself is never stored. */
export interface PasswordResetRecord {
  id: string;
  userId: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  usedAt: Date | null;
  createdAt: Date;
}

export interface PasswordResetRepository {
  /** Codes made for the person since `since`, used or not (the hourly limit). */
  countSince(userId: string, since: Date): Promise<number>;
  /** Stores a new code and retires any earlier one still open: only the newest code works. */
  create(input: {
    userId: string;
    codeHash: string;
    expiresAt: Date;
    ip: string | null;
  }): Promise<void>;
  /** The newest code that is unused and unexpired at `now`, if any. */
  latestOpen(userId: string, now: Date): Promise<PasswordResetRecord | null>;
  /** Counts a wrong try and answers the new total. */
  addAttempt(id: string): Promise<number>;
  /** Marks the code used; false when it was already used (two requests at once). */
  markUsed(id: string, now: Date): Promise<boolean>;
  /** Deletes codes made before `cutoff`; answers how many. */
  purgeBefore(cutoff: Date): Promise<number>;
}
