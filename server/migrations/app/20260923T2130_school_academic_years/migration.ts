#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/d5a473f72d3c3c660dba065cdd41420abba059d9188aa67e05c0596c847c20bf/contract';
import startContract from '../../snapshots/d5a473f72d3c3c660dba065cdd41420abba059d9188aa67e05c0596c847c20bf/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/e77656044c13445c61749199135b6978876f1bc70850fd1b41679332f6dc293d/contract';
import endContract from '../../snapshots/e77656044c13445c61749199135b6978876f1bc70850fd1b41679332f6dc293d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, lit, primaryKey } from '@prisma/orm-postgres/migration';
import { accessRequestPerKind, enumValueAfter, substitutionKeyNames, uniqueConstraint } from '../../migrationOps.ts';

/** [value, the value it follows], in the contract's order. */
const auditActions = [
  ['SCHOOL_DATA_DELETED', 'SCHOOL_STATUS_CHANGED'],
  ['SCHOOL_DELETED', 'SCHOOL_DATA_DELETED'],
  ['TEACHER_LEAVE_CREATED', 'HALL_TICKET_DELETED'],
  ['TEACHER_LEAVE_REQUESTED', 'TEACHER_LEAVE_CREATED'],
  ['TEACHER_LEAVE_APPROVED', 'TEACHER_LEAVE_REQUESTED'],
  ['TEACHER_LEAVE_REJECTED', 'TEACHER_LEAVE_APPROVED'],
  ['TEACHER_LEAVE_CANCELLED', 'TEACHER_LEAVE_REJECTED'],
  ['SUBSTITUTE_ASSIGNED', 'TEACHER_LEAVE_CANCELLED'],
  ['SUBSTITUTE_REMOVED', 'SUBSTITUTE_ASSIGNED'],
];

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'School',
        column: col('academicYears', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'School',
        column: col('currentAcademicYear', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      ...auditActions.map(([value, after]) => enumValueAfter('AuditAction', value, after)),
      this.createTable({
        schema: 'public',
        table: 'TeacherLeave',
        columns: [
          col('createdAt', 'timestamptz', { notNull: true, default: fn('now()'), codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('createdById', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('endDate', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('leaveType', 'text', { notNull: true, default: lit('FULL_DAY'), codecRef: { codecId: 'pg/text@1' } }),
          col('periodIds', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('reason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('startDate', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', { notNull: true, default: lit('PENDING'), codecRef: { codecId: 'pg/text@1' } }),
          col('teacherId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('tenantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', { notNull: true, codecRef: { codecId: 'pg/timestamptz-string@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'TimetableSubstitution',
        columns: [
          col('assignedById', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('classSectionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', { notNull: true, default: fn('now()'), codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('date', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('leaveId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('notes', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('originalTeacherId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('periodId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sourceTimetableEntryId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('subjectId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('substituteTeacherId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('tenantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({ schema: 'public', table: 'TeacherLeave', index: 'TeacherLeave_createdById_idx_8bf640ed', columns: ['createdById'] }),
      this.createIndex({ schema: 'public', table: 'TeacherLeave', index: 'TeacherLeave_teacherId_idx_bc266660', columns: ['teacherId'] }),
      this.createIndex({ schema: 'public', table: 'TeacherLeave', index: 'TeacherLeave_tenantId_idx_c93ed4f1', columns: ['tenantId'] }),
      this.createIndex({ schema: 'public', table: 'TeacherLeave', index: 'TeacherLeave_tenantId_startDate_endDate_idx_2287641b', columns: ['tenantId', 'startDate', 'endDate'] }),
      this.createIndex({ schema: 'public', table: 'TeacherLeave', index: 'TeacherLeave_tenantId_teacherId_status_idx_da3a2517', columns: ['tenantId', 'teacherId', 'status'] }),
      this.addForeignKey({
        schema: 'public',
        table: 'TeacherLeave',
        foreignKey: { name: 'TeacherLeave_tenantId_fkey', columns: ['tenantId'], references: { schema: 'public', table: 'School', columns: ['id'] }, onDelete: 'cascade' },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'TeacherLeave',
        foreignKey: { name: 'TeacherLeave_teacherId_fkey', columns: ['teacherId'], references: { schema: 'public', table: 'User', columns: ['id'] }, onDelete: 'cascade' },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'TeacherLeave',
        foreignKey: { name: 'TeacherLeave_createdById_fkey', columns: ['createdById'], references: { schema: 'public', table: 'User', columns: ['id'] }, onDelete: 'cascade' },
      }),
      uniqueConstraint('TimetableSubstitution', 'TimetableSub_slot_key', ['tenantId', 'date', 'periodId', 'classSectionId']),
      uniqueConstraint('TimetableSubstitution', 'TimetableSub_teacher_key', ['tenantId', 'date', 'periodId', 'substituteTeacherId']),
      this.createIndex({ schema: 'public', table: 'TimetableSubstitution', index: 'TimetableSub_date_idx', columns: ['tenantId', 'date'] }),
      this.createIndex({ schema: 'public', table: 'TimetableSubstitution', index: 'TimetableSub_orig_idx', columns: ['tenantId', 'originalTeacherId', 'date'] }),
      this.createIndex({ schema: 'public', table: 'TimetableSubstitution', index: 'TimetableSub_sub_idx', columns: ['tenantId', 'substituteTeacherId', 'date'] }),
      this.createIndex({ schema: 'public', table: 'TimetableSubstitution', index: 'TimetableSub_tenant_idx', columns: ['tenantId'] }),
      this.createIndex({ schema: 'public', table: 'TimetableSubstitution', index: 'TimetableSubstitution_assignedById_idx_f5db02c3', columns: ['assignedById'] }),
      this.createIndex({ schema: 'public', table: 'TimetableSubstitution', index: 'TimetableSubstitution_classSectionId_idx_095a6e92', columns: ['classSectionId'] }),
      this.createIndex({ schema: 'public', table: 'TimetableSubstitution', index: 'TimetableSubstitution_leaveId_idx_20b3ea91', columns: ['leaveId'] }),
      this.createIndex({ schema: 'public', table: 'TimetableSubstitution', index: 'TimetableSubstitution_originalTeacherId_idx_512accfb', columns: ['originalTeacherId'] }),
      this.createIndex({ schema: 'public', table: 'TimetableSubstitution', index: 'TimetableSubstitution_periodId_idx_f0176b8a', columns: ['periodId'] }),
      this.createIndex({ schema: 'public', table: 'TimetableSubstitution', index: 'TimetableSubstitution_subjectId_idx_84df2a1d', columns: ['subjectId'] }),
      this.createIndex({ schema: 'public', table: 'TimetableSubstitution', index: 'TimetableSubstitution_substituteTeacherId_idx_fbb6e921', columns: ['substituteTeacherId'] }),
      substitutionKeyNames,
      this.addForeignKey({
        schema: 'public',
        table: 'TimetableSubstitution',
        foreignKey: { name: 'TimetableSubstitution_tenantId_fkey', columns: ['tenantId'], references: { schema: 'public', table: 'School', columns: ['id'] }, onDelete: 'cascade' },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'TimetableSubstitution',
        foreignKey: { name: 'TimetableSubstitution_leaveId_fkey', columns: ['leaveId'], references: { schema: 'public', table: 'TeacherLeave', columns: ['id'] }, onDelete: 'setNull' },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'TimetableSubstitution',
        foreignKey: { name: 'TimetableSubstitution_periodId_fkey', columns: ['periodId'], references: { schema: 'public', table: 'Period', columns: ['id'] }, onDelete: 'cascade' },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'TimetableSubstitution',
        foreignKey: { name: 'TimetableSubstitution_classSectionId_fkey', columns: ['classSectionId'], references: { schema: 'public', table: 'ClassSection', columns: ['id'] }, onDelete: 'cascade' },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'TimetableSubstitution',
        foreignKey: { name: 'TimetableSubstitution_subjectId_fkey', columns: ['subjectId'], references: { schema: 'public', table: 'Subject', columns: ['id'] }, onDelete: 'cascade' },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'TimetableSubstitution',
        foreignKey: { name: 'TimetableSubstitution_originalTeacherId_fkey', columns: ['originalTeacherId'], references: { schema: 'public', table: 'User', columns: ['id'] }, onDelete: 'cascade' },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'TimetableSubstitution',
        foreignKey: { name: 'TimetableSubstitution_substituteTeacherId_fkey', columns: ['substituteTeacherId'], references: { schema: 'public', table: 'User', columns: ['id'] }, onDelete: 'cascade' },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'TimetableSubstitution',
        foreignKey: { name: 'TimetableSubstitution_assignedById_fkey', columns: ['assignedById'], references: { schema: 'public', table: 'User', columns: ['id'] }, onDelete: 'cascade' },
      }),
      accessRequestPerKind,
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
