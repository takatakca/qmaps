export const postTitleLimit = 100;
export const postBodyLimit = 2000;
export const postTextLength = (value: string) => Array.from(value).length;

export function validNewPostText(value: string, limit: number) {
  return value.length > 0 && postTextLength(value) <= limit &&
    !value.includes("\u0000") && !/[\uD800-\uDFFF]/u.test(value);
}
