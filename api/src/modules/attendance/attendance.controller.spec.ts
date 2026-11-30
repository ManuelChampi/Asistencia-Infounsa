import { Test, TestingModule } from '@nestjs/testing';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { Response } from 'express';

describe('Pruebas Unitarias: AttendanceController', () => {
  let controller: AttendanceController;
  let service: AttendanceService;

  // Mock del Servicio (Simulador)
  const mockAttendanceService = {
    register: jest.fn(),
    syncLote: jest.fn(),
    getReports: jest.fn(),
    getAttendanceStats: jest.fn(),
    generatePdfStream: jest.fn(),
    generatePdfDocument: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AttendanceController],
      providers: [
        {
          provide: AttendanceService,
          useValue: mockAttendanceService,
        },
      ],
    }).compile();

    controller = module.get<AttendanceController>(AttendanceController);
    service = module.get<AttendanceService>(AttendanceService);
    
    jest.clearAllMocks(); 
  });

  it('debería estar definido', () => {
    expect(controller).toBeDefined();
  });

  // --- POST /attendance/register ---
  describe('register', () => {
    it('debería delegar el DTO de registro al servicio', async () => {
      const dto = {
        usuario_id: '123',
        terminal_id: 'T01',
        sede_id: 'S01',
        fecha_hora_marca: '2023-10-25T08:00:00Z',
        id_operacion_local: 'OP-001',
      };
      const expectedResult = { success: true };
      mockAttendanceService.register.mockResolvedValue(expectedResult);

      const result = await controller.register(dto);

      expect(service.register).toHaveBeenCalledWith(dto);
      expect(result).toEqual(expectedResult);
    });
  });

  // --- POST /attendance/sync ---
  describe('sync', () => {
    it('debería delegar el DTO de sincronización por lote al servicio', async () => {
      const syncDto = { records: [] }; 
      const expectedResult = { synced: 5 };
      mockAttendanceService.syncLote.mockResolvedValue(expectedResult);

      const result = await controller.sync(syncDto as any);

      expect(service.syncLote).toHaveBeenCalledWith(syncDto);
      expect(result).toEqual(expectedResult);
    });
  });

  // --- GET /attendance/report ---
  describe('getReport', () => {
    it('debería recibir el objeto query y extraer los parámetros para el servicio', async () => {
      const queryDto = { startDate: '2023-10-01', endDate: '2023-10-31' };
      const expectedReport = [{ id: 1, usuario_id: '123' }];
      mockAttendanceService.getReports.mockResolvedValue(expectedReport);

      const result = await controller.getReport(queryDto);

      expect(service.getReports).toHaveBeenCalledWith(queryDto.startDate, queryDto.endDate);
      expect(result).toEqual(expectedReport);
    });
  });

  // --- GET /attendance/stats ---
  describe('getStats', () => {
    it('debería llamar al servicio para obtener estadísticas de asistencia', async () => {
      const queryDto = { startDate: '2023-10-01', endDate: '2023-10-31' };
      const expectedStats = { porcentajeAsistencia: 92 };
      mockAttendanceService.getAttendanceStats.mockResolvedValue(expectedStats);

      const result = await controller.getStats(queryDto);

      expect(service.getAttendanceStats).toHaveBeenCalledWith(queryDto.startDate, queryDto.endDate);
      expect(result).toEqual(expectedStats);
    });
  });

  // --- GET /attendance/report/pdf ---
  describe('getReportPdf', () => {
    it('debería construir el archivo PDF configurando la respuesta HTTP', async () => {
      const queryDto = { startDate: '2023-10-01', endDate: '2023-10-31' } as any;
      const mockPdfDoc = {
        pipe: jest.fn().mockReturnThis(),
        end: jest.fn(),
      };
      mockAttendanceService.generatePdfDocument.mockResolvedValue(mockPdfDoc);

      const mockRes = {
        setHeader: jest.fn(),
      } as unknown as Response;

      await controller.getReportPdf(queryDto, mockRes);

      expect(service.generatePdfDocument).toHaveBeenCalledWith(queryDto);
      expect(mockRes.setHeader).toHaveBeenCalledWith('Content-Type', 'application/pdf');
      expect(mockRes.setHeader).toHaveBeenCalledWith('Content-Disposition', 'attachment; filename=reporte-asistencia.pdf');
      expect(mockPdfDoc.pipe).toHaveBeenCalledWith(mockRes);
      expect(mockPdfDoc.end).toHaveBeenCalled();
    });
  });
});