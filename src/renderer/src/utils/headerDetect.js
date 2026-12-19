/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 导入表格的「表头行自动探测」（表头不一定在第 1 行）。
 *
 * 很多教务/学院导出的表第一行是标题、合并说明或空行，真正的列名在下一两行；
 * 有的还是两级表头（第一行合并大类、第二行子列名）。这里把「哪一行才是表头」
 * 的判断抽成一份纯函数，Excel 主线程 / Worker / CSV 三条解析路共用，避免各写一遍。
 *
 * 不负责字段映射：选出行之后，字段匹配仍交给 importer.matchIn /
 * importAliases.matchImportHeaderDetailed（没另写第二套字段字典）。
 */

/** @param {any} v 空单元格：null / undefined / 空白字符串都算空 */
export function isBlankCell(v) {
  return v == null || (typeof v === 'string' && v.trim() === '')
}

/** 「像是个列名」：含中文或字母，且不是纯数字、不是日期、不是纯粹的开关词。 */
export function isTextLike(v) {
  const s = String(v == null ? '' : v).trim()
  if (!s) return false
  // 纯数字（含负号、小数、千分位）不是列名
  if (/^-?\d[\d,]*(\.\d+)?$/.test(s)) return false
  // 日期形态不是列名（2026-10-08 / 2026/10/08 / 2026年10月8日）
  if (/^\d{4}[-/.年]\d{1,2}([-/.月]\d{1,2}日?)?$/.test(s)) return false
  // 至少要含一个汉字或字母（排除纯符号列名）
  return /[\u4e00-\u9fa5a-zA-Z]/.test(s)
}

/**
 * 给一行打分，判断它「多像表头行」。
 * 得分构成：非空比例 + 文本比例 + 不重复加分 —— 三个都在 0~1，加权求和。
 * @param {any[]} row 这一行的单元格
 * @param {number} width 这一行对齐到多少列（缺的算空）
 * @returns {number} 0~1 分数
 */
export function scoreHeaderRow(row, width) {
  const cells = Array.isArray(row) ? row : []
  const total = Math.max(width, cells.length, 1)
  let nonEmpty = 0
  let textLike = 0
  const seen = new Set()
  let dup = 0
  for (let i = 0; i < total; i++) {
    const v = cells[i]
    const s = String(v == null ? '' : v).trim()
    if (!s) continue
    nonEmpty += 1
    if (isTextLike(s)) textLike += 1
    if (seen.has(s)) dup += 1
    else seen.add(s)
  }
  const filled = nonEmpty / total
  const textRatio = nonEmpty ? textLike / nonEmpty : 0
  // 重复值越多越不像表头（数据行里「男/男/女/女」或同一分数反复出现）
  const dupPenalty = nonEmpty ? dup / Math.max(nonEmpty, 1) : 0
  // 「非空里的文本占比」是主判据（表头几乎都是文字，数据行常混着数字/日期）；
  // 「有无空列」只是次判据 —— 合并单元格/两级表头里空列很常见，不能因空列把表头行否决。
  return textRatio * 0.7 + filled * 0.3 - dupPenalty * 0.1
}

/**
 * 在矩阵里挑出最像表头的那一行（只在最上面几行里找，禁止把数据行当表头）。
 *
 * 规则：
 *   · 只看前 `maxScan` 行（默认 5）；
 *   · 第 1 行只要已经「够像表头」（有非空、且非空里过半是文本）就仍选第 1 行，
 *     保证既有「首行即表头」的模板导入不走样；
 *   · 否则取打分最高的一行；并列时靠前者优先（表头通常更靠前）。
 *   · 上面有标题/说明行时，选中的行会下移，上面的行不进数据。
 *
 * @param {any[][]} matrix 原始矩阵（每行一组单元格，允许长短不一）
 * @param {{ maxScan?: number }} [opts]
 * @returns {{ index: number, row: any[] }}
 */
export function detectHeaderRow(matrix, opts = {}) {
  const rows = Array.isArray(matrix) ? matrix : []
  const maxScan = Math.max(1, Number(opts.maxScan) || 5)
  if (!rows.length) return { index: 0, row: [] }
  // 首行带「#」是课表模板约定的说明行：真正表头在下一行、由 scheduleGrid 的
  // takeNote 自己摘掉。这里不抢它的活 —— 直接保留第 1 行为表头，免得跳过说明行
  // 让 takeNote 认不出「#」。（「说明」不是这个标记：它是普通中文词，会出现在标题里）
  const firstCell = String(((rows[0] || [])[0]) ?? '').trim()
  if (firstCell.startsWith('#')) {
    return { index: 0, row: rows[0] || [] }
  }
  // 先算出这个矩阵里最大宽度（数据行可能比表头行更长，别让打分漏掉右侧列）
  let width = 0
  for (let i = 0; i < Math.min(rows.length, maxScan + 5); i++) width = Math.max(width, (rows[i] || []).length)
  const scanEnd = Math.min(rows.length, maxScan)
  let best = 0
  let bestScore = -1
  for (let i = 0; i < scanEnd; i++) {
    const score = scoreHeaderRow(rows[i], width)
    // 第 1 行稍微加权：既有的「首行即表头」模板/普通表保持不变，但下面的行
    // 若明显更像表头（非空格更多且都是文本），仍能反超——单格标题行就赢不了多列表头行。
    const bonus = i === 0 ? 0.02 : 0
    const final = score + bonus
    if (final > bestScore) {
      bestScore = final
      best = i
    }
  }
  return { index: best, row: rows[best] || [] }
}

