// Every complaint the compiler makes goes through here.
/** at is { file, line, col, len }. what says what is wrong, fix says what to do about it. */
export const oops = (at, what, fix = '') => Object.assign(new Error(what), { ours: true, at, fix });

/** sources is a Map of file name to text. */
export function render(e, sources) {
  const { file, line, col = 1, len = 1 } = e.at, text = sources.get(file)?.split('\n')[line - 1] ?? '', n = String(line), pad = ' '.repeat(n.length);
  return `${file}:${line}:${col}\n  ${n} | ${text.replace(/\t/g, ' ')}\n  ${pad} | ${' '.repeat(col - 1)}${'^'.repeat(Math.max(1, Math.min(len, text.length - col + 1)))}\n${e.message}${e.fix ? `\n${e.fix}` : ''}`;
}
