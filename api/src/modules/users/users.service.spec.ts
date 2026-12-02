import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../common/database/prisma/prisma.service';
import { UsersService } from './users.service';

describe('UsersService', () => {
  const accounts = { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() };
  const people = { findMany: jest.fn() };
  const service = new UsersService(
    { client: { adminUser: accounts, usuario: people } } as unknown as PrismaService,
  );
  const profile = {
    id: 7, username: 'operador_prueba', email: 'operador@example.test', full_name: 'Operador de Prueba', role_id: 2,
    status: 'activo', sede_id: 1,
  };
  const password = 'prueba-7';

  function mockSelectedProfile(repoMethod: jest.Mock) {
    repoMethod.mockImplementation(async ({ data, select }) => (
      Object.fromEntries(Object.keys(select).map((key) => [key, { ...profile, ...data }[key]]))
    ));
  }

  beforeEach(() => jest.resetAllMocks());

  it('UT-16 guarda un hash bcrypt y devuelve una proyección sin contraseña', async () => {
    mockSelectedProfile(accounts.create);

    const created = await service.create({
      username: profile.username, email: profile.email, full_name: profile.full_name, password,
    });

    const { data, select } = accounts.create.mock.calls[0][0];
    expect(password).toHaveLength(8);
    expect(data.password).not.toBe(password);
    await expect(bcrypt.compare(password, data.password)).resolves.toBe(true);
    expect(data).toMatchObject({ role_id: 2, sede_id: 1, status: 'activo' });
    expect(select).not.toHaveProperty('password');
    expect(created).toEqual(profile);
  });

  it('rechaza una contraseña por debajo de ocho caracteres útiles', async () => {
    await expect(service.create({ password: '1234567 ' })).rejects.toBeInstanceOf(BadRequestException);
    expect(accounts.create).not.toHaveBeenCalled();
  });

  it('lista cuentas administrativas sin pedir contraseñas al repositorio', async () => {
    accounts.findMany.mockResolvedValue([profile]);

    await expect(service.findAll()).resolves.toEqual([profile]);
    const { select, orderBy } = accounts.findMany.mock.calls[0][0];
    expect(select).not.toHaveProperty('password');
    expect(orderBy).toEqual({ id: 'asc' });
  });

  it('consulta únicamente personas activas para el padrón de la terminal', async () => {
    const person = { id: 'usr-prueba', dni: '70000001', estado: true };
    people.findMany.mockResolvedValue([person]);

    await expect(service.findAttendanceUsers()).resolves.toEqual([person]);
    expect(people.findMany).toHaveBeenCalledWith({
      where: { estado: true },
      orderBy: [{ apellido_paterno: 'asc' }, { apellido_materno: 'asc' }, { nombres: 'asc' }],
    });
  });

  it('devuelve el rol del perfil consultado y rechaza un ID ausente', async () => {
    accounts.findUnique.mockResolvedValueOnce({ ...profile, role: { name: 'operador' } }).mockResolvedValueOnce(null);

    await expect(service.findOne(7)).resolves.toEqual({ ...profile, role: 'operador' });
    await expect(service.findOne(999)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('actualiza el nombre conservando el hash cuando no se envía contraseña', async () => {
    const previousHash = 'hash-persistido';
    accounts.findUnique.mockResolvedValue({ ...profile, password: previousHash });
    mockSelectedProfile(accounts.update);

    const result = await service.update(7, { full_name: 'Operador Actualizado' });

    expect(accounts.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 7 }, data: expect.objectContaining({ full_name: 'Operador Actualizado', password: previousHash }),
    }));
    expect(result).toMatchObject({ full_name: 'Operador Actualizado' });
    expect(result).not.toHaveProperty('password');
  });

  it('rechaza la actualización cuando la cuenta no existe', async () => {
    accounts.findUnique.mockResolvedValue(null);

    await expect(service.update(7, { password })).rejects.toBeInstanceOf(NotFoundException);
    expect(accounts.update).not.toHaveBeenCalled();
  });

  it('rechaza una contraseña inválida al editar una cuenta existente', async () => {
    accounts.findUnique.mockResolvedValue(profile);

    await expect(service.update(7, { password: 'corta' })).rejects.toBeInstanceOf(BadRequestException);
    expect(accounts.update).not.toHaveBeenCalled();
  });

  it('registra la baja lógica de la cuenta', async () => {
    accounts.findUnique.mockResolvedValue(profile);

    await expect(service.remove(7)).resolves.toEqual({ deleted: true, id: 7 });
    expect(accounts.update).toHaveBeenCalledWith({ where: { id: 7 }, data: { status: 'eliminado' } });
  });
});
