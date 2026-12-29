import type {
  AdminReport,
  AdminReports,
  HiddenContent,
  NewReportData,
  Notices,
  ReportKind,
  ReviewKind,
} from '@vynlist/shared';
import { and, count, desc, eq, isNotNull, isNull, ne, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { z } from 'zod';
import type { reportsQuerySchema, resolveReportSchema } from '@vynlist/shared';
import type { Db } from '../../db/client.js';
import { appUser, contentReport, review, reviewComment, userFollow } from '../../db/schema.js';
import { AppError, notFound } from '../../lib/app-error.js';
import { logAction } from '../admin/actions.js';
import type { Tx } from '../catalog/recordings.js';
import { canFind } from '../profiles/visibility.js';
import { type ReviewReader, visibleComment, visibleReview } from '../reviews/reader.js';
import { toCard } from '../social/service.js';

const PAGE = 20;
const RESTORED = 'Se volvió a mostrar.';

type Report = typeof contentReport.$inferSelect;
const TARGET = {
  review: contentReport.reviewId,
  comment: contentReport.commentId,
  profile: contentReport.profileId,
} as const;
const TABLE = { review, comment: reviewComment, profile: appUser } as const;

const kindOf = (report: Report): ReportKind =>
  report.reviewId ? 'review' : report.commentId ? 'comment' : 'profile';
const targetOf = (report: Report) => (report.reviewId ?? report.commentId ?? report.profileId)!;

const kindOfReview = sql<ReviewKind>`CASE
  WHEN review.recording_id IS NOT NULL THEN 'recording'
  WHEN review.release_group_id IS NOT NULL THEN 'release'
  ELSE 'artist'
END`;

export class Reports {
  readonly #db: Db;
  readonly #reader: ReviewReader | undefined;

  constructor(db: Db, reader: ReviewReader | undefined) {
    this.#db = db;
    this.#reader = reader;
  }

  /** Only what the person can see, and never their own. */
  async create(reporterId: string, { kind, id, reason, details }: NewReportData): Promise<void> {
    const found = await this.#find(reporterId, kind, id);
    if (!found) throw notFound('Eso ya no está disponible.');
    if (found.userId === reporterId) {
      throw new AppError(400, 'own_content', 'No podés denunciar algo tuyo.');
    }
    const column = ({ review: 'reviewId', comment: 'commentId', profile: 'profileId' } as const)[
      kind
    ];
    const rows = await this.#db
      .insert(contentReport)
      .values({ reporterId, [column]: found.id, reason, details })
      .onConflictDoNothing()
      .returning({ id: contentReport.id });
    if (rows.length === 0) {
      throw new AppError(409, 'already_reported', 'Ya lo denunciaste. Está en revisión.');
    }
  }

  async #find(viewerId: string, kind: ReportKind, id: string) {
    if (kind === 'profile') {
      const [found] = await this.#db
        .select({ id: appUser.id, userId: appUser.id })
        .from(appUser)
        .where(and(eq(appUser.username, id), canFind(viewerId)));
      return found;
    }
    if (kind === 'review') {
      const [found] = await this.#db
        .select({ id: review.id, userId: review.userId })
        .from(review)
        .innerJoin(appUser, eq(appUser.id, review.userId))
        .where(and(eq(review.id, id), visibleReview(viewerId)));
      return found;
    }
    const [found] = await this.#db
      .select({ id: reviewComment.id, userId: reviewComment.userId })
      .from(reviewComment)
      .innerJoin(review, eq(review.id, reviewComment.reviewId))
      .innerJoin(appUser, eq(appUser.id, review.userId))
      .where(and(eq(reviewComment.id, id), visibleComment(viewerId), visibleReview(viewerId)));
    return found;
  }

  /** What the administration hid from this person, from the newest one. */
  async hidden(userId: string): Promise<HiddenContent[]> {
    const author = alias(appUser, 'author');
    const [profiles, reviews, comments] = await Promise.all([
      this.#db
        .select()
        .from(appUser)
        .where(and(eq(appUser.id, userId), isNotNull(appUser.hiddenReason))),
      this.#db
        .select({ row: review, kind: kindOfReview, author: author.name })
        .from(review)
        .innerJoin(author, eq(author.id, review.userId))
        .where(
          and(eq(review.userId, userId), isNotNull(review.hiddenReason), isNull(review.deletedAt)),
        ),
      this.#db
        .select({
          row: reviewComment,
          reviewId: review.id,
          kind: kindOfReview,
          author: appUser.name,
          visible: sql<boolean>`${visibleReview(userId)}`,
        })
        .from(reviewComment)
        .innerJoin(review, eq(review.id, reviewComment.reviewId))
        .innerJoin(appUser, eq(appUser.id, review.userId))
        .where(and(eq(reviewComment.userId, userId), isNotNull(reviewComment.hiddenReason))),
    ]);
    const titles = await this.#titles([
      ...reviews.map(({ row }) => row.id),
      ...comments.flatMap((comment) => (comment.visible ? comment.reviewId : [])),
    ]);
    const about = (id: string, kind: ReviewKind, name: string) => ({
      id,
      kind,
      author: name,
      title: titles.get(id) ?? null,
    });
    const items: HiddenContent[] = [
      ...profiles.map((row) => ({
        kind: 'profile' as const,
        id: null,
        text: row.bio,
        ...hiddenBy(row),
        review: null,
      })),
      ...reviews.map(({ row, kind, author: name }) => ({
        kind: 'review' as const,
        id: row.id,
        text: row.body,
        ...hiddenBy(row),
        review: about(row.id, kind, name),
      })),
      ...comments.map(({ row, reviewId, kind, author: name, visible }) => ({
        kind: 'comment' as const,
        id: row.id,
        text: row.body,
        ...hiddenBy(row),
        // Without access to the review, not even its title.
        review: visible ? about(reviewId, kind, name) : null,
      })),
    ];
    return items.sort((a, b) => b.hiddenAt.localeCompare(a.hiddenAt));
  }

  async markSeen(userId: string): Promise<void> {
    await this.#db.transaction(async (tx) => {
      for (const table of Object.values(TABLE)) {
        await tx
          .update(table)
          .set({ hiddenSeenAt: new Date() })
          .where(and(ownerOf(table, userId), unseen(table)));
      }
    });
  }

  async notices(user: { id: string; role: string }): Promise<Notices> {
    const [requests, reports, ...hidden] = await Promise.all([
      this.#db
        .select({ n: count() })
        .from(userFollow)
        .innerJoin(appUser, eq(appUser.id, userFollow.followerId))
        .where(
          and(
            eq(userFollow.followedId, user.id),
            eq(userFollow.status, 'pending'),
            canFind(user.id),
          ),
        ),
      user.role === 'admin' ? this.#count(eq(contentReport.status, 'open')) : 0,
      ...Object.values(TABLE).map((table) =>
        this.#db
          .select({ n: count() })
          .from(table)
          .where(
            and(
              ownerOf(table, user.id),
              unseen(table),
              table === review ? isNull(review.deletedAt) : undefined,
            ),
          ),
      ),
    ]);
    return {
      requests: requests[0]!.n,
      reports,
      hidden: hidden.reduce((total, rows) => total + rows[0]!.n, 0),
    };
  }

  async #count(which: SQL): Promise<number> {
    const [row] = await this.#db.select({ n: count() }).from(contentReport).where(which);
    return row!.n;
  }

  async #titles(ids: string[]): Promise<Map<string, string | null>> {
    return (await this.#reader?.titles([...new Set(ids)])) ?? new Map();
  }

  /*
   * For the administration. It sees everything that was reported, also from who blocked it, so
   * these queries do not ask who can see what.
   */

  async list({ status, kind, offset }: z.output<typeof reportsQuerySchema>): Promise<AdminReports> {
    const open = eq(contentReport.status, 'open');
    const closed = ne(contentReport.status, 'open');
    const [{ reports, more }, openCount, resolved] = await Promise.all([
      this.#read(and(status === 'open' ? open : closed, kind && isNotNull(TARGET[kind])), offset),
      this.#count(open),
      this.#count(closed),
    ]);
    return {
      counts: { open: openCount, resolved },
      reports,
      nextOffset: more ? offset + PAGE : null,
    };
  }

  async #read(
    which: SQL | undefined,
    offset = 0,
  ): Promise<{ reports: AdminReport[]; more: boolean }> {
    const reporter = alias(appUser, 'reporter');
    const author = alias(appUser, 'author');
    const reviewer = alias(appUser, 'reviewer');
    const commented = alias(review, 'commented');
    const rows = await this.#db
      .select({
        report: contentReport,
        reporter: { username: reporter.username, name: reporter.name, image: reporter.image },
        author: { username: author.username, name: author.name, image: author.image },
        bio: author.bio,
        body: review.body,
        score: review.score,
        comment: reviewComment.body,
        reviewId: sql<string | null>`coalesce(${review.id}, ${commented.id})`,
        reviewer: reviewer.name,
      })
      .from(contentReport)
      .leftJoin(review, eq(review.id, contentReport.reviewId))
      .leftJoin(reviewComment, eq(reviewComment.id, contentReport.commentId))
      .leftJoin(commented, eq(commented.id, reviewComment.reviewId))
      .leftJoin(reporter, eq(reporter.id, contentReport.reporterId))
      .innerJoin(
        author,
        eq(
          author.id,
          sql`coalesce(${review.userId}, ${reviewComment.userId}, ${contentReport.profileId})`,
        ),
      )
      .leftJoin(reviewer, eq(reviewer.id, sql`coalesce(${review.userId}, ${commented.userId})`))
      .where(which)
      .orderBy(
        desc(sql`coalesce(${contentReport.resolvedAt}, ${contentReport.createdAt})`),
        desc(contentReport.id),
      )
      .limit(PAGE + 1)
      .offset(offset);
    const page = rows.slice(0, PAGE);
    const titles = await this.#titles(page.flatMap((row) => row.reviewId ?? []));
    const reports = page.map(({ report, ...row }) => ({
      id: report.id,
      kind: kindOf(report),
      status: report.status,
      reason: report.reason,
      details: report.details,
      reporter: row.reporter && toCard(row.reporter),
      createdAt: report.createdAt.toISOString(),
      resolution: report.resolution,
      resolvedAt: report.resolvedAt?.toISOString() ?? null,
      author: toCard(row.author),
      text: report.profileId ? row.bio : report.commentId ? row.comment : row.body,
      score: row.score,
      review: row.reviewId
        ? { author: row.reviewer!, title: titles.get(row.reviewId) ?? null }
        : null,
    }));
    return { reports, more: rows.length > page.length };
  }

  async resolve(
    adminId: string,
    id: string,
    data: z.output<typeof resolveReportSchema>,
  ): Promise<AdminReport> {
    await this.#db.transaction(async (tx) => {
      const [report] = await tx
        .select()
        .from(contentReport)
        .where(eq(contentReport.id, id))
        .for('update');
      if (!report) throw notFound('Esa denuncia ya no está.');
      if (report.status !== (data.action === 'restore' ? 'hidden' : 'open')) {
        throw new AppError(409, 'already_resolved', 'Esa denuncia ya se resolvió.');
      }
      const kind = kindOf(report);
      const target = targetOf(report);
      const same = eq(TARGET[kind], target);
      const now = new Date();
      const close = (which: SQL | undefined, status: 'hidden' | 'dismissed', resolution: string) =>
        tx
          .update(contentReport)
          .set({ status, resolution, resolvedBy: adminId, resolvedAt: now })
          .where(which);

      if (data.action === 'dismiss') {
        await close(eq(contentReport.id, id), 'dismissed', data.resolution);
      } else if (data.action === 'hide') {
        await setHidden(tx, kind, target, data.resolution);
        // The decision is about the content, so it answers everyone who reported it.
        await close(and(same, eq(contentReport.status, 'open')), 'hidden', data.resolution);
      } else {
        await setHidden(tx, kind, target, null);
        await close(and(same, eq(contentReport.status, 'hidden')), 'dismissed', RESTORED);
      }
      await logAction(
        tx,
        adminId,
        (
          {
            hide: 'content_hidden',
            dismiss: 'report_dismissed',
            restore: 'content_restored',
          } as const
        )[data.action],
        { content: kind, id: target, userId: await authorOf(tx, kind, target) },
      );
    });
    return (await this.#read(eq(contentReport.id, id))).reports[0]!;
  }
}

const hiddenBy = (row: { hiddenReason: string | null; hiddenAt: Date | null }) => ({
  reason: row.hiddenReason!,
  hiddenAt: row.hiddenAt!.toISOString(),
});

type HideableTable = (typeof TABLE)[ReportKind];
const ownerOf = (table: HideableTable, userId: string) =>
  eq(table === appUser ? appUser.id : (table as typeof review).userId, userId);
const unseen = (table: HideableTable) =>
  and(isNotNull(table.hiddenReason), isNull(table.hiddenSeenAt));

async function setHidden(tx: Tx, kind: ReportKind, id: string, reason: string | null) {
  await tx
    .update(TABLE[kind])
    .set({
      hiddenReason: reason,
      hiddenAt: reason === null ? null : new Date(),
      hiddenSeenAt: null,
    })
    .where(eq(TABLE[kind].id, id));
}

async function authorOf(tx: Tx, kind: ReportKind, id: string): Promise<string> {
  if (kind === 'profile') return id;
  const table = kind === 'review' ? review : reviewComment;
  const [row] = await tx.select({ userId: table.userId }).from(table).where(eq(table.id, id));
  return row!.userId;
}
