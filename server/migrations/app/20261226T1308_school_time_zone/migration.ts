#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/ba49e4d748af13871facb88b20b4ab5bcb74b347feb31a3d01ed0cde26bf63c3/contract';
import startContract from '../../snapshots/ba49e4d748af13871facb88b20b4ab5bcb74b347feb31a3d01ed0cde26bf63c3/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/dfdabe38cff440b28b0611703278b5747c2836b0164443c4f0b86b9d81836a49/contract';
import endContract from '../../snapshots/dfdabe38cff440b28b0611703278b5747c2836b0164443c4f0b86b9d81836a49/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'School',
        column: col('timeZone', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
