import "./listener.js";
import { acceptsManualPromoSubmission, resolveDestinationChatIds } from "./destination-chats.js";
import "dotenv/config";
import Database from "better-sqlite3";
import { Bot, Context, InlineKeyboard } from "grammy";
import fs from "node:fs";
import path from "node:path";

const token = process.env.BOT_TOKEN;
if (!token) throw new Error("BOT_TOKEN is required");
const admins = new Set((process.env.ADMIN_USER_IDS ?? "").split(",").map(Number).filter(Number.isInteger));
const dbPath = process.env.DATABASE_PATH ?? "./data/promo-codes.db";
const destinationChatIds = new Set(resolveDestinationChatIds(process.env.DESTINATION_CHAT_IDS ?? process.env.DESTINATION_CHAT_ID ?? "2312794442"));
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.exec("CREATE TABLE IF NOT EXISTS drop_alert_subscribers (chat_id INTEGER NOT NULL, user_id INTEGER NOT NULL, display_name TEXT NOT NULL, PRIMARY KEY (chat_id, user_id))");
db.exec("CREATE TABLE IF NOT EXISTS promo_codes (id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, source TEXT NOT NULL, submitted_by INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', redeemed_by INTEGER, value TEXT, wager TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
for (const column of ["value", "wager"]) { try { db.exec("ALTER TABLE promo_codes ADD COLUMN " + column + " TEXT"); } catch {} }

function admin(ctx: Context) { return !!ctx.from && admins.has(ctx.from.id); }
function details(text: string) {
  const code = text.match(/code\\s*:\\s*([A-Za-z0-9][A-Za-z0-9_-]{3,31})/i)?.[1]?.toUpperCase();
  const value = text.match(/value\\s*:\\s*([$€£]?\\s?[\\d,.]+)/i)?.[1]?.replace(/\\s+/g, "");
  const wager = text.match(/(?:7[- ]day\\s+)?wager\\s*:\\s*([$€£]?\\s?[\\d,.]+)/i)?.[1]?.replace(/\\s+/g, "");
  return code ? { code, value: value ?? null, wager: wager ?? null } : null;
}
async function submit(ctx: Context, text: string) {
  // Ordinary group conversation must never be treated as a promo submission.
  // Group commands (/chatid, /alerts) remain handled by their own routes.
  if (!ctx.from || !acceptsManualPromoSubmission(ctx.chat?.type)) return;
  const found = details(text);
  if (!found) return void await ctx.reply("I couldn't find a promo code. Look for a line like Code: ABC123.");
  try {
    db.prepare("INSERT INTO promo_codes (code, source, submitted_by, value, wager) VALUES (?, ?, ?, ?, ?)").run(found.code, text.slice(0, 4000), ctx.from.id, found.value, found.wager);
    const extra = [found.value ? "Value: " + found.value : null, found.wager ? "Wager: " + found.wager : null].filter(Boolean).join(" | ");
    await ctx.reply("✅ " + found.code + " — pending approval" + (extra ? "\\n" + extra : ""));
  } catch {
    await ctx.reply("ℹ️ " + found.code + " — already submitted");
  }
}
function codeKeyboard(rows: { id: number; code: string }[]) {
  const keyboard = new InlineKeyboard();
  for (const row of rows) keyboard.text("📋 Copy " + row.code, { copy_text: { text: row.code } }).row();
  return keyboard;
}
const bot = new Bot(token);
bot.command("start", ctx => ctx.reply("Forward a promo-code post here. Use /codes to view approved codes."));
bot.command("chatid", ctx => ctx.reply("Chat ID: " + ctx.chat.id));
bot.command("alerts", async ctx => {
  if (!destinationChatIds.has(ctx.chat.id)) return;
  await ctx.reply("Don’t worry—I’m here to stay, unlike the other guy.\\n\\nTap the button below and I’ll tag you whenever a new Thrill code drops in this group. Tap it again anytime to unsubscribe.", { reply_markup: new InlineKeyboard().text("Tag me on drops", "toggle_drop_alerts") });
});

// Broadcast only from an authenticated administrator's private chat.
// Messages are sent as plain text to every configured destination, one at a time.
bot.command("broadcast", async ctx => {
  if (ctx.chat.type !== "private") {
    if (admin(ctx)) await ctx.reply("For safety, use /broadcast in a private chat with me.");
    return;
  }
  if (!admin(ctx)) return void await ctx.reply("Admin access is required.");
  const message = ctx.match.trim();
  if (!message) return void await ctx.reply("Usage: /broadcast <message>");
  if (message.length > 4096) return void await ctx.reply("Message is too long. Telegram allows up to 4096 characters.");
  let delivered = 0;
  const failed: number[] = [];
  for (const chatId of destinationChatIds) {
    try {
      await ctx.api.sendMessage(chatId, message);
      delivered += 1;
    } catch (error) {
      failed.push(chatId);
      console.error("Broadcast delivery failed for chat " + chatId + ":", error);
    }
  }
  const summary = "Broadcast complete: " + delivered + "/" + destinationChatIds.size + " groups received the message.";
  await ctx.reply(failed.length ? summary + "\\nFailed chat IDs: " + failed.join(", ") : summary);
});

bot.callbackQuery("toggle_drop_alerts", async ctx => {
  if (!ctx.from || !destinationChatIds.has(ctx.chat?.id ?? 0)) return void await ctx.answerCallbackQuery({ text: "Alerts are only available in the drop groups." });
  const existing = db.prepare("SELECT 1 FROM drop_alert_subscribers WHERE chat_id=? AND user_id=?").get(ctx.chat.id, ctx.from.id);
  if (existing) {
    db.prepare("DELETE FROM drop_alert_subscribers WHERE chat_id=? AND user_id=?").run(ctx.chat.id, ctx.from.id);
    await ctx.answerCallbackQuery({ text: "Drop alerts turned off." });
  } else {
    const displayName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ") || ctx.from.username || "Member";
    db.prepare("INSERT OR REPLACE INTO drop_alert_subscribers (chat_id,user_id,display_name) VALUES (?,?,?)").run(ctx.chat.id, ctx.from.id, displayName);
    await ctx.answerCallbackQuery({ text: "You’ll be tagged on new drops." });
  }
});

bot.command("codes", async ctx => {
  const q = ctx.match.trim().toUpperCase();
  const rows = db.prepare("SELECT id, code, value, wager FROM promo_codes WHERE status='approved' AND code LIKE ? ORDER BY id DESC LIMIT 30").all("%" + q + "%") as {id:number;code:string;value:string|null;wager:string|null}[];
  if (!rows.length) return void await ctx.reply("No approved codes found.");
  await ctx.reply(rows.map(r => "#" + r.id + " — " + r.code + (r.value ? "\\nValue: " + r.value : "") + (r.wager ? "\\nWager: " + r.wager : "")).join("\\n"), { reply_markup: codeKeyboard(rows) });
});
bot.command("pending", async ctx => {
  if (!admin(ctx)) return void await ctx.reply("Admin access is required.");
  const rows = db.prepare("SELECT id, code, submitted_by FROM promo_codes WHERE status='pending' ORDER BY id").all() as {id:number;code:string;submitted_by:number}[];
  await ctx.reply(rows.length ? rows.map(r => "#" + r.id + " — " + r.code + " — user " + r.submitted_by).join("\\\\n") : "No pending submissions.");
});
for (const action of ["approve", "reject"] as const) bot.command(action, async ctx => {
  if (!admin(ctx)) return void await ctx.reply("Admin access is required.");
  const id = Number(ctx.match.trim());
  const status = action === "approve" ? "approved" : "rejected";
  const result = db.prepare("UPDATE promo_codes SET status=? WHERE id=? AND status='pending'").run(status, id);
  await ctx.reply(result.changes ? action[0].toUpperCase() + action.slice(1) + "d #" + id : "Pending code not found.");
});
bot.command("redeem", async ctx => {
  if (!ctx.from) return;
  const id = Number(ctx.match.trim());
  const result = db.prepare("UPDATE promo_codes SET redeemed_by=? WHERE id=? AND status='approved' AND redeemed_by IS NULL").run(ctx.from.id, id);
  await ctx.reply(result.changes ? "Marked as redeemed." : "Code unavailable or already redeemed.");
});
bot.on("message:text", ctx => submit(ctx, ctx.message.text));
bot.on("message:caption", ctx => submit(ctx, ctx.message.caption ?? ""));
bot.catch(err => console.error(err));
bot.start({ onStart: info => console.log("Running as @" + info.username) });
