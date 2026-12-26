/**
 * Migration operations that also accept a database the start-up catch-up (`ensureSchema.js`) reached
 * first. The runner skips an operation whose postcheck already holds.
 */
import { rawSql } from '@prisma/orm-postgres/migration';

const target = { id: 'postgres' as const };

function step(description: string, sql: string) {
  return { description, sql };
}

/** Prisma's own operation has no postcheck, so it fails when the type exists. */
export function enumType(name: string, members: readonly string[]) {
  return rawSql({
    id: `createNativeEnumType.${name}`,
    label: `Create enum type "${name}"`,
    operationClass: 'additive',
    target,
    precheck: [],
    execute: [
      step(
        `create enum type "${name}"`,
        `CREATE TYPE "public"."${name}" AS ENUM (${members.map((member) => `'${member}'`).join(', ')})`,
      ),
    ],
    postcheck: [
      step(
        `verify enum type "${name}" exists`,
        `SELECT to_regtype('"public"."${name}"') IS NOT NULL AS "result"`,
      ),
    ],
  });
}

/** Prisma's own operation can only append a value at the end. */
export function enumValueAfter(typeName: string, value: string, after: string) {
  return rawSql({
    id: `addNativeEnumValue.${typeName}.${value}`,
    label: `Add value "${value}" to enum type "${typeName}"`,
    operationClass: 'additive',
    target,
    precheck: [],
    execute: [
      step(
        `add value "${value}"`,
        `ALTER TYPE "public"."${typeName}" ADD VALUE IF NOT EXISTS '${value}' AFTER '${after}'`,
      ),
    ],
    postcheck: [
      step(
        `verify value "${value}" exists`,
        `SELECT EXISTS (SELECT 1 FROM pg_enum WHERE enumtypid = '"public"."${typeName}"'::regtype AND enumlabel = '${value}') AS "result"`,
      ),
    ],
  });
}

/** The catch-up made some rules as plain unique indexes, which the contract check does not accept. */
export function uniqueConstraint(
  table: string,
  name: string,
  columns: readonly string[],
  { replaces = [] }: { replaces?: readonly string[] } = {},
) {
  const list = columns.map((column) => `"${column}"`).join(', ');
  return rawSql({
    id: `unique.${table}.${name}`,
    label: `Add unique constraint "${name}" on "${table}"`,
    operationClass: 'widening',
    target,
    precheck: [],
    execute: [
      step(`drop constraint "${name}"`, `ALTER TABLE "public"."${table}" DROP CONSTRAINT IF EXISTS "${name}"`),
      ...[name, ...replaces].map((index) =>
        step(`drop index "${index}"`, `DROP INDEX IF EXISTS "public"."${index}"`),
      ),
      step(
        `add constraint "${name}"`,
        `ALTER TABLE "public"."${table}" ADD CONSTRAINT "${name}" UNIQUE (${list})`,
      ),
    ],
    postcheck: [
      step(
        `verify constraint "${name}" covers ${columns.length} columns`,
        `SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"public"."${table}"'::regclass AND conname = '${name}' AND contype = 'u' AND cardinality(conkey) = ${columns.length}) AS "result"`,
      ),
    ],
  });
}

/**
 * A pupil's class must belong to the same school. Safe to run after the start-up catch-up
 * has already replaced the single-column class key.
 */
export const studentClassSameSchool = rawSql({
  id: 'student.classSameSchool',
  label: 'Require a pupil and their class to belong to the same school',
  operationClass: 'widening',
  target,
  precheck: [],
  execute: [
    step(
      'drop the class key that ignores the school',
      `ALTER TABLE "public"."Student" DROP CONSTRAINT IF EXISTS "Student_classSectionId_fkey"`,
    ),
    step(
      'drop the single-column class index',
      `DROP INDEX IF EXISTS "public"."Student_classSectionId_idx_095a6e92"`,
    ),
    step(
      'allow a class to be referenced together with its school',
      `DO $$ BEGIN
        ALTER TABLE "public"."ClassSection" ADD CONSTRAINT "ClassSection_id_tenantId_key" UNIQUE ("id", "tenantId");
      EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
      END $$`,
    ),
    step(
      'index pupils by class and school',
      `CREATE INDEX IF NOT EXISTS "Student_classSectionId_tenantId_idx_cb43c28b" ON "public"."Student" ("classSectionId", "tenantId")`,
    ),
    step(
      'require the class and the pupil to share a school',
      `DO $$ BEGIN
        ALTER TABLE "public"."Student"
          ADD CONSTRAINT "Student_classSectionId_tenantId_fkey"
          FOREIGN KEY ("classSectionId", "tenantId")
          REFERENCES "public"."ClassSection" ("id", "tenantId")
          ON DELETE CASCADE;
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$`,
    ),
  ],
  postcheck: [
    step(
      'the school-scoped class key is in place',
      `SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = '"public"."Student"'::regclass
          AND conname = 'Student_classSectionId_tenantId_fkey'
          AND contype = 'f'
      ) AND NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = '"public"."Student"'::regclass
          AND conname = 'Student_classSectionId_fkey'
      ) AS "result"`,
    ),
  ],
});