/**
 * 由「最像表头」的那一行起，把矩阵切成 `{ headers, rows, lines }`。
 *
 * 这是 Excel/CSV 两条解析路的共同出口：
 *   · 表头行以上（标题/说明/空行）不进数据；
 *   · 表头行以下去空后都是数据行；
 *   · `lines` 用调用方给的**真实文件行号**（不是数组下标），报错能定位到原文件。
 *
 * `matrix` 里每一行允许长短不一；数据行超出表头宽度的列以「第 N 列（未命名）」补列名。
 *
 * @param {any[][]} matrix 原始矩阵
 * @param {{ lineOffset?: number }} [opts] lineOffset = 矩阵第 0 行在**原文件**里的行号偏移。
 *   Excel 里 sheet 的 !ref 不一定从第 1 行开始，需要把 `range.s.r` 传进来；
 *   CSV 矩阵第 0 行就是文件第 1 行，offset 为 0。
 * @returns {{headers: string[], rows: any[][], lines: number[], headerLine: number, headerIndex: number}}
 */
export function matrixToTable(matrix, opts = {}) {
  const rows0 = Array.isArray(matrix) ? matrix : []
  const lineOffset = Number(opts.lineOffset) || 0
  if (rows0.length < 2) return { headers: [], rows: [], lines: [], headerLine: 1, headerIndex: 0 }
  const { index: headerIndex, row: headerRow } = detectHeaderRow(rows0)
  let width = 0
  for (const row of rows0) width = Math.max(width, (row || []).length)
  const headers = fillHeaderGaps(headerRow, rows0, headerIndex, width)
  /** @type {any[][]} */
  const dataRows = []
  /** @type {number[]} */
  const lines = []
  for (let i = headerIndex + 1; i < rows0.length; i++) {
    const row = rows0[i] || []
    // 数据行里全部空白 → 跳过（与旧 parseCsvTable 的「跳过空行」一致）
    if (!row.some((/** @type {any} */ v) => !isBlankCell(v))) continue
    dataRows.push(Array.from({ length: width }, (_, j) => row[j] ?? ''))
    lines.push(i + 1 + lineOffset) // 真实文件行号
  }
  return { headers, rows: dataRows, lines, headerLine: headerIndex + 1 + lineOffset, headerIndex }
}

/**
 * 把选中的表头行里空的列名补全（两级表头 / 合并单元格）：
 *   · 优先看上一行同一列的「大类」（合并单元格大类向下填充），有值就拼成
 *     「大类-子列名」（大类已经等于子列名时不重复拼）；
 *   · 补不出名字的列保留为「第 N 列（未命名）」，绝不因为列为空就整列丢弃。
 *
 * @param {any[]} headerRow 选中的表头行（单元格）
 * @param {any[][]} matrix 原始矩阵（用来读上一行的大类）
 * @param {number} headerIndex 表头行在 matrix 里的下标
 * @param {number} width 对齐宽度
 * @returns {string[]} 补全后的列名（长度 = width）
 */
export function fillHeaderGaps(headerRow, matrix, headerIndex, width) {
  const header = Array.isArray(headerRow) ? headerRow : []
  const above = headerIndex > 0 && Array.isArray(matrix) ? (matrix[headerIndex - 1] || []) : []
  // 上一行只有 0~1 个非空格就是「标题」而非「大类合并行」，不能拿去给每一列当前缀
  // （否则会把「姓名」拼成「2024级综测成绩-姓名」）。只有 >= 2 个非空格才算大类。
  const aboveIsGroup = above.filter((v) => !isBlankCell(v)).length >= 2
  const names = []
  for (let i = 0; i < width; i++) {
    const own = String(header[i] == null ? '' : header[i]).trim()
    if (own) {
      // 有子列名：再看上一行同列有没有大类（合并单元格的大类常在上一行）
      const group = String(above[i] == null ? '' : above[i]).trim()
      if (aboveIsGroup && group && group !== own && group.length <= 12) {
        names.push(`${group}-${own}`)
      } else {
        names.push(own)
      }
      continue
    }
    // 这一列自身空：用上一行的值兜底（可能是合并单元格只在一个格子里写了名）
    const up = String(above[i] == null ? '' : above[i]).trim()
    if (aboveIsGroup && up && isTextLike(up)) {
      names.push(up)
    } else {
      names.push(`第 ${i + 1} 列（未命名）`)
    }
  }
  return names
}
