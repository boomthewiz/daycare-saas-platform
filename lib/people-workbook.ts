// Browser-only roster adapter for ordinary, single-disk .xlsx files. Read just the
// package metadata, selected worksheet, and shared text. Never open external links.
const MAX_FILE = 1024 * 1024
const MAX_EXPANDED = 12 * MAX_FILE
const MAX_PART = 2 * MAX_FILE
const MAX_ENTRIES = 256
const MAX_COLUMNS = 128
const MAX_ROWS = 100
const XML_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
const OFFICE_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
const fallback = "Unable to read this .xlsx workbook. Save it as a standard Excel .xlsx file, or export the sheet as CSV."
const tooLarge = "This workbook is too large to expand safely. Export just the roster sheet as CSV or use a smaller workbook."

type Entry = { offset: number; compressed: number; expanded: number; method: number; checksum: number }
export type WorkbookSheet = { name: string; path: string }
export type WorkbookTable = { rows: string[][]; rowNumbers: number[]; notes: Record<number, "number" | "formula" | "nontext">[] }
export type RosterWorkbook = { sheets: WorkbookSheet[]; read: (sheet: WorkbookSheet) => Promise<WorkbookTable> }

function must(valid: unknown): asserts valid {
  if (!valid) throw new Error(fallback)
}
function children(node: Element, name: string, namespace = XML_NS) {
  return Array.from(node.children).filter(child => child.localName === name && child.namespaceURI === namespace)
}
function simpleText(node: Element | undefined) {
  return node?.textContent ?? ""
}
function tableText(container: Element | undefined) {
  if (!container) return ""
  // Only the displayed plain/rich text, not phonetic annotations or metadata.
  return Array.from(container.children).filter(node => node.namespaceURI === XML_NS).map(node =>
    node.localName === "t" ? simpleText(node) : node.localName === "r" ? simpleText(children(node, "t")[0]) : "").join("")
}
// A damaged ZIP can inflate to the declared length and still contain different
// cell values. Check the ZIP CRC of every part we actually parse.
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let crc = i
  for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : crc >>> 1
  return crc
})
function verifiedPart(bytes: Uint8Array, entry: Entry) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  must(bytes.length === entry.expanded && ((crc ^ 0xffffffff) >>> 0) === entry.checksum)
  return bytes
}
function archive(bytes: ArrayBuffer) {
  const view = new DataView(bytes)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  const decoder = new TextDecoder("utf-8", { fatal: true })
  const decode = (at: number, count: number) => decoder.decode(new Uint8Array(bytes, at, count))
  let end = view.byteLength - 22
  const earliest = Math.max(0, end - 0xffff)
  while (end >= earliest && !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === view.byteLength)) end--
  must(end >= earliest && u16(end + 4) === 0 && u16(end + 6) === 0)
  const count = u16(end + 10), length = u32(end + 12), base = u32(end + 16)
  must(count > 0 && count <= MAX_ENTRIES && count === u16(end + 8) && base + length === end)
  const entries = new Map<string, Entry>()
  let cursor = base, expandedTotal = 0
  for (let i = 0; i < count; i++) {
    must(cursor + 46 <= end && u32(cursor) === 0x02014b50)
    const flags = u16(cursor + 8), method = u16(cursor + 10)
    const checksum = u32(cursor + 16), compressed = u32(cursor + 20), expanded = u32(cursor + 24)
    const nameLength = u16(cursor + 28), extra = u16(cursor + 30), comment = u16(cursor + 32), disk = u16(cursor + 34), offset = u32(cursor + 42)
    const next = cursor + 46 + nameLength + extra + comment
    must(next <= end && disk === 0 && nameLength > 0 && nameLength <= 250)
    must(!(flags & 0x2041) && (method === 0 || method === 8) && (method !== 0 || compressed === expanded))
    if (expanded > MAX_EXPANDED || (expandedTotal += expanded) > MAX_EXPANDED) throw new Error(tooLarge)
    const name = decode(cursor + 46, nameLength)
    must(!entries.has(name) && !name.toLowerCase().includes("vbaproject"))
    must(offset + 30 <= base && u32(offset) === 0x04034b50 && u16(offset + 6) === flags && u16(offset + 8) === method)
    const localNameLength = u16(offset + 26)
    const start = offset + 30 + localNameLength + u16(offset + 28)
    must(start + compressed <= base && name === decode(offset + 30, localNameLength))
    if (!(flags & 8)) must(u32(offset + 14) === checksum && u32(offset + 18) === compressed && u32(offset + 22) === expanded)
    entries.set(name, { offset: start, compressed, expanded, method, checksum })
    cursor = next
  }
  must(cursor === end)
  return entries
}

