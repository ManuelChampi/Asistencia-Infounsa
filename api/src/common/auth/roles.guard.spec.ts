import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';

class ReportController {
  @Roles('administrador')
  report() {}

  open() {}
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());

  function contextFor(handler: keyof ReportController, user?: { role?: string }) {
    return {
      getClass: () => ReportController,
      getHandler: () => ReportController.prototype[handler],
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext;
  }

  it('UT-04 permite el acceso al administrador de un reporte restringido', () => {
    expect(guard.canActivate(contextFor('report', { role: 'administrador' }))).toBe(true);
  });

  it('UT-05 rechaza el acceso del operador a un reporte restringido', () => {
    expect(() => guard.canActivate(contextFor('report', { role: 'operador' }))).toThrow(ForbiddenException);
  });

  it('rechaza el acceso a una ruta restringida si la identidad carece de rol', () => {
    expect(() => guard.canActivate(contextFor('report', {}))).toThrow(ForbiddenException);
  });

  it('deja pasar una ruta que no exige ningún rol adicional', () => {
    expect(guard.canActivate(contextFor('open', { role: 'operador' }))).toBe(true);
  });
});
