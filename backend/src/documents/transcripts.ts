/**
 * Meeting tools export transcripts in their own formats: WebVTT captions (Teams, Zoom, Meet recordings),
 * SRT subtitles, Teams' Word/text transcripts, Zoom's text transcripts and Google Meet's Docs transcripts.
 * This turns each of them into one line per speaker turn, "[hh:mm:ss] Name: what they said", which is the
 * shape the extractor understands. Consecutive caption cues from the same person are joined into one
 * turn, because captions split sentences (and the promises in them) across cues.
 * Words are never changed: only cue numbers, timing lines and markup are removed.
 */

export type TranscriptFormat = 'webvtt' | 'srt' | 'teams' | 'zoom' | 'meet';
export const FORMAT_LABEL: Record<TranscriptFormat, string> = {
  webvtt: 'WebVTT captions', srt: 'SRT subtitles', teams: 'Microsoft Teams transcript', zoom: 'Zoom transcript', meet: 'Google Meet transcript',
};

export interface Converted { text: string; format: TranscriptFormat | null; turns: number; cues: number }

interface Turn { at: string | null; speaker: string | null; text: string }

const TIMING = /^\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/;
const VOICE = /<v(?:\.[\w.-]+)?\s+([^>]+)>/i;
const NAME = String.raw`[\p{Lu}][\p{L}.'\- ]{0,58}[\p{L}.]`;
const COLON_SPEAKER = new RegExp(String.raw`^(?:-\s*)?(${NAME})\s*:\s+(\S.*)$`, 'u');
const BRACKET_SPEAKER = new RegExp(String.raw`^\[(${NAME})\]\s*:?\s*(\S.*)$`, 'u');
const NOT_NAMES = new Set(['note', 'notes', 'action', 'action items', 'agenda', 'decision', 'decisions', 'summary', 'date', 'time', 'attendees', 'participants', 'subject', 'todo', 'http', 'https', 'transcript']);

/** "0:0:3.400", "00:01:02,500", "1:02" → "00:00:03", "00:01:02", "00:01:02". */
export function clock(t: string): string {
  const parts = t.split(/[.,]/)[0]!.split(':').map((x) => Number(x));
  while (parts.length < 3) parts.unshift(0);
  const [h, m, s] = parts as [number, number, number];
  const total = h * 3600 + m * 60 + s;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

const isName = (s: string) => {
  const t = s.trim();
  return !!t && t.length <= 60 && t.split(/\s+/).length <= 5 && !NOT_NAMES.has(t.toLowerCase()) && new RegExp(`^${NAME}$`, 'u').test(t);
};

/** Removes caption markup (<c>, <i>, inline timestamps, </v>) and decodes the few entities captions use. */
function stripMarkup(s: string) {
  return s.replace(/<\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3}>/g, '').replace(/<\/?(?:c|i|b|u|v|ruby|rt|lang)(?:[.\s][^>]*)?>/gi, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Splits a caption payload into a speaker and words. */
function speakerOf(payload: string): { speaker: string | null; text: string } {
  const v = VOICE.exec(payload);
  if (v && isName(v[1]!)) return { speaker: v[1]!.trim(), text: stripMarkup(payload) };
  const clean = stripMarkup(payload);
  const c = COLON_SPEAKER.exec(clean) ?? BRACKET_SPEAKER.exec(clean);
  if (c && isName(c[1]!)) return { speaker: c[1]!.trim(), text: c[2]!.trim() };
  return { speaker: null, text: clean.replace(/^-\s+/, '') }; // subtitle dialogue dash
}

/** Joins consecutive turns by the same speaker (an unnamed cue continues the previous speaker). */
function merge(turns: Turn[]): Turn[] {
  const out: Turn[] = [];
  for (const t of turns) {
    if (!t.text) continue;
    const prev = out[out.length - 1];
    const sentenceDone = !!prev && /[.?!…"”)]$/.test(prev.text);
    const continues = !!prev && (
      (t.speaker !== null && t.speaker === prev.speaker) ||
      (t.speaker === null && prev.speaker !== null) ||
      (t.speaker === null && prev.speaker === null && !sentenceDone) // unnamed subtitles: rebuild sentences
    );
    // Very long turns are split at a sentence end so evidence stays readable.
    if (continues && !(prev.text.length > 1200 && sentenceDone)) { prev.text = `${prev.text} ${t.text}`.replace(/\s+/g, ' '); continue; }
    out.push({ ...t, speaker: t.speaker ?? (continues ? prev!.speaker : null) });
  }
  return out;
}

const render = (turns: Turn[]) => turns.map((t) => `${t.at ? `[${t.at}] ` : ''}${t.speaker ? `${t.speaker}: ` : ''}${t.text}`).join('\n');

/** WebVTT, SRT and Teams' "timing line, name line, words" layout all come down to timed cues. */
function fromCues(text: string): { turns: Turn[]; cues: number } {
  const lines = text.split('\n');
  const turns: Turn[] = [];
  let cues = 0;
  let i = 0;
  let inNote = false;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) { inNote = false; i++; continue; }
    if (/^(WEBVTT|NOTE|STYLE|REGION)\b/.test(line)) { inNote = true; i++; continue; }
    if (inNote) { i++; continue; }
    const m = TIMING.exec(line);
    if (!m) { i++; continue; } // cue numbers and identifiers
    cues++;
    i++;
    const payload: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !TIMING.exec(lines[i]!)) payload.push(lines[i++]!);
    // Teams' text layout puts the name alone on the first line, with no tag or colon.
    if (payload.length >= 2 && isName(payload[0]!) && !/[:<]/.test(payload[0]!) && !speakerOf(payload.slice(1).join(' ')).speaker) {
      turns.push({ at: clock(m[1]!), speaker: payload[0]!.trim(), text: stripMarkup(payload.slice(1).join(' ')) });
      continue;
    }
    const { speaker, text: words } = speakerOf(payload.join(' '));
    turns.push({ at: clock(m[1]!), speaker, text: words });
  }
  return { turns, cues };
}

