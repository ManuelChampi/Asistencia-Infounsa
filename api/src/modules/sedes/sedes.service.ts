import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/database/prisma/prisma.service';

@Injectable()
export class SedesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    return this.prisma.client.adminSede.findMany({ orderBy: { id: 'asc' } });
  }

  async findOne(id: number) {
    const sede = await this.prisma.client.adminSede.findUnique({ where: { id } });
    if (!sede) {
      throw new NotFoundException(`Sede con ID ${id} no encontrada`);
    }
    return sede;
  }

  async create(data: { name: string; code: string; address?: string }) {
    return this.prisma.client.adminSede.create({
      data: {
        name: data.name,
        code: data.code,
        address: data.address,
      },
    });
  }

  async update(id: number, data: { name?: string; code?: string; address?: string }) {
    const current = await this.findOne(id);
    return this.prisma.client.adminSede.update({
      where: { id },
      data: {
        name: data.name ?? current.name,
        code: data.code ?? current.code,
        address: data.address !== undefined ? data.address : current.address,
      },
    });
  }

  async remove(id: number) {
    await this.findOne(id);
    await this.prisma.client.adminSede.delete({ where: { id } });
    return { deleted: true };
  }
}
