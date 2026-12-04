/**
 * NOTAS-BORRADOR · Borrador LOCAL de calificaciones de Secundaria (sin publicar).
 *
 * Lo escrito y aún no guardado se copia al almacenamiento de ESTE navegador
 * (localStorage), separado por colegio, maestro, año escolar, curso y
 * asignatura; dentro, cada casilla lleva su competencia y su período. Nada de
 * esto llega al servidor por sí solo: recuperar un borrador solo lo vuelve a
 * poner en pantalla como «sin guardar», y el maestro decide si lo guarda.
 *
 * Cada casilla recuerda el valor que tenía el servidor cuando se empezó a
 * editar («base»). Antes de recuperar y antes de guardar se contrasta con el
 * servidor:
 *   - servidor == base        → se puede aplicar (nadie la cambió);
 *   - servidor == lo escrito  → ya está en el servidor (confirmado): se quita;
 *   - otro valor              → CONFLICTO: se conserva el borrador y no se envía;
 *   - el estudiante no está   → se conserva y se avisa.
 *
 * Si el navegador no deja guardar (almacenamiento lleno o bloqueado), se
 * informa: lo escrito solo vive en la pantalla. Si se borran los datos del
 * navegador, el borrador se pierde: no hay copia en otro lugar.
 */

export type CampoNota = 'p1' | 'rp1' | 'p2' | 'rp2' | 'p3' | 'rp3' | 'p4' | 'rp4';
export const CAMPOS_NOTA: CampoNota[] = ['p1', 'rp1', 'p2', 'rp2', 'p3', 'rp3', 'p4', 'rp4'];

export interface ContextoBorrador {
  colegioId: number | null;
  usuarioId: number;
  ano: string;
  cursoId: number;
  asignaturaId: number;
}

export interface CasillaNota {
  est: number;
  comp: number;
  campo: CampoNota;
  valor: number | null;
}

export interface EntradaBorrador extends CasillaNota {
  periodo: number;
  /** Valor del servidor cuando se empezó a editar esta casilla. */
  base: number | null;
  editado: string;
}

export interface Borrador {
  v: 1;
  ctx: ContextoBorrador;
  actualizado: string;
  pestana: string;
  entradas: Record<string, EntradaBorrador>;
}

export interface Almacen {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export type ResultadoEscritura = { ok: true } | { ok: false; motivo: 'lleno' | 'no_disponible' };

const PREFIJO = 'educaone:borrador-notas:v1';

export const claveAlmacen = (c: ContextoBorrador) =>
  `${PREFIJO}:col${c.colegioId ?? 'x'}:usr${c.usuarioId}:ano${encodeURIComponent(c.ano)}:cur${c.cursoId}:asig${c.asignaturaId}`;

export const claveCasilla = (est: number, comp: number, campo: CampoNota) => `${est}|${comp}|${campo}`;

export const periodoDe = (campo: CampoNota) => Number(campo.replace(/[^0-9]/g, ''));

const esCampo = (c: unknown): c is CampoNota => typeof c === 'string' && (CAMPOS_NOTA as string[]).includes(c);
const esValor = (v: unknown): v is number | null =>
  v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100);

export const iguales = (a: number | null | undefined, b: number | null | undefined) =>
  (a ?? null) === null ? (b ?? null) === null : (b ?? null) !== null && Math.abs((a as number) - (b as number)) < 1e-9;

const esCuotaLlena = (e: unknown) =>
  /quota/i.test((e as { name?: string })?.name || '') || /quota/i.test(String((e as Error)?.message || ''));

/** ¿Se puede escribir en este almacenamiento? (prueba real de escritura). */
export function estadoAlmacen(alm: Almacen | null | undefined): 'ok' | 'lleno' | 'no_disponible' {
  if (!alm) return 'no_disponible';
  try {
    const k = `${PREFIJO}:prueba`;
    alm.setItem(k, '1');
    alm.removeItem(k);
    return 'ok';
  } catch (e) {
    return esCuotaLlena(e) ? 'lleno' : 'no_disponible';
  }
}

export const almacenDisponible = (alm: Almacen | null | undefined) => estadoAlmacen(alm) === 'ok';

/** Lee el borrador de un contexto. Un contenido dañado o de otro contexto se ignora. */
export function leerBorrador(alm: Almacen | null | undefined, ctx: ContextoBorrador): Borrador | null {
  if (!alm) return null;
  let crudo: string | null;
  try {
    crudo = alm.getItem(claveAlmacen(ctx));
  } catch {
    return null;
  }
  return interpretarBorrador(crudo, ctx);
}

