import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { coversUser } from '../../auth/utils/admin-area.js';
import {
  AdminTransaction,
  type Actor,
} from '../../auth/services/admin-transaction.service.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { hashPassword } from '../../auth/utils/password.js';
import { passwordViolation } from '../../auth/utils/password-policy.js';
import {
  credentials,
  passwordHistory,
  sessions,
  users,
} from '../../../db/schema.js';
import { SessionService } from '../../auth/services/session.service.js';
import type { CreateUserDto } from '../dto/create-user.dto.js';
import type { UserFieldsDto } from '../dto/user-fields.dto.js';
import { type ListQuery, type Page, matches, paged } from '../list-page.js';

export type UserRow = {
  id: number;
  username: string;
  employeeCode: string | null;
  fullName: string;
  createdAt: Date;
  mobile: string | null;
  email: string | null;
  designation: string | null;
  status: string;
  roles: string | null;
  lastLoginAt: Date | null;
};

/** User administration. Users are never deleted: they are deactivated, which ends their sessions and blocks login. */
@Injectable()
export class UsersService {
  constructor(
    private readonly admin: AdminTransaction,
    private readonly sessions: SessionService,
  ) {}

  /** Newest first, one page at a time; the search looks at the name, username, email and employee code. */
  list(actor: Actor, client: ClientInfo, q: ListQuery): Promise<Page<UserRow>> {
    return this.admin.run(actor, client, 'user_admin.VIEW', (tx) =>
      paged<UserRow>(
        tx,
        sql`
        SELECT u.user_id::int AS id, u.username, u.employee_code AS "employeeCode", u.created_at AS "createdAt", u.full_name AS "fullName", u.mobile, u.email, u.designation, u.status,
               (SELECT c.last_login_at FROM auth.credentials c WHERE c.user_id = u.user_id) AS "lastLoginAt",
               (SELECT string_agg(DISTINCT r.role_name, ', ' ORDER BY r.role_name)
                  FROM master.role_assignments ra JOIN master.roles r ON r.role_id = ra.role_id
                 WHERE ra.user_id = u.user_id AND ra.valid_during @> now()) AS roles`,
        sql`FROM auth.users u
         WHERE ${matches(q.q, sql`u.full_name`, sql`u.username`, sql`u.email`, sql`u.employee_code`)}
           AND ${coversUser(sql`u.user_id`)}`,
        sql`u.user_id DESC`,
        q,
      ),
    );
  }

  create(
    actor: Actor,
    client: ClientInfo,
    dto: CreateUserDto,
  ): Promise<{ id: number }> {
    return this.admin.run(actor, client, 'user_admin.CREATE', async (tx) => {
      const passwordHash = await this.checkedHash(dto.username, dto.password);
      const [user] = await tx
        .insert(users)
        .values({
          ...this.fields(dto),
          username: dto.username,
          status: 'ACTIVE',
        })
        .returning({ id: users.userId });
      await tx.insert(credentials).values({
        userId: user!.id,
        passwordHash,
        passwordSetAt: new Date(),
        mustReset: true,
        failedAttempts: 0,
      });
      await this.record(tx, actor, client, 'USER_CREATED', {
        targetUserId: user!.id,
        username: dto.username,
      });
      return { id: user!.id };
    });
  }

  update(
    actor: Actor,
    client: ClientInfo,
    id: number,
    dto: UserFieldsDto,
  ): Promise<void> {
    return this.admin.run(actor, client, 'user_admin.UPDATE', async (tx) => {
      await this.assertManages(tx, actor, id);
      const updated = await tx
        .update(users)
        .set(this.fields(dto))
        .where(eq(users.userId, id))
        .returning({ id: users.userId });
      this.found(updated);
      await this.record(tx, actor, client, 'USER_UPDATED', {
        targetUserId: id,
      });
    });
  }

