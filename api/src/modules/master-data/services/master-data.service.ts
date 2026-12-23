import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  AdminTransaction,
  type Actor,
} from '../../auth/services/admin-transaction.service.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { type ListQuery, type Page, matches, paged } from '../../users/list-page.js';
import type {
  CodeValueDto,
  CreateCodeValueDto,
  CreateFieldDto,
  FieldDto,
} from '../dto/master-data.dto.js';

export type Field = {
  id: number;
  code: string;
  businessName: string;
  technicalName: string;
  domainCode: string | null;
};
export type CodeValue = { id: number; code: string; value: string };

/**
 * Fields (master.field_info) and the code values of each (master.code_value): the lists the dropdowns of the portal are
 * filled from. Rows are never removed: deleting sets status to INACTIVE, and only ACTIVE rows are shown.
 */
@Injectable()
export class MasterDataService {
  constructor(private readonly admin: AdminTransaction) {}

  /** One page of the fields, newest first; the words are looked for in the code, the names and the domain. */
  fields(actor: Actor, client: ClientInfo, q: ListQuery): Promise<Page<Field>> {
    return this.admin.run(actor, client, 'field_admin.VIEW', (tx) =>
      paged<Field>(
        tx,
        sql`SELECT field_id::int AS id, field_code AS code, field_business_name AS "businessName",
               field_technical_name AS "technicalName", domain_code AS "domainCode"`,
        sql`FROM master.field_info WHERE status = 'ACTIVE'
           AND ${matches(q.q, sql`field_code`, sql`field_business_name`, sql`field_technical_name`, sql`domain_code`)}`,
        sql`field_id DESC`,
        q,
      ),
    );
  }

  /** Every field, A to Z, for the field picker of the code values screen. */
  fieldChoices(actor: Actor, client: ClientInfo): Promise<Field[]> {
    return this.admin.run(actor, client, 'code_value_admin.VIEW', async (tx) => {
      const { rows } = await tx.execute<Field>(sql`
        SELECT field_id::int AS id, field_code AS code, field_business_name AS "businessName",
               field_technical_name AS "technicalName", domain_code AS "domainCode"
          FROM master.field_info WHERE status = 'ACTIVE' ORDER BY field_business_name, field_id`);
      return rows;
    });
  }

