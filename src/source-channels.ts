export const SHUFFLE_CHANNEL_ID = "-1002185512641";
export type DropPlatform = "SHUFFLE" | "THRILL";

export function getDropPlatform(chatId: string, thrillChatIds: ReadonlySet<string>): DropPlatform | undefined {
  if (chatId === SHUFFLE_CHANNEL_ID) return "SHUFFLE";
  if (thrillChatIds.has(chatId)) return "THRILL";
  return undefined;
}

export function isConfiguredThrillSource(source: string): boolean {
  return !["3085902874", "-1003085902874", "2185512641", SHUFFLE_CHANNEL_ID].includes(source);
}

export function dropHeading(platform: DropPlatform): string {
  return "🔥 <b>" + platform + " DROP</b>";
}
