import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import { extractText, getDocumentProxy } from 'unpdf';
import { convertTranscript, type TranscriptFormat } from './transcripts.js';
import mammoth from 'mammoth';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 300;
const MAX_CHARS = 600_000;

export type DocType = 'txt' | 'pdf' | 'docx';
export interface Extracted { type: DocType; mimeType: string; text: string; lineCount: number; speakers: string[]; sourceFormat: TranscriptFormat | null }

const MIME: Record<DocType, string> = {
  txt: 'text/plain',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

const bad = (message: string) => new BadRequestException({ code: 'UNSUPPORTED_FILE', message });

/**
 * Decide the type from the file's first bytes, not from its name or the browser's claim.
 * Files are only parsed as data; nothing uploaded is ever executed.
 */
export function detectType(buf: Buffer, filename: string): DocType {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') {
    if (ext !== 'pdf') throw bad('This file is a PDF but its name does not end in .pdf.');
    return 'pdf';
  }
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    if (ext !== 'docx') throw bad('Only .docx files are accepted from Word. Other zipped files are not.');
    return 'docx';
  }
  if (ext === 'txt' || ext === 'vtt' || ext === 'srt' || ext === 'md') return 'txt';
  throw bad('Upload a .txt, .pdf or .docx transcript.');
}

function decodeText(buf: Buffer): string {
  if (buf.includes(0)) {
    // UTF-16 with BOM is the only binary-looking text we accept (some meeting tools export it).
    if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
    if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
    throw bad('This file contains binary data, not plain text.');
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '') }
  catch { return new TextDecoder('windows-1252').decode(buf) }
}

/** Tidy line endings and whitespace without changing any words (evidence must stay verbatim). */
export function normalize(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

const SPEAKER_LINE = /^\s*(?:\[?\(?\d{1,2}:\d{2}(?::\d{2})?\)?\]?\s*[-–]?\s*)?([A-Z][A-Za-z.'\- ]{0,38}[A-Za-z.])\s*(?:\([^)]{0,30}\))?\s*:\s+\S/;
const NOT_NAMES = new Set(['note', 'notes', 'action', 'action items', 'agenda', 'decision', 'decisions', 'summary', 'date', 'time', 'attendees', 'participants', 'subject', 're', 'todo', 'http', 'https']);

/** Names that start transcript lines, e.g. "Om: …" or "[00:12:03] Saniya: …". Used to suggest participants. */
export function findSpeakers(text: string): string[] {
  const counts = new Map<string, number>();
  for (const line of text.split('\n')) {
    const m = SPEAKER_LINE.exec(line);
    if (!m) continue;
    const name = m[1].trim().replace(/\s+/g, ' ');
    if (NOT_NAMES.has(name.toLowerCase()) || name.split(' ').length > 4) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, c]) => c >= 1).sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 40);
}

export async function extract(buf: Buffer, filename: string): Promise<Extracted> {
  if (buf.length === 0) throw bad('The file is empty.');
  if (buf.length > MAX_UPLOAD_BYTES) throw bad('Files can be up to 10 MB.');
  const type = detectType(buf, filename);
  let raw: string;
  try {
    if (type === 'txt') raw = decodeText(buf);
    else if (type === 'pdf') {
      const pdf = await getDocumentProxy(new Uint8Array(buf));
      if (pdf.numPages > MAX_PDF_PAGES) throw bad(`PDFs can have up to ${MAX_PDF_PAGES} pages.`);
      raw = (await extractText(pdf, { mergePages: true })).text as string;
    } else {
      raw = (await mammoth.extractRawText({ buffer: buf })).value;
    }
  } catch (e) {
    if (e instanceof BadRequestException) throw e;
    throw new UnprocessableEntityException({ code: 'UNREADABLE_FILE', message: `We couldn't read text from this ${type.toUpperCase()}. It may be damaged, password-protected or a scanned image.` });
  }
  const converted = convertTranscript(normalize(raw), filename);
  const text = normalize(converted.text);
  if (text.length < 20) throw new UnprocessableEntityException({ code: 'NO_TEXT', message: 'No readable text was found. Scanned PDFs need OCR first.' });
  if (text.length > MAX_CHARS) throw bad(`The transcript is too long (over ${MAX_CHARS.toLocaleString()} characters). Split it into parts.`);
  const ext = filename.toLowerCase().split('.').pop();
  const mimeType = type === 'txt' && ext === 'vtt' ? 'text/vtt' : type === 'txt' && ext === 'srt' ? 'application/x-subrip' : MIME[type];
  return { type, mimeType, text, lineCount: text.split('\n').length, speakers: findSpeakers(text), sourceFormat: converted.format };
}
