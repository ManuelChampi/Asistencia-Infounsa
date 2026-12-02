import { PassThrough } from 'node:stream';
import * as ExcelJS from 'exceljs';
import { Response } from 'express';

export function captureXlsx() {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  const setHeader = jest.fn();
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));

  return {
    response: Object.assign(stream, { setHeader }) as unknown as Response,
    setHeader,
    async read() {
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(Uint8Array.from(Buffer.concat(chunks)).buffer);
      return book;
    },
  };
}
