import { NextResponse } from 'next/server';
import { apiError, ensureRepositoryReady, readSanitizedJson } from '../../../../server/lib/apiHelpers.ts';
import {
  extractTextFromPdfBuffer,
  isAbortOrTimeoutError,
  runCamsAiExtraction,
} from '../../../../server/services/camsExtractor.ts';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const MAX_PDF_BYTES = 15 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();

    const contentType = request.headers.get('content-type') ?? '';
    let preferredModel: string | undefined;
    let password: string | undefined;
    let pages: string[] = [];
    let pageCount = 1;
    let hasSelectableText = true;
    let pdfBuffer: Buffer | undefined;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const modelField = formData.get('model');
      const passwordField = formData.get('password');
      const fileField = formData.get('file');

      preferredModel = typeof modelField === 'string' ? modelField : undefined;
      password =
        typeof passwordField === 'string' && passwordField.length > 0
          ? passwordField
          : undefined;

      if (fileField instanceof File) {
        const isPdf =
          fileField.type === 'application/pdf' ||
          fileField.name.toLowerCase().endsWith('.pdf');
        if (!isPdf) {
          return NextResponse.json(
            { error: 'Only PDF files (.pdf) are supported for CAMS statement upload.' },
            { status: 400 }
          );
        }
        if (fileField.size > MAX_PDF_BYTES) {
          return NextResponse.json(
            { error: 'Uploaded PDF exceeds the 15 MB limit.' },
            { status: 400 }
          );
        }
        pdfBuffer = Buffer.from(await fileField.arrayBuffer());
        const extracted = await extractTextFromPdfBuffer(pdfBuffer, password);
        pages = extracted.pages;
        pageCount = extracted.pageCount;
        hasSelectableText = extracted.hasSelectableText;
      } else {
        const statementField = formData.get('statementText');
        if (typeof statementField === 'string' && statementField.trim()) {
          pages = [statementField.trim()];
          pageCount = 1;
          hasSelectableText = true;
        } else {
          return NextResponse.json(
            { error: 'Upload a CAMS/MFCentral PDF or paste statement text to extract.' },
            { status: 400 }
          );
        }
      }
    } else {
      const body = await readSanitizedJson<Record<string, unknown>>(request);
      preferredModel = typeof body?.model === 'string' ? body.model : undefined;
      if (typeof body?.statementText === 'string' && body.statementText.trim()) {
        pages = [body.statementText.trim()];
        pageCount = 1;
        hasSelectableText = true;
      } else {
        return NextResponse.json(
          { error: 'Upload a CAMS/MFCentral PDF or paste statement text to extract.' },
          { status: 400 }
        );
      }
    }

    const result = await runCamsAiExtraction({
      pages,
      pdfBuffer,
      pageCount,
      hasSelectableText,
      preferredModel,
    });
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'CAMS extraction failed';
    const isPasswordErr = message.toLowerCase().includes('password');
    const isTimeoutErr = isAbortOrTimeoutError(err);
    const status = isPasswordErr ? 422 : isTimeoutErr ? 504 : 500;
    const displayErr = isTimeoutErr
      ? new Error(
          'Gemini AI request timed out while reading the statement. Please try Gemini Flash Lite (Fast) or upload smaller chunks.'
        )
      : err;
    return apiError(displayErr, 'CAMS extraction failed', status);
  }
}
