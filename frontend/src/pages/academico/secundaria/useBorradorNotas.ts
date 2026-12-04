import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../../services/api';
import * as B from '../../../utils/borradorNotas';

// ════════════════════════════════════════════════════════════════════
// NOTAS-BORRADOR · Hook del borrador local de calificaciones (Secundaria).
// Ver utils/borradorNotas.ts para las reglas. Aquí: leer al entrar, escribir
// con cada cambio (en la clave PROPIA de esta vista), escuchar otras pestañas,
// contrastar con el servidor antes de recuperar y de guardar, y resolver
// conflictos.
//
// Respuestas antiguas: cada operación asíncrona (recuperar, contrastar antes de
// guardar) toma un número de «generación». Desmontar, cambiar de contexto,
// iniciar otra operación o que cambie el borrador ofrecido (otra pestaña)
// avanza la generación; una respuesta que llega con un número viejo se descarta
// sin tocar la pantalla ni el almacenamiento.
//
// Limpieza entre pestañas (ver utils): esta vista retiene un candado Web Locks
// con el nombre de su clave mientras está abierta y solo escribe teniéndolo.
// Al recuperar o descartar NO se borran a ciegas las claves ajenas: se anota su
// versión como absorbida y solo se borran las de pestañas cerradas (candado
// libre) cuyo contenido siga siendo esa versión.
// ════════════════════════════════════════════════════════════════════

const nuevoId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

const candadosLocales = (): B.GestorCandados | null => {
  try {
    return ((window as unknown as { navigator?: { locks?: B.GestorCandados } }).navigator?.locks) || null;
  } catch {
    return null;
  }
};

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

/** Resumen del borrador encontrado y aún sin decidir. */
export interface BorradorPendiente {
  casillas: string[];
  actualizado: string;
  pestanas: number;
}

export interface OpcionesBorrador {
  /** Poner casillas en pantalla como «sin guardar». */
  agregar: (casillas: B.CasillaNota[]) => void;
  /** Quitar casillas (claves «est|comp|campo») de la pantalla. */
  quitar: (claves: string[]) => void;
}

type FilaServidor = Parameters<typeof B.mapaServidor>[0][number];
type Fallo = { ok: false; error: string; cancelada?: boolean };

const clavesDe = (es: B.EntradaBorrador[]) => es.map(e => B.claveCasilla(e.est, e.comp, e.campo));
const CANCELADA = 'Se canceló la comprobación con el servidor porque cambió el contexto o empezó otra operación. No se aplicó nada; vuelva a intentarlo.';

