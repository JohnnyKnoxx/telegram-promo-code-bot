import "dotenv/config";
import { resolveDestinationChatIds } from "./destination-chats.js";
import Database from "better-sqlite3";
import { TelegramClient, utils } from "telegram";
import { SHUFFLE_CHANNEL_ID, getDropPlatform, isConfiguredThrillSource, dropHeading, getDropDestinations } from "./source-channels.js";
import { parseDrop } from "./drop-parser.js";
import { StringSession } from "telegram/sessions";
import { NewMessage } from "telegram/events";
import fs from "node:fs";
import path from "node:path";

const apiId = Number(process.env.TELEGRAM_API_ID);
const apiHash = process.env.TELEGRAM_API_HASH;
const session = process.env.TELEGRAM_SESSION;
const botToken = process.env.BOT_TOKEN;
const dbPath = process.env.DATABASE_PATH ?? "./data/promo-codes.db";
const rawSources = (process.env.SOURCE_CHANNELS ?? "@thrilldrops,@Thrillcom").split(",").map(s => s.trim()).filter(Boolean);
const sources = rawSources.filter(isConfiguredThrillSource);
const destinations = resolveDestinationChatIds(process.env.DESTINATION_CHAT_IDS ?? "-1002312794442,-1003653622779");

fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.exec("CREATE TABLE IF NOT EXISTS promo_codes (id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, source TEXT NOT NULL, submitted_by INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', redeemed_by INTEGER, value TEXT, wager TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
for (const column of ["value", "wager"]) {
  try { db.exec("ALTER TABLE promo_codes ADD COLUMN " + column + " TEXT"); } catch {}
}
db.exec("CREATE TABLE IF NOT EXISTS drop_alert_subscribers (chat_id INTEGER NOT NULL, user_id INTEGER NOT NULL, display_name TEXT NOT NULL, PRIMARY KEY (chat_id, user_id))");

function escapeHtml(value: string) {
  return value.replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char] ?? char));
}

if (!apiId || !apiHash || !session || !botToken) {
  console.warn("Channel listener disabled: Telegram credentials are required.");
} else {
  const client = new TelegramClient(new StringSession(session), apiId, apiHash, { connectionRetries: 5 });
  await client.connect();

  const sourceEntities = await Promise.all(sources.map(source => client.getEntity(source)));
  const thrillChatIds = new Set(sourceEntities.map(entity => utils.getPeerId(entity)));
  console.log("Resolved Thrill source channels: " + sources.join(", "));

  client.addEventHandler(async event => {
    // Check the exact marked chat ID before reading content or touching the database.
    const peer = event.message.peerId;
    if (!peer) return;
    const platform = getDropPlatform(utils.getPeerId(peer), thrillChatIds);
    if (!platform) return;
    const text = event.message.message ?? "";
    const drop = parseDrop(text, platform);
    if (!drop) {
      if (platform === "SHUFFLE") console.log("Shuffle source message " + event.message.id + " ignored: no recognized code.");
      return;
    }
    const { code, value, wager, loss, claims, requirement, claimLimit } = drop;
    const targets = getDropDestinations(platform, destinations);

    try {
      db.prepare("INSERT INTO promo_codes (code, source, submitted_by, status, value, wager) VALUES (?, ?, ?, 'approved', ?, ?)")
        .run(code, text.slice(0, 4000), 0, value ?? null, wager ?? null);
    } catch {
      console.log(platform + " drop skipped: code already stored or database write failed.");
      return;
    }

    const body = dropHeading(platform) +
      (value ? "\n\n<b>Value:</b> " + value : "") +
      (claims ? "\n<b>Claims:</b> " + claims : "") +
      (wager ? "\n<b>7-Day Wager:</b> " + wager : "") +
      (loss ? "\n<b>7-Day Loss:</b> " + loss : "") +
      (requirement ? "\n<b>Requirement:</b> " + requirement : "") +
      (claimLimit ? "\n<b>Claim Limit:</b> " + claimLimit + " users" : "");

    let delivered = 0;
    for (const chatId of targets) {
      const rows = db.prepare("SELECT user_id, display_name FROM drop_alert_subscribers WHERE chat_id=?").all(chatId) as { user_id: number; display_name: string }[];
      const mentions = rows.map(row => '<a href="tg://user?id=' + row.user_id + '">' + escapeHtml(row.display_name) + "</a>").join(" ");
      const tagLine = mentions ? "\n\n🔔 " + mentions : "";

      try {
        const result = await fetch("https://api.telegram.org/bot" + botToken + "/sendMessage", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: body + tagLine,
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: code, copy_text: { text: code } }]] }
          })
        });
        if (result.ok) {
          delivered += 1;
        } else {
          console.error(platform + " drop delivery failed for chat " + chatId + " (Telegram HTTP " + result.status + ").");
        }
      } catch {
        console.error(platform + " drop delivery failed for chat " + chatId + " (network error).");
      }
    }

    console.log(platform + " drop: " + delivered + "/" + targets.length + " destination deliveries acknowledged.");
  }, new NewMessage({}));

  console.log("Channel listener active for Thrill sources and Shuffle " + SHUFFLE_CHANNEL_ID);
  console.log("Shuffle automatic destination: " + getDropDestinations("SHUFFLE", destinations).join(", "));
  // A numeric channel ID alone cannot grant Telegram access. Check the session
  // without blocking existing monitoring or joining any channel automatically.
  void client.getDialogs({}).then(dialogs => {
    const found = dialogs.some(dialog => dialog.id?.toString() === SHUFFLE_CHANNEL_ID);
    if (found) console.log("Shuffle source found in Telegram session dialogs: " + SHUFFLE_CHANNEL_ID);
    else console.warn("Shuffle source not found in Telegram session dialogs; verify the listener account is subscribed: " + SHUFFLE_CHANNEL_ID);
  }).catch(() => console.warn("Could not verify Shuffle source membership; existing monitoring remains active."));
}