export function interpretarBorrador(crudo: string | null, ctx: ContextoBorrador): Borrador | null {
  if (!crudo) return null;
  try {
    const b = JSON.parse(crudo);
    if (!b || b.v !== 1 || !b.ctx || claveAlmacen(b.ctx) !== claveAlmacen(ctx)) return null;
    const entradas: Record<string, EntradaBorrador> = {};
    for (const e of Object.values(b.entradas || {}) as EntradaBorrador[]) {
      if (!e || !Number.isInteger(e.est) || !Number.isInteger(e.comp) || e.comp < 1 || e.comp > 4
        || !esCampo(e.campo) || !esValor(e.valor) || !(e.base === null || typeof e.base === 'number')) continue;
      entradas[claveCasilla(e.est, e.comp, e.campo)] = { ...e, periodo: periodoDe(e.campo) };
    }
    if (!Object.keys(entradas).length) return null;
    return { v: 1, ctx: b.ctx, actualizado: String(b.actualizado || ''), pestana: String(b.pestana || ''), entradas };
  } catch {
    return null;
  }
}

/** Escribe (o, sin entradas, borra) el borrador de un contexto. */
export function escribirBorrador(alm: Almacen | null | undefined, ctx: ContextoBorrador,
  entradas: Record<string, EntradaBorrador>, pestana: string, ahora = new Date()): ResultadoEscritura {
  if (!alm) return { ok: false, motivo: 'no_disponible' };
  try {
    if (!Object.keys(entradas).length) {
      alm.removeItem(claveAlmacen(ctx));
      return { ok: true };
    }
    const b: Borrador = { v: 1, ctx, actualizado: ahora.toISOString(), pestana, entradas };
    alm.setItem(claveAlmacen(ctx), JSON.stringify(b));
    return { ok: true };
  } catch (e) {
    return { ok: false, motivo: esCuotaLlena(e) ? 'lleno' : 'no_disponible' };
  }
}

export function borrarBorrador(alm: Almacen | null | undefined, ctx: ContextoBorrador): boolean {
  if (!alm) return false;
  try {
    alm.removeItem(claveAlmacen(ctx));
    return true;
  } catch {
    return false;
  }
}

/** Valor actual del servidor de una casilla; `undefined` si el estudiante no está en la lista. */
export type ValorServidor = (est: number, comp: number, campo: CampoNota) => number | null | undefined;

type FilaServidor = { estudiante: { id: number }; competencias: Record<number | string, Partial<Record<CampoNota, number | null>> | undefined> };

export function mapaServidor(filas: FilaServidor[]): ValorServidor {
  const porId = new Map(filas.map(f => [f.estudiante.id, f]));
  return (est, comp, campo) => {
    const f = porId.get(est);
    if (!f) return undefined;
    const c = f.competencias?.[comp];
    return (c?.[campo] ?? null) as number | null;
  };
}

export interface Conflicto {
  entrada: EntradaBorrador;
  /** Valor que tiene ahora el servidor. */
  actual: number | null;
}

export interface Contraste {
  aplicables: EntradaBorrador[];
  yaEnServidor: EntradaBorrador[];
  conflictos: Conflicto[];
  desaparecidas: EntradaBorrador[];
}

export function contrastar(entradas: EntradaBorrador[], servidor: ValorServidor): Contraste {
  const out: Contraste = { aplicables: [], yaEnServidor: [], conflictos: [], desaparecidas: [] };
  for (const e of entradas) {
    const actual = servidor(e.est, e.comp, e.campo);
    if (actual === undefined) out.desaparecidas.push(e);
    else if (iguales(actual, e.valor)) out.yaEnServidor.push(e);
    else if (iguales(actual, e.base)) out.aplicables.push(e);
    else out.conflictos.push({ entrada: e, actual });
  }
  return out;
}

/** Arma las entradas del borrador a partir de lo escrito. La base de una casilla
 *  ya conocida se conserva; la de una casilla nueva es el valor del servidor AHORA. */
export function construirEntradas(casillas: CasillaNota[], basesPrevias: Record<string, EntradaBorrador>,
  servidor: ValorServidor, ahora = new Date()): Record<string, EntradaBorrador> {
  const out: Record<string, EntradaBorrador> = {};
  for (const c of casillas) {
    if (!esValor(c.valor)) continue;
    const k = claveCasilla(c.est, c.comp, c.campo);
    const previa = basesPrevias[k];
    const base = previa ? previa.base : (servidor(c.est, c.comp, c.campo) ?? null);
    const mismoValor = previa && iguales(previa.valor, c.valor);
    out[k] = { ...c, periodo: periodoDe(c.campo), base, editado: mismoValor ? previa.editado : ahora.toISOString() };
  }
  return out;
}

