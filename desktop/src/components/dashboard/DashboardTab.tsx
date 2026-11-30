import { 
  ClipboardList as LogIcon, 
  RefreshCw as SyncIcon, 
  Monitor as KioskIcon, 
  Wifi 
} from 'lucide-react';
import { AttendanceRecord, UserRole } from '../../types';

function getSyncBadge(status: AttendanceRecord['sync_status']) {
  switch (status) {
    case 'sincronizado':
      return { className: 'badge-success', label: 'SINCRONIZADO' };
    case 'enviando':
      return { className: 'badge-in', label: 'ENVIANDO' };
    case 'error':
      return { className: 'badge-out', label: 'ERROR' };
    case 'conflicto':
      return { className: 'badge-out', label: 'CONFLICTO' };
    default:
      return { className: 'badge-pending', label: 'PENDIENTE' };
  }
}

interface DashboardTabProps {
  userRole: UserRole | null;
  records: AttendanceRecord[];
  syncQueue: AttendanceRecord[];
  isOnline: boolean;
  setActiveTab: (tab: any) => void;
}

export default function DashboardTab({
  userRole,
  records,
  syncQueue,
  isOnline,
  setActiveTab,
}: DashboardTabProps) {
  return (
    <div className="dashboard-tab-container" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div className="panel-header" style={{ marginBottom: '10px' }}>
        <div>
          <h3>Panel de Control Operativo</h3>
          <p className="kiosk-hint">Subsistema de Control de Asistencia - Vista Resumen</p>
        </div>
        <div style={{ padding: '6px 12px', borderRadius: '20px', backgroundColor: 'var(--bg-accent, rgba(20,56,127,0.1))', color: 'var(--primary, #14387f)', fontSize: '13px', fontWeight: 'bold' }}>
          Rol: {userRole === 'administrador' ? 'Administrador' : 'Operador'}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '20px' }}>
        <div className="settings-card" style={{ padding: '15px', position: 'relative' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', textTransform: 'uppercase', opacity: 0.8 }}>Marcaciones Hoy</span>
            <LogIcon size={16} style={{ color: 'var(--accent)' }} />
          </div>
          <h2 style={{ fontSize: '32px', margin: '10px 0 5px 0', fontWeight: 'bold' }}>{records.length}</h2>
          <p style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Registros en memoria local</p>
        </div>

        <div className="settings-card" style={{ padding: '15px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', textTransform: 'uppercase', opacity: 0.8 }}>Cola de Sync</span>
            <SyncIcon size={16} style={{ color: '#f59e0b' }} />
          </div>
          <h2 style={{ fontSize: '32px', margin: '10px 0 5px 0', fontWeight: 'bold' }}>{syncQueue.length}</h2>
          <p style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{syncQueue.length > 0 ? 'Pendientes de envío' : 'Todo sincronizado'}</p>
        </div>

        <div className="settings-card" style={{ padding: '15px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', textTransform: 'uppercase', opacity: 0.8 }}>Terminal Activo</span>
            <KioskIcon size={16} style={{ color: '#10b981' }} />
          </div>
          <h2 style={{ fontSize: '20px', margin: '20px 0 5px 0', fontWeight: 'bold' }}>TERM-001</h2>
          <p style={{ fontSize: '11px', color: '#10b981' }}>✓ Conexión establecida</p>
        </div>

        <div className="settings-card" style={{ padding: '15px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', textTransform: 'uppercase', opacity: 0.8 }}>Modo del Sistema</span>
            <Wifi size={16} style={{ color: isOnline ? '#10b981' : '#ef4444' }} />
          </div>
          <h2 style={{ fontSize: '20px', margin: '20px 0 5px 0', fontWeight: 'bold' }}>{isOnline ? 'Online' : 'Offline'}</h2>
          <p style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{isOnline ? 'Conexión con Postgres' : 'Modo Contingencia local'}</p>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '20px', marginTop: '10px' }}>
        <div className="settings-card" style={{ padding: '20px' }}>
          <h4 style={{ marginBottom: '15px', borderBottom: '1px solid var(--border)', paddingBottom: '8px' }}>Últimas Marcaciones del Día</h4>
          {records.length === 0 ? (
            <div style={{ padding: '30px 10px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '14px' }}>
              No hay marcas registradas en el turno actual.
            </div>
          ) : (
            <div className="table-scroll">
              <table className="crud-table mini-table">
                <thead>
                  <tr>
                    <th>DNI</th>
                    <th>Colaborador</th>
                    <th>Tipo</th>
                    <th>Hora</th>
                    <th>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {records.slice().sort((a, b) => new Date(b.registered_at).getTime() - new Date(a.registered_at).getTime()).slice(0, 5).map((r) => (
                    <tr key={r.id_local}>
                      {(() => {
                        const badge = getSyncBadge(r.sync_status);
                        return (
                          <>
                      <td><code>{r.dni}</code></td>
                      <td><strong>{r.name}</strong></td>
                      <td>
                        <span className={`badge ${r.type === 'entrada' ? 'badge-success' : 'badge-pending'}`} style={{ textTransform: 'uppercase' }}>
                          {r.type}
                        </span>
                      </td>
                      <td>{new Date(r.registered_at).toLocaleTimeString('es-PE')}</td>
                      <td>
                        <span className={`badge ${badge.className}`}>
                          {badge.label}
                        </span>
                      </td>
                          </>
                        );
                      })()}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="settings-card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '15px' }}>
          <h4 style={{ borderBottom: '1px solid var(--border)', paddingBottom: '8px' }}>Accesos Rápidos</h4>
          <button className="sync-action-btn" onClick={() => setActiveTab('kiosk')} style={{ width: '100%', justifyContent: 'center' }}>
            Ir a Kiosco Lector
          </button>
          <button className="sync-action-btn" onClick={() => setActiveTab('reports')} style={{ width: '100%', justifyContent: 'center' }}>
            Generar Reporte PDF
          </button>
          <button className="sync-action-btn" onClick={() => setActiveTab('settings')} style={{ width: '100%', justifyContent: 'center' }}>
            Ajustes de Perfil
          </button>
        </div>
      </div>
    </div>
  );
}
