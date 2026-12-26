#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2e20dcdda65bb5cb4f057a5a886d00f6c4c853d3b1a9d63a5adf325380dd2c42/contract';
import endContract from '../../snapshots/2e20dcdda65bb5cb4f057a5a886d00f6c4c853d3b1a9d63a5adf325380dd2c42/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/889d670c21515cae2ce95d17521ff8cdccb856361c2f2759cb16a8a8e2830a72/contract';
import startContract from '../../snapshots/889d670c21515cae2ce95d17521ff8cdccb856361c2f2759cb16a8a8e2830a72/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import { accessRequestPerKind, studentClassSameSchool } from '../../migrationOps.ts';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    // The start-up catch-up can leave the access-request rule as an index, which the contract check rejects.
    return [studentClassSameSchool, accessRequestPerKind];
  }
}

MigrationCLI.run(import.meta.url, M);
