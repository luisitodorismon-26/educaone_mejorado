import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import { BookOpen, AlertTriangle, CalendarCheck, FileText } from 'lucide-react';
import { Button, Spinner } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { EstudianteData, Curso, Asignatura } from './secundaria/tipos';
import { TabNotasRegulares } from './secundaria/TabNotasRegulares';
import { TabNotasPorPeriodo } from './secundaria/TabNotasPorPeriodo';
import { TabEvaluacionesExtra } from './secundaria/TabEvaluacionesExtra';
import { TabAsistencia } from './secundaria/TabAsistencia';
import { TabBoletin } from './secundaria/TabBoletin';

// ════════════════════════════════════════════════════════════════════
// AcademicoSecundariaPage v2.13 — Shell con tabs (Opción A)
// ════════════════════════════════════════════════════════════════════

interface Props {
  cursoId: number;
  asignaturaId: number;
  curso: Curso | null;
  asignatura: Asignatura | null;
  onVolver: () => void;
}

type TabId = 'notas' | 'extra' | 'asistencia' | 'boletin';

export const AcademicoSecundariaPage: React.FC<Props> = ({ cursoId, asignaturaId, curso, asignatura, onVolver }) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const esProfesor = user?.role === 'profesor';
  const puedeEditar = esProfesor;

  const [estudiantes, setEstudiantes] = useState<EstudianteData[]>([]);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<TabId>('notas');
  // Modo de carga de notas: 'competencia' (por competencia) o 'periodo' (por período)
  const [modoNotas, setModoNotas] = useState<'competencia' | 'periodo'>('periodo');
  // Estado de cierre de períodos (para bloquear casillas de períodos cerrados)
  const [periodosCerrados, setPeriodosCerrados] = useState<Record<string, boolean>>({ p1: false, p2: false, p3: false, p4: false });
  // ENT-A · cambios de notas sin guardar y guardado en curso (los informa la vista).
  const [edicion, setEdicion] = useState<{ pendientes: number; guardando: boolean; borrador?: boolean }>({ pendientes: 0, guardando: false });
  // NOTAS-BORRADOR · año escolar activo (nombre que da el servidor) para separar el borrador local.
  const [anoEscolar, setAnoEscolar] = useState<string | null>(null);
  /** Borrador local solo para quien califica (el profesor), separado por colegio,
   *  usuario, año escolar, curso y asignatura (competencia y período van por casilla). */
  const contextoBorrador = useMemo(() => (puedeEditar && user && anoEscolar && cursoId && asignaturaId
    ? { colegioId: user.colegio_id ?? null, usuarioId: user.id, ano: anoEscolar, cursoId, asignaturaId }
    : null), [puedeEditar, user, anoEscolar, cursoId, asignaturaId]);
  // Cerrar o recargar el navegador con cambios sin guardar: el navegador avisa.
  useEffect(() => {
    if (edicion.pendientes === 0 && !edicion.guardando) return;
    const avisar = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [edicion.pendientes, edicion.guardando]);
  /** ¿Se puede dejar la vista actual? Durante un guardado, no; con cambios sin
   *  guardar, solo si la persona lo confirma (si no, se queda). */
  const puedeDejarNotas = () => {
    if (edicion.guardando) return false;
    if (edicion.pendientes === 0) return true;
    // NOTAS-BORRADOR · si lo escrito quedó en el borrador local, se dice así (sin
    // prometer más de lo que hay: vive solo en este navegador).
    if (edicion.borrador) {
      return window.confirm(`Hay ${edicion.pendientes} cambio(s) de notas sin guardar (no publicados).\n\n` +
        'Quedan como borrador SOLO en este navegador: al volver podrá recuperarlos o descartarlos. ' +
        'Si se borran los datos del navegador, se pierden.\n\nPulse «Cancelar» para quedarse y guardarlos.');
    }
    return window.confirm(`Hay ${edicion.pendientes} cambio(s) de notas sin guardar. Si continúa, se perderán ` +
      '(este navegador no pudo guardar un borrador).\n\nPulse «Cancelar» para quedarse y guardarlos.');
  };

  useEffect(() => {
    if (cursoId && asignaturaId) cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursoId, asignaturaId]);

  const cargar = async () => {
    setLoading(true);
    try {
      const res = await api.get(`/calificaciones-secundaria/curso/${cursoId}/asignatura/${asignaturaId}`);
      setEstudiantes(res.data.calificaciones || []);
      if (typeof res.data.ano_escolar === 'string') setAnoEscolar(res.data.ano_escolar);
      if (res.data.periodos_cerrados) {
        setPeriodosCerrados(res.data.periodos_cerrados);
      }
    } catch (err: any) {
      console.error('Error cargando calificaciones', err);
    } finally {
      setLoading(false);
    }
  };

  const pendientesExtra = useMemo(
    () => estudiantes.filter(e => e.evaluacion_extra?.fase_pendiente && !e.estudiante.retirado && !e.permanencia?.solo_lectura).length,
    [estudiantes]
  );

  // TRAS-1 · quien salió del curso no cuenta en los totales del curso.
  const conCF = estudiantes.filter(e => e.cf !== null && !e.estudiante.retirado && !e.permanencia?.solo_lectura).length;

  const abrirFicha = (estudianteId: number) => {
    if (!puedeDejarNotas()) return;
    navigate(`/academico/estudiante/${estudianteId}/asignatura/${asignaturaId}`);
  };

  // ENT-A · El indicador solo en la carga INICIAL. En una recarga (tras guardar)
  // la tabla sigue montada: si se desmontara, se perderían el resultado del
  // guardado y lo escrito que no se pudo guardar.
  if (loading && estudiantes.length === 0) return <div className="flex justify-center py-10"><Spinner /></div>;

  const tabs: Array<{ id: TabId; label: string; icon: React.ReactNode; badge?: number; badgeColor?: string }> = [
    { id: 'notas', label: 'Notas regulares', icon: <BookOpen size={16} /> },
    {
      id: 'extra',
      label: 'Evaluaciones extra',
      icon: <AlertTriangle size={16} />,
      badge: pendientesExtra > 0 ? pendientesExtra : undefined,
      badgeColor: 'bg-red-500',
    },
    { id: 'asistencia', label: 'Asistencia', icon: <CalendarCheck size={16} /> },
    {
      id: 'boletin',
      label: 'Ver boletín',
      icon: <FileText size={16} />,
      badge: conCF > 0 ? conCF : undefined,
      badgeColor: 'bg-blue-500',
    },
  ];

  // v2.16: planilla de calificaciones imprimible (llena o en blanco según lo cargado)
  const imprimirPlanilla = () => {
    const token = localStorage.getItem('token');
    const url = `${(import.meta as any).env.VITE_API_URL || ''}/api/imprimir/planilla-calificaciones/${cursoId}/${asignaturaId}`;
    fetch(url, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.blob() : Promise.reject(r)))
      .then(blob => {
        const u = URL.createObjectURL(blob);
        window.open(u, '_blank');
      })
      .catch(() => alert('No se pudo generar la planilla'));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <BookOpen className="text-blue-600" />
            Calificaciones Secundaria
          </h2>
          <p className="text-sm text-gray-500">{curso?.nombre_completo} — {asignatura?.nombre}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            icon={<span>🖨️</span>}
            onClick={imprimirPlanilla}
            title="Planilla imprimible: con las notas cargadas, o en blanco para trabajar a lápiz"
          >
            Planilla
          </Button>
          <Button variant="secondary" disabled={edicion.guardando} onClick={() => { if (puedeDejarNotas()) onVolver(); }}>Volver</Button>
        </div>
      </div>

      <div className="border-b flex gap-1 overflow-x-auto">
        {tabs.map(t => (
          <button
            key={t.id}
            onClick={() => { if (t.id === tab || puedeDejarNotas()) setTab(t.id); }}
            disabled={edicion.guardando && t.id !== tab}
            className={`px-4 py-2.5 text-sm font-medium flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
              tab === t.id
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-gray-500 hover:text-gray-800 hover:border-gray-300'
            }`}
          >
            {t.icon}
            {t.label}
            {t.badge !== undefined && (
              <span className={`${t.badgeColor || 'bg-gray-500'} text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[20px] text-center`}>
                {t.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      <div>
        {tab === 'notas' && (
          <div className="space-y-4">
            {/* Selector de modo de carga: Por Período (predeterminado) / Por Competencia */}
            <div className="flex gap-2 bg-gray-100 p-1 rounded-lg w-fit">
              <button
                onClick={() => { if (modoNotas === 'periodo' || puedeDejarNotas()) setModoNotas('periodo'); }}
                disabled={edicion.guardando && modoNotas !== 'periodo'}
                className={`px-4 py-2 rounded-md text-sm font-medium transition ${
                  modoNotas === 'periodo'
                    ? 'bg-white text-blue-700 shadow-sm'
                    : 'text-gray-600 hover:text-gray-800'
                }`}
              >
                Por Período
              </button>
              <button
                onClick={() => { if (modoNotas === 'competencia' || puedeDejarNotas()) setModoNotas('competencia'); }}
                disabled={edicion.guardando && modoNotas !== 'competencia'}
                className={`px-4 py-2 rounded-md text-sm font-medium transition ${
                  modoNotas === 'competencia'
                    ? 'bg-white text-blue-700 shadow-sm'
                    : 'text-gray-600 hover:text-gray-800'
                }`}
              >
                Por Competencia
              </button>
            </div>

            {modoNotas === 'competencia' ? (
              <TabNotasRegulares
                estudiantes={estudiantes}
                asignaturaId={asignaturaId}
                puedeEditar={puedeEditar}
                onReload={cargar}
                onAbrirFicha={abrirFicha}
                periodosCerrados={periodosCerrados}
                cursoId={cursoId}
                onEstadoEdicion={setEdicion}
                contextoBorrador={contextoBorrador}
                key={`comp-${cursoId}-${asignaturaId}-${user?.id ?? 0}`}
              />
            ) : (
              <TabNotasPorPeriodo
                estudiantes={estudiantes}
                asignaturaId={asignaturaId}
                puedeEditar={puedeEditar}
                onReload={cargar}
                periodosCerrados={periodosCerrados}
                cursoId={cursoId}
                onEstadoEdicion={setEdicion}
                contextoBorrador={contextoBorrador}
                key={`per-${cursoId}-${asignaturaId}-${user?.id ?? 0}`}
              />
            )}
          </div>
        )}
        {tab === 'extra' && (
          <TabEvaluacionesExtra
            estudiantes={estudiantes}
            asignaturaId={asignaturaId}
            puedeEditar={puedeEditar}
            onReload={cargar}
            onAbrirFicha={abrirFicha}
          />
        )}
        {tab === 'asistencia' && (
          <TabAsistencia cursoId={cursoId} onAbrirFicha={abrirFicha} />
        )}
        {tab === 'boletin' && (
          <TabBoletin
            estudiantes={estudiantes}
            cursoId={cursoId}
            nombreCurso={curso?.nombre_completo || asignatura?.nombre || 'Curso'}
          />
        )}
      </div>
    </div>
  );
};

export default AcademicoSecundariaPage;