  /** Deactivating ends every session of the user (a database trigger revokes them as the status changes). */
  async setActive(
    actor: Actor,
    client: ClientInfo,
    id: number,
    active: boolean,
  ): Promise<void> {
    if (!active && id === actor.userId) {
      throw new BadRequestException('You cannot deactivate your own account');
    }
    await this.admin.run(actor, client, 'user_admin.UPDATE', async (tx) => {
      await this.assertManages(tx, actor, id);
      if (!active) {
        await this.admin.assertNotLastAdministrator(tx, { userId: id });
      }
      const updated = await tx
        .update(users)
        .set({
          status: active ? 'ACTIVE' : 'DISABLED',
          deactivatedAt: active ? null : new Date(),
        })
        .where(eq(users.userId, id))
        .returning({ id: users.userId });
      this.found(updated);
      await this.record(
        tx,
        actor,
        client,
        active ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        { targetUserId: id },
      );
    });
    // The database trigger ended the sessions; Redis must forget them too.
    if (!active) await this.sessions.forgetUser(id);
  }

  /** Sets a temporary password the user must change at the next login, and ends the user's sessions. */
  async resetPassword(
    actor: Actor,
    client: ClientInfo,
    id: number,
    password: string,
  ): Promise<void> {
    if (id === actor.userId) {
      // The admin route sets a password without the current password and without the OTP: not for one's own account.
      throw new BadRequestException(
        'Use "Change password" to change your own password',
      );
    }
    await this.admin.run(actor, client, 'user_admin.UPDATE', async (tx) => {
      await this.assertManages(tx, actor, id);
      const [target] = await tx
        .select({ username: users.username })
        .from(users)
        .where(eq(users.userId, id));
      if (!target) {
        throw new NotFoundException('User not found');
      }
      const passwordHash = await this.checkedHash(target.username, password);
      const [old] = await tx
        .select({ hash: credentials.passwordHash })
        .from(credentials)
        .where(eq(credentials.userId, id));
      if (old?.hash) {
        await tx
          .insert(passwordHistory)
          .values({ userId: id, passwordHash: old.hash });
      }
      await tx
        .update(credentials)
        .set({
          passwordHash,
          passwordSetAt: new Date(),
          mustReset: true,
          failedAttempts: 0,
          lockedUntil: null,
        })
        .where(eq(credentials.userId, id));
      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: 'PASSWORD_RESET' })
        .where(and(eq(sessions.userId, id), isNull(sessions.revokedAt)));
      await this.record(tx, actor, client, 'USER_PASSWORD_RESET', {
        targetUserId: id,
      });
    });
    await this.sessions.forgetUser(id);
  }

  /** Inside the transaction, after the permission check: nobody who may not manage users learns whether a user exists or what the password rules say. */
  private async checkedHash(
    username: string,
    password: string,
  ): Promise<string> {
    const refusal = passwordViolation(username, null, password);
    if (refusal) {
      throw new BadRequestException(refusal);
    }
    return hashPassword(password);
  }

  /** The user is in the person's area and has no more access than the person: their mobile, password and status decide who controls the account. */
  private async assertManages(tx: Tx, actor: Actor, id: number): Promise<void> {
    await this.admin.assertCoversUser(tx, id);
    await this.admin.assertUserWithin(tx, actor, id);
  }

  private fields({
    fullName,
    mobile,
    email,
    designation,
    employeeCode,
  }: UserFieldsDto) {
    return {
      fullName: fullName.trim(),
      employeeCode: employeeCode?.trim() || null,
      mobile,
      email: email ?? null,
      designation: designation?.trim() || null,
    };
  }

  private found(rows: unknown[]): void {
    if (rows.length === 0) {
      throw new NotFoundException('User not found');
    }
  }

  private record(
    tx: Tx,
    actor: Actor,
    client: ClientInfo,
    event: string,
    detail: object,
  ) {
    return this.admin.record(tx, actor, client, event, detail);
  }
}
