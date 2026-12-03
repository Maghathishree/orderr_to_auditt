import { and, desc, eq } from 'drizzle-orm';
import { db, type DbExecutor } from '../db/index.ts';
import { auditLogs } from '../db/schema.ts';

export async function recordAudit(
  executor: DbExecutor,
  data: {
    entityType: string;
    entityId: number;
    entityRef: string;
    action: string;
    actorId: number;
    actorName: string;
    actorRole: string;
    beforeJson?: unknown;
    afterJson?: unknown;
    note?: string;
  }
) {
  try {
    await executor.insert(auditLogs).values({
      entityType: data.entityType,
      entityId: data.entityId,
      entityRef: data.entityRef,
      action: data.action,
      actorId: data.actorId,
      actorName: data.actorName,
      actorRole: data.actorRole,
      beforeJson: data.beforeJson ?? null,
      afterJson: data.afterJson ?? null,
      note: data.note || '',
      createdAt: new Date(),
    });
  } catch (err) {
    console.error('Failed to record audit log:', err);
  }
}

export async function getRecentAuditLogs(limitCount = 300) {
  return await db
    .select()
    .from(auditLogs)
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(limitCount);
}

export async function getEntityTimeline(entityType: string, entityId: number) {
  return await db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.entityType, String(entityType)), eq(auditLogs.entityId, Number(entityId))))
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id));
}
