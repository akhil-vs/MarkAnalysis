#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/889d670c21515cae2ce95d17521ff8cdccb856361c2f2759cb16a8a8e2830a72/contract';
import endContract from '../../snapshots/889d670c21515cae2ce95d17521ff8cdccb856361c2f2759cb16a8a8e2830a72/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/dfdabe38cff440b28b0611703278b5747c2836b0164443c4f0b86b9d81836a49/contract';
import startContract from '../../snapshots/dfdabe38cff440b28b0611703278b5747c2836b0164443c4f0b86b9d81836a49/contract.json' with { type: 'json' };
import { col, Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';
import { accessRequestPerKind, enumInOrder, withTimeZone } from '../../migrationOps.ts';

const AUDIT = { schema: 'public', table: 'MarkAudit' } as const;
const text = { codecRef: { codecId: 'pg/text@1' } } as const;
const float = { codecRef: { codecId: 'pg/float8@1' } } as const;

const OWNERS = [
  { column: 'studentId', table: 'Student', index: 'MarkAudit_studentId_idx_bf255322' },
  { column: 'subjectId', table: 'Subject', index: 'MarkAudit_subjectId_idx_84df2a1d' },
  { column: 'examId', table: 'Exam', index: 'MarkAudit_examId_idx_a57bdadd' },
] as const;

const UNFILLED = `SELECT NOT EXISTS (
  SELECT 1 FROM "public"."MarkAudit" WHERE "markId" IS NOT NULL AND "studentId" IS NULL
) AS "result"`;

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      ...OWNERS.map(({ column }) => this.addColumn({ ...AUDIT, column: col(column, 'text', text) })),
      this.addColumn({ ...AUDIT, column: col('oldPractical', 'float8', float) }),
      this.addColumn({ ...AUDIT, column: col('newPractical', 'float8', float) }),
      rawSql({
        id: 'data.MarkAudit.owner',
        label: 'Copy the pupil, subject, and exam of each mark onto its audit rows',
        operationClass: 'data',
        target: { id: 'postgres' },
        precheck: [],
        execute: [
          {
            description: 'fill studentId, subjectId, and examId from the mark',
            sql: `UPDATE "public"."MarkAudit" a
              SET "studentId" = m."studentId", "subjectId" = m."subjectId", "examId" = m."examId"
              FROM "public"."Mark" m WHERE a."studentId" IS NULL AND m."id" = a."markId"`,
          },
        ],
        postcheck: [{ description: 'every audit row with a mark has its owner', sql: UNFILLED }],
      }),
      ...OWNERS.flatMap(({ column, table, index }) => [
        this.createIndex({ ...AUDIT, index, columns: [column] }),
        this.addForeignKey({
          ...AUDIT,
          foreignKey: {
            name: `MarkAudit_${column}_fkey`,
            columns: [column],
            references: { schema: 'public', table, columns: ['id'] },
            onDelete: 'cascade',
          },
        }),
      ]),
      // Clearing a mark now unlinks its history instead of deleting it.
      this.dropNotNull({ ...AUDIT, column: 'markId' }),
      this.dropConstraint({ ...AUDIT, constraint: 'MarkAudit_markId_fkey', kind: 'foreignKey' }),
      this.addForeignKey({
        ...AUDIT,
        foreignKey: {
          name: 'MarkAudit_markId_fkey',
          columns: ['markId'],
          references: { schema: 'public', table: 'Mark', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      // The rest brings databases that ran the start-up catch-up in line with the contract.
      accessRequestPerKind,
      withTimeZone('TeacherLeave', 'createdAt'),
      withTimeZone('TeacherLeave', 'updatedAt'),
      withTimeZone('TimetableSubstitution', 'createdAt'),
      enumInOrder(
        'AuditAction',
        endContract.storage.namespaces.public.entries.native_enum.AuditAction.members,
        ['ActivityAudit', 'action'],
      ),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
