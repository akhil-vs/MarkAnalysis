#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/89ebdaea3aeb191372278ed74fd68c84a61552323459dfc030de0921653ae918/contract';
import startContract from '../../snapshots/89ebdaea3aeb191372278ed74fd68c84a61552323459dfc030de0921653ae918/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ba49e4d748af13871facb88b20b4ab5bcb74b347feb31a3d01ed0cde26bf63c3/contract';
import endContract from '../../snapshots/ba49e4d748af13871facb88b20b4ab5bcb74b347feb31a3d01ed0cde26bf63c3/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import { substitutionKeyNames } from '../../migrationOps.ts';

// Records a member of staff created must outlive their account, so these stop cascading from User.
const STAFF_AUTHOR_KEYS = [
  ['PortalAccessLink', 'createdById'],
  ['TeacherLeave', 'createdById'],
  ['TimetableSubstitution', 'assignedById'],
  ['HallTicketIssue', 'createdById'],
  ['RevaluationRequest', 'requestedById'],
  ['BoardPack', 'createdById'],
  ['CpdTrainingPlan', 'createdById'],
  ['CpdObservation', 'observerId'],
  ['CpdAppraisal', 'appraiserId'],
  ['AnswerScriptWindow', 'createdById'],
  ['AnswerScriptMark', 'markedById'],
] as const;

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({ schema: 'public', typeName: 'UserStatus', value: 'DEACTIVATED' }),
      substitutionKeyNames,
      ...STAFF_AUTHOR_KEYS.flatMap(([table, column]) => [
        this.dropConstraint({
          schema: 'public',
          table,
          constraint: `${table}_${column}_fkey`,
          kind: 'foreignKey',
        }),
        this.addForeignKey({
          schema: 'public',
          table,
          foreignKey: {
            name: `${table}_${column}_fkey`,
            columns: [column],
            references: { schema: 'public', table: 'User', columns: ['id'] },
          },
        }),
      ]),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
