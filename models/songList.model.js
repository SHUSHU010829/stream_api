import {
  queryRows,
  queryOne,
  queryCount,
  withTransaction,
  buildUpdateSet,
} from "../database.js";

const SONG_LIST_UPDATABLE = [
  "song_title",
  "singer",
  "song_tags",
  "sort_order",
  "status",
];

export async function getDBSongList() {
  return queryRows("SELECT * FROM song_list");
}

export async function getDBActiveSongList() {
  return queryRows(
    "SELECT * FROM song_list WHERE status = 1 ORDER BY sort_order ASC, id ASC"
  );
}

export async function getDBSongHistory() {
  return queryRows(
    "SELECT * FROM song_list WHERE status = 0 ORDER BY create_time DESC"
  );
}

export async function getDBSongById(id) {
  return queryOne("SELECT * FROM song_list WHERE id = $1 LIMIT 1", [id]);
}

export async function getDBOrderSongList() {
  return queryRows("SELECT * FROM order_song");
}

export async function getDBOrderSongById(id) {
  return queryOne("SELECT * FROM order_song WHERE id = $1 LIMIT 1", [id]);
}

export async function createDBSong(title, artist) {
  return queryOne(
    "INSERT INTO song_list (song_title, singer) VALUES ($1, $2) RETURNING *",
    [title, artist]
  );
}

export async function createDBOrderSong(title) {
  return queryOne("INSERT INTO order_song (title) VALUES ($1) RETURNING *", [
    title,
  ]);
}

export async function updateDBSong(id, title, artist) {
  const updates = {};
  if (title !== undefined && title !== "") updates.song_title = title;
  if (artist !== undefined && artist !== "") updates.singer = artist;

  const set = buildUpdateSet(updates, SONG_LIST_UPDATABLE);
  if (!set) return 0;

  return queryCount(
    `UPDATE song_list SET ${set.sql} WHERE id = $${set.nextIndex}`,
    [...set.values, id]
  );
}

export async function deleteDBSong(id) {
  // 軟刪除：將 status 設為 0 (archived)
  return queryCount("UPDATE song_list SET status = 0 WHERE id = $1", [id]);
}

export async function deleteDBAllSongs() {
  // 軟刪除：將所有活動中歌曲的 status 設為 0 (archived)
  return queryCount("UPDATE song_list SET status = 0 WHERE status = 1");
}

export async function archiveDBAllSongs() {
  // 歸檔所有活動歌曲（與 deleteDBAllSongs 相同）
  return deleteDBAllSongs();
}

export async function hardDeleteDBSong(id) {
  // 真正刪除歌曲
  return queryCount("DELETE FROM song_list WHERE id = $1", [id]);
}

export async function hardDeleteDBAllSongs() {
  // 真正刪除所有歌曲
  return queryCount("DELETE FROM song_list");
}

export async function restoreDBSong(id) {
  // 恢復歸檔的歌曲
  return queryCount("UPDATE song_list SET status = 1 WHERE id = $1", [id]);
}

export async function updateDBSongOrder(id, sortOrder) {
  return queryCount("UPDATE song_list SET sort_order = $1 WHERE id = $2", [
    sortOrder,
    id,
  ]);
}

export async function updateDBBatchSongOrder(songs) {
  // 批量更新排序：songs = [{id, sort_order}, ...]
  // 包成一個交易，拖曳排序不會再出現「改到一半失敗」的半套狀態。
  await withTransaction(async (client) => {
    for (const item of songs) {
      await client.query("UPDATE song_list SET sort_order = $1 WHERE id = $2", [
        item.sort_order,
        item.id,
      ]);
    }
  });
  return songs.length;
}

export async function deleteDBOrderSong(id) {
  return queryCount("DELETE FROM order_song WHERE id = $1", [id]);
}

export async function deleteDBOrderAllSongs() {
  return queryCount("DELETE FROM order_song");
}

export async function getDBActiveSongByTitle(title) {
  // ILIKE 不帶萬用字元＝不分大小寫的完全比對（沿用原本 supabase-js .ilike() 的語意）
  return queryOne(
    "SELECT * FROM song_list WHERE status = 1 AND song_title ILIKE $1 LIMIT 1",
    [title.trim()]
  );
}

export async function getDBNextActiveSortOrder() {
  const row = await queryOne(
    "SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort_order FROM song_list WHERE status = 1"
  );
  return row.next_sort_order;
}

export async function createDBSongFromRequest({
  song_title,
  singer,
  requester_login,
  requester_display_name,
  request_id,
  sort_order,
}) {
  return queryOne(
    `INSERT INTO song_list
       (song_title, singer, requester_login, requester_display_name, request_id, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [
      song_title,
      singer,
      requester_login,
      requester_display_name,
      request_id,
      sort_order,
    ]
  );
}

export async function updateDBNowPlaying(id, nowPlayingValue = 1) {
  try {
    // 「只能有一首在播」這件事現在由交易保證，不會再出現兩首同時 now_playing = 1
    return await withTransaction(async (client) => {
      if (nowPlayingValue !== 0) {
        await client.query(
          "UPDATE song_list SET now_playing = 0 WHERE now_playing = 1"
        );
      }

      const { rowCount } = await client.query(
        "UPDATE song_list SET now_playing = $1 WHERE id = $2",
        [nowPlayingValue, id]
      );
      return rowCount;
    });
  } catch (error) {
    throw new Error("Failed to update now playing status: " + error.message);
  }
}
