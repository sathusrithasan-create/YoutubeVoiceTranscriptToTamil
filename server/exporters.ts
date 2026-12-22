import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, BorderStyle } from 'docx';
import type { TranslationRecord } from '../src/types';
import { formatDurationReadable, formatTimestamp, formatTranscriptExport } from '../src/utils/transcriptUtils';

const NOTO_TAMIL_REGULAR = '/usr/share/fonts/truetype/noto/NotoSansTamil-Regular.ttf';
const NOTO_TAMIL_BOLD = '/usr/share/fonts/truetype/noto/NotoSansTamil-Bold.ttf';
const DEJAVU_MATH_REGULAR = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const DEJAVU_MATH_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

export function hasNotoTamilPdfFont(): boolean {
  return fs.existsSync(NOTO_TAMIL_REGULAR);
}

export function hasMathPdfFont(): boolean {
  return fs.existsSync(DEJAVU_MATH_REGULAR);
}

/**
 * Splits a string into contiguous Tamil Unicode runs vs Latin/Greek/Math symbol runs
 * so PDFKit renders both Tamil glyphs (Noto Sans Tamil) and Physics/Math symbols
 * (θ, ω, α, π, τ, Δ, √, ∫, ² via DejaVu Sans) cleanly without missing-glyph tofu boxes.
 */
function renderMixedScriptPdfText(
  doc: PDFKit.PDFDocument,
  text: string,
  options: {
    tamilFont: string;
    mathFont: string;
    fontSize: number;
    color: string;
    lineGap?: number;
  },
): void {
  const normalized = text || '';
  if (!normalized) {
    doc.moveDown(0.2);
    return;
  }

  // Split into Tamil script chunks (\u0B80-\u0BFF) and non-Tamil (Latin, Greek, Math, digits, punctuation)
  const parts = normalized.match(/([\u0B80-\u0BFF]+|[^\u0B80-\u0BFF]+)/g) ?? [normalized];
  const isTamilRun = (s: string) => /[\u0B80-\u0BFF]/.test(s);

  doc.fontSize(options.fontSize).fillColor(options.color);
  parts.forEach((part, idx) => {
    const isLast = idx === parts.length - 1;
    doc
      .font(isTamilRun(part) ? options.tamilFont : options.mathFont)
      .text(part, {
        continued: !isLast,
        lineGap: options.lineGap ?? 3,
      });
  });
}

