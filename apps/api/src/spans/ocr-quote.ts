/** 记录归一化字符对应的原始区间，确保最终引用能在 OCR 页内逐字高亮。 */
function glyphs(text: string) {
  const chars: string[] = [], starts: number[] = [], ends: number[] = []
  let offset = 0
  for (const char of text) {
    const start = offset
    offset += char.length
    if (/\s/u.test(char)) continue
    // 只折叠排版用的全角字符，保留指数、正负号、变量大小写等数学差别。
    const folded = /[！-～]/u.test(char) ? String.fromCharCode(char.charCodeAt(0) - 0xfee0) : char
    chars.push(folded); starts.push(start); ends.push(offset)
  }
  return { chars, starts, ends }
}

/** 同一片段中的轻微汉字误识别允许送审。含糊的两处定位不任选其一。 */
export function locateOcrQuote(text: string, quote: string): string | undefined {
  if (!quote) return undefined
  if (text.includes(quote)) return quote
  const needle = glyphs(quote).chars
  const length = needle.length
  if (length < 4 || length > 400) return undefined
  const source = glyphs(text)
  const limit = Math.min(2, Math.floor(length / 12))
  let best = limit + 1, found = -1, ambiguous = false
  for (let i = 0; i + length <= source.chars.length; i++) {
    let changes = 0
    for (let j = 0; j < length; j++) {
      const a = source.chars[i + j]!, b = needle[j]!
      if (a === b) continue
      if (!/^\p{Script=Han}$/u.test(a) || !/^\p{Script=Han}$/u.test(b) || /[不非无未零一二两三四五六七八九十百千万亿正负增减大小内外直曲同异]/u.test(a + b)) { changes = limit + 1; break }
      if (++changes > Math.min(best, limit)) break
    }
    if (changes > limit || changes > best) continue
    if (changes === best) { ambiguous = true; continue }
    best = changes; found = i; ambiguous = false
  }
  if (found < 0 || ambiguous) return undefined
  return text.slice(source.starts[found], source.ends[found + length - 1])
}