async function readPart(file: File, entry: Entry) {
  if (entry.expanded > MAX_PART) throw new Error(tooLarge)
  const part = file.slice(entry.offset, entry.offset + entry.compressed)
  if (entry.method === 0) return verifiedPart(new Uint8Array(await part.arrayBuffer()), entry)
  if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot open Excel workbooks here. Export the sheet as CSV and try again.")
  let stream: DecompressionStream
  try { stream = new DecompressionStream("deflate-raw") }
  catch { throw new Error("This browser cannot open Excel workbooks here. Export the sheet as CSV and try again.") }
  // Small compressed chunks bound a single native inflater burst as well as
  // the total size checked by the reader below.
  const compressed = new Uint8Array(await part.arrayBuffer())
  let cursor = 0
  const input = new ReadableStream<BufferSource>({
    pull(controller) {
      if (cursor >= compressed.length) { controller.close(); return }
      controller.enqueue(compressed.subarray(cursor, cursor + 1024))
      cursor += 1024
    },
  })
  const reader = input.pipeThrough(stream).getReader()
  const output = new Uint8Array(entry.expanded)
  let offset = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (offset + value.byteLength > output.length) throw new Error(tooLarge)
      output.set(value, offset)
      offset += value.byteLength
    }
    must(offset === output.length)
    return verifiedPart(output, entry)
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally { reader.releaseLock() }
}

