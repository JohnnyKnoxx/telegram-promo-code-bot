/**
 * Group destination expansion shared by the Telegram bot and the source listener.
 * ABCKNOX destination confirmed by the user via the group's /chatid command.
 * Keep every preconfigured destination; append ABCKNOX and dedupe.
 */
export const ABCKNOX_CHAT_ID = -1003928018764;

export function resolveDestinationChatIds(configured: string): number[] {
  const existing = configured
    .split(",")
    .map(value => Number(value.trim()))
    .filter(id => Number.isSafeInteger(id) && id !== 0);
  return [...new Set([...existing, ABCKNOX_CHAT_ID])];
}

/** Only direct private conversations may submit a code for manual review.
 * In particular, groups not yet present in DESTINATION_CHAT_IDS must stay silent. */
export function acceptsManualPromoSubmission(chatType: string | undefined): boolean {
  return chatType === "private";
}