export function useBorradorNotas(ctx: B.ContextoBorrador | null, estudiantes: FilaServidor[], opciones: OpcionesBorrador) {
  const clave = ctx ? B.claveAlmacen(ctx) : null;
  const [pendiente, setPendiente] = useState<BorradorPendiente | null>(null);
  const [almacen, setAlmacen] = useState<EstadoAlmacen>('ok');
  const [otraPestana, setOtraPestana] = useState(false);
  const [conflictos, setConflictosEstado] = useState<ConflictoVisible[]>([]);
  const conflictosRef = useRef<ConflictoVisible[]>([]);
  const setConflictos = useCallback((v: ConflictoVisible[]) => { conflictosRef.current = v; setConflictosEstado(v); }, []);
  const [desaparecidas, setDesaparecidas] = useState<B.EntradaBorrador[]>([]);
  const [divergentes, setDivergentesEstado] = useState<B.Divergente[]>([]);

  // Referencias para que las funciones vean siempre el estado actual.
  const ctxRef = useRef(ctx); ctxRef.current = ctx;
  const estRef = useRef(estudiantes); estRef.current = estudiantes;
  const opRef = useRef(opciones); opRef.current = opciones;
  /** Identificador de ESTA vista abierta: su clave propia en el almacenamiento. */
  const idRef = useRef<string>(nuevoId());
  /** Casillas escritas en pantalla, con su base. */
  const escritas = useRef<Record<string, B.EntradaBorrador>>({});
  /** Casillas que solo están en el borrador (conflictos y desaparecidas no recuperadas). */
  const retenidas = useRef<Record<string, B.EntradaBorrador>>({});
  /** Casillas con valores distintos de varias pestañas, sin elegir. */
  const divergentesRef = useRef<Record<string, B.EntradaBorrador[]>>({});
  /** false mientras hay un borrador encontrado sin decidir (no se escribe encima). */
  const decidido = useRef(true);
  /** Ya se pulsó Recuperar o Descartar aquí: no se vuelve a ofrecer, solo se avisa. */
  const decisionExplicita = useRef(false);
  /** Generación: invalida respuestas antiguas. */
  const gen = useRef(0);
  const nueva = () => ++gen.current;
  /** Último estado del servidor contrastado (para elegir entre divergentes). */
  const ultimoServidor = useRef<B.ValorServidor | null>(null);
  /** Versiones de borradores ajenos absorbidas aquí (clave → firma). */
  const absorbidasRef = useRef<Record<string, string>>({});
  /** Firma de lo último que escribió esta vista en su clave. */
  const ultimaFirma = useRef<string | null>(null);
  /** Candado propio: hay Web Locks y ya lo tenemos (solo entonces se escribe). */
  const candado = useRef<{ hay: boolean; listo: boolean; diferido: boolean; soltar: (() => void) | null }>(
    { hay: false, listo: false, diferido: false, soltar: null });

  const setDivergentes = useCallback(() => {
    setDivergentesEstado(Object.entries(divergentesRef.current).map(([clave, opciones]) => ({ clave, opciones })));
  }, []);

  /** Escribe la clave PROPIA de esta vista. Nunca la de otra pestaña. Con Web
   *  Locks, solo teniendo el candado propio (si aún no, se escribe al obtenerlo). */
  const persistir = useCallback((): boolean => {
    const c = ctxRef.current;
    if (!c || !decidido.current) return false;
    if (candado.current.hay && !candado.current.listo) { candado.current.diferido = true; return false; }
    const alm = almacenLocal();
    // Las marcas de claves que ya no existen sobran.
    const absorbidas: Record<string, string> = {};
    for (const [k, f] of Object.entries(absorbidasRef.current)) {
      try { if (alm && alm.getItem(k) !== null) absorbidas[k] = f; } catch { absorbidas[k] = f; }
    }
    absorbidasRef.current = absorbidas;
    const r = B.escribirBorrador(alm, c, { ...retenidas.current, ...escritas.current }, idRef.current,
      new Date(), divergentesRef.current, absorbidas);
    setAlmacen(r.ok ? 'ok' : r.motivo);
    if (r.ok) ultimaFirma.current = r.firma;
    return r.ok;
  }, []);

  /** Ofrece lo que haya guardado (sin aplicar nada). Las versiones ya absorbidas no cuentan. */
  const ofrecer = useCallback((bs: B.BorradorLeido[]) => {
    const m = B.combinar(bs);
    if (!m.claves.length) { setPendiente(null); decidido.current = true; return; }
    setPendiente({ casillas: m.claves, actualizado: m.actualizado, pestanas: m.pestanas });
    decidido.current = false;
  }, []);

  /** Tras recuperar o descartar: marca como absorbidas las versiones ajenas leídas
   *  (y conserva las marcas que traían), escribe la clave propia y, solo si se pudo,
   *  intenta borrar las de pestañas CERRADAS. Nunca borra una versión posterior. */
  const absorber = useCallback((c: B.ContextoBorrador, bs: B.BorradorLeido[]) => {
    const propia = B.clavePestana(c, idRef.current);
    const ajenas = bs.filter(b => b.clave !== propia);
    const marcas: Record<string, string> = {};
    for (const b of ajenas) for (const [k, f] of Object.entries(b.borrador.absorbidas || {})) if (k !== propia) marcas[k] = f;
    for (const b of ajenas) marcas[b.clave] = b.firma;
    absorbidasRef.current = marcas;
    if (!persistir()) return;     // sin espacio (o sin candado aún): no se borra nada ajeno
    const alm = almacenLocal();
    const mi = gen.current;
    void B.borrarSiAbandonadas(alm, candadosLocales(), ajenas.map(b => ({ clave: b.clave, firma: b.firma })))
      .then(n => { if (n && mi === gen.current) persistir(); });   // quita las marcas que ya sobran
  }, [persistir]);

  // Al entrar (o cambiar de curso/asignatura/usuario/año): ¿hay borrador?
  useEffect(() => {
    nueva();
    idRef.current = nuevoId();
    decisionExplicita.current = false;
    escritas.current = {};
    retenidas.current = {};
    divergentesRef.current = {};
    ultimoServidor.current = null;
    setOtraPestana(false);
    setConflictos([]);
    setDesaparecidas([]);
    setDivergentes();
    absorbidasRef.current = {};
    ultimaFirma.current = null;
    if (!ctx) { setPendiente(null); decidido.current = true; return () => { nueva(); }; }
    // Candado propio mientras esta vista esté abierta (Web Locks). Sin él no se escribe.
    const locks = candadosLocales();
    const estadoCandado = { hay: !!locks, listo: false, diferido: false, soltar: null as (() => void) | null };
    candado.current = estadoCandado;
    if (locks) {
      void locks.request(B.clavePestana(ctx, idRef.current), () => new Promise<void>(soltar => {
        estadoCandado.soltar = soltar;
        if (candado.current !== estadoCandado) { soltar(); return; }   // ya se desmontó
        estadoCandado.listo = true;
        if (estadoCandado.diferido) { estadoCandado.diferido = false; persistir(); }
      })).catch(() => {
        // Sin candado utilizable: se escribe igual y nunca se borra nada ajeno.
        if (candado.current === estadoCandado) { estadoCandado.hay = false; if (estadoCandado.diferido) persistir(); }
      });
    }
    const alm = almacenLocal();
    const estado = B.estadoAlmacen(alm);
    setAlmacen(estado);
    // Lleno: aún puede haber borradores anteriores que leer. Bloqueado: no.
    ofrecer(estado === 'no_disponible' ? [] : B.leerBorradores(alm, ctx));
    // Al desmontar o cambiar de contexto: lo que esté en vuelo queda inválido, ya
    // no se escribe y se suelta el candado (desde entonces la clave es «abandonada»).
    return () => {
      nueva();
      estadoCandado.listo = false; estadoCandado.hay = true; estadoCandado.diferido = false;
      if (candado.current === estadoCandado) candado.current = { hay: true, listo: false, diferido: false, soltar: null };
      estadoCandado.soltar?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave]);

  // Otras pestañas escribieron o borraron borradores de este contexto.
  useEffect(() => {
    if (!clave) return;
    const alCambiar = (e: StorageEvent) => {
      const c = ctxRef.current;
      if (!c || !B.esClaveDelContexto(e.key, c)) return;
      if (e.key === B.clavePestana(c, idRef.current)) {
        // Otra pestaña borró NUESTRA clave (p. ej. al recuperar o descartar):
        // lo de esta pantalla sigue siendo nuestro, se vuelve a escribir.
        if (e.newValue === null) persistir();
        setOtraPestana(true);
        return;
      }
      const nadaAqui = !Object.keys(escritas.current).length && !Object.keys(retenidas.current).length
        && !Object.keys(divergentesRef.current).length;
      // Otra pestaña marcó como absorbida NUESTRA versión actual (al recuperar o
      // descartar) mientras seguimos abiertos: lo de esta pantalla sigue siendo
      // nuestro, se vuelve a escribir (nueva versión, que vuelve a ofrecerse).
      if (decidido.current && !nadaAqui && ultimaFirma.current) {
        const otro = B.interpretarBorrador(e.newValue, c);
        if (otro?.absorbidas?.[B.clavePestana(c, idRef.current)] === ultimaFirma.current) persistir();
      }
      if (!decidido.current || (nadaAqui && !decisionExplicita.current)) {
        // Aún sin decidir aquí (o sin nada escrito aquí): se ofrece lo más
        // reciente, y cualquier recuperación en vuelo queda inválida.
        nueva();
        ofrecer(B.leerBorradores(almacenLocal(), c));
        return;
      }
      // Ya se está editando aquí: cada pestaña conserva su propia clave; solo se avisa.
      setOtraPestana(true);
    };
    const w = window;
    w.addEventListener('storage', alCambiar);
    return () => w.removeEventListener('storage', alCambiar);
  }, [clave, persistir, ofrecer]);

  /** Lo escrito en pantalla cambió: se copia al borrador propio. */
  const sincronizar = useCallback((casillas: B.CasillaNota[]) => {
    if (!ctxRef.current || !decidido.current) return;
    escritas.current = B.construirEntradas(casillas, escritas.current, B.mapaServidor(estRef.current));
    let cambioDiv = false;
    for (const k of Object.keys(escritas.current)) {
      delete retenidas.current[k];
      // Escribir en una casilla divergente decide por ella: vale lo escrito ahora.
      if (divergentesRef.current[k]) { delete divergentesRef.current[k]; cambioDiv = true; }
    }
    if (cambioDiv) setDivergentes();
    persistir();
  }, [persistir, setDivergentes]);

  const leerServidor = useCallback(async (c: B.ContextoBorrador): Promise<B.ValorServidor> => {
    const res = await api.get(`/calificaciones-secundaria/curso/${c.cursoId}/asignatura/${c.asignaturaId}`);
    const filas = res.data?.calificaciones;
    if (!Array.isArray(filas)) throw new Error('respuesta sin calificaciones');
    // Si cambió el año escolar activo, el borrador no corresponde a estas notas.
    if (typeof res.data?.ano_escolar === 'string' && res.data.ano_escolar !== c.ano) throw new Error('otro año escolar');
    return B.mapaServidor(filas);
  }, []);

  /** Recuperar los borradores encontrados: contrasta con el servidor y pone en
   *  pantalla, SIN guardar, solo lo que no entra en conflicto. */
  const recuperar = useCallback(async (): Promise<Fallo | { ok: true; recuperadas: number; yaEnServidor: number;
    conflictos: number; desaparecidas: number; divergentes: number }> => {
    const c = ctxRef.current;
    if (!c) return { ok: false, error: 'No hay borrador que recuperar.' };
    const mi = nueva();
    let servidor: B.ValorServidor;
    try {
      servidor = await leerServidor(c);
    } catch {
      if (mi !== gen.current) return { ok: false, error: CANCELADA, cancelada: true };
      return { ok: false, error: 'No se pudo comprobar con el servidor. El borrador sigue guardado en este navegador; inténtelo de nuevo.' };
    }
    if (mi !== gen.current) return { ok: false, error: CANCELADA, cancelada: true };
    // Se lee AHORA (no lo que se mostró al ofrecer): incluye lo último de otras pestañas.
    const alm = almacenLocal();
    const bs = B.leerBorradores(alm, c);
    const m = B.combinar(bs);
    if (!m.claves.length) { ofrecer(bs); return { ok: false, error: 'El borrador ya no está en este navegador (se guardó o se descartó en otra pestaña).' }; }
    const r = B.contrastar(m.unicas, servidor);
    escritas.current = {};
    for (const e of r.aplicables) escritas.current[B.claveCasilla(e.est, e.comp, e.campo)] = e;
    retenidas.current = {};
    for (const e of [...r.conflictos.map(x => x.entrada), ...r.desaparecidas]) retenidas.current[B.claveCasilla(e.est, e.comp, e.campo)] = e;
    divergentesRef.current = Object.fromEntries(m.divergentes.map(d => [d.clave, d.opciones]));
    ultimoServidor.current = servidor;
    setConflictos(r.conflictos.map(x => ({ ...x, enPantalla: false })));
    setDesaparecidas(r.desaparecidas);
    setDivergentes();
    decidido.current = true;
    decisionExplicita.current = true;
    setPendiente(null);
    // Copia propia con TODO lo combinado + marcas de lo absorbido; luego, solo
    // claves de pestañas cerradas y sin cambios. Sin espacio: no se toca nada.
    absorber(c, bs);
    opRef.current.agregar(r.aplicables);
    return { ok: true, recuperadas: r.aplicables.length, yaEnServidor: r.yaEnServidor.length,
      conflictos: r.conflictos.length, desaparecidas: r.desaparecidas.length, divergentes: m.divergentes.length };
  }, [leerServidor, absorber, ofrecer, setConflictos, setDivergentes]);

  /** Descartar los borradores encontrados (no toca el servidor). Se marcan como
   *  absorbidas las versiones leídas; solo se borran las de pestañas cerradas sin
   *  cambios. Una edición posterior de otra pestaña vuelve a ofrecerse. */
  const descartar = useCallback(() => {
    nueva();
    const c = ctxRef.current;
    const bs = c ? B.leerBorradores(almacenLocal(), c) : [];
    escritas.current = {};
    retenidas.current = {};
    divergentesRef.current = {};
    setConflictos([]);
    setDesaparecidas([]);
    setDivergentes();
    decidido.current = true;
    decisionExplicita.current = true;
    setPendiente(null);
    if (c) absorber(c, bs);
  }, [absorber, setConflictos, setDivergentes]);

  /** Antes de guardar: contrasta lo escrito con el servidor. Devuelve qué casillas
   *  se pueden enviar; los conflictos se quedan en pantalla y en el borrador. */
  const antesDeGuardar = useCallback(async (casillas: B.CasillaNota[]): Promise<Fallo | { ok: true; enviar: Set<string>;
    conflictos: number; yaEnServidor: number; desaparecidas: number }> => {
    const c = ctxRef.current;
    if (!c) return { ok: false, error: CANCELADA, cancelada: true };
    const mi = nueva();
    let servidor: B.ValorServidor;
    try {
      servidor = await leerServidor(c);
    } catch {
      if (mi !== gen.current) return { ok: false, error: CANCELADA, cancelada: true };
      return { ok: false, error: 'No se pudo comprobar con el servidor antes de guardar: no se envió nada. Lo escrito se conserva en pantalla y en el borrador.' };
    }
    if (mi !== gen.current) return { ok: false, error: CANCELADA, cancelada: true };
    ultimoServidor.current = servidor;
    const entradas = B.construirEntradas(casillas, escritas.current, B.mapaServidor(estRef.current));
    const r = B.contrastar(Object.values(entradas), servidor);
    const enviar = new Set(clavesDe(r.aplicables));
    // Ya en el servidor con ese mismo valor: confirmado por el servidor.
    if (r.yaEnServidor.length) opRef.current.quitar(clavesDe(r.yaEnServidor));
    const nuevos = r.conflictos.map(x => ({ ...x, enPantalla: true }));
    const kn = new Set(nuevos.map(n => B.claveCasilla(n.entrada.est, n.entrada.comp, n.entrada.campo)));
    setConflictos([...conflictosRef.current.filter(p => !kn.has(B.claveCasilla(p.entrada.est, p.entrada.comp, p.entrada.campo))), ...nuevos]);
    const kd = new Set(clavesDe(r.desaparecidas));
    setDesaparecidas(prev => [...prev.filter(e => !kd.has(B.claveCasilla(e.est, e.comp, e.campo))), ...r.desaparecidas]);
    return { ok: true, enviar, conflictos: r.conflictos.length, yaEnServidor: r.yaEnServidor.length,
      desaparecidas: r.desaparecidas.length };
  }, [leerServidor, setConflictos]);

  /** Resolver un conflicto: quedarse con el valor del servidor o con el propio. */
  const resolver = useCallback((k: string, opcion: 'servidor' | 'mio') => {
    const c = conflictosRef.current.find(p => B.claveCasilla(p.entrada.est, p.entrada.comp, p.entrada.campo) === k);
    if (!c) return;
    nueva();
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

  /** Elegir uno de los valores de una casilla divergente (o ninguno). El elegido
   *  pasa por el mismo contraste con el servidor que una recuperación. */
  const elegirDivergente = useCallback((k: string, indice: number | null) => {
    const opciones = divergentesRef.current[k];
    if (!opciones) return;
    nueva();
    delete divergentesRef.current[k];
    setDivergentes();
    const o = indice === null ? null : opciones[indice];
    if (!o || !ultimoServidor.current) { persistir(); return; }
    const r = B.contrastar([o], ultimoServidor.current);
    if (r.aplicables.length) {
      escritas.current[k] = o;
      opRef.current.agregar([o]);          // al cambiar la pantalla se copia al borrador
    } else if (r.conflictos.length) {
      retenidas.current[k] = o;
      setConflictos([...conflictosRef.current, { ...r.conflictos[0], enPantalla: false }]);
      persistir();
    } else if (r.desaparecidas.length) {
      retenidas.current[k] = o;
      setDesaparecidas(prev => [...prev, o]);
      persistir();
    } else {
      persistir();                          // ya estaba en el servidor con ese valor
    }
  }, [persistir, setConflictos, setDivergentes]);

  const descartarDesaparecida = useCallback((k: string) => {
    nueva();
    delete retenidas.current[k];
    setDesaparecidas(prev => prev.filter(e => B.claveCasilla(e.est, e.comp, e.campo) !== k));
    if (escritas.current[k]) opRef.current.quitar([k]); // al cambiar la pantalla se vuelve a copiar
    else persistir();
  }, [persistir]);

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

  return {
    activo: !!ctx,
    pendiente,
    almacen,
    otraPestana,
    conflictos,
    desaparecidas,
    divergentes,
    /** ¿Lo escrito queda copiado en el borrador? */
    persistible: !!ctx && almacen === 'ok' && !pendiente,
    sincronizar,
    recuperar,
    descartar,
    antesDeGuardar,
    resolver,
    elegirDivergente,
    descartarDesaparecida,
    confirmadas,
  };
}

export type BorradorNotas = ReturnType<typeof useBorradorNotas>;
