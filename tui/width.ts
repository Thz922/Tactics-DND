const ANSI_PATTERN = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '');
}

function codePointWidth(codePoint: number): number {
  if (
    codePoint === 0 ||
    (codePoint >= 0x0300 && codePoint <= 0x036f) ||
    (codePoint >= 0x200b && codePoint <= 0x200f) ||
    (codePoint >= 0xfe00 && codePoint <= 0xfe0f)
  ) {
    return 0;
  }
  if (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe10 && codePoint <= 0xfe19) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

export function displayWidth(text: string): number {
  let width = 0;
  for (const char of stripAnsi(text)) {
    width += codePointWidth(char.codePointAt(0) ?? 0);
  }
  return width;
}

/** 按显示宽度截断，保留 ANSI 转义序列。 */
export function sliceDisplay(text: string, maxWidth: number): string {
  if (maxWidth <= 0) {
    return '';
  }
  let output = '';
  let used = 0;
  let index = 0;
  let sawEscape = false;

  while (index < text.length) {
    if (text[index] === '\x1b') {
      ANSI_PATTERN.lastIndex = index;
      const match = ANSI_PATTERN.exec(text);
      if (match && match.index === index) {
        output += match[0];
        sawEscape = true;
        index += match[0].length;
        continue;
      }
    }

    const codePoint = text.codePointAt(index);
    if (codePoint === undefined) {
      break;
    }
    const char = String.fromCodePoint(codePoint);
    const width = codePointWidth(codePoint);
    if (used + width > maxWidth) {
      break;
    }
    output += char;
    used += width;
    index += char.length;
  }

  if (sawEscape) {
    output += '\x1b[0m';
  }
  return output;
}

export function truncateDisplay(text: string, maxWidth: number): string {
  return sliceDisplay(text, maxWidth);
}

export function padEndDisplay(text: string, width: number): string {
  const current = displayWidth(text);
  return current >= width ? text : text + ' '.repeat(width - current);
}

/** 纯文本按显示宽度换行（不解析 ANSI；用于日志/原始 JSON）。 */
export function wrapPlain(text: string, width: number): string[] {
  if (width <= 0) {
    return [''];
  }
  const lines: string[] = [];
  for (const inputLine of stripAnsi(text).split('\n')) {
    if (inputLine.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    let used = 0;
    for (const char of inputLine) {
      const charWidth = codePointWidth(char.codePointAt(0) ?? 0);
      if (used + charWidth > width && current.length > 0) {
        lines.push(current);
        current = '';
        used = 0;
      }
      current += char;
      used += charWidth;
    }
    lines.push(current);
  }
  return lines;
}
