/**
 * Middleware transversal de auditoría HTTP.
 *
 * Registra método, URL, estado, IP y tiempo de respuesta en Winston después de
 * que Express emite `finish`; no modifica la respuesta del controlador.
 *
 * @see ./winston.config.ts
 * @see apps/asistencia/api/src/main.ts
 */
import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { logger } from './winston.config';

@Injectable()
export class LoggerMiddleware implements NestMiddleware {
  /** Registra la solicitud y continúa el pipeline de NestJS. */
  use(req: Request, res: Response, next: NextFunction) {
    const start = Date.now();

    res.on('finish', () => {
      const responseTime = Date.now() - start;

      logger.info({
        method: req.method,
        url: req.originalUrl,
        statusCode: res.statusCode,
        responseTime: `${responseTime}ms`,
        ip: req.ip,
      });
    });

    next();
  }
}
