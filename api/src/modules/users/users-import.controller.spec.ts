import { BadRequestException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { PrismaService } from '../../common/database/prisma/prisma.service';
import { captureXlsx } from '../../test-support/xlsx';
import { UsersImportController } from './users-import.controller';
import { UsersService } from './users.service';

describe('UsersImportController', () => {
  const people = { findMany: jest.fn(), findUnique: jest.fn(), upsert: jest.fn() };
  const client = { usuario: people, $transaction: jest.fn() };
  const prisma = { client } as unknown as PrismaService;
  const controller = new UsersImportController(new UsersService(prisma), prisma);
  const syntheticPerson = ['70000020', 'Ana', 'Pérez', 'Castro', 'ACTIVO', 'CONTRATADO', 'DOCENTE'];

  async function makeFile(rows: string[][], legacy = false) {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Personal');
    sheet.addRow(legacy
      ? ['DNI', 'Nombre Completo', 'Estado', 'Condición', 'Cargo']
      : ['DNI', 'Nombres', 'Apellido Paterno', 'Apellido Materno', 'Estado', 'Condición', 'Cargo']);
    sheet.addRows(rows);
    return { buffer: await book.xlsx.writeBuffer() };
  }

  beforeEach(() => {
    jest.resetAllMocks();
    people.findMany.mockResolvedValue([]);
    client.$transaction.mockImplementation((callback) => callback({ usuario: people }));
  });

  it('UT-06 acepta ocho dígitos y normaliza la persona de la plantilla', async () => {
    const file = await makeFile([syntheticPerson]);

    const result = await controller.previewLote(file);

    expect(result).toMatchObject({ isValid: true, totalRows: 1, errors: [] });
    expect(result.preview).toEqual([expect.objectContaining({
      dni: '70000020', nombre_completo: 'Pérez Castro, Ana', estado: true, hasError: false,
    })]);
    expect(people.upsert).not.toHaveBeenCalled();
  });

  it('UT-07 marca como crítico el DNI de siete dígitos', async () => {
    const file = await makeFile([['7000020', ...syntheticPerson.slice(1)]]);

    const result = await controller.previewLote(file);

    expect(result.isValid).toBe(false);
    expect(result.errors).toEqual([
      expect.objectContaining({ row: 2, columnName: 'DNI', severity: 'CRITICAL', value: '7000020' }),
    ]);
    expect(result.preview[0].hasError).toBe(true);
  });

  it('UT-08 señala la segunda aparición de un DNI dentro del archivo', async () => {
    const file = await makeFile([syntheticPerson, syntheticPerson]);

    const result = await controller.previewLote(file);

    expect(result.isValid).toBe(false);
    expect(result.totalRows).toBe(2);
    expect(result.errors).toEqual([
      expect.objectContaining({ row: 3, columnName: 'DNI', severity: 'CRITICAL', message: expect.stringContaining('duplicado') }),
    ]);
  });

  it('UT-09 confirma en una transacción un alta y una actualización por DNI', async () => {
    people.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'ya-existe' });
    const newPerson = { dni: '70000020', nombres: 'Ana', apellido_paterno: 'Pérez', estado: true };
    const existingPerson = { dni: '70000040', nombres: 'Julia', apellido_paterno: 'Díaz', apellido_materno: 'Luna', estado: false };

    await expect(controller.importLote({ users: [newPerson, existingPerson] })).resolves.toEqual({
      success: true, stats: { total: 2, insertados: 1, actualizados: 1 },
    });
    expect(client.$transaction).toHaveBeenCalledTimes(1);
    expect(people.upsert).toHaveBeenCalledTimes(2);
    expect(people.upsert).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { dni: newPerson.dni },
      create: expect.objectContaining({ id: 'usr-70000020', estado: true }),
    }));
    expect(people.upsert).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { dni: existingPerson.dni },
      update: expect.objectContaining({ estado: false, nombre_completo: 'Díaz Luna, Julia' }),
    }));
  });

  it('advierte sobre el DNI ya existente y acepta el formato anterior con nueve dígitos', async () => {
    people.findMany.mockResolvedValue([{ dni: '700000021', nombre_completo: 'Díaz Luna, Julia' }]);
    const file = await makeFile([['700000021', 'Díaz Luna Julia', 'inactivo', 'CONTRATADO', 'DOCENTE']], true);

    const result = await controller.previewLote(file);

    expect(result.isValid).toBe(true);
    expect(result.errors).toEqual([expect.objectContaining({ row: 2, severity: 'WARNING', columnName: 'DNI' })]);
    expect(result.preview[0]).toMatchObject({
      dni: '700000021', estado: false, nombre_completo: 'Díaz Luna, Julia', hasWarning: true,
    });
  });

  it('devuelve los campos faltantes o inválidos sin confundir un estado arbitrario con inactivo', async () => {
    const file = await makeFile([
      ['', '', '', '', '', 'CONTRATADO', ''],
      ['70000031', 'Ana', 'Pérez', '', 'PENDIENTE', '', 'DOCENTE'],
    ]);

    const result = await controller.previewLote(file);

    expect(result.isValid).toBe(false);
    expect(result.errors.map(({ row, columnName, severity }) => [row, columnName, severity])).toEqual([
      [2, 'DNI', 'CRITICAL'], [2, 'Nombres', 'CRITICAL'], [2, 'Estado', 'CRITICAL'], [3, 'Estado', 'CRITICAL'],
    ]);
    expect(result.preview.every(({ hasError }) => hasError)).toBe(true);
  });

  it('rechaza archivos ausentes o ilegibles y solicitudes sin lista', async () => {
    await expect(controller.previewLote(undefined)).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.previewLote({ buffer: Buffer.from('no es un XLSX') })).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.importLote({ users: undefined })).rejects.toBeInstanceOf(BadRequestException);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('emite una plantilla XLSX con columnas esperadas y estados válidos', async () => {
    people.findMany.mockResolvedValue([
      { cargo: ' TÉCNICO ', condicion: 'NOMBRADO' },
      { cargo: 'TÉCNICO', condicion: 'NOMBRADO' },
    ]);
    const output = captureXlsx();

    await controller.downloadTemplate(output.response);
    const workbook = await output.read();
    const sheet = workbook.getWorksheet('Plantilla Personal');

    expect(output.setHeader).toHaveBeenCalledWith('Content-Disposition', 'attachment; filename=plantilla_personal.xlsx');
    expect(sheet.getRow(1).values).toEqual([
      , 'DNI', 'Nombres', 'Apellido Paterno', 'Apellido Materno', 'Estado', 'Condición Laboral', 'Cargo',
    ]);
    expect(sheet.getCell('E2').dataValidation.formulae).toEqual(['"ACTIVO,INACTIVO"']);
    expect(sheet.getCell('G2').dataValidation.formulae).toEqual(['"TÉCNICO"']);
  });
});
