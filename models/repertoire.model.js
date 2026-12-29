import {
  queryRows,
  queryOne,
  queryCount,
  withTransaction,
  buildUpdateSet,
} from "../database.js";

const CATEGORY_UPDATABLE = ["dimension", "slug", "label", "sort_order"];
const REPERTOIRE_UPDATABLE = [
  "song_title",
  "singer",
  "note",
  "status",
  "sort_order",
];

// 取代原本 supabase-js 的巢狀 select "*, song_repertoire_category(song_category(*))"，
// 用 LEFT JOIN + json_agg 直接組出 { ...曲目欄位, categories: [分類...] }。
// create_time 這裡手動轉成 JS Date.toJSON() 的格式，巢狀分類的時間欄位才會跟
// 外層（由 pg 轉成 Date 再序列化）長得一樣。
const REPERTOIRE_WITH_CATEGORIES = `
  SELECT r.*,
         COALESCE(
           json_agg(
             json_build_object(
               'id', c.id,
               'create_time', to_char(c.create_time AT TIME ZONE 'UTC',
                                      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
               'dimension', c.dimension,
               'slug', c.slug,
               'label', c.label,
               'sort_order', c.sort_order
             )
             ORDER BY c.dimension, c.sort_order, c.id
           ) FILTER (WHERE c.id IS NOT NULL),
           '[]'::json
         ) AS categories
    FROM song_repertoire r
    LEFT JOIN song_repertoire_category rc ON rc.repertoire_id = r.id
    LEFT JOIN song_category c ON c.id = rc.category_id
`;

// ---- 分類 ----

export async function getDBCategories() {
  return queryRows(
    "SELECT * FROM song_category ORDER BY dimension ASC, sort_order ASC"
  );
}

export async function createDBCategory({ dimension, slug, label, sort_order }) {
  return queryOne(
    `INSERT INTO song_category (dimension, slug, label, sort_order)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [dimension, slug, label, sort_order ?? 0]
  );
}

export async function updateDBCategory(id, updates) {
  const set = buildUpdateSet(updates, CATEGORY_UPDATABLE);
  if (!set) return 0;

  return queryCount(
    `UPDATE song_category SET ${set.sql} WHERE id = $${set.nextIndex}`,
    [...set.values, id]
  );
}

export async function deleteDBCategory(id) {
  return queryCount("DELETE FROM song_category WHERE id = $1", [id]);
}

export async function getDBCategoriesBySlugs(slugs) {
  if (!slugs || slugs.length === 0) return [];
  return queryRows("SELECT * FROM song_category WHERE slug = ANY($1::text[])", [
    slugs,
  ]);
}

// ---- 曲庫 ----

export async function getDBRepertoireList({ includeAll = false } = {}) {
  const where = includeAll ? "" : "WHERE r.status = 1";
  return queryRows(
    `${REPERTOIRE_WITH_CATEGORIES} ${where}
     GROUP BY r.id
     ORDER BY r.sort_order ASC, r.id ASC`
  );
}

export async function getDBRepertoireById(id) {
  return queryOne(
    `${REPERTOIRE_WITH_CATEGORIES} WHERE r.id = $1 GROUP BY r.id`,
    [id]
  );
}

async function setRepertoireCategories(client, repertoireId, categoryIds) {
  await client.query(
    "DELETE FROM song_repertoire_category WHERE repertoire_id = $1",
    [repertoireId]
  );

  if (!categoryIds || categoryIds.length === 0) return;

  await client.query(
    `INSERT INTO song_repertoire_category (repertoire_id, category_id)
     SELECT $1, unnest($2::bigint[])`,
    [repertoireId, categoryIds]
  );
}

export async function createDBRepertoire({
  song_title,
  singer,
  note,
  category_ids,
}) {
  const created = await withTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO song_repertoire (song_title, singer, note)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [song_title, singer ?? "", note ?? null]
    );

    if (category_ids && category_ids.length > 0) {
      await setRepertoireCategories(client, rows[0].id, category_ids);
    }

    return rows[0];
  });

  return getDBRepertoireById(created.id);
}

export async function updateDBRepertoire(id, updates) {
  const { category_ids, ...fields } = updates;

  return withTransaction(async (client) => {
    const set = buildUpdateSet(fields, REPERTOIRE_UPDATABLE);

    if (set) {
      const { rowCount } = await client.query(
        `UPDATE song_repertoire
            SET ${set.sql}, update_time = now()
          WHERE id = $${set.nextIndex}`,
        [...set.values, id]
      );
      if (rowCount === 0) return 0;
    }

    if (category_ids !== undefined) {
      await setRepertoireCategories(client, id, category_ids);
    }

    return 1;
  });
}

export async function deleteDBRepertoire(id) {
  // 軟刪除：將 status 設為 0 (下架)
  return queryCount(
    "UPDATE song_repertoire SET status = 0, update_time = now() WHERE id = $1",
    [id]
  );
}

export async function importDBRepertoire(songs) {
  const allSlugs = [...new Set(songs.flatMap((s) => s.category_slugs ?? []))];
  const categories = await getDBCategoriesBySlugs(allSlugs);
  const idBySlug = new Map(categories.map((c) => [c.slug, c.id]));

  const results = [];
  for (const song of songs) {
    const categoryIds = (song.category_slugs ?? [])
      .map((slug) => idBySlug.get(slug))
      .filter((id) => id !== undefined);
    const created = await createDBRepertoire({
      song_title: song.song_title,
      singer: song.singer,
      category_ids: categoryIds,
    });
    results.push(created);
  }
  return results;
}
