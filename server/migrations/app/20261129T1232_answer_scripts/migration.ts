#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/053fca134d63b7425602d07fa31a9b4301919a215457589310cb55c8bd4c34ab/contract';
import startContract from '../../snapshots/053fca134d63b7425602d07fa31a9b4301919a215457589310cb55c8bd4c34ab/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/dfaca46527915f069479b13093c6742d00af8f05908aac427bdff07f240c4915/contract';
import endContract from '../../snapshots/dfaca46527915f069479b13093c6742d00af8f05908aac427bdff07f240c4915/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, lit, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'AnswerSchemeStatus',
        members: ['EMPTY', 'EXTRACTED', 'CONFIRMED'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'AnswerScriptStatus',
        members: ['UPLOADED', 'MARKED'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'AnswerValidation',
        members: ['MATCH', 'PARTIAL', 'DOES_NOT_MATCH', 'NOT_ATTEMPTED'],
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ANSWER_WINDOW_CREATED',
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ANSWER_WINDOW_UPDATED',
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ANSWER_WINDOW_REVOKED',
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ANSWER_SCHEME_CONFIRMED',
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ANSWER_SCRIPT_SUBMITTED',
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ANSWER_MARKS_SAVED',
      }),
      this.createTable({
        schema: 'public',
        table: 'AnswerScript',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('examId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('paperId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', '"AnswerScriptStatus"', {
            notNull: true,
            default: lit('UPLOADED'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'AnswerScriptStatus' } },
          }),
          col('studentId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('subjectId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('submittedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('tenantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'AnswerScriptMark',
        columns: [
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('markedById', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('marksObtained', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('note', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('questionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('scriptId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('tenantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('validation', '"AnswerValidation"', {
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'AnswerValidation' } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'AnswerScriptPage',
        columns: [
          col('byteSize', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('bytes', 'bytea', { codecRef: { codecId: 'pg/bytea@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('mimeType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('scriptId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sortOrder', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('storageKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('tenantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'AnswerScriptPaper',
        columns: [
          col('aiError', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('aiModel', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('aiReadAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('closesAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('confirmedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('confirmedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('examId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('opensAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('schemeStatus', '"AnswerSchemeStatus"', {
            notNull: true,
            default: lit('EMPTY'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'AnswerSchemeStatus' } },
          }),
          col('subjectId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('tenantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('windowId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'AnswerScriptPaperFile',
        columns: [
          col('byteSize', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('bytes', 'bytea', { codecRef: { codecId: 'pg/bytea@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('mimeType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('originalName', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('paperId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sortOrder', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('storageKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('tenantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'AnswerScriptQuestion',
        columns: [
          col('expectedAnswer', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('label', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('markingPoints', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('maxMarks', 'float8', { notNull: true, codecRef: { codecId: 'pg/float8@1' } }),
          col('paperId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('prompt', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sortOrder', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('tenantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'AnswerScriptWindow',
        columns: [
          col('closesAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('createdById', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('examId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('opensAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('revokedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('tenantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('tokenHash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'School',
        column: col('logoStorageKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'School',
        column: col('privacySettings', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Student',
        column: col('photoStorageKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'AnswerScript',
        constraint: 'AnswerScript_studentId_subjectId_examId_key',
        columns: ['studentId', 'subjectId', 'examId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'AnswerScriptMark',
        constraint: 'AnswerScriptMark_scriptId_questionId_key',
        columns: ['scriptId', 'questionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'AnswerScriptPaper',
        constraint: 'AnswerScriptPaper_examId_subjectId_key',
        columns: ['examId', 'subjectId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'AnswerScriptQuestion',
        constraint: 'AnswerScriptQuestion_paperId_label_key',
        columns: ['paperId', 'label'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'AnswerScriptWindow',
        constraint: 'AnswerScriptWindow_examId_key',
        columns: ['examId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'AnswerScriptWindow',
        constraint: 'AnswerScriptWindow_tokenHash_key',
        columns: ['tokenHash'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScript',
        index: 'AnswerScript_examId_idx_a57bdadd',
        columns: ['examId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScript',
        index: 'AnswerScript_paperId_idx_7a142489',
        columns: ['paperId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScript',
        index: 'AnswerScript_studentId_idx_bf255322',
        columns: ['studentId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScript',
        index: 'AnswerScript_subjectId_idx_84df2a1d',
        columns: ['subjectId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScript',
        index: 'AnswerScript_tenantId_examId_subjectId_idx_9fea8a6c',
        columns: ['tenantId', 'examId', 'subjectId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScript',
        index: 'AnswerScript_tenantId_idx_c93ed4f1',
        columns: ['tenantId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptMark',
        index: 'AnswerScriptMark_markedById_idx_114ec907',
        columns: ['markedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptMark',
        index: 'AnswerScriptMark_questionId_idx_fdb42076',
        columns: ['questionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptMark',
        index: 'AnswerScriptMark_scriptId_idx_e419786a',
        columns: ['scriptId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptMark',
        index: 'AnswerScriptMark_tenantId_idx_c93ed4f1',
        columns: ['tenantId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptPage',
        index: 'AnswerScriptPage_scriptId_idx_e419786a',
        columns: ['scriptId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptPage',
        index: 'AnswerScriptPage_scriptId_sortOrder_idx_e7b47d7d',
        columns: ['scriptId', 'sortOrder'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptPage',
        index: 'AnswerScriptPage_tenantId_idx_c93ed4f1',
        columns: ['tenantId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptPaper',
        index: 'AnswerScriptPaper_confirmedById_idx_bf02ea5f',
        columns: ['confirmedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptPaper',
        index: 'AnswerScriptPaper_examId_idx_a57bdadd',
        columns: ['examId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptPaper',
        index: 'AnswerScriptPaper_subjectId_idx_84df2a1d',
        columns: ['subjectId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptPaper',
        index: 'AnswerScriptPaper_tenantId_examId_idx_b62d70cd',
        columns: ['tenantId', 'examId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptPaper',
        index: 'AnswerScriptPaper_tenantId_idx_c93ed4f1',
        columns: ['tenantId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptPaper',
        index: 'AnswerScriptPaper_windowId_idx_8f811104',
        columns: ['windowId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptPaperFile',
        index: 'AnswerScriptPaperFile_paperId_idx_7a142489',
        columns: ['paperId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptPaperFile',
        index: 'AnswerScriptPaperFile_paperId_sortOrder_idx_2b6e3074',
        columns: ['paperId', 'sortOrder'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptPaperFile',
        index: 'AnswerScriptPaperFile_tenantId_idx_c93ed4f1',
        columns: ['tenantId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptQuestion',
        index: 'AnswerScriptQuestion_paperId_idx_7a142489',
        columns: ['paperId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptQuestion',
        index: 'AnswerScriptQuestion_tenantId_idx_c93ed4f1',
        columns: ['tenantId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptWindow',
        index: 'AnswerScriptWindow_createdById_idx_8bf640ed',
        columns: ['createdById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AnswerScriptWindow',
        index: 'AnswerScriptWindow_tenantId_idx_c93ed4f1',
        columns: ['tenantId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Mark',
        index: 'Mark_enteredById_status_examId_idx_239fe39d',
        columns: ['enteredById', 'status', 'examId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Mark',
        index: 'Mark_examId_status_studentId_idx_02464b9b',
        columns: ['examId', 'status', 'studentId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Mark',
        index: 'Mark_examId_subjectId_status_idx_4ae4a212',
        columns: ['examId', 'subjectId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Mark',
        index: 'Mark_status_examId_subjectId_studentId_idx_4410d6f8',
        columns: ['status', 'examId', 'subjectId', 'studentId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Mark',
        index: 'Mark_studentId_examId_idx_0e0772d8',
        columns: ['studentId', 'examId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Mark',
        index: 'Mark_subjectId_examId_status_idx_1364a391',
        columns: ['subjectId', 'examId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'MarkAudit',
        index: 'MarkAudit_changedById_timestamp_idx_cb284813',
        columns: ['changedById', 'timestamp'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'MarkAudit',
        index: 'MarkAudit_tenantId_timestamp_idx_699dc902',
        columns: ['tenantId', 'timestamp'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'MarkAudit',
        index: 'MarkAudit_timestamp_idx_a2429bb8',
        columns: ['timestamp'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Student',
        index: 'Student_classSectionId_status_idx_5d63d2bf',
        columns: ['classSectionId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Student',
        index: 'Student_status_academicYear_idx_cc1bdaeb',
        columns: ['status', 'academicYear'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Student',
        index: 'Student_tenantId_status_idx_d3d04256',
        columns: ['tenantId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'TeacherAssignment',
        index: 'TeacherAssignment_classSectionId_subjectId_idx_90b1ca64',
        columns: ['classSectionId', 'subjectId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'TeacherAssignment',
        index: 'TeacherAssignment_tenantId_userId_idx_6c855033',
        columns: ['tenantId', 'userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'TeacherAssignment',
        index: 'TeacherAssignment_userId_classSectionId_idx_bf8880e2',
        columns: ['userId', 'classSectionId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScript',
        foreignKey: {
          name: 'AnswerScript_tenantId_fkey',
          columns: ['tenantId'],
          references: { schema: 'public', table: 'School', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScript',
        foreignKey: {
          name: 'AnswerScript_examId_fkey',
          columns: ['examId'],
          references: { schema: 'public', table: 'Exam', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScript',
        foreignKey: {
          name: 'AnswerScript_paperId_fkey',
          columns: ['paperId'],
          references: { schema: 'public', table: 'AnswerScriptPaper', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScript',
        foreignKey: {
          name: 'AnswerScript_studentId_fkey',
          columns: ['studentId'],
          references: { schema: 'public', table: 'Student', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScript',
        foreignKey: {
          name: 'AnswerScript_subjectId_fkey',
          columns: ['subjectId'],
          references: { schema: 'public', table: 'Subject', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptMark',
        foreignKey: {
          name: 'AnswerScriptMark_tenantId_fkey',
          columns: ['tenantId'],
          references: { schema: 'public', table: 'School', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptMark',
        foreignKey: {
          name: 'AnswerScriptMark_scriptId_fkey',
          columns: ['scriptId'],
          references: { schema: 'public', table: 'AnswerScript', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptMark',
        foreignKey: {
          name: 'AnswerScriptMark_questionId_fkey',
          columns: ['questionId'],
          references: { schema: 'public', table: 'AnswerScriptQuestion', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptMark',
        foreignKey: {
          name: 'AnswerScriptMark_markedById_fkey',
          columns: ['markedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptPage',
        foreignKey: {
          name: 'AnswerScriptPage_tenantId_fkey',
          columns: ['tenantId'],
          references: { schema: 'public', table: 'School', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptPage',
        foreignKey: {
          name: 'AnswerScriptPage_scriptId_fkey',
          columns: ['scriptId'],
          references: { schema: 'public', table: 'AnswerScript', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptPaper',
        foreignKey: {
          name: 'AnswerScriptPaper_tenantId_fkey',
          columns: ['tenantId'],
          references: { schema: 'public', table: 'School', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptPaper',
        foreignKey: {
          name: 'AnswerScriptPaper_windowId_fkey',
          columns: ['windowId'],
          references: { schema: 'public', table: 'AnswerScriptWindow', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptPaper',
        foreignKey: {
          name: 'AnswerScriptPaper_examId_fkey',
          columns: ['examId'],
          references: { schema: 'public', table: 'Exam', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptPaper',
        foreignKey: {
          name: 'AnswerScriptPaper_subjectId_fkey',
          columns: ['subjectId'],
          references: { schema: 'public', table: 'Subject', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptPaper',
        foreignKey: {
          name: 'AnswerScriptPaper_confirmedById_fkey',
          columns: ['confirmedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptPaperFile',
        foreignKey: {
          name: 'AnswerScriptPaperFile_tenantId_fkey',
          columns: ['tenantId'],
          references: { schema: 'public', table: 'School', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptPaperFile',
        foreignKey: {
          name: 'AnswerScriptPaperFile_paperId_fkey',
          columns: ['paperId'],
          references: { schema: 'public', table: 'AnswerScriptPaper', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptQuestion',
        foreignKey: {
          name: 'AnswerScriptQuestion_tenantId_fkey',
          columns: ['tenantId'],
          references: { schema: 'public', table: 'School', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptQuestion',
        foreignKey: {
          name: 'AnswerScriptQuestion_paperId_fkey',
          columns: ['paperId'],
          references: { schema: 'public', table: 'AnswerScriptPaper', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptWindow',
        foreignKey: {
          name: 'AnswerScriptWindow_tenantId_fkey',
          columns: ['tenantId'],
          references: { schema: 'public', table: 'School', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptWindow',
        foreignKey: {
          name: 'AnswerScriptWindow_examId_fkey',
          columns: ['examId'],
          references: { schema: 'public', table: 'Exam', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'AnswerScriptWindow',
        foreignKey: {
          name: 'AnswerScriptWindow_createdById_fkey',
          columns: ['createdById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
