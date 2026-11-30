import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/database/prisma/prisma.service';

@Injectable()
export class TerminalsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    const syncTerminals = await this.prisma.client.terminal.findMany({
      include: {
        sede: true,
        _count: {
          select: { asistencias: true },
        },
      },
      orderBy: { id: 'asc' },
    });

    if (syncTerminals.length > 0) {
      return syncTerminals.map((t) => ({
        id: t.id,
        name: `Kiosco Terminal (${t.id})`,
        ip: t.id,
        sede: t.sede?.nombre || 'Sede Central',
        status: t.estado ? 'ACTIVE' : 'INACTIVE',
        total_asistencias: t._count.asistencias,
      }));
    }

    const adminTerminals = await this.prisma.client.adminTerminal.findMany({ orderBy: { id: 'asc' } });
    return adminTerminals.map((t) => ({
      id: t.code || String(t.id),
      name: t.name,
      ip: t.code || '127.0.0.1',
      status: t.status === 'activo' ? 'ACTIVE' : 'PENDING',
    }));
  }

  async findOne(id: number) {
    const terminal = await this.prisma.client.adminTerminal.findUnique({ where: { id } });
    if (!terminal) {
      throw new NotFoundException(`Terminal con ID ${id} no encontrado`);
    }
    return terminal;
  }

  async create(data: { name: string; code: string; status?: string }) {
    return this.prisma.client.adminTerminal.create({
      data: {
        name: data.name,
        code: data.code,
        status: data.status ?? 'activo',
      },
    });
  }

  async update(id: number, data: { name?: string; code?: string; status?: string }) {
    const current = await this.findOne(id);
    return this.prisma.client.adminTerminal.update({
      where: { id },
      data: {
        name: data.name ?? current.name,
        code: data.code ?? current.code,
        status: data.status ?? current.status,
      },
    });
  }

  async remove(id: number) {
    await this.findOne(id);
    await this.prisma.client.adminTerminal.delete({ where: { id } });
    return { deleted: true, id };
  }
}
