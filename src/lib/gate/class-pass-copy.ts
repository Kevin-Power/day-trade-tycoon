/** What a class-pass link says (shared by the server's answers and the entry screen). */
export const CLASS_PASS_CLOSED = "這個課程連結已經關閉（上課當天晚上 12:00 關閉）。請向講師索取入場碼。";
export const CLASS_PASS_INVALID = "課程連結無效。請確認是講師給的連結，或改用入場碼進入。";
export const CLASS_PASS_NOTE = "這是講師給的課程連結，不用輸入入場碼。連結只在上課當天有效，晚上 12:00 關閉。";

/** `/join/<token>` is a class-pass link; the token is checked by the server, here only its shape. */
export function classPassOf(pathname: string): string | null {
  const match = /^\/join\/([A-Za-z0-9_-]{20,64})\/?$/.exec(pathname);
  return match ? match[1] : null;
}
