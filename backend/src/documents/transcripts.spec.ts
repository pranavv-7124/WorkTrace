import { describe, expect, it } from 'vitest';
import { clock, convertTranscript } from './transcripts.js';
import { extract, findSpeakers } from './extract.js';

const teamsVtt = `WEBVTT

b1f8c3a2-0001/12-0
00:00:03.400 --> 00:00:06.220
<v Neha Kapoor>Okay, let's go through the open items.</v>

b1f8c3a2-0002/14-0
00:00:06.500 --> 00:00:09.100
<v Arjun Rao>I'll finish the login API</v>

b1f8c3a2-0002/14-1
00:00:09.100 --> 00:00:11.800
<v Arjun Rao>by Friday, assuming the schema is final.</v>

b1f8c3a2-0003/9-0
00:00:12.000 --> 00:00:14.900
<v Neha Kapoor>Great. We decided to ship &amp; demo on Monday.</v>
`;

const zoomVtt = `WEBVTT

1
00:00:01.120 --> 00:00:04.560
Priya Shah: Can someone own the release notes?

2
00:00:05.010 --> 00:00:08.300
Vikram Shah: I will write them

3
00:00:08.300 --> 00:00:10.000
Vikram Shah: by tomorrow evening.
`;

const srt = `1
00:00:01,000 --> 00:00:03,500
[Kavya Iyer] I'll call the client

2
00:00:03,500 --> 00:00:06,000
- and send the renewal quote by Thursday.

3
00:00:06,200 --> 00:00:08,000
Sara Ali: Thanks, I'll update the tracker.
`;

const plainSrt = `1
00:00:01,000 --> 00:00:03,000
We need to move the launch

2
00:00:03,000 --> 00:00:05,000
to next week.

3
00:00:05,500 --> 00:00:07,000
Agreed.
`;

const teamsDocx = `Sprint 14 planning-20261214_100002-Meeting Recording
December 14, 2026, 4:30AM
28m 12s

Neha Kapoor   0:03
Okay, let's go through the open items.

Arjun Rao   0:06
I'll finish the login API by Friday,
assuming the schema is final.

Neha Kapoor   0:12
Great.`;

const zoomTxt = `[Priya Shah] 10:15:03
Can someone own the release notes?

[Vikram Shah] 10:15:09
I will write them by tomorrow evening.`;

const meet = `Transcript
00:00:00
Neha Kapoor: Morning everyone.
Arjun Rao: I'll finish the login API by Friday.
00:01:12
Neha Kapoor: Then let's demo on Monday.
That works for the client.`;

describe('meeting-tool transcript conversion', () => {
  it('turns a Teams WebVTT file into speaker turns and joins split sentences', () => {
    const r = convertTranscript(teamsVtt, 'Sprint 14.vtt');
    expect(r.format).toBe('teams');
    expect(r.cues).toBe(4);
    expect(r.text).toBe([
      "[00:00:03] Neha Kapoor: Okay, let's go through the open items.",
      "[00:00:06] Arjun Rao: I'll finish the login API by Friday, assuming the schema is final.",
      '[00:00:12] Neha Kapoor: Great. We decided to ship & demo on Monday.',
    ].join('\n'));
  });

  it('reads Zoom captions with names before a colon', () => {
    const r = convertTranscript(zoomVtt, 'GMT20261214-zoom.vtt');
    expect(r.text).toBe('[00:00:01] Priya Shah: Can someone own the release notes?\n[00:00:05] Vikram Shah: I will write them by tomorrow evening.');
  });

  it('reads SRT with bracketed names and continuation lines', () => {
    const r = convertTranscript(srt, 'call.srt');
    expect(r.format).toBe('srt');
    expect(r.text).toBe("[00:00:01] Kavya Iyer: I'll call the client and send the renewal quote by Thursday.\n[00:00:06] Sara Ali: Thanks, I'll update the tracker.");
  });

  it('rebuilds sentences from subtitles without names', () => {
    expect(convertTranscript(plainSrt, 'a.srt').text).toBe('[00:00:01] We need to move the launch to next week.\n[00:00:05] Agreed.');
  });

  it('reads Teams Word exports, Zoom text transcripts and Google Meet transcripts', () => {
    const t = convertTranscript(teamsDocx, 'Sprint 14.docx');
    expect(t.format).toBe('teams');
    expect(t.text).toContain("[00:00:06] Arjun Rao: I'll finish the login API by Friday, assuming the schema is final.");
    const z = convertTranscript(zoomTxt, 'zoom.txt');
    expect(z.format).toBe('zoom');
    expect(z.text).toBe('[10:15:03] Priya Shah: Can someone own the release notes?\n[10:15:09] Vikram Shah: I will write them by tomorrow evening.');
    const m = convertTranscript(meet, 'Meet transcript.docx');
    expect(m.format).toBe('meet');
    expect(m.text).toBe("[00:00:00] Neha Kapoor: Morning everyone.\nArjun Rao: I'll finish the login API by Friday.\n[00:01:12] Neha Kapoor: Then let's demo on Monday. That works for the client.");
  });

  it('leaves ordinary transcripts and notes untouched', () => {
    const plain = 'Om: I will complete the backend by Friday.\nSaniya: I will integrate after.';
    expect(convertTranscript(plain, 'standup.txt')).toEqual({ text: plain, format: null, turns: 0, cues: 0 });
    const notes = 'Agenda: launch\nDecision: ship on Monday\n10:30 sync with sales';
    expect(convertTranscript(notes).format).toBeNull();
  });

  it('drops caption markup but never changes words', () => {
    const r = convertTranscript('WEBVTT\n\n00:01.000 --> 00:02.000\n<v.loud Neha Kapoor><c.yellow>We <i>must</i></c> ship <00:00:01.500>today.</v>\n\nNOTE this is a comment\nnot speech\n', 'x.vtt');
    expect(r.text).toBe('[00:00:01] Neha Kapoor: We must ship today.');
  });

  it('normalises clock formats', () => {
    expect(clock('0:0:3.400')).toBe('00:00:03');
    expect(clock('01:02,500')).toBe('00:01:02');
    expect(clock('1:02:03')).toBe('01:02:03');
  });

  it('upload extraction records the format, a proper type and the speakers', async () => {
    const r = await extract(Buffer.from(teamsVtt), 'Sprint 14.vtt');
    expect(r).toMatchObject({ type: 'txt', mimeType: 'text/vtt', sourceFormat: 'teams', lineCount: 3 });
    expect(r.speakers.sort()).toEqual(['Arjun Rao', 'Neha Kapoor']);
    expect(findSpeakers(r.text)).toContain('Arjun Rao');
    expect((await extract(Buffer.from(srt), 'call.srt')).mimeType).toBe('application/x-subrip');
  });
});
