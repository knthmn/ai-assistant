import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  lt,
  type SQL,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { v7 } from "uuid";

import {
  ACTIVITY_OVERVIEW_LIMIT,
  ACTIVITY_TEXT_MAX_LENGTH,
  type ActivityDto,
  type ActivityOverviewDto,
  type ActivityOverviewInput,
  type ActivityPageDto,
  type ActivityQuery,
  type ActivitySearchDto,
  type ActivitySearchInput,
  type ActivityLevel,
  levelsAtLeast,
} from "@/definitions/activity.defn";
import type { Cradle } from "@/server/cradle";
import { activityTable } from "@/server/database/activity.schema";
import { inOrder, searchIds } from "@/server/database/ftsQuery";
import { activitySearchIndex } from "@/server/database/searchIndex";

const activityColumns = {
  id: activityTable.id,
  level: activityTable.level,
  text: activityTable.text,
  threadId: activityTable.threadId,
  threadRecorded: activityTable.threadRecorded,
  createdAt: activityTable.createdAt,
};

type ActivityRow = Pick<
  typeof activityTable.$inferSelect,
  keyof typeof activityColumns
>;

export type ActivityAppendInput = {
  level: ActivityLevel;
  text: string;
  threadId?: string | null | undefined;
  sourceId?: string | undefined;
};

export type ActivityAppendError = {
  type: "INVALID_ACTIVITY";
  data: { message: string };
};

export class ActivityService {
  constructor(
    private deps: Pick<Cradle, "activityEvents" | "database" | "redactor">,
  ) {}

  public append(
    input: ActivityAppendInput,
  ): Result<ActivityDto, ActivityAppendError> {
    const text = validateText(this.deps.redactor.redact(input.text.trim()));
    if (text.isErr()) return err(text.error);

    const row = this.deps.database
      .insert(activityTable)
      .values({
        id: v7(),
        level: input.level,
        text: text.value,
        threadId: input.threadId ?? null,
        threadRecorded: input.threadId !== undefined,
        sourceId: input.sourceId ?? null,
      })
      .onConflictDoNothing({ target: activityTable.sourceId })
      .returning(activityColumns)
      .get();
    if (row !== undefined) {
      this.deps.activityEvents.publish("activity", { type: "changed" });
      return ok(toDto(row));
    }
    if (input.sourceId === undefined) {
      throw new Error("Activity insert returned no row");
    }

    const existing = this.deps.database
      .select(activityColumns)
      .from(activityTable)
      .where(eq(activityTable.sourceId, input.sourceId))
      .get();
    if (existing === undefined) {
      throw new Error(`No activity with source ${input.sourceId}`);
    }
    return ok(toDto(existing));
  }

  public list(query: ActivityQuery): ActivityPageDto {
    const rows = this.deps.database
      .select(activityColumns)
      .from(activityTable)
      .where(
        and(
          query.cursor === undefined
            ? undefined
            : lt(activityTable.id, query.cursor),
          inArray(activityTable.level, levelsAtLeast(query.minLevel)),
          query.since === undefined
            ? undefined
            : gte(activityTable.createdAt, query.since),
        ),
      )
      .orderBy(desc(activityTable.id))
      .limit(query.limit + 1)
      .all();

    return {
      entries: rows.slice(0, query.limit).map(toDto),
      hasMore: rows.length > query.limit,
    };
  }

  public overview({
    problemsSince,
  }: ActivityOverviewInput): ActivityOverviewDto {
    const { database } = this.deps;
    const isProblem = and(
      inArray(activityTable.level, levelsAtLeast("warning")),
      gte(activityTable.createdAt, problemsSince),
    );
    const newest = (filter: SQL | undefined) =>
      database
        .select(activityColumns)
        .from(activityTable)
        .where(filter)
        .orderBy(desc(activityTable.id))
        .limit(ACTIVITY_OVERVIEW_LIMIT)
        .all()
        .map(toDto);
    const counts = new Map(
      database
        .select({ level: activityTable.level, count: count() })
        .from(activityTable)
        .where(isProblem)
        .groupBy(activityTable.level)
        .all()
        .map((row) => [row.level, row.count]),
    );
    return {
      failures: counts.get("failure") ?? 0,
      warnings: counts.get("warning") ?? 0,
      problems: newest(isProblem),
      work: newest(eq(activityTable.level, "info")),
    };
  }

  public latestId(): string | null {
    const row = this.deps.database
      .select({ id: activityTable.id })
      .from(activityTable)
      .orderBy(desc(activityTable.id))
      .limit(1)
      .get();
    return row?.id ?? null;
  }

  public search(input: ActivitySearchInput): ActivitySearchDto {
    const { database } = this.deps;
    const conditions: SQL[] = [];
    if (input.minLevel !== undefined) {
      conditions.push(
        sql`activity.level IN (${sql.join(
          levelsAtLeast(input.minLevel).map((level) => sql`${level}`),
          sql`, `,
        )})`,
      );
    }
    if (input.since !== undefined) {
      conditions.push(sql`activity.created_at >= ${input.since.getTime()}`);
    }
    const ids = searchIds(database, activitySearchIndex, {
      filter:
        conditions.length === 0 ? sql`1` : sql.join(conditions, sql` AND `),
      query: input.text,
      limit: input.limit,
    });
    if (ids.length === 0) return [];
    return inOrder(
      ids,
      database
        .select(activityColumns)
        .from(activityTable)
        .where(inArray(activityTable.id, ids))
        .all()
        .map(toDto),
    );
  }
}

function validateText(text: string): Result<string, ActivityAppendError> {
  if (text === "") {
    return err({
      type: "INVALID_ACTIVITY",
      data: { message: "Activity needs text." },
    });
  }
  if (text.length > ACTIVITY_TEXT_MAX_LENGTH) {
    return err({
      type: "INVALID_ACTIVITY",
      data: {
        message: `Activity text has at most ${String(ACTIVITY_TEXT_MAX_LENGTH)} characters.`,
      },
    });
  }
  return ok(text);
}

function toDto(row: ActivityRow): ActivityDto {
  return {
    id: row.id,
    level: row.level,
    text: row.text,
    threadId: row.threadId,
    threadRecorded: row.threadRecorded,
    createdAt: row.createdAt,
  };
}
