#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/89ebdaea3aeb191372278ed74fd68c84a61552323459dfc030de0921653ae918/contract';
import endContract from '../../snapshots/89ebdaea3aeb191372278ed74fd68c84a61552323459dfc030de0921653ae918/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/dfaca46527915f069479b13093c6742d00af8f05908aac427bdff07f240c4915/contract';
import startContract from '../../snapshots/dfaca46527915f069479b13093c6742d00af8f05908aac427bdff07f240c4915/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropConstraint({
        schema: 'public',
        table: 'Student',
        constraint: 'Student_rollNo_classSectionId_key',
      }),
      this.addUnique({
        schema: 'public',
        table: 'Student',
        constraint: 'Student_rollNo_classSectionId_academicYear_key',
        columns: ['rollNo', 'classSectionId', 'academicYear'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