export async function generateDocxBuffer(
  record: TranslationRecord,
  mode: 'tamil' | 'original' | 'bilingual',
): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [
        new TextRun({
          text: record.title,
          bold: true,
          font: 'Noto Sans Tamil',
          size: 32,
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 240 },
      children: [
        new TextRun({
          text: `Tamil Voice AI · Source: ${record.source_languages.join(', ') || record.primary_language} · Duration: ${formatDurationReadable(record.duration_seconds)} · Coverage: ${record.verification_report.speech_coverage_percentage}%`,
          font: 'Noto Sans Tamil',
          size: 20,
          color: '475569',
        }),
      ],
    }),
  ];

  if (mode === 'bilingual') {
    const rows: TableRow[] = [
      new TableRow({
        tableHeader: true,
        children: ['Timestamp / Speaker', 'Original Transcript', 'Tamil Translation (தமிழ்)'].map(
          (header) =>
            new TableCell({
              width: { size: header.startsWith('Timestamp') ? 20 : 40, type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: header,
                      bold: true,
                      font: 'Noto Sans Tamil',
                      size: 20,
                    }),
                  ],
                }),
              ],
            }),
        ),
      }),
      ...record.segments.map(
        (seg) =>
          new TableRow({
            children: [
              new TableCell({
                width: { size: 20, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: `[${formatTimestamp(seg.start_time)} – ${formatTimestamp(seg.end_time)}]`,
                        font: 'Consolas',
                        size: 18,
                      }),
                    ],
                  }),
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: `${seg.speaker_id} (${seg.source_language})`,
                        font: 'Noto Sans Tamil',
                        size: 18,
                        color: '64748B',
                      }),
                    ],
                  }),
                ],
              }),
              new TableCell({
                width: { size: 40, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: seg.original_text,
                        font: 'Noto Sans Tamil',
                        size: 21,
                      }),
                    ],
                  }),
                ],
              }),
              new TableCell({
                width: { size: 40, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: seg.tamil_text,
                        font: 'Noto Sans Tamil',
                        size: 21,
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
      ),
    ];

    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: {
          top: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
          bottom: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
          left: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
          right: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
          insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
          insideVertical: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
        },
        rows,
      }),
    );
  } else {
    for (const seg of record.segments) {
      children.push(
        new Paragraph({
          spacing: { before: 180, after: 60 },
          children: [
            new TextRun({
              text: `[${formatTimestamp(seg.start_time)} – ${formatTimestamp(seg.end_time)}] · ${seg.speaker_id} · ${seg.source_language}`,
              bold: true,
              font: 'Noto Sans Tamil',
              size: 18,
              color: '475569',
            }),
          ],
        }),
        new Paragraph({
          spacing: { after: 120 },
          children: [
            new TextRun({
              text: mode === 'tamil' ? seg.tamil_text : seg.original_text,
              font: 'Noto Sans Tamil',
              size: 22,
            }),
          ],
        }),
      );
    }
  }

  const doc = new Document({
    sections: [{ children }],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

export async function generatePdfBuffer(
  record: TranslationRecord,
  mode: 'tamil' | 'original' | 'bilingual',
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      info: {
        Title: record.title,
        Author: 'Tamil Voice AI',
        Subject: 'Multilingual to Tamil Verified Transcript',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const hasRegular = fs.existsSync(NOTO_TAMIL_REGULAR);
    const hasBold = fs.existsSync(NOTO_TAMIL_BOLD);
    const hasMathRegular = fs.existsSync(DEJAVU_MATH_REGULAR);
    const hasMathBold = fs.existsSync(DEJAVU_MATH_BOLD);

    if (hasRegular) doc.registerFont('TamilRegular', NOTO_TAMIL_REGULAR);
    if (hasBold) doc.registerFont('TamilBold', NOTO_TAMIL_BOLD);
    if (hasMathRegular) doc.registerFont('MathRegular', DEJAVU_MATH_REGULAR);
    if (hasMathBold) doc.registerFont('MathBold', DEJAVU_MATH_BOLD);

    const regularTamil = hasRegular ? 'TamilRegular' : 'Helvetica';
    const boldTamil = hasBold ? 'TamilBold' : regularTamil;
    const regularMath = hasMathRegular ? 'MathRegular' : regularTamil;
    const boldMath = hasMathBold ? 'MathBold' : regularMath;

    renderMixedScriptPdfText(doc, record.title, {
      tamilFont: boldTamil,
      mathFont: boldMath,
      fontSize: 16,
      color: '#0F172A',
      lineGap: 3,
    });
    doc.moveDown(0.35);
    renderMixedScriptPdfText(
      doc,
      `Tamil Voice AI  |  Languages: ${record.source_languages.join(', ') || record.primary_language}  |  Duration: ${formatDurationReadable(record.duration_seconds)}  |  Speech Coverage: ${record.verification_report.speech_coverage_percentage}%`,
      {
        tamilFont: regularTamil,
        mathFont: regularMath,
        fontSize: 9.5,
        color: '#475569',
        lineGap: 2,
      },
    );
    doc.moveDown(0.8);

    for (const seg of record.segments) {
      if (doc.y > 720) {
        doc.addPage();
      }
      renderMixedScriptPdfText(
        doc,
        `[${formatTimestamp(seg.start_time)} - ${formatTimestamp(seg.end_time)}]   ${seg.speaker_id}   (${seg.source_language})`,
        {
          tamilFont: boldTamil,
          mathFont: boldMath,
          fontSize: 9,
          color: '#4F46E5',
          lineGap: 2,
        },
      );

      if (mode === 'original' || mode === 'bilingual') {
        renderMixedScriptPdfText(
          doc,
          mode === 'bilingual' ? `Original: ${seg.original_text}` : seg.original_text,
          {
            tamilFont: regularTamil,
            mathFont: regularMath,
            fontSize: 10.5,
            color: '#334155',
            lineGap: 3,
          },
        );
      }

      if (mode === 'tamil' || mode === 'bilingual') {
        renderMixedScriptPdfText(
          doc,
          mode === 'bilingual' ? `தமிழ்: ${seg.tamil_text}` : seg.tamil_text,
          {
            tamilFont: regularTamil,
            mathFont: regularMath,
            fontSize: 11,
            color: '#0F172A',
            lineGap: 4,
          },
        );
      }

      doc.moveDown(0.65);
    }

    // Verification footer note
    if (doc.y > 700) {
      doc.addPage();
    }
    doc.moveDown(0.5);
    renderMixedScriptPdfText(
      doc,
      `Verification Note: ${record.verification_report.accuracy_disclaimer}`,
      {
        tamilFont: regularTamil,
        mathFont: regularMath,
        fontSize: 8.5,
        color: '#64748B',
        lineGap: 2,
      },
    );

    doc.end();
  });
}

export async function exportTranslationArtifact(
  record: TranslationRecord,
  format: string,
  mode: 'tamil' | 'original' | 'bilingual',
): Promise<{ contentType: string; extension: string; buffer: Buffer }> {
  const cleanFormat = format.toLowerCase();

  if (cleanFormat === 'txt') {
    const content = formatTranscriptExport(record.segments, 'txt', mode, record.title);
    return {
      contentType: 'text/plain; charset=utf-8',
      extension: 'txt',
      buffer: Buffer.from(content, 'utf-8'),
    };
  }

  if (cleanFormat === 'srt') {
    const content = formatTranscriptExport(record.segments, 'srt', mode);
    return {
      contentType: 'application/x-subrip; charset=utf-8',
      extension: 'srt',
      buffer: Buffer.from(content, 'utf-8'),
    };
  }

  if (cleanFormat === 'vtt') {
    const content = formatTranscriptExport(record.segments, 'vtt', mode);
    return {
      contentType: 'text/vtt; charset=utf-8',
      extension: 'vtt',
      buffer: Buffer.from(content, 'utf-8'),
    };
  }

  if (cleanFormat === 'json') {
    return {
      contentType: 'application/json; charset=utf-8',
      extension: 'json',
      buffer: Buffer.from(JSON.stringify(record, null, 2), 'utf-8'),
    };
  }

  if (cleanFormat === 'report') {
    const reportPayload = {
      translation_id: record.id,
      title: record.title,
      generated_at: new Date().toISOString(),
      source_languages: record.source_languages,
      audio_processing: record.audio_artifacts,
      verification_report: record.verification_report,
    };
    return {
      contentType: 'application/json; charset=utf-8',
      extension: 'verification-report.json',
      buffer: Buffer.from(JSON.stringify(reportPayload, null, 2), 'utf-8'),
    };
  }

  if (cleanFormat === 'docx') {
    const buffer = await generateDocxBuffer(record, mode);
    return {
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      extension: 'docx',
      buffer,
    };
  }

  if (cleanFormat === 'pdf') {
    const buffer = await generatePdfBuffer(record, mode);
    return {
      contentType: 'application/pdf',
      extension: 'pdf',
      buffer,
    };
  }

  throw new Error(`Unsupported export format: ${format}`);
}
