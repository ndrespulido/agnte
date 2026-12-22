import { getDatabase } from '@/shared/infra/database';
import type { Stay, StayRepository } from '../domain/stay';

interface StayRow {
  id: string;
  owner_id: string;
  place: string;
  start_day: string;
  end_day: string | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}

const toStay = (row: StayRow): Stay => ({
  id: row.id,
  ownerId: row.owner_id,
  place: row.place,
  startDay: row.start_day,
  endDay: row.end_day,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  version: row.version,
});

const requireDatabase = () => {
  const db = getDatabase();
  if (!db) throw new Error('verse requires a database; DATABASE_URL is not set');
  return db;
};

/** Days are read as text, so no driver gets the chance to make them instants. */
export class PrismaStayRepository implements StayRepository {
  async listForOwner(ownerId: string): Promise<Stay[]> {
    const rows = await requireDatabase().$queryRaw<StayRow[]>`
      SELECT id, owner_id, place, start_day::text, end_day::text,
             created_at, updated_at, version
        FROM verse.stay
       WHERE owner_id = ${ownerId}::uuid
       ORDER BY stay.start_day ASC, id ASC
    `;
    return rows.map(toStay);
  }

  async findById(id: string): Promise<Stay | null> {
    const rows = await requireDatabase().$queryRaw<StayRow[]>`
      SELECT id, owner_id, place, start_day::text, end_day::text,
             created_at, updated_at, version
        FROM verse.stay WHERE id = ${id}::uuid
    `;
    return rows[0] ? toStay(rows[0]) : null;
  }

  async create(stay: Stay): Promise<boolean> {
    const inserted = await requireDatabase().$executeRaw`
      INSERT INTO verse.stay
        (id, owner_id, place, start_day, end_day, created_at, updated_at, version)
      VALUES (${stay.id}::uuid, ${stay.ownerId}::uuid, ${stay.place},
              ${stay.startDay}::date, ${stay.endDay}::date,
              ${stay.createdAt}, ${stay.updatedAt}, ${stay.version})
      ON CONFLICT (id) DO NOTHING
    `;
    return inserted === 1;
  }

  async update(stay: Stay, expectedVersion: number): Promise<boolean> {
    const updated = await requireDatabase().$executeRaw`
      UPDATE verse.stay
         SET place = ${stay.place}, start_day = ${stay.startDay}::date,
             end_day = ${stay.endDay}::date, updated_at = ${stay.updatedAt},
             version = ${stay.version}
       WHERE id = ${stay.id}::uuid AND version = ${expectedVersion}
    `;
    return updated === 1;
  }

  async delete(id: string, expectedVersion: number): Promise<boolean> {
    const deleted = await requireDatabase().$executeRaw`
      DELETE FROM verse.stay WHERE id = ${id}::uuid AND version = ${expectedVersion}
    `;
    return deleted === 1;
  }
}
