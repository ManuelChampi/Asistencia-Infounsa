import { Test, TestingModule } from '@nestjs/testing';
import { StatsGateway } from './stats.gateway';
import { PrismaService } from '../../common/database/prisma/prisma.service';
import { Socket, Server } from 'socket.io';

describe('Pruebas Unitarias: StatsGateway', () => {
  let gateway: StatsGateway;
  let prisma: PrismaService;

  // Mock de sockets y del servidor Socket.io
  let mockSocket: Partial<Socket>;
  let mockServer: Partial<Server>;

  const mockPrismaService = {
    client: {
      adminAttendance: {
        count: jest.fn(),
        findMany: jest.fn(),
      },
      adminUser: {
        count: jest.fn(),
      },
    },
  };

  beforeEach(async () => {
    // Usamos los temporizadores falsos de Jest para controlar los setInterval
    jest.useFakeTimers();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StatsGateway,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    gateway = module.get<StatsGateway>(StatsGateway);
    prisma = module.get<PrismaService>(PrismaService);

    // Inicializamos las simulaciones de sockets
    mockSocket = {
      id: 'socket-cliente-123',
      emit: jest.fn(),
    };

    mockServer = {
      emit: jest.fn(),
    };

    // Asignamos el servidor mockeado al decorator @WebSocketServer()
    gateway.server = mockServer as Server;

    // Valores por defecto exitosos para Prisma
    mockPrismaService.client.adminAttendance.count.mockResolvedValue(10);
    mockPrismaService.client.adminUser.count.mockResolvedValue(50);
    mockPrismaService.client.adminAttendance.findMany.mockResolvedValue([]);

    jest.clearAllMocks();
  });

  afterEach(() => {
    // Limpiamos los temporizadores al terminar cada test
    jest.useRealTimers();
  });

  it('debería estar definido', () => {
    expect(gateway).toBeDefined();
  });

  // --- 1. FLUJO DE CONEXIÓN ---
  describe('handleConnection', () => {
    it('debería aumentar el contador de clientes, emitir KPIs iniciales e inicializar el intervalo de broadcast', async () => {
      const spyEmitKpis = jest.spyOn(gateway as any, 'emitKpisToClient').mockResolvedValue(null);
      const spyBroadcast = jest.spyOn(gateway, 'broadcastKpis').mockResolvedValue(null);

      gateway.handleConnection(mockSocket as Socket);

      expect((gateway as any).connectedClients).toBe(1);
      expect(spyEmitKpis).toHaveBeenCalledWith(mockSocket);
      expect((gateway as any).broadcastInterval).not.toBeNull();

      // Adelantamos el reloj 30 segundos en el entorno controlado de pruebas
      jest.advanceTimersByTime(30000);
      expect(spyBroadcast).toHaveBeenCalled();
    });
  });

  // --- 2. FLUJO DE DESCONEXIÓN ---
  describe('handleDisconnect', () => {
    it('debería disminuir los clientes y limpiar el intervalo si el contador llega a cero', () => {
      // Forzamos un estado previo con 1 cliente e intervalo activo
      (gateway as any).connectedClients = 1;
      (gateway as any).broadcastInterval = setInterval(() => {}, 30000);

      gateway.handleDisconnect(mockSocket as Socket);

      expect((gateway as any).connectedClients).toBe(0);
      expect((gateway as any).broadcastInterval).toBeNull();
    });
  });

  // --- 3. SUSCRIPCIONES A MENSAJES (EVENTOS) ---
  describe('handleKpiRequest', () => {
    it('debería procesar la petición manual del cliente emitiéndole los KPIs actualizados', () => {
      const spyEmitKpis = jest.spyOn(gateway as any, 'emitKpisToClient').mockResolvedValue(null);

      gateway.handleKpiRequest(mockSocket as Socket);

      expect(spyEmitKpis).toHaveBeenCalledWith(mockSocket);
    });
  });

  // --- 4. CONSULTA Y CONTROL DE ERRORES (Manejo del Catch) ---
  describe('emitKpisToClient - Manejo de Errores', () => {
    it('debería emitir un payload con ceros y error controlado si Prisma falla', async () => {
      // Forzamos a Prisma a arrojar una excepción catastrófica de conexión
      mockPrismaService.client.adminUser.count.mockRejectedValue(new Error('DB_CONN_ERROR'));

      await (gateway as any).emitKpisToClient(mockSocket as Socket);

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'iis:kpis',
        expect.objectContaining({
          totalAttendanceToday: 0,
          syncPending: 0,
          error: 'No se pudieron obtener datos en tiempo real',
        }),
      );
    });
  });

  // --- 5. BROADCAST GENERAL ---
  describe('broadcastKpis', () => {
    it('debería cancelar el envío masivo si no hay ningún cliente conectado', async () => {
      (gateway as any).connectedClients = 0;
      const spyQuery = jest.spyOn(gateway as any, 'queryKpis');

      await gateway.broadcastKpis();

      expect(spyQuery).not.toHaveBeenCalled();
      expect(mockServer.emit).not.toHaveBeenCalled();
    });

    it('debería enviar KPIs a todo el servidor si hay clientes escuchando', async () => {
      (gateway as any).connectedClients = 2;
      
      // Simulamos respuesta estructurada para queryKpis
      mockPrismaService.client.adminAttendance.count.mockResolvedValueOnce(5); // today
      mockPrismaService.client.adminAttendance.count.mockResolvedValueOnce(2); // pending
      mockPrismaService.client.adminAttendance.findMany.mockResolvedValueOnce([]); // sedes
      mockPrismaService.client.adminUser.count.mockResolvedValueOnce(100); // totalUsers
      mockPrismaService.client.adminAttendance.findMany.mockResolvedValueOnce([]); // weekly

      await gateway.broadcastKpis();

      expect(mockServer.emit).toHaveBeenCalledWith(
        'iis:kpis',
        expect.objectContaining({
          totalAttendanceToday: 5,
          syncPending: 2,
          totalUsers: 100,
        }),
      );
    });
  });
});
