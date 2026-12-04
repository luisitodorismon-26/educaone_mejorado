import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../../services/api';
import * as B from '../../../utils/borradorNotas';

// ════════════════════════════════════════════════════════════════════
// NOTAS-BORRADOR · Hook del borrador local de calificaciones (Secundaria).
// Ver utils/borradorNotas.ts para las reglas. Aquí: leer al entrar, escribir
// con cada cambio, escuchar otras pestañas, contrastar con el servidor antes
// de recuperar y de guardar, y resolver conflictos.
// ════════════════════════════════════════════════════════════════════

/** Identifica ESTA página (cada pestaña tiene la suya). */
const ID_PESTANA = Math.random().toString(36).slice(2) + Date.now().toString(36);

const almacenLocal = (): B.Almacen | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

export type EstadoAlmacen = 'ok' | 'lleno' | 'no_disponible';

export interface ConflictoVisible extends B.Conflicto {
  /** true: la casilla sigue en pantalla con lo escrito; false: solo está en el borrador. */
  enPantalla: boolean;
}

export interface OpcionesBorrador {
  /** Poner casillas en pantalla como «sin guardar». */
  agregar: (casillas: B.CasillaNota[]) => void;
  /** Quitar casillas (claves «est|comp|campo») de la pantalla. */
  quitar: (claves: string[]) => void;
}

type FilaServidor = Parameters<typeof B.mapaServidor>[0][number];

const clavesDe = (es: B.EntradaBorrador[]) => es.map(e => B.claveCasilla(e.est, e.comp, e.campo));