/** Late-entry and edit requests for one register can coexist. */
export const accessRequestPerKind = uniqueConstraint(
  'MarkEntryAccessRequest',
  'MarkEntryAccessRequest_examId_teacherId_classSectionId_subjectI',
  ['examId', 'teacherId', 'classSectionId', 'subjectId', 'kind'],
  {
    replaces: [
      'MarkEntryAccessRequest_examId_teacherId_classSectionId_subj_key',
      'MarkEntryAccessRequest_examId_teacherId_classSectionId_subj_kin',
    ],
  },
);

const SUBSTITUTION_KEYS = [
  'tenantId',
  'leaveId',
  'periodId',
  'classSectionId',
  'subjectId',
  'originalTeacherId',
  'substituteTeacherId',
  'assignedById',
];

/** The catch-up shortened these names, so a migration that looks for the full name would add a second key. */
export const substitutionKeyNames = rawSql({
  id: 'rename.TimetableSubstitution.foreignKeys',
  label: 'Give the foreign keys of "TimetableSubstitution" their full names',
  operationClass: 'widening',
  target,
  precheck: [],
  execute: SUBSTITUTION_KEYS.map((column) => {
    const has = (name: string) =>
      `EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"public"."TimetableSubstitution"'::regclass AND conname = '${name}')`;
    const from = `TimetableSub_${column}_fkey`;
    const to = `TimetableSubstitution_${column}_fkey`;
    return step(
      `rename "${from}"`,
      `DO $$ BEGIN
  IF ${has(from)} AND ${has(to)} THEN
    ALTER TABLE "public"."TimetableSubstitution" DROP CONSTRAINT "${from}";
  ELSIF ${has(from)} THEN
    ALTER TABLE "public"."TimetableSubstitution" RENAME CONSTRAINT "${from}" TO "${to}";
  END IF;
END $$`,
    );
  }),
  postcheck: [
    step(
      'verify no shortened name is left',
      `SELECT NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'TimetableSub\\_%\\_fkey') AS "result"`,
    ),
  ],
});

/** The catch-up stored these without a time zone. Its values are UTC. */
export function withTimeZone(table: string, column: string) {
  return rawSql({
    id: `alterType.${table}.${column}`,
    label: `Store "${table}"."${column}" with a time zone`,
    operationClass: 'widening',
    target,
    precheck: [],
    execute: [
      step(
        `change the type of "${column}"`,
        `ALTER TABLE "public"."${table}" ALTER COLUMN "${column}" TYPE timestamptz USING "${column}" AT TIME ZONE 'UTC'`,
      ),
    ],
    postcheck: [
      step(
        `verify the type of "${column}"`,
        `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}' AND column_name = '${column}' AND data_type = 'timestamp with time zone' AND datetime_precision = 6) AS "result"`,
      ),
    ],
  });
}

/**
 * The contract check compares enum values in order, and the catch-up could only append. Postgres
 * cannot move a value, so rebuild the type. `column` must be the only one that uses it.
 */
export function enumInOrder(
  name: string,
  members: readonly string[],
  [table, column]: readonly [string, string],
) {
  const list = members.map((member) => `'${member}'`).join(', ');
  return rawSql({
    id: `reorder.${name}`,
    label: `Put the values of enum type "${name}" in the contract's order`,
    operationClass: 'widening',
    target,
    precheck: [],
    execute: [
      step(`create the ordered type`, `CREATE TYPE "public"."${name}_ordered" AS ENUM (${list})`),
      step(
        `move "${table}"."${column}" to it`,
        `ALTER TABLE "public"."${table}" ALTER COLUMN "${column}" TYPE "public"."${name}_ordered" USING "${column}"::text::"public"."${name}_ordered"`,
      ),
      step('drop the old type', `DROP TYPE "public"."${name}"`),
      step('take its name', `ALTER TYPE "public"."${name}_ordered" RENAME TO "${name}"`),
    ],
    postcheck: [
      step(
        'verify the order',
        `SELECT array_agg(enumlabel::text ORDER BY enumsortorder) = ARRAY[${list}] AS "result" FROM pg_enum WHERE enumtypid = '"public"."${name}"'::regtype`,
      ),
    ],
  });
}