  /** A code that was deleted earlier comes back as the same row, because the code is the key the values point at. */
  createField(
    actor: Actor,
    client: ClientInfo,
    dto: CreateFieldDto,
  ): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'field_admin.CREATE',
      async (tx) => {
        const { rows } = await tx.execute(sql`
        INSERT INTO master.field_info AS f (field_code, field_business_name, field_technical_name, domain_code, status)
        VALUES (${dto.code}, ${dto.businessName}, ${dto.technicalName}, ${dto.domainCode ?? null}, 'ACTIVE')
        ON CONFLICT (field_code) DO UPDATE
           SET field_business_name = EXCLUDED.field_business_name, field_technical_name = EXCLUDED.field_technical_name,
               domain_code = EXCLUDED.domain_code, status = 'ACTIVE'
         WHERE f.status <> 'ACTIVE'
        RETURNING 1`);
        if (!rows[0]) {
          throw new ConflictException('A field with this code already exists');
        }
        await this.admin.record(tx, actor, client, 'FIELD_CREATED', {
          fieldCode: dto.code,
        });
      },
    );
  }

  updateField(
    actor: Actor,
    client: ClientInfo,
    code: string,
    dto: FieldDto,
  ): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'field_admin.UPDATE',
      async (tx) => {
        const { rows } = await tx.execute(sql`
        UPDATE master.field_info
           SET field_business_name = ${dto.businessName}, field_technical_name = ${dto.technicalName}, domain_code = ${dto.domainCode ?? null}
         WHERE field_code = ${code} AND status = 'ACTIVE' RETURNING 1`);
        if (!rows[0]) {
          throw new NotFoundException('Field not found');
        }
        await this.admin.record(tx, actor, client, 'FIELD_UPDATED', {
          fieldCode: code,
        });
      },
    );
  }

  removeField(actor: Actor, client: ClientInfo, code: string): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'field_admin.DELETE',
      async (tx) => {
        await this.lockField(tx, code, 'UPDATE');
        const { rows } = await tx.execute(
          sql`SELECT 1 FROM master.code_value WHERE field_code = ${code} AND status = 'ACTIVE' LIMIT 1`,
        );
        if (rows[0]) {
          throw new ConflictException(
            'This field has code values. Delete them first',
          );
        }
        await tx.execute(
          sql`UPDATE master.field_info SET status = 'INACTIVE' WHERE field_code = ${code}`,
        );
        await this.admin.record(tx, actor, client, 'FIELD_DELETED', {
          fieldCode: code,
        });
      },
    );
  }

  /** One page of a field's code values, newest first; the words are looked for in the code and the value. */
  codeValues(actor: Actor, client: ClientInfo, fieldCode: string, q: ListQuery): Promise<Page<CodeValue>> {
    return this.admin.run(actor, client, 'code_value_admin.VIEW', (tx) =>
      paged<CodeValue>(
        tx,
        sql`SELECT id, code, value`,
        sql`FROM master.code_value WHERE field_code = ${fieldCode} AND status = 'ACTIVE'
           AND ${matches(q.q, sql`code`, sql`value`)}`,
        sql`id DESC`,
        q,
      ),
    );
  }

  createCodeValue(
    actor: Actor,
    client: ClientInfo,
    dto: CreateCodeValueDto,
  ): Promise<{ id: number }> {
    return this.admin.run(
      actor,
      client,
      'code_value_admin.CREATE',
      async (tx) => {
        await this.lockField(tx, dto.fieldCode, 'SHARE');
        const { rows } = await tx.execute<{ id: number }>(sql`
        INSERT INTO master.code_value (field_code, code, value, status) VALUES (${dto.fieldCode}, ${dto.code}, ${dto.value}, 'ACTIVE')
        ON CONFLICT (field_code, code) WHERE status = 'ACTIVE' DO NOTHING RETURNING id`);
        if (!rows[0]) {
          throw new ConflictException('This field already has this code');
        }
        await this.admin.record(tx, actor, client, 'CODE_VALUE_CREATED', {
          id: rows[0].id,
          fieldCode: dto.fieldCode,
          code: dto.code,
        });
        return rows[0];
      },
    );
  }

  updateCodeValue(
    actor: Actor,
    client: ClientInfo,
    id: number,
    dto: CodeValueDto,
  ): Promise<void> {
    return this.changeCodeValue(
      actor,
      client,
      id,
      'UPDATE',
      sql`value = ${dto.value}`,
    );
  }

  removeCodeValue(actor: Actor, client: ClientInfo, id: number): Promise<void> {
    return this.changeCodeValue(
      actor,
      client,
      id,
      'DELETE',
      sql`status = 'INACTIVE'`,
    );
  }

  private changeCodeValue(
    actor: Actor,
    client: ClientInfo,
    id: number,
    action: 'UPDATE' | 'DELETE',
    change: ReturnType<typeof sql>,
  ): Promise<void> {
    return this.admin.run(
      actor,
      client,
      `code_value_admin.${action}`,
      async (tx) => {
        const { rows } = await tx.execute(
          sql`UPDATE master.code_value SET ${change} WHERE id = ${id} AND status = 'ACTIVE' RETURNING 1`,
        );
        if (!rows[0]) {
          throw new NotFoundException('Code value not found');
        }
        await this.admin.record(tx, actor, client, `CODE_VALUE_${action}D`, {
          id,
        });
      },
    );
  }

  /** Holds the field until the transaction ends, so a value cannot be added to a field that is being deleted. */
  private async lockField(
    tx: Tx,
    code: string,
    strength: 'SHARE' | 'UPDATE',
  ): Promise<void> {
    const { rows } = await tx.execute(
      sql`SELECT 1 FROM master.field_info WHERE field_code = ${code} AND status = 'ACTIVE' FOR ${sql.raw(strength)}`,
    );
    if (!rows[0]) {
      throw new NotFoundException('Field not found');
    }
  }
}
