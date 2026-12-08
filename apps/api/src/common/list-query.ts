import { BadRequestException } from '@nestjs/common';
import type { ZodType, ZodTypeDef } from 'zod';
import type { ApiError } from '@yassmine/shared';

/**
 * Builds the WHERE clause of a list query with numbered parameters ($1, $2…), so search text
 * and filters never end up inside the SQL itself.
 */
export class SqlFilter {
  readonly params: unknown[] = [];
  readonly conditions: string[] = [];

  /** Adds a parameter and returns its placeholder. */
  param(value: unknown) {
    this.params.push(value);
    return `$${this.params.length}`;
  }

  where(condition: string) {
    this.conditions.push(condition);
    return this;
  }

  /** ILIKE pattern for a literal search: % and _ typed by the user are not wildcards. */
  contains(text: string) {
    return this.param(`%${text.replace(/[\\%_]/g, (character) => `\\${character}`)}%`);
  }

  get sql() {
    return this.conditions.length ? this.conditions.join(' AND ') : 'TRUE';
  }
}

export function pageWindow(query: { page: number; pageSize: number }) {
  return `LIMIT ${Math.trunc(query.pageSize)} OFFSET ${Math.trunc((query.page - 1) * query.pageSize)}`;
}

/** Validates list query parameters (search, filters, page) or answers 400. */
export function parseListQuery<T>(schema: ZodType<T, ZodTypeDef, unknown>, query: unknown): T {
  const parsed = schema.safeParse(query ?? {});
  if (!parsed.success) {
    throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Check the search and filters.', fields: parsed.error.flatten().fieldErrors as Record<string, string[]> } } satisfies ApiError);
  }
  return parsed.data;
}
