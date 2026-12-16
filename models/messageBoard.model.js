import { query, queryRows } from "../database.js";

export async function getDBAllMsg() {
  return queryRows("SELECT * FROM message_board");
}

export async function createDBMsg(content) {
  await query("INSERT INTO message_board (message) VALUES ($1)", [content]);
  return getDBAllMsg();
}
