import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import * as bcrypt from 'bcrypt';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '../src/generated/prisma/client';
import { getMysqlConnectionOptions } from '../src/common/database/mysql-connection';

dotenv.config();

function getSeedConnectionOptions() {
  const rawConnectionString = process.env.DATABASE_URL || process.env.ASISTENCIA_DATABASE_URL;

  if (!rawConnectionString?.trim()) {
    throw new Error('DATABASE_URL o ASISTENCIA_DATABASE_URL es requerido para el seed de Asistencia.');
  }

  return getMysqlConnectionOptions(rawConnectionString);
}

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(getSeedConnectionOptions()) });
const sedeId = '84c8a8ca-8ea4-41e9-add6-2b077bcd701a';

if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
  throw new Error('Demo seed is disabled in production. Set ALLOW_DEMO_SEED=true only for an approved test environment.');
}

function splitName(fullName: string) {
  if (!fullName) return { nombres: '', apellido_paterno: '', apellido_materno: '' };
  if (fullName.includes(',')) {
    const [apellidosPart, nombresPart] = fullName.split(',').map((s) => s.trim());
    const apParts = apellidosPart.split(/\s+/);
    return {
      nombres: nombresPart || '',
      apellido_paterno: apParts[0] || '',
      apellido_materno: apParts.slice(1).join(' ') || '',
    };
  }
  const parts = fullName.trim().split(/\s+/);
  if (parts.length <= 1) {
    return { nombres: parts[0] || '', apellido_paterno: '', apellido_materno: '' };
  }
  if (parts.length === 2) {
    return { nombres: parts[0], apellido_paterno: parts[1], apellido_materno: '' };
  }
  return {
    nombres: parts.slice(2).join(' ') || parts[0],
    apellido_paterno: parts[0],
    apellido_materno: parts[1],
  };
}

async function seedAdminData(password: string) {
  const adminRole = await prisma.adminRole.upsert({
    where: { name: 'administrador' },
    update: { description: 'Administrador del sistema de asistencia' },
    create: { name: 'administrador', description: 'Administrador del sistema de asistencia' },
  });
  const operatorRole = await prisma.adminRole.upsert({
    where: { name: 'operador' },
    update: { description: 'Encargado de control de personal' },
    create: { name: 'operador', description: 'Encargado de control de personal' },
  });
  const sede = await prisma.adminSede.upsert({
    where: { code: 'SEDE_UNI' },
    update: { name: 'Sede Universitaria', address: 'Av. Venezuela s/n' },
    create: { code: 'SEDE_UNI', name: 'Sede Universitaria', address: 'Av. Venezuela s/n' },
  });

  const adminName = splitName('Administrador QA Asistencia');
  await prisma.adminUser.upsert({
    where: { username: 'admin' },
    update: { password, status: 'activo', role_id: adminRole.id, sede_id: sede.id, nombres: adminName.nombres, apellido_paterno: adminName.apellido_paterno, apellido_materno: adminName.apellido_materno, full_name: 'Administrador QA Asistencia' },
    create: {
      username: 'admin',
      email: 'admin.asistencia@infounsa.local',
      password,
      nombres: adminName.nombres,
      apellido_paterno: adminName.apellido_paterno,
      apellido_materno: adminName.apellido_materno,
      full_name: 'Administrador QA Asistencia',
      status: 'activo',
      role_id: adminRole.id,
      sede_id: sede.id,
    },
  });

  const operatorName = splitName('Operador QA Asistencia');
  await prisma.adminUser.upsert({
    where: { username: 'operador_ast' },
    update: { password, status: 'activo', role_id: operatorRole.id, sede_id: sede.id, nombres: operatorName.nombres, apellido_paterno: operatorName.apellido_paterno, apellido_materno: operatorName.apellido_materno, full_name: 'Operador QA Asistencia' },
    create: {
      username: 'operador_ast',
      email: 'operador.asistencia@infounsa.local',
      password,
      nombres: operatorName.nombres,
      apellido_paterno: operatorName.apellido_paterno,
      apellido_materno: operatorName.apellido_materno,
      full_name: 'Operador QA Asistencia',
      status: 'activo',
      role_id: operatorRole.id,
      sede_id: sede.id,
    },
  });
  await prisma.adminTerminal.upsert({
    where: { code: 'TERM_ENT_A' },
    update: { name: 'Lector Entrada QA', status: 'activo' },
    create: { code: 'TERM_ENT_A', name: 'Lector Entrada QA', status: 'activo' },
  });
}