/** Zoom: "[Neha Kapoor] 10:15:03" (or "Neha Kapoor 10:15:03") on its own line, then the words. */
const ZOOM_HEADER = new RegExp(String.raw`^\[?(${NAME})\]?\s+(\d{1,2}:\d{2}(?::\d{2})?)$`, 'u');
/** Teams Word export: "Neha Kapoor   0:03" on its own line, then the words. */
const TEAMS_HEADER = new RegExp(String.raw`^(${NAME})\s{2,}(\d{1,2}:\d{2}(?::\d{2})?)$`, 'u');
/** Google Meet: a timestamp alone on a line, followed by "Name: words" lines. */
const LONE_TIME = /^\(?(\d{1,2}:\d{2}(?::\d{2})?)\)?$/;

function fromHeaders(text: string, header: RegExp): Turn[] {
  const turns: Turn[] = [];
  let cur: Turn | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const h = header.exec(line);
    if (h && isName(h[1]!)) { cur = { at: clock(h[2]!), speaker: h[1]!.trim(), text: '' }; turns.push(cur); continue; }
    if (!line) continue;
    if (cur) cur.text = `${cur.text} ${line}`.trim();
    else turns.push({ at: null, speaker: null, text: line });
  }
  return turns;
}

function fromMeet(text: string): Turn[] {
  const turns: Turn[] = [];
  let at: string | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const t = LONE_TIME.exec(line);
    if (t) { at = clock(t[1]!); continue; }
    if (/^transcript$/i.test(line)) continue;
    const s = COLON_SPEAKER.exec(line);
    if (s && isName(s[1]!)) { turns.push({ at, speaker: s[1]!.trim(), text: s[2]!.trim() }); at = null; }
    else { const prev = turns[turns.length - 1]; if (prev && !at) prev.text = `${prev.text} ${line}`; else { turns.push({ at, speaker: null, text: line }); at = null; } }
  }
  return turns;
}

const count = (lines: string[], re: RegExp) => lines.reduce((n, l) => n + (re.test(l.trim()) ? 1 : 0), 0);

/** Recognises a meeting-tool export and converts it; anything else is returned unchanged with `format: null`. */
export function convertTranscript(text: string, filename = ''): Converted {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  const lines = text.split('\n');
  const timings = count(lines, TIMING);
  let format: TranscriptFormat | null = null;
  let turns: Turn[] = [];
  let cues = 0;
  if (/^WEBVTT/.test(text) || (ext === 'vtt' && timings)) {
    ({ turns, cues } = fromCues(text));
    format = /<v[\s.]/i.test(text) ? 'teams' : 'webvtt';
    if (format === 'webvtt' && /^WEBVTT/.test(text) && turns.some((t) => t.speaker) && /zoom/i.test(text.slice(0, 200))) format = 'zoom';
  } else if (timings >= 2 && /\d,\d{3}\s*-->/.test(text)) {
    ({ turns, cues } = fromCues(text)); format = 'srt';
  } else if (timings >= 2) {
    ({ turns, cues } = fromCues(text)); format = 'teams';
  } else if (count(lines, TEAMS_HEADER) >= 2) {
    turns = fromHeaders(text, TEAMS_HEADER); cues = turns.length; format = 'teams';
  } else if (count(lines, ZOOM_HEADER) >= 2) {
    turns = fromHeaders(text, ZOOM_HEADER); cues = turns.length; format = 'zoom';
  } else if (count(lines, LONE_TIME) >= 2 && count(lines, COLON_SPEAKER) >= 2) {
    turns = fromMeet(text); cues = turns.length; format = 'meet';
  }
  if (!format) return { text, format: null, turns: 0, cues: 0 };
  const merged = merge(turns);
  if (!merged.length) return { text, format: null, turns: 0, cues: 0 };
  return { text: render(merged), format, turns: merged.length, cues };
}
