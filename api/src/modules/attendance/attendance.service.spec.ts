import { AttendanceService } from './attendance.service';
import { PrismaService } from '../../common/database/prisma/prisma.service';
import { BadRequestException } from '@nestjs/common';
import { SyncAttendanceDto } from './dto/sync-attendance.dto';

describe('Pruebas Unitarias: AttendanceService', () => {
  const mockPrismaService = {
    client: {
      asistencia: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        groupBy: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
      },
      sede: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
      },
      terminal: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      usuario: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
      },
      $transaction: jest.fn(),
    },
  };

  const service = new AttendanceService(mockPrismaService as unknown as PrismaService);
  const { asistencia, sede, terminal, usuario, $transaction } = mockPrismaService.client;

  beforeEach(() => {
    jest.resetAllMocks();
    $transaction.mockImplementation((callback) => callback(mockPrismaService.client));
  });

  it('debería estar definido', () => {
    expect(service).toBeDefined();
  });

  // --- 1. MÉTODO: parseReportRange (Validaciones de Fechas) ---
  describe('parseReportRange (Reglas de negocio de fechas)', () => {
    it('debería lanzar BadRequestException si faltan las fechas', () => {
      expect(() => (service as any).parseReportRange('', '')).toThrow(BadRequestException);
    });

    it('debería lanzar BadRequestException si las fechas son inválidas', () => {
      expect(() => (service as any).parseReportRange('fecha-invalida', '2026-07-05')).toThrow(BadRequestException);
    });

    it('debería lanzar BadRequestException si startDate es posterior a endDate', () => {
      expect(() => (service as any).parseReportRange('2026-07-10', '2026-07-05')).toThrow(BadRequestException);
    });

    it('debería lanzar BadRequestException si el rango excede los 90 días', () => {
      expect(() => (service as any).parseReportRange('2026-01-01', '2026-05-01')).toThrow(BadRequestException);
    });

    it('debería retornar objetos Date válidos si pasa los filtros', () => {
      const result = (service as any).parseReportRange('2026-07-01', '2026-07-05');
      expect(result.start).toBeInstanceOf(Date);
      expect(result.end).toBeInstanceOf(Date);
    });
  });

  // --- 2. MÉTODO: register ---
  describe('register (Registro Individual)', () => {
    const mockData = {
      usuario_id: 'USR-1',
      terminal_id: 'TERM-1',
      sede_id: 'SEDE-1',
      fecha_hora_marca: '2026-07-05T12:00:00Z',
      id_operacion_local: 'OP-100',
    };

    it('debería retornar el registro existente con la bandera duplicated si ya existe el ID operacional', async () => {
      mockPrismaService.client.asistencia.findUnique.mockResolvedValue({ id: 'ASIS-9', id_operacion_local: 'OP-100' });

      const result = await service.register(mockData);

      expect(result).toHaveProperty('duplicated', true);
      expect(mockPrismaService.client.asistencia.create).not.toHaveBeenCalled();
    });

    it('debería lanzar BadRequestException si la sede no existe', async () => {
      mockPrismaService.client.asistencia.findUnique.mockResolvedValue(null);
      mockPrismaService.client.sede.findUnique.mockResolvedValue(null);

      await expect(service.register(mockData)).rejects.toThrow(
        new BadRequestException('La sede con ID SEDE-1 no existe.'),
      );
    });

    it('UT-11 rechaza la marcación cuando el terminal no pertenece a la sede', async () => {
      mockPrismaService.client.asistencia.findUnique.mockResolvedValue(null);
      mockPrismaService.client.sede.findUnique.mockResolvedValue({ id: 'SEDE-1' });
      mockPrismaService.client.terminal.findUnique.mockResolvedValue({ id: 'TERM-1', sede_id: 'OTRA-SEDE' });

      await expect(service.register(mockData)).rejects.toThrow(BadRequestException);
      expect(asistencia.create).not.toHaveBeenCalled();
    });

    it('UT-10 crea una entrada con el ID de operación si todos los datos son válidos', async () => {
      mockPrismaService.client.asistencia.findUnique.mockResolvedValue(null);
      mockPrismaService.client.sede.findUnique.mockResolvedValue({ id: 'SEDE-1' });
      mockPrismaService.client.terminal.findUnique.mockResolvedValue({ id: 'TERM-1', sede_id: 'SEDE-1' });
      mockPrismaService.client.usuario.findUnique.mockResolvedValue({ id: 'USR-1' });
      mockPrismaService.client.asistencia.create.mockResolvedValue({ id: 'NUEVA-ASISTENCIA' });

      const result = await service.register(mockData);

      expect(result).toEqual({ id: 'NUEVA-ASISTENCIA' });
      expect(asistencia.create).toHaveBeenCalledWith({
        data: {
          usuario_id: 'USR-1', terminal_id: 'TERM-1', sede_id: 'SEDE-1', id_operacion_local: 'OP-100',
          fecha_hora_marca: new Date('2026-07-05T12:00:00Z'), tipo: 'entrada', observacion: undefined,
        },
      });
    });

    it('rechaza una marcación individual si la persona no existe', async () => {
      sede.findUnique.mockResolvedValue({ id: 'SEDE-1' });
      terminal.findUnique.mockResolvedValue({ id: 'TERM-1', sede_id: 'SEDE-1' });
      usuario.findUnique.mockResolvedValue(null);

      await expect(service.register(mockData)).rejects.toThrow(BadRequestException);
      expect(asistencia.create).not.toHaveBeenCalled();
    });
  });

  // --- 3. MÉTODO: getReports ---
  describe('getReports', () => {
    it('debería mapear correctamente los conteos de entradas y salidas ordenados', async () => {
      mockPrismaService.client.usuario.findMany.mockResolvedValue([
        {
          id: 'U1',
          nombre_completo: 'Alba Juan',
          asistencias: [{ tipo: 'entrada' }, { tipo: 'entrada' }, { tipo: 'salida' }],
        },
      ]);

      const result = await service.getReports('2026-07-01', '2026-07-05');

      expect(result[0]).toEqual({
        user_id: 'U1',
        full_name: 'Alba Juan',
        total_entradas: 2,
        total_salidas: 1,
      });
    });
  });

  // --- 4. MÉTODO: generatePdfStream ---
  describe('generatePdfStream', () => {
    it('debería generar un buffer PDF con su respectivo contentType', async () => {
      mockPrismaService.client.asistencia.findMany.mockResolvedValue([
        {
          id: 'A1',
          fecha_hora_marca: new Date('2026-07-05T08:00:00Z'),
          tipo: 'entrada',
          observacion: 'ninguna',
          usuario: {
            id: 'U1',
            dni: '12345678',
            nombre_completo: 'Test, User',
            apellido_paterno: 'Test',
            apellido_materno: 'User',
            nombres: 'Prueba',
          }
        }
      ]);

      const result = await service.generatePdfStream({ startDate: '2026-07-01', endDate: '2026-07-05' });

      expect(result.contentType).toBe('application/pdf');
      expect(result.data).toBeInstanceOf(Buffer);
    });
  });

  // --- 5. MÉTODO: syncLote (Sincronización Masiva) ---
  describe('syncLote', () => {
    const mockPayload: SyncAttendanceDto = {
      terminal_id: 'T1',
      sede_id: 'S1',
      registros: [
        {
          id_operacion_local: 'LOTE-1',
          usuario_id: 'U1',
          tipo: 'entrada',
          fecha_hora_marca: '2026-07-05T08:00:00Z',
          es_menor_manual: false,
        },
      ],
    };

    beforeEach(() => {
      sede.findUnique.mockResolvedValue({ id: 'S1' });
      terminal.findUnique.mockResolvedValue({ id: 'T1', sede_id: 'S1', estado: true });
      usuario.findUnique.mockImplementation(async ({ where }) => {
        if (where.dni === '00000000') return { id: 'USR-MENOR-GENERICO' };
        if (where.dni === 'VISIT000') return { id: 'USR-VISITANTE-GENERICO' };
        return where.id === 'U1' ? { id: 'U1' } : null;
      });
    });

    it('debería lanzar BadRequestException si es menor manual y el nombre tiene menos de 3 caracteres', async () => {
      const payloadConMenorInvalido: SyncAttendanceDto = {
        ...mockPayload,
        registros: [
          {
            id_operacion_local: 'LOTE-2',
            usuario_id: null,
            tipo: 'entrada',
            fecha_hora_marca: '2026-07-05T08:00:00Z',
            es_menor_manual: true,
            datos_menor: { nombre_completo: 'Ab' }, // < 3 caracteres
          },
        ],
      };

      await expect(service.syncLote(payloadConMenorInvalido)).rejects.toThrow(BadRequestException);
    });

    it('UT-12 confirma el reintento sin crear una fila adicional y conserva fecha y tipo', async () => {
      const existing = {
        id: 'EXISTE', tipo: 'entrada', fecha_hora_marca: new Date('2026-07-05T08:00:00Z'),
      };
      asistencia.findUnique.mockResolvedValue(existing);

      const result = await service.syncLote(mockPayload);

      expect(result).toEqual({
        success: true, processed_local_ids: ['LOTE-1'], stats: { recibidos: 1, insertados: 0, omitidosPorDuplicado: 1 },
      });
      expect(asistencia.create).not.toHaveBeenCalled();
      expect(asistencia.update).toHaveBeenCalledWith({
        where: { id_operacion_local: 'LOTE-1' },
        data: { tipo: existing.tipo, fecha_hora_marca: existing.fecha_hora_marca, observacion: null, estado_auditoria: 'normal' },
      });
    });

    it('registra una sede y un terminal nuevos al sincronizar el primer lote', async () => {
      sede.findUnique.mockResolvedValue(null);
      sede.findFirst.mockResolvedValue(null);
      sede.create.mockResolvedValue({ id: 'S1' });
      terminal.findUnique.mockResolvedValue(null);
      terminal.create.mockResolvedValue({ id: 'T1', sede_id: 'S1', estado: true });

      await expect(service.syncLote(mockPayload)).resolves.toEqual({
        success: true, processed_local_ids: ['LOTE-1'], stats: { recibidos: 1, insertados: 1, omitidosPorDuplicado: 0 },
      });
      expect(sede.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ id: 'S1', estado: true }) }));
      expect(terminal.create).toHaveBeenCalledWith({ data: { id: 'T1', sede_id: 'S1', estado: true } });
      expect(asistencia.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ id_operacion_local: 'LOTE-1', usuario_id: 'U1', terminal_id: 'T1', sede_id: 'S1' }),
      }));
    });

    it('reactiva el terminal y crea los usuarios de contingencia antes de guardar el lote', async () => {
      terminal.findUnique.mockResolvedValue({ id: 'T1', sede_id: 'S1', estado: false });
      usuario.findUnique.mockResolvedValue(null);
      usuario.create.mockResolvedValueOnce({ id: 'USR-MENOR-GENERICO' }).mockResolvedValueOnce({ id: 'USR-VISITANTE-GENERICO' });
      const minor = { ...mockPayload.registros[0], usuario_id: null, es_menor_manual: true, datos_menor: { nombre_completo: 'Ana' } };
      const visitor = {
        ...mockPayload.registros[0], id_operacion_local: 'LOTE-2', usuario_id: null,
        visitante_nombre: ' Persona de prueba ', visitante_motivo: ' Cita ', visitante_observacion: ' Pendiente ',
      };

      const result = await service.syncLote({ ...mockPayload, registros: [minor, visitor] });

      expect(terminal.update).toHaveBeenCalledWith({ where: { id: 'T1' }, data: { estado: true } });
      expect(usuario.create).toHaveBeenCalledTimes(2);
      expect(result.processed_local_ids).toEqual(['LOTE-1', 'LOTE-2']);
      expect(asistencia.create).toHaveBeenNthCalledWith(1, expect.objectContaining({
        data: expect.objectContaining({ usuario_id: 'USR-MENOR-GENERICO', observacion: 'Menor - Sin Doc. | Nombre digitado: ANA' }),
      }));
      expect(asistencia.create).toHaveBeenNthCalledWith(2, expect.objectContaining({
        data: expect.objectContaining({
          usuario_id: 'USR-VISITANTE-GENERICO',
          observacion: expect.stringMatching(/Persona de prueba.*Cita.*Pendiente/),
        }),
      }));
    });

    it('resuelve por DNI el identificador de una marca originada en otra terminal', async () => {
      usuario.findUnique
        .mockResolvedValueOnce({ id: 'menor' }).mockResolvedValueOnce({ id: 'visitante' })
        .mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'persona-central' });
      const registered = { ...mockPayload.registros[0], usuario_id: 'usr-70000021', dni: '70000021' };

      await service.syncLote({ ...mockPayload, registros: [registered] });

      expect(usuario.findUnique).toHaveBeenLastCalledWith({ where: { dni: '70000021' } });
      expect(asistencia.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ usuario_id: 'persona-central' }),
      }));
    });

    it.each([false, true])('asocia un DNI nuevo incluso si otra operación lo registra primero (%s)', async (concurrentRegistration) => {
      const registered = { ...mockPayload.registros[0], usuario_id: '', dni: '70000022', nombre: 'Persona Nueva' };
      if (concurrentRegistration) {
        usuario.create.mockRejectedValueOnce(new Error('Registro concurrente simulado'));
        usuario.findFirst.mockResolvedValueOnce({ id: 'persona-existente' });
      } else {
        usuario.create.mockResolvedValueOnce({ id: 'usr-70000022' });
      }

      await service.syncLote({ ...mockPayload, registros: [registered] });

      expect(usuario.create).toHaveBeenCalledWith({
        data: { id: 'usr-70000022', dni: '70000022', nombre_completo: 'Persona Nueva', estado: true },
      });
      expect(asistencia.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ usuario_id: concurrentRegistration ? 'persona-existente' : 'usr-70000022' }),
      }));
    });

    it('conserva una marca sin documento ni nombre en la cuenta de visita genérica', async () => {
      const registered = { ...mockPayload.registros[0], usuario_id: ' ', dni: '' };

      await service.syncLote({ ...mockPayload, registros: [registered] });

      expect(asistencia.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ usuario_id: 'USR-VISITANTE-GENERICO', observacion: 'Visitante DNI: Sin DNI' }),
      }));
    });
  });

  describe('auditoría y recuperación de marcaciones', () => {
    const timestamp = '2026-07-05T12:00:00.000Z';
    const saved = { id: 'A1', tipo: 'entrada', fecha_hora_marca: new Date(timestamp), observacion: 'Original' };

    it('recupera las marcas vigentes con su ID local y estado sincronizado', async () => {
      asistencia.findMany.mockResolvedValue([
        { ...saved, id_operacion_local: 'OP-1', usuario_id: 'U1', usuario: { dni: '70000001', nombre_completo: 'Persona Prueba' } },
        { ...saved, id_operacion_local: 'OP-2', usuario_id: null, usuario: null },
      ]);

      const result = await service.pullSyncedMarks(2);

      expect(asistencia.findMany).toHaveBeenCalledWith(expect.objectContaining({
        take: 2, where: { estado_auditoria: { not: 'borrado' } }, orderBy: { fecha_hora_marca: 'desc' },
      }));
      expect(result).toEqual([
        expect.objectContaining({
          local_id: 'OP-1', dni: '70000001', nombre: 'Persona Prueba', tipo_marca: 'entrada', fecha_hora: timestamp,
          sync_status: 'Sincronizado',
        }),
        expect.objectContaining({ local_id: 'OP-2', dni: '00000000', nombre: 'Usuario' }),
      ]);
    });

    it('edita por ID local y conserva los campos que no se cambian', async () => {
      asistencia.findFirst.mockResolvedValue(saved);
      asistencia.update.mockResolvedValue({ ...saved, tipo: 'salida' });

      await expect(service.updateLog('OP-1', { tipo: 'salida' })).resolves.toMatchObject({ id: 'A1', tipo: 'salida' });
      expect(asistencia.findFirst).toHaveBeenCalledWith({ where: { OR: [{ id: 'OP-1' }, { id_operacion_local: 'OP-1' }] } });
      expect(asistencia.update).toHaveBeenCalledWith({
        where: { id: 'A1' },
        data: { tipo: 'salida', fecha_hora_marca: new Date(timestamp), observacion: 'Original', estado_auditoria: 'editado' },
      });
    });

    it('marca como borrada la asistencia existente y rechaza operaciones sobre otro ID', async () => {
      asistencia.findFirst.mockResolvedValueOnce(saved).mockResolvedValue(null);

      await service.deleteLog('A1');
      await expect(service.deleteLog('ausente')).rejects.toThrow(BadRequestException);
      await expect(service.updateLog('ausente', {})).rejects.toThrow(BadRequestException);
      expect(asistencia.update).toHaveBeenCalledTimes(1);
      expect(asistencia.update).toHaveBeenCalledWith({ where: { id: 'A1' }, data: { estado_auditoria: 'borrado' } });
    });

    it('solo registra manualmente un DNI existente y marca la operación como nueva', async () => {
      usuario.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'U1' });
      const manual = { dni: '70000001', tipo: 'salida', fecha_hora_marca: timestamp, sede_id: 'S1', terminal_id: 'T1' };

      await expect(service.createManualLog(manual)).rejects.toThrow(BadRequestException);
      await service.createManualLog(manual);

      expect(asistencia.create).toHaveBeenCalledTimes(1);
      expect(asistencia.create).toHaveBeenCalledWith({
        data: {
          id_operacion_local: expect.stringMatching(/^manual-/), usuario_id: 'U1', sede_id: 'S1', terminal_id: 'T1',
          tipo: 'salida', fecha_hora_marca: new Date(timestamp), observacion: 'Ingreso manual por administrador', estado_auditoria: 'nuevo',
        },
      });
    });
  });
});
