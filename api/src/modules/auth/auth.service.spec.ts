import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../common/database/prisma/prisma.service';
import { AuthService } from './auth.service';

jest.mock('bcrypt', () => ({ compare: jest.fn(), hash: jest.fn() }));

describe('AuthService', () => {
  const credentials = { username: 'operador_prueba', password: 'solo-para-pruebas' };
  const activeUser = {
    id: 12,
    username: credentials.username,
    password: 'hash-de-prueba',
    full_name: 'Operador de Prueba',
    role_id: 2,
    role: { name: 'operador' },
    status: 'activo',
  };
  const registration = {
    ...credentials,
    email: 'operador@example.test',
    fullName: 'Operador de Prueba',
  };

  const accounts = { findUnique: jest.fn(), create: jest.fn() };
  const jwt = { sign: jest.fn(), verify: jest.fn() };
  const compare = jest.mocked(bcrypt.compare);
  const hash = jest.mocked(bcrypt.hash);
  const service = new AuthService(
    { client: { adminUser: accounts } } as unknown as PrismaService,
    jwt as unknown as JwtService,
  );

  beforeEach(() => jest.resetAllMocks());

  it('UT-01 inicia sesión y firma tokens con el rol de la cuenta activa', async () => {
    accounts.findUnique.mockResolvedValue(activeUser);
    compare.mockImplementation(async () => true);
    jwt.sign.mockReturnValueOnce('token-de-acceso').mockReturnValueOnce('token-de-renovacion');

    await expect(service.login(credentials)).resolves.toEqual({
      access_token: 'token-de-acceso',
      refresh_token: 'token-de-renovacion',
      user: {
        id: 12, username: credentials.username, full_name: 'Operador de Prueba', role_id: 2, role: 'operador',
      },
    });
    expect(compare).toHaveBeenCalledWith(credentials.password, activeUser.password);
    const payload = { sub: 12, username: credentials.username, role: 'operador' };
    expect(jwt.sign).toHaveBeenNthCalledWith(1, payload);
    expect(jwt.sign).toHaveBeenNthCalledWith(2, payload, { expiresIn: '7d' });
  });

  it('UT-02 rechaza una contraseña incorrecta sin firmar tokens', async () => {
    accounts.findUnique.mockResolvedValue(activeUser);
    compare.mockImplementation(async () => false);

    await expect(service.login(credentials)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('UT-03 rechaza la cuenta inactiva antes de comprobar su contraseña', async () => {
    accounts.findUnique.mockResolvedValue({ ...activeUser, status: 'inactivo' });

    await expect(service.login(credentials)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(compare).not.toHaveBeenCalled();
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('rechaza una cuenta inexistente sin comparar ni firmar', async () => {
    accounts.findUnique.mockResolvedValue(null);

    await expect(service.login(credentials)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(compare).not.toHaveBeenCalled();
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it.each([
    ['usuario', activeUser, null],
    ['correo', null, activeUser],
  ])('rechaza el registro cuando el %s está en uso', async (_field, byName, byEmail) => {
    accounts.findUnique.mockResolvedValueOnce(byName).mockResolvedValueOnce(byEmail);

    await expect(service.register(registration)).rejects.toBeInstanceOf(ConflictException);
    expect(accounts.create).not.toHaveBeenCalled();
    expect(hash).not.toHaveBeenCalled();
  });

  it('crea la cuenta pública con rol usuario y guarda el hash', async () => {
    accounts.findUnique.mockResolvedValue(null);
    hash.mockImplementation(async () => 'hash-registro');
    accounts.create.mockResolvedValue({
      id: 24, username: registration.username, email: registration.email, full_name: registration.fullName, role_id: 3, status: 'activo',
    });

    const result = await service.register(registration);

    expect(hash).toHaveBeenCalledWith(registration.password, 10);
    expect(accounts.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ role_id: 3, status: 'activo', password: 'hash-registro' }),
    }));
    expect(result.user).toMatchObject({ id: 24, role_id: 3, status: 'activo' });
    expect(result.user).not.toHaveProperty('password');
  });

  it('renueva el token con el rol vigente en base de datos', async () => {
    jwt.verify.mockReturnValue({ sub: '12', role: 'usuario' });
    accounts.findUnique.mockResolvedValue(activeUser);
    jwt.sign.mockReturnValue('token-nuevo');

    await expect(service.refresh('token-previo')).resolves.toEqual({ access_token: 'token-nuevo' });
    expect(accounts.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 12 } }));
    expect(jwt.sign).toHaveBeenCalledWith({ sub: 12, username: activeUser.username, role: 'operador' });
  });

  it('rechaza la renovación de una cuenta desactivada', async () => {
    jwt.verify.mockReturnValue({ sub: 12 });
    accounts.findUnique.mockResolvedValue({ ...activeUser, status: 'inactivo' });

    await expect(service.refresh('token-previo')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('rechaza la renovación con un identificador inválido', async () => {
    jwt.verify.mockReturnValue({ sub: 'sin-identificador' });

    await expect(service.refresh('token-previo')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(accounts.findUnique).not.toHaveBeenCalled();
  });
});