export function useBorradorNotas(ctx: B.ContextoBorrador | null, estudiantes: FilaServidor[], opciones: OpcionesBorrador) {
  const clave = ctx ? B.claveAlmacen(ctx) : null;
  const [pendiente, setPendiente] = useState<B.Borrador | null>(null);
  const [almacen, setAlmacen] = useState<EstadoAlmacen>('ok');
  const [otraPestana, setOtraPestana] = useState(false);
  const [conflictos, setConflictosEstado] = useState<ConflictoVisible[]>([]);
  const conflictosRef = useRef<ConflictoVisible[]>([]);
  const setConflictos = useCallback((v: ConflictoVisible[]) => { conflictosRef.current = v; setConflictosEstado(v); }, []);
  const [desaparecidas, setDesaparecidas] = useState<B.EntradaBorrador[]>([]);

  // Referencias para que las funciones vean siempre el estado actual.
  const ctxRef = useRef(ctx); ctxRef.current = ctx;
  const estRef = useRef(estudiantes); estRef.current = estudiantes;
  const opRef = useRef(opciones); opRef.current = opciones;
  /** Casillas escritas en pantalla, con su base. */
  const escritas = useRef<Record<string, B.EntradaBorrador>>({});
  /** Casillas que solo están en el borrador (conflictos y desaparecidas no recuperadas). */
  const retenidas = useRef<Record<string, B.EntradaBorrador>>({});
  /** false mientras hay un borrador encontrado sin decidir (no se escribe encima). */
  const decidido = useRef(true);
  const bloqueadoPorOtra = useRef(false);

  const persistir = useCallback(() => {
    const c = ctxRef.current;
    if (!c || !decidido.current || bloqueadoPorOtra.current) return;
    const r = B.escribirBorrador(almacenLocal(), c, { ...retenidas.current, ...escritas.current }, ID_PESTANA);
    setAlmacen(r.ok ? 'ok' : r.motivo);
  }, []);

  // Al entrar (o cambiar de curso/asignatura/usuario): ¿hay borrador?
  useEffect(() => {
    escritas.current = {};
    retenidas.current = {};
    bloqueadoPorOtra.current = false;
    setOtraPestana(false);
    setConflictos([]);
    setDesaparecidas([]);
    if (!ctx) { setPendiente(null); decidido.current = true; return; }
    const alm = almacenLocal();
    const estado = B.estadoAlmacen(alm);
    setAlmacen(estado);
    // Lleno: aún puede haber un borrador anterior que leer. Bloqueado: no.
    const b = estado === 'no_disponible' ? null : B.leerBorrador(alm, ctx);
    setPendiente(b);
    decidido.current = !b;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave]);

  // Otra pestaña escribió el MISMO borrador.
  useEffect(() => {
    if (!clave) return;
    const alCambiar = (e: StorageEvent) => {
      if (e.key !== clave || !ctxRef.current) return;
      const nadaAqui = !Object.keys(escritas.current).length && !Object.keys(retenidas.current).length;
      if (!decidido.current || nadaAqui) {
        // Aún sin decidir aquí (o sin nada escrito aquí): se ofrece lo más reciente.
        const b = B.interpretarBorrador(e.newValue, ctxRef.current);
        setPendiente(b);
        decidido.current = !b;
        return;
      }
      // Ya se está editando aquí: esta pestaña deja de escribir el borrador
      // para no pisar lo de la otra.
      bloqueadoPorOtra.current = true;
      setOtraPestana(true);
    };
    window.addEventListener('storage', alCambiar);
    return () => window.removeEventListener('storage', alCambiar);
  }, [clave]);

  /** Lo escrito en pantalla cambió: se copia al borrador. */
  const sincronizar = useCallback((casillas: B.CasillaNota[]) => {
    if (!ctxRef.current || !decidido.current) return;
    escritas.current = B.construirEntradas(casillas, escritas.current, B.mapaServidor(estRef.current));
    for (const k of Object.keys(escritas.current)) delete retenidas.current[k];
    persistir();
  }, [persistir]);

  const leerServidor = useCallback(async (): Promise<B.ValorServidor> => {
    const c = ctxRef.current!;
    const res = await api.get(`/calificaciones-secundaria/curso/${c.cursoId}/asignatura/${c.asignaturaId}`);
    const filas = res.data?.calificaciones;
    if (!Array.isArray(filas)) throw new Error('respuesta sin calificaciones');
    // Si cambió el año escolar activo, el borrador no corresponde a estas notas.
    if (typeof res.data?.ano_escolar === 'string' && res.data.ano_escolar !== c.ano) throw new Error('otro año escolar');
    return B.mapaServidor(filas);
  }, []);

  /** Recuperar el borrador encontrado: contrasta con el servidor y pone en
   *  pantalla, SIN guardar, solo lo que no entra en conflicto. */
  const recuperar = useCallback(async () => {
    if (!pendiente) return { ok: false as const, error: 'No hay borrador que recuperar.' };
    let servidor: B.ValorServidor;
    try {
      servidor = await leerServidor();
    } catch {
      return { ok: false as const, error: 'No se pudo comprobar con el servidor. El borrador sigue guardado en este navegador; inténtelo de nuevo.' };
    }
    const r = B.contrastar(Object.values(pendiente.entradas), servidor);
    escritas.current = {};
    for (const e of r.aplicables) escritas.current[B.claveCasilla(e.est, e.comp, e.campo)] = e;
    retenidas.current = {};
    for (const e of [...r.conflictos.map(c => c.entrada), ...r.desaparecidas]) retenidas.current[B.claveCasilla(e.est, e.comp, e.campo)] = e;
    setConflictos(r.conflictos.map(c => ({ ...c, enPantalla: false })));
    setDesaparecidas(r.desaparecidas);
    decidido.current = true;
    setPendiente(null);
    persistir();
    opRef.current.agregar(r.aplicables);
    return { ok: true as const, recuperadas: r.aplicables.length, yaEnServidor: r.yaEnServidor.length,
      conflictos: r.conflictos.length, desaparecidas: r.desaparecidas.length };
  }, [pendiente, leerServidor, persistir]);

  /** Descartar el borrador encontrado (no toca el servidor). */
  const descartar = useCallback(() => {
    const c = ctxRef.current;
    if (c) B.borrarBorrador(almacenLocal(), c);
    escritas.current = {};
    retenidas.current = {};
    setConflictos([]);
    setDesaparecidas([]);
    decidido.current = true;
    setPendiente(null);
  }, []);

  /** Antes de guardar: contrasta lo escrito con el servidor. Devuelve qué casillas
   *  se pueden enviar; los conflictos se quedan en pantalla y en el borrador. */
  const antesDeGuardar = useCallback(async (casillas: B.CasillaNota[]) => {
    let servidor: B.ValorServidor;
    try {
      servidor = await leerServidor();
    } catch {
      return { ok: false as const, error: 'No se pudo comprobar con el servidor antes de guardar: no se envió nada. Lo escrito se conserva en pantalla y en el borrador.' };
    }
    const entradas = B.construirEntradas(casillas, escritas.current, B.mapaServidor(estRef.current));
    const r = B.contrastar(Object.values(entradas), servidor);
    const enviar = new Set(clavesDe(r.aplicables));
    // Ya en el servidor con ese mismo valor: confirmado por el servidor.
    if (r.yaEnServidor.length) opRef.current.quitar(clavesDe(r.yaEnServidor));
    const nuevos = r.conflictos.map(c => ({ ...c, enPantalla: true }));
    const kn = new Set(nuevos.map(n => B.claveCasilla(n.entrada.est, n.entrada.comp, n.entrada.campo)));
    setConflictos([...conflictosRef.current.filter(p => !kn.has(B.claveCasilla(p.entrada.est, p.entrada.comp, p.entrada.campo))), ...nuevos]);
    const kd = new Set(clavesDe(r.desaparecidas));
    setDesaparecidas(prev => [...prev.filter(e => !kd.has(B.claveCasilla(e.est, e.comp, e.campo))), ...r.desaparecidas]);
    return { ok: true as const, enviar, conflictos: r.conflictos.length, yaEnServidor: r.yaEnServidor.length,
      desaparecidas: r.desaparecidas.length };
  }, [leerServidor, setConflictos]);

  /** Resolver un conflicto: quedarse con el valor del servidor o con el propio. */
  const resolver = useCallback((k: string, opcion: 'servidor' | 'mio') => {
    const c = conflictosRef.current.find(p => B.claveCasilla(p.entrada.est, p.entrada.comp, p.entrada.campo) === k);
    if (!c) return;
    setConflictos(conflictosRef.current.filter(p => p !== c));
    delete retenidas.current[k];
    if (opcion === 'servidor') {
      if (c.enPantalla) opRef.current.quitar([k]);
      else persistir();
    } else {
      // El propio, tomando como base lo que hay ahora en el servidor: el
      // próximo «Guardar» lo enviará (si nadie lo vuelve a cambiar antes).
      escritas.current[k] = { ...c.entrada, base: c.actual };
      if (c.enPantalla) persistir();
      else opRef.current.agregar([c.entrada]);
    }
  }, [persistir, setConflictos]);

  /** Tras un guardado: el servidor CONFIRMÓ estas casillas con este valor. Si en
   *  pantalla quedó otro valor escrito después, su base pasa a ser lo guardado
   *  (para no tomar el propio guardado por un cambio de otra sesión). */
  const confirmadas = useCallback((casillas: B.CasillaNota[]) => {
    for (const c of casillas) {
      const k = B.claveCasilla(c.est, c.comp, c.campo);
      const e = escritas.current[k];
      if (e) escritas.current[k] = { ...e, base: c.valor };
    }
  }, []);

  const descartarDesaparecida = useCallback((k: string) => {
    delete retenidas.current[k];
    setDesaparecidas(prev => prev.filter(e => B.claveCasilla(e.est, e.comp, e.campo) !== k));
    if (escritas.current[k]) opRef.current.quitar([k]); // al cambiar la pantalla se vuelve a copiar
    else persistir();
  }, [persistir]);

  return {
    activo: !!ctx,
    pendiente,
    almacen,
    otraPestana,
    conflictos,
    desaparecidas,
    /** ¿Lo escrito queda copiado en el borrador? */
    persistible: !!ctx && almacen === 'ok' && !otraPestana && !pendiente,
    sincronizar,
    recuperar,
    descartar,
    antesDeGuardar,
    resolver,
    descartarDesaparecida,
    confirmadas,
  };
}

export type BorradorNotas = ReturnType<typeof useBorradorNotas>;
