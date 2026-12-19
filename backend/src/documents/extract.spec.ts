import { detectType, extract, findSpeakers, normalize } from './extract.js';

describe('transcript extraction', () => {
  it('detects type from content, not just the name', () => {
    expect(detectType(Buffer.from('%PDF-1.7 ...'), 'a.pdf')).toBe('pdf');
    expect(() => detectType(Buffer.from('%PDF-1.7'), 'a.txt')).toThrow(/is a PDF/);
    expect(() => detectType(Buffer.from([0x50, 0x4b, 3, 4]), 'evil.zip')).toThrow(/docx/);
    expect(() => detectType(Buffer.from('MZ\x90\x00'), 'setup.exe')).toThrow(/Upload a .txt/);
  });

  it('rejects binary content disguised as .txt', async () => {
    await expect(extract(Buffer.from([0x4d, 0x5a, 0x00, 0x01, 0x02]), 'notes.txt')).rejects.toThrow(/binary/);
  });

  it('keeps words verbatim while tidying whitespace', () => {
    expect(normalize('A:  hi   \r\n\r\n\r\n\r\nB: there  ')).toBe('A:  hi\n\nB: there');
  });

  it('finds speakers in common transcript formats', () => {
    const t = ['Om: I will finish the API by Friday.', '[00:12:03] Saniya: I can start after that.', '00:13 - Aman Verma: Migration is done.', 'Action items: none', 'Om: one more thing'].join('\n');
    expect(findSpeakers(t)).toEqual(['Om', 'Saniya', 'Aman Verma']);
  });

  it('extracts a plain-text transcript with line and speaker counts', async () => {
    const r = await extract(Buffer.from('Om: I will complete the backend authentication API by Friday.\nSaniya: I will integrate after.'), 'standup.txt');
    expect(r).toMatchObject({ type: 'txt', mimeType: 'text/plain', lineCount: 2, speakers: ['Om', 'Saniya'] });
  });
});
