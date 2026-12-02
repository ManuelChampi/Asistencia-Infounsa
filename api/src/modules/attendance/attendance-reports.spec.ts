import { BadRequestException } from '@nestjs/common';
import { once } from 'node:events';
import { PrismaService } from '../../common/database/prisma/prisma.service';
import { captureXlsx } from '../../test-support/xlsx';
import { AttendanceService } from './attendance.service';

describe('Reportes de asistencia', () => {
  const people = { findMany: jest.fn() };
  const attendance = { findMany: jest.fn(), groupBy: jest.fn() };
  const service = new AttendanceService({
    client: { usuario: people, asistencia: attendance },
  } as unknown as PrismaService);
  const from = '2026-07-01';
  const to = '2026-07-06';
  const person = {
    id: 'U-1', dni: '70000030', nombre_completo: 'Pérez Luna, Ana',
    nombres: 'Ana', apellido_paterno: 'Pérez', apellido_materno: 'Luna', condicion: 'NOMBRADO', cargo: 'DOCENTE',
  };
  const regularMark = {
    usuario: person, tipo: 'entrada', fecha_hora_marca: new Date(2026, 6, 2, 13), observacion: 'lleg??',
    estado_auditoria: 'editado',
  };
  const visitorMark = {
    usuario: { dni: 'VISIT000', nombre_completo: 'Visitante Único', condicion: null, cargo: null },
    tipo: 'salida', fecha_hora_marca: new Date(2026, 6, 5, 17), observacion: null, estado_auditoria: 'borrado',
  };

  beforeEach(() => jest.resetAllMocks());

  it('UT-13 rechaza el período invertido antes de consultar el padrón', async () => {
    await expect(service.getReports('2026-07-07', '2026-07-05')).rejects.toBeInstanceOf(BadRequestException);
    expect(people.findMany).not.toHaveBeenCalled();
  });

  it('UT-14 rechaza un período de 120 días antes de consultar el padrón', async () => {
    people.findMany.mockResolvedValue([]);

    await expect(service.getReports('2026-01-01', '2026-05-01')).rejects.toBeInstanceOf(BadRequestException);
    expect(people.findMany).not.toHaveBeenCalled();
  });

  it('UT-15 consulta con límites inclusivos y excluye marcas borradas', async () => {
    people.findMany.mockResolvedValue([]);

    await expect(service.getReports('2026-07-01T12:00:00', '2026-07-05T12:00:00')).resolves.toEqual([]);
    expect(people.findMany).toHaveBeenCalledWith(expect.objectContaining({
      include: {
        asistencias: expect.objectContaining({
          where: {
            fecha_hora_marca: {
              gte: new Date(2026, 6, 1, 12),
              lte: new Date(2026, 6, 5, 23, 59, 59, 999),
            },
            estado_auditoria: { not: 'borrado' },
          },
        }),
      },
    }));
  });

  it('combina búsqueda y rol, y cuenta solo las marcas del intervalo semanal solicitado', async () => {
    people.findMany.mockResolvedValue([
      { ...person, asistencias: [regularMark, visitorMark, { ...regularMark, fecha_hora_marca: new Date(2026, 6, 3, 13) }] },
      { id: 'U-2', asistencias: [] },
    ]);

    const result = await service.getReports(from, to, '  ANA  ', 'todos', 'usuario', 'true', '4', '5');

    expect(result).toEqual([{ user_id: person.id, full_name: person.nombre_completo, total_entradas: 2, total_salidas: 0 }]);
    expect(people.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        NOT: [{ dni: '00000000' }, { dni: { startsWith: 'VISIT' } }, { dni: 'VISIT000' }],
        AND: [{ OR: expect.arrayContaining([{ nombres: { contains: 'ana' } }, { dni: { contains: 'ana' } }]) }],
      },
    }));
  });

  it('admite un filtro de días que cruza el domingo y aplica el tipo en la consulta', async () => {
    people.findMany.mockResolvedValue([{ ...person, asistencias: [visitorMark, { ...visitorMark, fecha_hora_marca: regularMark.fecha_hora_marca }] }]);

    const result = await service.getReports(from, to, undefined, 'salida', 'visitante', 'true', '7', '1');

    expect(result).toMatchObject([{ total_entradas: 0, total_salidas: 1 }]);
    expect(people.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { OR: [{ dni: { startsWith: 'VISIT' } }, { dni: 'VISIT000' }] },
      include: { asistencias: expect.objectContaining({ where: expect.objectContaining({ tipo: 'salida' }) }) },
    }));
  });

  it('devuelve estadísticas por tipo, sede y personas distintas a partir de marcas vigentes', async () => {
    attendance.groupBy
      .mockResolvedValueOnce([{ tipo: 'entrada', _count: { _all: 3 } }, { tipo: 'salida', _count: { _all: 1 } }])
      .mockResolvedValueOnce([{ sede_id: 'S1', _count: { _all: 4 } }]);
    attendance.findMany.mockResolvedValue([{ usuario_id: 'U1' }, { usuario_id: 'U2' }]);

    await expect(service.getAttendanceStats(from, to)).resolves.toEqual({
      startDate: from, endDate: to, total_marcas: 4, usuarios_con_marcas: 2,
      por_tipo: [{ tipo: 'entrada', total: 3 }, { tipo: 'salida', total: 1 }],
      por_sede: [{ sede_id: 'S1', total: 4 }],
    });
    expect(attendance.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ estado_auditoria: { not: 'borrado' } }),
      distinct: ['usuario_id'],
    }));
  });

  it('exporta una fila XLSX por persona y registra horas de entrada en su día, con observaciones sin repetir', async () => {
    const output = captureXlsx();
    const secondEntry = { ...regularMark, fecha_hora_marca: new Date(2026, 6, 3, 13) };
    const exit = { ...regularMark, tipo: 'salida', fecha_hora_marca: new Date(2026, 6, 4, 17) };
    attendance.findMany.mockResolvedValue([regularMark, secondEntry, exit, { ...visitorMark, estado_auditoria: 'normal' }]);

    await service.generateExcelReport({ startDate: from, endDate: to }, output.response);
    const sheet = (await output.read()).getWorksheet('Control de Personal');
    const july2 = new Date(2026, 6, 2, 13).toLocaleTimeString('es-PE', {
      timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', hour12: true,
    }).toLowerCase();

    expect(sheet.rowCount).toBe(7);
    expect(sheet.getCell('B6').value).toBe('Pérez Luna');
    expect(sheet.getCell('C6').value).toBe('Ana');
    expect(sheet.getCell('H6').value).toBe(july2);
    expect(sheet.getCell('I6').value).toBe(july2);
    expect(sheet.getCell('J6').value).toBeNull();
    expect(sheet.getCell('M6').value).toBe('Llegó');
    expect(sheet.getCell('D7').value).toBe('VISITANTE');
    expect(attendance.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ estado_auditoria: { not: 'borrado' } }),
    }));
  });

  it('exporta registros entregados por el cliente cuando el reporte usa esa fuente', async () => {
    const output = captureXlsx();
    const local = {
      id_local: 'LOCAL-01', dni: '70000042', name: 'Rojas Vega, Julia', type: 'entrada',
      registered_at: '2026-07-03T13:00:00Z', observacion: 'Solo local',
    };

    await service.generateExcelReport({ startDate: from, endDate: to }, output.response, [local]);
    const sheet = (await output.read()).getWorksheet('Control de Personal');

    expect(sheet.rowCount).toBe(6);
    expect(sheet.getCell('C6').value).toBe('Julia');
    expect(sheet.getCell('M6').value).toBe('Solo local');
    expect(attendance.findMany).not.toHaveBeenCalled();
  });

  it('exporta por tipo y persona, restringiendo por día antes de escribir el XLSX', async () => {
    const output = captureXlsx();
    const minor = { ...regularMark, usuario: { dni: '00000000', nombre_completo: 'Persona de Prueba' } };
    attendance.findMany.mockResolvedValue([minor, { ...minor, fecha_hora_marca: visitorMark.fecha_hora_marca }]);

    await service.generateExcelReport({
      startDate: from, endDate: to, filterType: 'entrada', filterRole: 'menor', search: '  PRUEBA ',
      applyDayFilter: 'true', startDayOfWeek: '4', endDayOfWeek: '4',
    }, output.response);
    const sheet = (await output.read()).getWorksheet('Control de Personal');

    expect(sheet.getCell('H6').value).toEqual(expect.any(String));
    expect(sheet.getCell('K6').value).toBeNull();
    expect(attendance.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        tipo: 'entrada',
        usuario: { dni: '00000000', AND: [{ OR: [{ dni: { contains: 'prueba' } }, { nombre_completo: { contains: 'prueba' } }] }] },
      }),
    }));
  });

  it('incluye los estados de auditoría borrado, editado y nuevo en el XLSX de auditoría', async () => {
    const output = captureXlsx();
    attendance.findMany.mockResolvedValue([regularMark, visitorMark, { ...regularMark, estado_auditoria: 'nuevo' }]);

    await service.generateAuditExcelReport({ startDate: from, endDate: to, search: '  Ana ' }, output.response);
    const sheet = (await output.read()).getWorksheet('Auditoría Asistencia');

    expect(sheet.getCell('H5').value).toBe('EDITADO');
    expect(sheet.getCell('H6').value).toBe('BORRADO');
    expect(sheet.getCell('H7').value).toBe('NUEVO');
    expect(sheet.getCell('D6').value).toBe('VISITANTE');
    expect(attendance.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        usuario: { OR: [{ dni: { contains: 'ana' } }, { nombre_completo: { contains: 'ana' } }] },
      }),
    }));
    expect(attendance.findMany.mock.calls[0][0].where).not.toHaveProperty('estado_auditoria');
  });

  it('genera un PDF detallado paginado para un lote de marcas locales', async () => {
    const local = Array.from({ length: 42 }, (_, index) => ({
      id_local: 'LOCAL-' + index,
      dni: index % 3 === 0 ? '00000000' : index % 3 === 1 ? 'VISIT000' : '70000030',
      name: index % 2 === 0 ? 'Pérez Luna, Ana' : 'Visitante Prueba',
      type: index % 2 === 0 ? 'entrada' : 'salida',
      registered_at: index < 41 ? '2026-07-02T13:00:00Z' : '2026-07-10T13:00:00Z',
      observacion: 'Línea uno\nLínea dos',
    }));
    const document = await service.generatePdfDocument({ startDate: from, endDate: '2026-07-10', type: 'detallado' }, local);
    const chunks: Buffer[] = [];
    document.on('data', (chunk) => chunks.push(chunk));
    const end = once(document, 'end');
    document.end();
    await end;
    const pdf = Buffer.concat(chunks).toString('latin1');

    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf.match(/\/Type \/Page\b/g)?.length).toBeGreaterThan(1);
    expect(attendance.findMany).not.toHaveBeenCalled();
  });
});