export async function openRosterWorkbook(file: File): Promise<RosterWorkbook> {
  if (file.size > MAX_FILE) throw new Error("Choose a workbook smaller than 1 MB.")
  let entries: Map<string, Entry>
  try { entries = archive(await file.arrayBuffer()) }
  catch (error) { if (error instanceof Error && error.message === tooLarge) throw error; throw new Error(fallback) }
  async function xml(path: string, root: string, namespace = XML_NS) {
    const entry = entries.get(path)
    must(entry)
    let content: string
    try { content = new TextDecoder("utf-8", { fatal: true }).decode(await readPart(file, entry)) }
    catch (error) {
      if (error instanceof Error && (error.message === tooLarge || error.message.startsWith("This browser"))) throw error
      throw new Error(fallback)
    }
    must(!/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(content))
    const node = new DOMParser().parseFromString(content, "application/xml").documentElement
    must(node.localName === root && node.namespaceURI === namespace && !node.getElementsByTagName("parsererror").length)
    return node
  }
  const [book, rels] = await Promise.all([
    xml("xl/workbook.xml", "workbook"),
    xml("xl/_rels/workbook.xml.rels", "Relationships", REL_NS),
  ])
  const paths = new Map<string, string>()
  for (const relationship of children(rels, "Relationship", REL_NS)) {
    if (relationship.getAttribute("Type") !== OFFICE_NS + "/worksheet" ||
        ![null, "Internal"].includes(relationship.getAttribute("TargetMode"))) continue
    const id = relationship.getAttribute("Id")
    const target = relationship.getAttribute("Target")
    const path = target?.startsWith("/") ? target.slice(1) : "xl/" + target
    if (id && !paths.has(id) && /^xl\/worksheets\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.xml$/.test(path)) paths.set(id, path)
  }
  const sheetList = children(book, "sheets")[0]
  must(sheetList)
  const sheets: WorkbookSheet[] = []
  for (const node of children(sheetList, "sheet")) {
    if (![null, "visible"].includes(node.getAttribute("state"))) continue
    const name = node.getAttribute("name"), id = node.getAttributeNS(OFFICE_NS, "id")
    if (!id || !paths.has(id)) continue // Charts and other non-worksheet tabs are not roster sheets.
    must(name && name.length <= 100 && !sheets.some(sheet => sheet.name === name || sheet.path === paths.get(id)))
    sheets.push({ name, path: paths.get(id)! })
  }
  if (!sheets.length) throw new Error("No visible worksheets are available. Make the roster sheet visible or export it as CSV.")
  let shared: Promise<string[]> | undefined
  const read = async (sheet: WorkbookSheet): Promise<WorkbookTable> => {
    must(sheets.includes(sheet))
    const root = await xml(sheet.path, "worksheet")
    const sheetData = children(root, "sheetData")[0]
    must(sheetData)
    const rows: string[][] = [], rowNumbers: number[] = [], notes: WorkbookTable["notes"] = []
    let previousRow = 0
    for (const row of children(sheetData, "row")) {
      const rowNumber = row.hasAttribute("r") ? Number(row.getAttribute("r")) : previousRow + 1
      must(Number.isSafeInteger(rowNumber) && rowNumber > previousRow && rowNumber <= 1048576)
      previousRow = rowNumber
      let previousColumn = -1
      const cells: string[] = [], flags: WorkbookTable["notes"][number] = {}
      for (const cell of children(row, "c")) {
        const ref = cell.getAttribute("r")
        const match = ref?.match(/^([A-Z]{1,3})([1-9]\d{0,6})$/)
        if (ref) must(match && Number(match[2]) === rowNumber)
        const column = match ? [...match[1]].reduce((v, letter) => v * 26 + letter.charCodeAt(0) - 64, 0) - 1 : previousColumn + 1
        must(column > previousColumn && column < 16384)
        previousColumn = column
        const type = cell.getAttribute("t") || "n"
        const formula = Boolean(children(cell, "f")[0])
        const value = simpleText(children(cell, "v")[0])
        let text = value
        if (type === "inlineStr") text = tableText(children(cell, "is")[0])
        if (type === "s") {
          must(/^(?:0|[1-9]\d{0,5})$/.test(value))
          shared ??= xml("xl/sharedStrings.xml", "sst").then(node => children(node, "si").map(tableText))
          const strings = await shared
          must(Number(value) < strings.length)
          text = strings[Number(value)]
        }
        if (!text.trim() && !formula) continue
        if (column >= MAX_COLUMNS) throw new Error("This sheet has too many columns. Use up to 128 columns or export just the roster columns as CSV.")
        while (cells.length <= column) cells.push("")
        cells[column] = text.trim()
        if (formula) flags[column] = "formula"
        else if (type === "n") flags[column] = "number"
        else if (!["inlineStr", "s", "str"].includes(type)) flags[column] = "nontext"
      }
      if (cells.length) {
        rows.push(cells); rowNumbers.push(rowNumber); notes.push(flags)
        if (rows.length > MAX_ROWS + 1) throw new Error("This worksheet has more than 100 people. Split it into smaller sheets or export a smaller roster as CSV.")
      }
    }
    if (rows.length < 2) throw new Error("Include a header row and at least one person.")
    const headers = rows[0]
    if (headers.some((value, index) => !value || notes[0][index])) throw new Error("Give each column a plain-text heading, with no empty headings, or export the roster as CSV.")
    if (new Set(headers.map(value => value.trim().toLowerCase().replace(/\s+/g, "_"))).size !== headers.length) throw new Error("Worksheet column headings must be unique.")
    // Excel omits trailing empty cells. Pad those, but let common validation
    // flag a data row that visibly extends beyond the supplied header.
    for (const row of rows.slice(1)) while (row.length < headers.length) row.push("")
    return { rows, rowNumbers, notes }
  }
  return { sheets, read }
}
