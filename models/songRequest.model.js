import { query, queryRows, queryOne, queryCount } from "../database.js";

export async function getDBPendingRequests() {
  return queryRows(
    "SELECT * FROM song_request WHERE status = 'pending' ORDER BY create_time ASC"
  );
}

export async function getDBRequestsByRequester(twitchId) {
  return queryRows(
    "SELECT * FROM song_request WHERE requester_twitch_id = $1 ORDER BY create_time DESC",
    [twitchId]
  );
}

export async function getDBAllRequests({ status } = {}) {
  if (status) {
    return queryRows(
      "SELECT * FROM song_request WHERE status = $1 ORDER BY create_time DESC",
      [status]
    );
  }
  return queryRows("SELECT * FROM song_request ORDER BY create_time DESC");
}

export async function getDBRequestById(id) {
  return queryOne("SELECT * FROM song_request WHERE id = $1 LIMIT 1", [id]);
}

export async function getDBPendingRequestByRepertoireId(repertoireId) {
  if (!repertoireId) return null;
  return queryOne(
    "SELECT * FROM song_request WHERE repertoire_id = $1 AND status = 'pending' LIMIT 1",
    [repertoireId]
  );
}

export async function createDBRequest({
  repertoire_id,
  song_title,
  singer,
  requester_twitch_id,
  requester_login,
  requester_display_name,
  source,
}) {
  // 撞到 song_request_pending_unique 時 pg 會丟出 code '23505'，
  // controller 的 isUniqueViolation() 靠這個碼回 409。
  return queryOne(
    `INSERT INTO song_request
       (repertoire_id, song_title, singer, requester_twitch_id,
        requester_login, requester_display_name, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      repertoire_id ?? null,
      song_title,
      singer ?? "",
      requester_twitch_id,
      requester_login,
      requester_display_name,
      source ?? "web",
    ]
  );
}

export async function updateDBRequestChatNotified(id, { sent, dropReason }) {
  await query(
    "UPDATE song_request SET chat_notified = $1, chat_drop_reason = $2 WHERE id = $3",
    [sent, dropReason, id]
  );
}

export async function approveDBRequest(id, { song_list_id }) {
  return queryCount(
    `UPDATE song_request
        SET status = 'approved', decided_time = now(), song_list_id = $1
      WHERE id = $2`,
    [song_list_id, id]
  );
}

export async function rejectDBRequest(id, { reason }) {
  return queryCount(
    `UPDATE song_request
        SET status = 'rejected', decided_time = now(), reject_reason = $1
      WHERE id = $2`,
    [reason ?? null, id]
  );
}

export async function deleteDBRequest(id) {
  return queryCount("DELETE FROM song_request WHERE id = $1", [id]);
}
