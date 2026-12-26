import { join, resolve } from 'node:path';

/** 内置示例资源包相对仓库根目录的位置；打包发布时通过 --pack-dir/环境变量外置传入。 */
export const BUILTIN_PACK_RELATIVE_PATH = join('packs', 'builtin', 'dnd_5e');

/**
 * 解析资源包目录：显式参数 > TACTICS_DND_PACK_DIR > 当前工作目录下的内置示例包。
 * 发布版资源包不嵌入引擎 exe，由 Tauri 传入外置目录。
 */
export function resolvePackDir(explicit?: string | null): string {
  const raw = explicit?.trim() || process.env.TACTICS_DND_PACK_DIR?.trim();
  if (raw) {
    return resolve(raw);
  }
  return resolve(process.cwd(), BUILTIN_PACK_RELATIVE_PATH);
}

export const BUILTIN_PACK_DIR = resolvePackDir();