async function seedSyncData() {
  await prisma.sede.upsert({
    where: { id: sedeId },
    update: { nombre: 'Sede Universitaria', estado: true },
    create: { id: sedeId, nombre: 'Sede Universitaria', estado: true },
  });
  await prisma.terminal.upsert({
    where: { id: 'TERM-001' },
    update: { sede_id: sedeId, estado: true },
    create: { id: 'TERM-001', sede_id: sedeId, estado: true },
  });

  // Limpiar marcaciones y usuarios de asistencia previos para evitar conflictos en despliegue
  console.log('Limpiando asistencias y usuarios de prueba anteriores...');
  await prisma.asistencia.deleteMany({});
  await prisma.usuario.deleteMany({});

  const sampleUsers = [
    { id: 'USR-001', dni: '70000001', nombres: 'Juan Carlos', apellido_paterno: 'Pérez', apellido_materno: 'Quispe', nombre_completo: 'Pérez Quispe, Juan Carlos', condicion: 'NOMBRADO', cargo: 'DOCENTE_TC' },
    { id: 'USR-002', dni: '70000002', nombres: 'María Elena', apellido_paterno: 'García', apellido_materno: 'López', nombre_completo: 'García López, María Elena', condicion: 'CONTRATADO', cargo: 'PERSONAL_ADMINISTRATIVO' },
    { id: 'USR-003', dni: '70000003', nombres: 'Carlos Alberto', apellido_paterno: 'Flores', apellido_materno: 'Mamani', nombre_completo: 'Flores Mamani, Carlos Alberto', condicion: 'NOMBRADO', cargo: 'DOCENTE_TP' },
    { id: 'USR-004', dni: '70000004', nombres: 'Ana Lucía', apellido_paterno: 'Quispe', apellido_materno: 'Ramos', nombre_completo: 'Quispe Ramos, Ana Lucía', condicion: 'CONTRATADO', cargo: 'PERSONAL_ADMINISTRATIVO' },
    { id: 'USR-005', dni: '70000005', nombres: 'Roberto Luis', apellido_paterno: 'Mendoza', apellido_materno: 'Torres', nombre_completo: 'Mendoza Torres, Roberto Luis', condicion: 'NOMBRADO', cargo: 'JEFE_PRACTICA' },
  ];

  for (const u of sampleUsers) {
    await prisma.usuario.create({
      data: {
        id: u.id,
        dni: u.dni,
        nombres: u.nombres,
        apellido_paterno: u.apellido_paterno,
        apellido_materno: u.apellido_materno,
        nombre_completo: u.nombre_completo,
        condicion: u.condicion,
        cargo: u.cargo,
        estado: true,
      },
    });
  }

  // Generar exactamente 5 entradas a las 07:00 AM del día de hoy
  console.log('Generando 5 marcaciones iniciales de entrada a las 07:00 AM...');
  const todayStr = new Date().toISOString().split('T')[0];

  for (let i = 0; i < sampleUsers.length; i++) {
    const u = sampleUsers[i];
    const secondStr = String(i * 5).padStart(2, '0');
    const entryTime = new Date(`${todayStr}T07:00:${secondStr}.000Z`);

    await prisma.asistencia.create({
      data: {
        id_operacion_local: `seed-entry-${u.id}-${todayStr}`,
        usuario_id: u.id,
        terminal_id: 'TERM-001',
        sede_id: sedeId,
        tipo: 'entrada',
        fecha_hora_marca: entryTime,
        observacion: 'Ingreso regular 07:00 AM',
      },
    });
  }
}

async function main() {
  await prisma.$connect();
  const seedPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!seedPassword || seedPassword.trim().length < 8) {
    throw new Error('SEED_ADMIN_PASSWORD es obligatorio y debe tener al menos 8 caracteres para ejecutar el seed de Asistencia.');
  }
  const password = await bcrypt.hash(seedPassword, 10);
  await seedAdminData(password);
  await seedSyncData();
  console.log('Seedeo de asistencia completado: Admin "admin" mantenido y 5 entradas a las 07:00 AM generadas.');
}

main()
  .catch((error) => {
    console.error('Asistencia seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
