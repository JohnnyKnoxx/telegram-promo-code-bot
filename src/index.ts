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
  const code = text.match(/code\s*:\s*([A-Za-z0-9][A-Za-z0-9_-]{3,31})/i)?.[1]?.toUpperCase();
  const value = text.match(/value\s*:\s*([$€£]?\s?[\d,.]+)/i)?.[1]?.replace(/\s+/g, "");
  const wager = text.match(/(?:7[- ]day\s+)?wager\s*:\s*([$€£]?\s?[\d,.]+)/i)?.[1]?.replace(/\s+/g, "");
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
    await ctx.reply("✅ " + found.code + " — pending approval" + (extra ? "\n" + extra : ""));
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
  await ctx.reply("Don’t worry—I’m here to stay, unlike the other guy.\n\nTap the button below and I’ll tag you whenever a new Thrill code drops in this group. Tap it again anytime to unsubscribe.", { reply_markup: new InlineKeyboard().text("Tag me on drops", "toggle_drop_alerts") });
});
// Interactive broadcast selection is restricted to authenticated admins in private chat.
type PendingBroadcast = {
  message: string;
  selected: Set<number>;
  labels: string[];
  chatId: number;
  stage: "select" | "preview";
};
const pendingBroadcasts = new Map<number, PendingBroadcast>();

function broadcastSelectionKeyboard(state: PendingBroadcast) {
  const keyboard = new InlineKeyboard();
  state.labels.forEach((label, index) => {
    keyboard.text((state.selected.has(index) ? "☑ " : "☐ ") + label.slice(0, 35), "bc:toggle:" + index).row();
  });
  keyboard.text("Select all", "bc:all").text("Clear", "bc:clear").row();
  keyboard.text("Preview", "bc:preview").text("Cancel", "bc:cancel");
  return keyboard;
}
function broadcastPreviewKeyboard() {
  return new InlineKeyboard().text("Back to groups", "bc:back").text("Confirm and send", "bc:send").row().text("Cancel", "bc:cancel");
}

bot.command("broadcast", async ctx => {
  if (ctx.chat.type !== "private") {
    if (admin(ctx)) await ctx.reply("For safety, use /broadcast in a private chat with me.");
    return;
  }
  if (!admin(ctx)) return void await ctx.reply("Admin access is required.");
  const message = ctx.match.trim();
  if (!message) return void await ctx.reply("Usage: /broadcast <message>");
  if (message.length > 3900) return void await ctx.reply("Message is too long for the selection preview. Keep it under 3,900 characters.");

  const chatIds = [...destinationChatIds];
  if (!chatIds.length) return void await ctx.reply("No broadcast destinations are configured.");
  const labels = await Promise.all(chatIds.map(async chatId => {
    try {
      const chat = await ctx.api.getChat(chatId);
      return ("title" in chat && chat.title) || ("username" in chat && chat.username ? "@" + chat.username : String(chatId));
    } catch {
      return String(chatId);
    }
  }));
  const state: PendingBroadcast = {
    message,
    selected: new Set(chatIds.map((_, index) => index)),
    labels: labels.map((label, index) => label === "@" ? String(chatIds[index]) : label),
    chatId: ctx.chat.id,
    stage: "select"
  };
  pendingBroadcasts.set(ctx.from.id, state);
  await ctx.reply("Choose which groups should receive this announcement. All groups are selected by default.", {
    reply_markup: broadcastSelectionKeyboard(state)
  });
});

bot.callbackQuery(/^bc:/, async ctx => {
  if (ctx.chat?.type !== "private" || !admin(ctx) || !ctx.from) {
    await ctx.answerCallbackQuery({ text: "Admin access is required." });
    return;
  }
  const state = pendingBroadcasts.get(ctx.from.id);
  if (!state || ctx.chat.id !== state.chatId) {
    await ctx.answerCallbackQuery({ text: "This broadcast session has expired. Start again with /broadcast." });
    return;
  }
  const [action, value] = ctx.callbackQuery.data.slice(3).split(":");
  if (action === "cancel") {
    pendingBroadcasts.delete(ctx.from.id);
    await ctx.answerCallbackQuery({ text: "Broadcast cancelled." });
    await ctx.editMessageText("Broadcast cancelled.");
    return;
  }
  if (action === "toggle" && state.stage === "select") {
    const index = Number(value);
    if (Number.isInteger(index) && index >= 0 && index < state.labels.length) {
      if (state.selected.has(index)) state.selected.delete(index);
      else state.selected.add(index);
    }
  } else if (action === "all" && state.stage === "select") {
    state.labels.forEach((_, index) => state.selected.add(index));
  } else if (action === "clear" && state.stage === "select") {
    state.selected.clear();
  } else if (action === "preview" && state.stage === "select") {
    if (!state.selected.size) {
      await ctx.answerCallbackQuery({ text: "Select at least one group." });
      return;
    }
    state.stage = "preview";
  } else if (action === "back" && state.stage === "preview") {
    state.stage = "select";
  } else if (action === "send" && state.stage === "preview") {
    const chatIds = [...destinationChatIds];
    const selectedIds = [...state.selected].map(index => chatIds[index]).filter((id): id is number => id !== undefined);
    if (!selectedIds.length) {
      await ctx.answerCallbackQuery({ text: "No groups selected." });
      return;
    }
    pendingBroadcasts.delete(ctx.from.id);
    await ctx.answerCallbackQuery({ text: "Sending to " + selectedIds.length + " selected groups." });
    await ctx.editMessageText("Sending announcement to " + selectedIds.length + " selected groups...");
    let delivered = 0;
    const failed: number[] = [];
    for (const chatId of selectedIds) {
      try {
        await ctx.api.sendMessage(chatId, state.message);
        delivered += 1;
      } catch (error) {
        failed.push(chatId);
        console.error("Broadcast delivery failed for chat " + chatId + ":", error);
      }
    }
    await ctx.api.sendMessage(state.chatId,
      "Broadcast complete: " + delivered + "/" + selectedIds.length + " selected groups received the message." +
      (failed.length ? "\nFailed chat IDs: " + failed.join(", ") : ""));
    return;
  }
  if (state.stage === "preview") {
    const selectedLabels = [...state.selected].map(index => state.labels[index]).filter(Boolean);
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(
      "Broadcast preview\nSelected groups (" + selectedLabels.length + "):\n" +
      selectedLabels.join("\n") + "\n\nMessage:\n\n" + state.message,
      { reply_markup: broadcastPreviewKeyboard() }
    );
  } else {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(
      "Choose which groups should receive this announcement. " + state.selected.size + " of " + state.labels.length + " selected.",
      { reply_markup: broadcastSelectionKeyboard(state) }
    );
  }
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
  await ctx.reply(rows.map(r => "#" + r.id + " — " + r.code + (r.value ? "\nValue: " + r.value : "") + (r.wager ? "\nWager: " + r.wager : "")).join("\n"), { reply_markup: codeKeyboard(rows) });
});
bot.command("pending", async ctx => {
  if (!admin(ctx)) return void await ctx.reply("Admin access is required.");
  const rows = db.prepare("SELECT id, code, submitted_by FROM promo_codes WHERE status='pending' ORDER BY id").all() as {id:number;code:string;submitted_by:number}[];
  await ctx.reply(rows.length ? rows.map(r => "#" + r.id + " — " + r.code + " — user " + r.submitted_by).join("\\n") : "No pending submissions.");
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
