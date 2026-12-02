CREATE INDEX idx_sync_asistencias_fecha_usuario
  ON sync_asistencias (fecha_hora_marca, usuario_id);