// ── Conversión con el estado de cada vista ──

/** Vista por competencia: clave «est-comp» → { p1?, rp1?, … }. */
export type EditadasCompetencia = Record<string, Partial<Record<CampoNota, number | null>>>;
/** Vista por período: clave «est-comp-periodo» → { p?, rp? }. */
export type EditadasPeriodo = Record<string, { p?: number | null; rp?: number | null }>;

export function desdeCompetencia(ed: EditadasCompetencia): CasillaNota[] {
  const out: CasillaNota[] = [];
  for (const [k, campos] of Object.entries(ed)) {
    const [est, comp] = k.split('-').map(Number);
    for (const [campo, valor] of Object.entries(campos)) {
      if (esCampo(campo)) out.push({ est, comp, campo, valor: valor ?? null });
    }
  }
  return out;
}

export function haciaCompetencia(casillas: CasillaNota[]): EditadasCompetencia {
  const out: EditadasCompetencia = {};
  for (const c of casillas) {
    const k = `${c.est}-${c.comp}`;
    out[k] = { ...(out[k] || {}), [c.campo]: c.valor };
  }
  return out;
}

export function desdePeriodo(ed: EditadasPeriodo): CasillaNota[] {
  const out: CasillaNota[] = [];
  for (const [k, campos] of Object.entries(ed)) {
    const [est, comp, per] = k.split('-').map(Number);
    if ('p' in campos) out.push({ est, comp, campo: `p${per}` as CampoNota, valor: campos.p ?? null });
    if ('rp' in campos) out.push({ est, comp, campo: `rp${per}` as CampoNota, valor: campos.rp ?? null });
  }
  return out;
}

export function haciaPeriodo(casillas: CasillaNota[]): EditadasPeriodo {
  const out: EditadasPeriodo = {};
  for (const c of casillas) {
    const per = periodoDe(c.campo);
    const k = `${c.est}-${c.comp}-${per}`;
    out[k] = { ...(out[k] || {}), [c.campo.startsWith('rp') ? 'rp' : 'p']: c.valor };
  }
  return out;
}

/** Nombre legible de una casilla: «C2 · P1», «C3 · RP2». */
export const nombreCasilla = (comp: number, campo: CampoNota) => `C${comp} · ${campo.toUpperCase()}`;

/** Añade casillas al estado de la vista por competencia (sin tocar las demás). */
export function agregarCompetencia(prev: EditadasCompetencia, casillas: CasillaNota[]): EditadasCompetencia {
  const out: EditadasCompetencia = { ...prev };
  for (const c of casillas) {
    const k = `${c.est}-${c.comp}`;
    out[k] = { ...(out[k] || {}), [c.campo]: c.valor };
  }
  return out;
}

/** Quita casillas (claves «est|comp|campo») del estado de la vista por competencia. */
export function quitarCompetencia(prev: EditadasCompetencia, claves: string[]): EditadasCompetencia {
  const out: EditadasCompetencia = {};
  const fuera = new Set(claves);
  for (const [k, campos] of Object.entries(prev)) {
    const [est, comp] = k.split('-').map(Number);
    const resto = Object.fromEntries(Object.entries(campos)
      .filter(([campo]) => !fuera.has(claveCasilla(est, comp, campo as CampoNota))));
    if (Object.keys(resto).length) out[k] = resto;
  }
  return out;
}

export function agregarPeriodo(prev: EditadasPeriodo, casillas: CasillaNota[]): EditadasPeriodo {
  const out: EditadasPeriodo = { ...prev };
  for (const c of casillas) {
    const k = `${c.est}-${c.comp}-${periodoDe(c.campo)}`;
    out[k] = { ...(out[k] || {}), [c.campo.startsWith('rp') ? 'rp' : 'p']: c.valor };
  }
  return out;
}

export function quitarPeriodo(prev: EditadasPeriodo, claves: string[]): EditadasPeriodo {
  const out: EditadasPeriodo = {};
  const fuera = new Set(claves);
  for (const [k, campos] of Object.entries(prev)) {
    const [est, comp, per] = k.split('-').map(Number);
    const resto: { p?: number | null; rp?: number | null } = {};
    if ('p' in campos && !fuera.has(claveCasilla(est, comp, `p${per}` as CampoNota))) resto.p = campos.p;
    if ('rp' in campos && !fuera.has(claveCasilla(est, comp, `rp${per}` as CampoNota))) resto.rp = campos.rp;
    if (Object.keys(resto).length) out[k] = resto;
  }
  return out;
}
