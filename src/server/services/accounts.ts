// Account ↔ Teacher / artist links (COL-8): videos from a linked YouTube channel or Instagram account get the
// teacher automatically, from any route that adds them.
import type { AppContext } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import type { AccountLink, CollectionSite } from '../../shared/types.ts';

export const ACCOUNT_KEY = /^(youtube:channel:UC[\w-]{10,40}|instagram:[a-z0-9._]{1,30})$/;

interface LinkRow {
  account_key: string;
  site: CollectionSite;
  account_name: string;
  value_id: number;
}

export function createAccountsService(ctx: AppContext) {
  const db = () => ctx.db;

  function teacherGroupId(): number {
    const g = db().get<{ id: number }>("SELECT id FROM category_groups WHERE key = 'teacher'");
    if (!g) throw badRequest('The Teacher / artist group is missing');
    return g.id;
  }

  /** Bare account name: `@user` → `user`. */
  const bare = (name: string) => name.replace(/^@/, '').trim().toLowerCase();

  const service = {
    teacherFor(accountKey: string | null): number | null {
      if (!accountKey) return null;
      return (
        db().get<{ value_id: number }>(
          'SELECT value_id FROM account_teachers WHERE account_key = ?',
          accountKey,
        )?.value_id ?? null
      );
    },

    list(): AccountLink[] {
      const paths = ctx.services.categories.valuePaths();
      return db()
        .all<LinkRow>('SELECT * FROM account_teachers ORDER BY account_name COLLATE NOCASE')
        .map((r) => ({
          accountKey: r.account_key,
          site: r.site,
          accountName: r.account_name,
          valueId: r.value_id,
          valuePath: paths.get(r.value_id) ?? '',
        }));
    },

    get(accountKey: string): AccountLink | null {
      return service.list().find((l) => l.accountKey === accountKey) ?? null;
    },

    /**
     * Library videos from this account: by stored account key, or (older videos without one) by the same site
     * and channel/account name. Trashed videos are left out.
     */
    matchingVideos(accountKey: string, site: CollectionSite, accountName: string): string[] {
      return db()
        .all<{ id: string }>(
          `SELECT id FROM videos WHERE deleted_at IS NULL AND (
             source_account = ?
             OR (source_account IS NULL AND source_site = ? AND lower(trim(source_channel)) = ?))`,
          accountKey,
          site,
          bare(accountName),
        )
        .map((r) => r.id);
    },

    link(req: {
      accountKey: string;
      site: CollectionSite;
      accountName: string;
      valueId?: number | undefined;
      newTeacher?: string | undefined;
      applyExisting: boolean;
    }): { valueId: number; applied: number } {
      if (!ACCOUNT_KEY.test(req.accountKey)) throw badRequest('Unknown account');
      if (!req.accountKey.startsWith(`${req.site}:`)) throw badRequest('Account and site disagree');
      const groupId = teacherGroupId();
      let valueId = req.valueId;
      if (valueId !== undefined) {
        const v = db().get<{ group_id: number }>(
          'SELECT group_id FROM category_values WHERE id = ?',
          valueId,
        );
        if (!v) throw notFound('Teacher');
        if (v.group_id !== groupId) throw badRequest('Choose a Teacher / artist value');
      } else {
        const name = (req.newTeacher ?? '').trim();
        if (!name) throw badRequest('Choose a teacher or type a name');
        valueId =
          db().get<{ id: number }>(
            'SELECT id FROM category_values WHERE group_id = ? AND lower(name) = lower(?) ORDER BY parent_id IS NOT NULL, id LIMIT 1',
            groupId,
            name,
          )?.id ?? ctx.services.categories.createValue(groupId, name);
      }
      db().run(
        `INSERT INTO account_teachers (account_key, site, account_name, value_id, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(account_key) DO UPDATE SET value_id = excluded.value_id, account_name = excluded.account_name`,
        req.accountKey,
        req.site,
        req.accountName,
        valueId,
        ctx.adapters.clock.now().toISOString(),
      );
      let applied = 0;
      if (req.applyExisting) {
        const ids = service.matchingVideos(req.accountKey, req.site, req.accountName);
        if (ids.length) {
          ctx.services.videos.bulk({ ids, addValues: [valueId] });
          // Older videos learn their account key, so future renames of the channel don't matter.
          for (const id of ids) {
            const v = ctx.services.videos.get(id);
            if (v && !v.source_account)
              ctx.services.videos.patch(id, { source_account: req.accountKey });
          }
        }
        applied = ids.length;
      }
      return { valueId, applied };
    },

    unlink(accountKey: string): void {
      db().run('DELETE FROM account_teachers WHERE account_key = ?', accountKey);
    },
  };
  return service;
}

export type AccountsService = ReturnType<typeof createAccountsService>;
