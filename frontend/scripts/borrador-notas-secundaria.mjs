/**
 * NOTAS-BORRADOR · Borrador local de calificaciones de Secundaria (datos sintéticos).
 *
 * Sin framework ni DOM: compila con esbuild el código REAL de
 *   - pages/academico/secundaria/TabNotasPorPeriodo.tsx   (vista por período)
 *   - pages/academico/secundaria/TabNotasRegulares.tsx    (vista por competencia)
 *   - pages/academico/secundaria/AvisosBorrador.tsx       (avisos y botones)
 *   - pages/academico/secundaria/useBorradorNotas.ts + utils/borradorNotas.ts
 * y lo ejecuta con un mini-motor de hooks. Se simulan:
 *   - un servidor en memoria (GET de notas del curso/asignatura y POST por
 *     competencia, con períodos cerrados que se ignoran y estudiantes rechazados);
 *   - el almacenamiento del navegador COMPARTIDO entre «pestañas» (cada pestaña
 *     es una ventana simulada con sus propios oyentes del evento `storage`),
 *     que puede llenarse o bloquearse;
 *   - la pérdida de conexión (GET y POST fallan sin respuesta).
 *
 *   cd frontend && node scripts/borrador-notas-secundaria.mjs
 */
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';

const aqui = dirname(fileURLToPath(import.meta.url));
// EO_SRC: otra copia de src (p. ej. mutada) para comprobar que las pruebas detectan el fallo.
const SRC = process.env.EO_SRC ? resolve(process.env.EO_SRC) : join(aqui, '..', 'src');

let ok = 0; const fallos = [];
const prueba = async (nombre, fn) => {
  try { await fn(); ok++; console.log(`  \x1b[92mPASA\x1b[0m  ${nombre}`); }
  catch (e) { fallos.push([nombre, e.message]); console.log(`  \x1b[91mFALLA\x1b[0m ${nombre}\n        ${e.stack?.split('\n').slice(0, 3).join('\n        ')}`); }
};
const si = (c, msg) => { if (!c) throw new Error(msg || 'falso'); };
const igual = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg || 'distinto'}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

// ───────────── Mini-motor de hooks (render superficial) ─────────────
const MOTOR = `
let actual = null;
export const Fragment = Symbol('Fragment');
export const jsx = (type, props, key) => ({ type, props: props || {}, key });
export const jsxs = jsx;
const iguales = (a, b) => a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
export function useState(inicial) {
  const inst = actual, i = inst.i++;
  if (!(i in inst.hooks)) inst.hooks[i] = { valor: typeof inicial === 'function' ? inicial() : inicial };
  const h = inst.hooks[i];
  if (!h.set) h.set = (v) => {
    const nuevo = typeof v === 'function' ? v(h.valor) : v;
    if (!inst.montado) return;
    h.valor = nuevo; inst.sucio = true;
  };
  return [h.valor, h.set];
}
export function useRef(inicial) {
  const inst = actual, i = inst.i++;
  if (!(i in inst.hooks)) inst.hooks[i] = { current: inicial };
  return inst.hooks[i];
}
export function useMemo(fn, deps) {
  const inst = actual, i = inst.i++;
  const h = inst.hooks[i] || (inst.hooks[i] = {});
  if (!h.hecho || !deps || !iguales(h.deps, deps)) { h.deps = deps; h.memo = fn(); h.hecho = true; }
  return h.memo;
}
export function useCallback(fn, deps) { return useMemo(() => fn, deps); }
export function useEffect(fn, deps) {
  const inst = actual, i = inst.i++;
  const h = inst.hooks[i] || (inst.hooks[i] = {});
  if (!deps || !iguales(h.deps, deps)) { h.deps = deps; inst.pendientes.push(h); h.fn = fn; }
}
export function montar(Comp, props) {
  const inst = { Comp, props, hooks: {}, pendientes: [], montado: true, sucio: true, arbol: null };
  const render = () => {
    let vueltas = 0;
    while (inst.sucio && inst.montado && vueltas++ < 50) {
      inst.sucio = false; inst.i = 0; actual = inst;
      inst.arbol = Comp(inst.props);
      actual = null;
      const pend = inst.pendientes.splice(0);
      for (const h of pend) { if (h.limpiar) h.limpiar(); const r = h.fn(); h.limpiar = typeof r === 'function' ? r : null; }
    }
    return inst.arbol;
  };
  inst.render = render;
  inst.actualizar = (props) => { inst.props = { ...inst.props, ...props }; inst.sucio = true; render(); };
  inst.desmontar = () => { for (const h of Object.values(inst.hooks)) if (h && h.limpiar) { h.limpiar(); h.limpiar = null; } inst.montado = false; };
  render();
  return inst;
}
`;

// ───────────── Servidor simulado (api) ─────────────
const API = `
export const servidor = { red: true, ano: 'S-2026', filas: () => [], post: () => ({ data: {} }), gets: 0, posts: [],
  retenerGet: false, colaGet: [] };
const sinRed = () => Object.assign(new Error('Network Error'), { isAxiosError: true });
const api = {
  get: async (url) => {
    servidor.gets++;
    // Con retenerGet, la respuesta espera a que la prueba la suelte (colaGet[i].soltar()).
    if (servidor.retenerGet) await new Promise((soltar) => servidor.colaGet.push({ url, soltar }));
    else await null;
    if (!servidor.red) throw sinRed();
    return { data: { calificaciones: servidor.filas(), ano_escolar: servidor.ano,
      periodos_cerrados: { p1: false, p2: false, p3: false, p4: false } } };
  },
  post: async (url, body) => {
    servidor.posts.push(JSON.parse(JSON.stringify(body)));
    await null;
    if (!servidor.red) throw sinRed();
    return servidor.post(body);
  },
};
export default api;
`;

const res = await build({
  stdin: {
    contents: `
export { TabNotasPorPeriodo } from './pages/academico/secundaria/TabNotasPorPeriodo';
export { TabNotasRegulares } from './pages/academico/secundaria/TabNotasRegulares';
export { AvisosBorrador } from './pages/academico/secundaria/AvisosBorrador';
export * as B from './utils/borradorNotas';
export { servidor } from './services/api';
export { montar } from 'motor/jsx-runtime';`,
    resolveDir: SRC, loader: 'js',
  },
  bundle: true, write: false, format: 'esm', platform: 'node',
  jsx: 'automatic', jsxImportSource: 'motor', logLevel: 'silent',
  plugins: [{
    name: 'sustitutos',
    setup(b) {
      b.onResolve({ filter: /^react$|^motor\/jsx-runtime$|^motor\/jsx-dev-runtime$/ }, () => ({ path: 'motor', namespace: 'v' }));
      b.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'v' }));
      b.onResolve({ filter: /components\/ui$/ }, () => ({ path: 'ui', namespace: 'v' }));
      b.onResolve({ filter: /^lucide-react$/ }, () => ({ path: 'iconos', namespace: 'v' }));
      b.onLoad({ filter: /.*/, namespace: 'v' }, (a) => ({
        loader: 'js', resolveDir: SRC,
        contents: a.path === 'motor' ? MOTOR
          : a.path === 'api' ? API
          : a.path === 'ui' ? 'export const Button = () => null; export const Alert = () => null;'
          : 'const I = () => null; export const Save=I,BookOpen=I,ChevronDown=I,CheckCircle=I;',
      }));
    },
  }],
});
const M = await import('data:text/javascript;base64,' + Buffer.from(res.outputFiles[0].text).toString('base64'));
const { B, servidor } = M;

// ───────────── Navegador simulado: almacenamiento compartido entre pestañas ─────────────
const mundo = { datos: new Map(), lleno: false, bloqueado: false, ventanas: [], eventos: [],
  candados: new Map(), sinCandados: false, antesDeBorrar: null };
// Web Locks compartido entre pestañas (mismo origen). request(nombre, [{ifAvailable}], cb):
// si está ocupado e ifAvailable → cb(null); si no, se concede y se suelta al resolverse cb.
const gestorCandados = {
  request(nombre, a, b) {
    const opciones = typeof a === 'function' ? {} : (a || {});
    const cb = typeof a === 'function' ? a : b;
    return Promise.resolve().then(() => {
      if (mundo.candados.has(nombre)) {
        if (opciones.ifAvailable) return cb(null);
        throw new Error('prueba: espera de candado no simulada');
      }
      mundo.candados.set(nombre, true);
      return Promise.resolve().then(() => cb({ name: nombre })).finally(() => mundo.candados.delete(nombre));
    });
  },
};
// Como el navegador: el evento `storage` llega a las OTRAS pestañas, DESPUÉS.
// Para que las pruebas sean deterministas, los eventos se encolan y solo se
// entregan cuando la prueba llama a entregarEventos() (esperar() lo hace).
const avisar = (origen, key, oldValue, newValue) => {
  for (const w of mundo.ventanas) if (w !== origen) mundo.eventos.push({ w, ev: { key, oldValue, newValue } });
};
const entregarEventos = () => {
  const previa = ventanaActual;
  while (mundo.eventos.length) {
    const { w, ev } = mundo.eventos.shift();
    ventanaActual = w;                    // el oyente corre en SU pestaña
    for (const f of [...w.oyentes]) f(ev);
  }
  ventanaActual = previa;
};
const crearVentana = (nombre) => {
  const v = { nombre, oyentes: new Set(), confirmar: true, confirms: [] };
  v.confirm = (t) => { v.confirms.push(t); return v.confirmar; };
  v.addEventListener = (t, f) => { if (t === 'storage') v.oyentes.add(f); };
  v.removeEventListener = (t, f) => { if (t === 'storage') v.oyentes.delete(f); };
  const almacen = {
    getItem: (k) => (mundo.datos.has(k) ? mundo.datos.get(k) : null),
    setItem: (k, val) => {
      if (mundo.lleno) throw Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
      const viejo = almacen.getItem(k); mundo.datos.set(k, String(val)); avisar(v, k, viejo, String(val));
    },
    removeItem: (k) => {
      // Gancho de prueba: algo ocurre JUSTO entre la comprobación y el borrado.
      if (mundo.antesDeBorrar) { const previa = ventanaActual; mundo.antesDeBorrar(k); ventanaActual = previa; }
      if (!mundo.datos.has(k)) return; const viejo = mundo.datos.get(k); mundo.datos.delete(k); avisar(v, k, viejo, null);
    },
    get length() { return mundo.datos.size; },
    key: (i) => [...mundo.datos.keys()][i] ?? null,
  };
  Object.defineProperty(v, 'navigator', { get: () => (mundo.sinCandados ? {} : { locks: gestorCandados }) });
  Object.defineProperty(v, 'localStorage', { get: () => { if (mundo.bloqueado) throw new Error('SecurityError: access denied'); return almacen; } });
  mundo.ventanas.push(v);
  return v;
};
let ventanaActual = null;
Object.defineProperty(globalThis, 'window', { get: () => ventanaActual, configurable: true });
const usar = (v) => { ventanaActual = v; };

// ───────────── Datos sintéticos del servidor ─────────────
const CAMPOS = ['p1', 'rp1', 'p2', 'rp2', 'p3', 'rp3', 'p4', 'rp4'];
const ALUMNOS = [
  { id: 101, nombre: 'Ana Sintética', no: 1 },
  { id: 102, nombre: 'Beto Prueba', no: 2 },
  { id: 103, nombre: 'Carla Ficticia', no: 3 },
];
const notas = new Map();          // "est|comp|campo" → valor (lo que el servidor tiene)
let cerrados = new Set();         // períodos cerrados: el servidor IGNORA esas casillas
let rechazar = new Set();         // estudiantes cuyo POST se rechaza (400)
let guardarYPerderRespuesta = false; // guarda y luego «se cae» la respuesta
let alumnos = ALUMNOS;
const filas = () => alumnos.map(a => ({
  estudiante: { id: a.id, nombre_completo: a.nombre, no_lista: a.no, retirado: false },
  permanencia: null, cf: null, literal: null, evaluacion_extra: null,
  pc_por_periodo: { pc1: null, pc2: null, pc3: null, pc4: null },
  competencias: Object.fromEntries([1, 2, 3, 4].map(c => [c, {
    ...Object.fromEntries(CAMPOS.map(f => [f, notas.has(`${a.id}|${c}|${f}`) ? notas.get(`${a.id}|${c}|${f}`) : null])),
    promedio_competencia: null,
  }])),
}));
servidor.filas = filas;
servidor.post = (body) => {
  if (rechazar.has(body.estudiante_id)) throw { response: { status: 400, data: { error: 'Rechazada por el servidor (prueba)' } } };
  const ign = [];
  for (const f of CAMPOS) if (f in body) {
    const per = Number(f.replace(/\D/g, ''));
    if (cerrados.has(per)) { if (!ign.includes(per)) ign.push(per); continue; }
    if (body[f] === null) notas.delete(`${body.estudiante_id}|${body.competencia_numero}|${f}`);
    else notas.set(`${body.estudiante_id}|${body.competencia_numero}|${f}`, body[f]);
  }
  if (guardarYPerderRespuesta) throw Object.assign(new Error('timeout'), { isAxiosError: true });
  return { data: { periodos_cerrados_ignorados: ign } };
};
/** Otra sesión (otro dispositivo) cambia una nota directamente en el servidor. */
const otraSesion = (est, comp, campo, v) => notas.set(`${est}|${comp}|${campo}`, v);

const reiniciar = () => {
  mundo.datos.clear(); mundo.lleno = false; mundo.bloqueado = false; mundo.ventanas.length = 0; mundo.eventos.length = 0;
  mundo.candados.clear(); mundo.sinCandados = false; mundo.antesDeBorrar = null;
  servidor.retenerGet = false; servidor.colaGet.length = 0;
  notas.clear(); cerrados = new Set(); rechazar = new Set(); guardarYPerderRespuesta = false; alumnos = ALUMNOS;
  servidor.red = true; servidor.ano = 'S-2026'; servidor.gets = 0; servidor.posts.length = 0;
  // Notas ya publicadas (sintéticas).
  otraSesion(101, 1, 'p1', 80); otraSesion(102, 1, 'p1', 65); otraSesion(103, 2, 'p1', 90);
};

const CTX = { colegioId: 7, usuarioId: 501, ano: 'S-2026', cursoId: 31, asignaturaId: 9 };
const clave = (c = CTX) => B.claveAlmacen(c);
/** Claves del contexto en el almacenamiento (una por pestaña/visita). */
const clavesDe = (c = CTX) => [...mundo.datos.keys()].filter(k => B.esClaveDelContexto(k, c)).sort();
/** Unión de TODOS los borradores del contexto (lo recuperable). Casillas con
 *  valores distintos aparecen en `divergentes`. */
const almDirecto = { getItem: k => (mundo.datos.has(k) ? mundo.datos.get(k) : null), setItem() {}, removeItem() {},
  get length() { return mundo.datos.size; }, key: i => [...mundo.datos.keys()][i] ?? null };
const guardado = (c = CTX) => {
  const m = B.combinar(B.leerBorradores(almDirecto, c));
  if (!m.claves.length) return null;
  return { entradas: Object.fromEntries(m.unicas.map(e => [B.claveCasilla(e.est, e.comp, e.campo), e])),
    divergentes: Object.fromEntries(m.divergentes.map(d => [d.clave, d.opciones.map(o => o.valor)])), claves: clavesDe(c) };
};

// ───────────── Utilidades del árbol ─────────────
const esperar = async () => { for (let i = 0; i < 25; i++) { entregarEventos(); await new Promise(r => setImmediate(r)); } entregarEventos(); };
const nodos = (n, out = []) => {
  if (!n || typeof n !== 'object') return out;
  if (Array.isArray(n)) { n.forEach(x => nodos(x, out)); return out; }
  out.push(n); nodos(n.props?.children, out); return out;
};
const texto = (n) => typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(texto).join('') : n && n.props ? texto(n.props.children) : '';

const montarVista = async (Comp, ventana, { ctx = CTX, puedeEditar = true } = {}) => {
  usar(ventana);
  const vista = { ventana, edicion: null };
  vista.inst = M.montar(Comp, {
    estudiantes: filas(), asignaturaId: 9, puedeEditar, cursoId: 31, contextoBorrador: ctx,
    periodosCerrados: { p1: false, p2: false, p3: false, p4: false },
    onEstadoEdicion: (e) => { vista.edicion = e; },
    onReload: async () => { vista.inst.actualizar({ estudiantes: filas() }); },
  });
  vista.Comp = Comp;
  const desmontar = vista.inst.desmontar;
  vista.inst.desmontar = () => { usar(ventana); desmontar(); };
  // Como en el navegador: el candado propio (Web Locks) se concede enseguida, de forma asíncrona.
  for (let i = 0; i < 10; i++) await null;
  pintar(vista);
  return vista;
};
const pintar = (v) => { usar(v.ventana); v.inst.render(); return v.inst.arbol; };
const borradorDe = (v) => nodos(pintar(v)).find(n => n.props && n.props.borrador && n.props.nombreDe).props.borrador;

/** Celda (input o span) de la vista por período, en el período activo. */
const celdaPeriodo = (v, est, comp, tipo) => {
  const fila = nodos(pintar(v)).find(n => n.type === 'tr' && n.key == est);
  const tds = nodos(fila.props.children).filter(n => n.type === 'td');
  const td = tds[2 + (comp - 1) * 2 + (tipo === 'rp' ? 1 : 0)];
  return nodos(td.props.children)[0];
};
const irAPeriodo = (v, n) => {
  const b = nodos(pintar(v)).find(x => x.type === 'button' && texto(x).startsWith(`Período ${n}`));
  b.props.onClick(); pintar(v);
};
const escribirPeriodo = (v, est, comp, tipo, valor) => {
  const c = celdaPeriodo(v, est, comp, tipo);
  si(c.type === 'input' && !c.props.disabled, `la casilla ${est}/C${comp}/${tipo} no es editable`);
  c.props.onChange({ target: { value: valor === null ? '' : String(valor) } });
  pintar(v);
};
/** Celda de la vista por competencia. */
const celdaCompetencia = (v, est, comp, campo) => {
  let arbol = pintar(v);
  const sel = nodos(arbol).find(n => n.type === 'select');
  if (String(sel.props.value) !== String(comp)) { sel.props.onChange({ target: { value: String(comp) } }); arbol = pintar(v); }
  const fila = nodos(arbol).find(n => n.type === 'tr' && n.key === `${est}-${comp}`);
  const tds = nodos(fila.props.children).filter(n => n.type === 'td');
  return nodos(tds[2 + CAMPOS.indexOf(campo)].props.children)[0];
};
const escribirCompetencia = (v, est, comp, campo, valor) => {
  const c = celdaCompetencia(v, est, comp, campo);
  si(c.type === 'input' && !c.props.disabled, `la casilla ${est}/C${comp}/${campo} no es editable`);
  c.props.onChange({ target: { value: valor === null ? '' : String(valor) } });
  pintar(v);
};
const botonVista = (v, contiene) => nodos(pintar(v)).find(n => typeof n.type === 'function' && n.props && texto(n.props.children).includes(contiene));
const guardar = async (v) => {
  usar(v.ventana);
  const b = nodos(pintar(v)).find(n => typeof n.type === 'function' && n.props?.onClick && texto(n.props.children).startsWith('Guardar ('));
  si(b, 'no está el botón Guardar');
  si(!b.props.disabled, 'Guardar está deshabilitado');
  await b.props.onClick(); await esperar(); pintar(v);
};
const mensaje = (v) => { const a = nodos(pintar(v)).find(n => n.props && n.props.variant && n.props.onClose); return a ? { tipo: a.props.variant, texto: texto(a.props.children) } : null; };
/** Monta los AVISOS reales con el borrador real de la vista y pulsa un botón. */
const avisos = (v) => {
  usar(v.ventana);
  const nodo = nodos(pintar(v)).find(n => n.props && n.props.borrador && n.props.nombreDe);
  const a = M.montar(nodo.type, nodo.props);
  return a;
};
const pulsarAviso = async (v, contiene) => {
  const a = avisos(v);
  const b = nodos(a.arbol).find(n => n.type === 'button' && texto(n).includes(contiene));
  si(b, `no está el botón «${contiene}»`);
  usar(v.ventana);
  await b.props.onClick();
  await esperar(); pintar(v);
  return a;
};
const editadasEnPantalla = (v) => {
  const ed = v.edicion; return ed ? ed.pendientes : 0;
};

// ═════════════════ Pruebas ═════════════════
const { TabNotasPorPeriodo: PER, TabNotasRegulares: COMP } = M;

console.log('\n1. Borrador por contexto (vista por período)');
await prueba('lo escrito se copia al borrador con su base; la clave separa colegio, maestro, año, curso y asignatura', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 88);
  escribirPeriodo(v, 102, 3, 'p', 71);
  igual(clave(), 'educaone:borrador-notas:v1:col7:usr501:anoS-2026:cur31:asig9', 'clave base');
  igual(clavesDe().length, 1, 'una sola clave (la de esta vista)');
  si(/^educaone:borrador-notas:v1:col7:usr501:anoS-2026:cur31:asig9:pes[a-z0-9]+$/.test(clavesDe()[0]), clavesDe()[0]);
  const g = guardado();
  si(g, 'no hay borrador');
  igual(Object.keys(g.entradas).sort(), ['101|1|p1', '102|3|p1'], 'casillas');
  igual([g.entradas['101|1|p1'].valor, g.entradas['101|1|p1'].base, g.entradas['101|1|p1'].periodo], [88, 80, 1], 'valor/base/período');
  igual(g.entradas['102|3|p1'].base, null, 'base de casilla vacía');
  igual(servidor.posts.length, 0, 'no se publicó nada');
  si(v.edicion.borrador === true, 'el padre debe saber que quedó en borrador');
});

await prueba('cambio de período: cada casilla queda en SU período (competencia y período en la casilla)', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 2, 'p', 75);
  irAPeriodo(v, 2);
  escribirPeriodo(v, 101, 2, 'p', 60);
  escribirPeriodo(v, 101, 2, 'rp', 72);
  const g = guardado();
  igual(Object.keys(g.entradas).sort(), ['101|2|p1', '101|2|p2', '101|2|rp2'], 'casillas');
  igual([g.entradas['101|2|p1'].valor, g.entradas['101|2|p2'].valor, g.entradas['101|2|rp2'].valor], [75, 60, 72], 'valores');
  irAPeriodo(v, 1);
  igual(celdaPeriodo(v, 101, 2, 'p').props.value, 75, 'P1 sigue en pantalla');
});

console.log('\n2. Recarga, salida y regreso: ofrecer, nunca recuperar ni publicar solo');
await prueba('recarga: se ofrece Recuperar/Descartar; nada se pone en pantalla ni se publica; casillas bloqueadas', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  v.inst.desmontar();                       // recarga / salir
  const gets = servidor.gets;
  v = await montarVista(PER, w);                  // volver
  const b = borradorDe(v);
  si(b.pendiente && b.pendiente.casillas.length === 1, 'debe ofrecer el borrador');
  const c = celdaPeriodo(v, 101, 1, 'p');
  igual(c.props.value, 80, 'en pantalla está lo del servidor, no el borrador');
  si(c.props.disabled, 'las casillas quedan bloqueadas mientras no se decide');
  igual(editadasEnPantalla(v), 0, 'sin cambios en pantalla');
  igual(servidor.posts.length, 0, 'sin POST');
  igual(servidor.gets, gets, 'ni siquiera se consulta hasta que se pulse Recuperar');
  const a = avisos(v);
  si(texto(a.arbol).includes('Hay un borrador de notas sin guardar'), 'aviso visible');
  si(nodos(a.arbol).some(n => n.type === 'button' && texto(n).includes('Recuperar borrador')), 'botón Recuperar');
  si(nodos(a.arbol).some(n => n.type === 'button' && texto(n).includes('Descartarlo')), 'botón Descartarlo');
  // Mientras no decide, nada pisa el borrador.
  si(guardado().entradas['101|1|p1'].valor === 88, 'borrador intacto');
});

await prueba('Recuperar: contrasta con el servidor y pone en pantalla SIN guardar; luego Guardar publica', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  escribirPeriodo(v, 103, 1, 'p', 77);
  v.inst.desmontar();
  v = await montarVista(PER, w);
  const gets = servidor.gets;
  await pulsarAviso(v, 'Recuperar borrador');
  si(servidor.gets === gets + 1, 'contrastó con el servidor');
  igual(servidor.posts.length, 0, 'recuperar no publica');
  const c = celdaPeriodo(v, 101, 1, 'p');
  igual([c.props.value, c.props['data-sin-guardar'], !!c.props.disabled], [88, 'si', false], 'en pantalla, sin guardar, editable');
  igual(editadasEnPantalla(v), 2, 'dos pendientes');
  si(/recuperado: 2 casilla/.test(mensaje(v).texto) && /SIN guardar/.test(mensaje(v).texto), mensaje(v)?.texto);
  await guardar(v);
  igual(servidor.posts.length, 2, 'ahora sí se envió');
  igual(notas.get('101|1|p1'), 88, 'publicada');
  igual(guardado(), null, 'borrador vacío tras confirmar todo');
});

await prueba('Descartarlo: borra el borrador local; el servidor no cambia', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  v.inst.desmontar();
  v = await montarVista(PER, w);
  await pulsarAviso(v, 'Descartarlo');
  igual(guardado(), null, 'borrador borrado');
  igual(notas.get('101|1|p1'), 80, 'servidor intacto');
  igual(servidor.posts.length, 0, 'sin POST');
  si(!celdaPeriodo(v, 101, 1, 'p').props.disabled, 'se puede volver a escribir');
  si(w.confirms.some(t => /Descartar el borrador/.test(t)), 'pidió confirmación');
});

await prueba('Descartarlo con «Cancelar» en la confirmación: el borrador sigue', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  v.inst.desmontar();
  v = await montarVista(PER, w);
  w.confirmar = false;
  await pulsarAviso(v, 'Descartarlo');
  si(guardado() && borradorDe(v).pendiente, 'el borrador debe seguir');
});

await prueba('cambio de curso: el borrador de otro curso no aparece; al volver, se ofrece el suyo', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  v.inst.desmontar();
  const CTX2 = { ...CTX, cursoId: 32 };
  v = await montarVista(PER, w, { ctx: CTX2 });
  si(!borradorDe(v).pendiente, 'otro curso: sin borrador');
  escribirPeriodo(v, 102, 1, 'p', 70);
  si(guardado(CTX2) && guardado().entradas['101|1|p1'], 'dos borradores separados');
  v.inst.desmontar();
  v = await montarVista(PER, w);
  igual(borradorDe(v).pendiente.casillas, ['101|1|p1'], 'vuelve el del curso 31');
});

await prueba('otra asignatura u otro año escolar: borradores separados', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  v.inst.desmontar();
  for (const c of [{ ...CTX, asignaturaId: 10 }, { ...CTX, ano: 'S-2027' }]) {
    v = await montarVista(PER, w, { ctx: c });
    si(!borradorDe(v).pendiente, `no debe aparecer en ${JSON.stringify(c)}`);
    v.inst.desmontar();
  }
});

await prueba('cambio de vista: lo escrito por período se recupera en la vista por competencia', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 2, 'p', 75);
  irAPeriodo(v, 3);
  escribirPeriodo(v, 101, 2, 'p', 64);
  v.inst.desmontar();
  v = await montarVista(COMP, w);
  await pulsarAviso(v, 'Recuperar borrador');
  igual([celdaCompetencia(v, 101, 2, 'p1').props.value, celdaCompetencia(v, 101, 2, 'p3').props.value], [75, 64], 'valores');
  igual(celdaCompetencia(v, 101, 2, 'p3').props['data-sin-guardar'], 'si', 'marcadas sin guardar');
  await guardar(v);
  igual([notas.get('101|2|p1'), notas.get('101|2|p3')], [75, 64], 'publicadas');
  igual(guardado(), null, 'borrador vacío');
});

console.log('\n3. Cambio de usuario');
await prueba('otro maestro (u otro colegio) en el mismo navegador no ve ni recupera el borrador', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  v.inst.desmontar();
  for (const c of [{ ...CTX, usuarioId: 502 }, { ...CTX, colegioId: 8 }]) {
    v = await montarVista(PER, w, { ctx: c });
    si(!borradorDe(v).pendiente, 'no debe ofrecerse');
    escribirPeriodo(v, 101, 1, 'p', 50);
    v.inst.desmontar();
  }
  igual(guardado().entradas['101|1|p1'].valor, 88, 'el borrador del primer maestro sigue intacto');
});

await prueba('un borrador manipulado con OTRO contexto dentro de la clave se ignora', async () => {
  reiniciar();
  const w = crearVentana('A');
  mundo.datos.set(clave(), JSON.stringify({ v: 1, ctx: { ...CTX, usuarioId: 999 }, actualizado: '', pestana: 'x',
    entradas: { '101|1|p1': { est: 101, comp: 1, campo: 'p1', valor: 10, base: 80, periodo: 1, editado: '' } } }));
  const v = await montarVista(PER, w);
  si(!borradorDe(v).pendiente, 'no debe ofrecerse');
});

await prueba('vista de solo lectura (sin contexto): no escribe nada en el navegador', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'), { ctx: null, puedeEditar: false });
  igual(mundo.datos.size, 0, 'nada guardado');
  const a = avisos(v);
  igual(a.arbol, null, 'sin avisos');
});

console.log('\n4. Dos pestañas');
await prueba('B abre con A editando: B ofrece el borrador y lo actualiza mientras A escribe', async () => {
  reiniciar();
  const A = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(A, 101, 1, 'p', 88);
  const Bv = await montarVista(PER, crearVentana('B'));
  igual(borradorDe(Bv).pendiente.casillas, ['101|1|p1'], 'B lo ofrece');
  escribirPeriodo(A, 102, 1, 'p', 69);
  await esperar();
  igual(borradorDe(Bv).pendiente.casillas, ['101|1|p1', '102|1|p1'], 'B ve lo último');
  si(!borradorDe(A).otraPestana, 'A aún no recibe aviso');
});

await prueba('B recupera: A lo advierte y SIGUE conservando lo suyo; nada se pierde', async () => {
  reiniciar();
  const A = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(A, 101, 1, 'p', 88);
  const Bv = await montarVista(PER, crearVentana('B'));
  await pulsarAviso(Bv, 'Recuperar borrador');   // B absorbe la clave de A; A la vuelve a escribir
  escribirPeriodo(Bv, 103, 1, 'p', 91);
  await esperar();
  const bA = borradorDe(A);
  si(bA.otraPestana, 'A debe mostrar el aviso de otra pestaña');
  si(bA.persistible && A.edicion.borrador === true, 'A sigue guardando su borrador');
  escribirPeriodo(A, 102, 1, 'p', 50);   // A sigue escribiendo
  await esperar();
  const g = guardado();
  igual(Object.keys(g.entradas).sort(), ['101|1|p1', '102|1|p1', '103|1|p1'], 'lo de A y lo de B');
  igual(clavesDe().length, 2, 'una clave por pestaña');
  igual(celdaPeriodo(A, 102, 1, 'p').props.value, 50, 'A conserva lo suyo en pantalla');
  si(texto(avisos(A).arbol).includes('otra pestaña'), 'texto del aviso');
});

await prueba('dos pestañas que guardan la misma casilla: la segunda ve el conflicto en vez de sobrescribir', async () => {
  reiniciar();
  const A = await montarVista(PER, crearVentana('A'));
  const Bv = await montarVista(PER, crearVentana('B'));
  escribirPeriodo(A, 101, 1, 'p', 88);
  await esperar();
  await pulsarAviso(Bv, 'Descartarlo');   // B había visto el borrador de A; lo ignora
  escribirPeriodo(Bv, 101, 1, 'p', 95);
  await guardar(A);
  igual(notas.get('101|1|p1'), 88, 'A publicó');
  await guardar(Bv);
  igual(notas.get('101|1|p1'), 88, 'B NO sobrescribió');
  const bB = borradorDe(Bv);
  igual(bB.conflictos.map(c => [c.entrada.valor, c.actual, c.entrada.base]), [[95, 88, 80]], 'conflicto visible en B');
});

console.log('\n5. Pérdida de conexión');
await prueba('Recuperar sin conexión: no aplica nada, el borrador sigue y se puede reintentar', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  v.inst.desmontar();
  v = await montarVista(PER, w);
  servidor.red = false;
  await pulsarAviso(v, 'Recuperar borrador');
  si(borradorDe(v).pendiente, 'sigue pendiente');
  si(mensaje(v).tipo === 'error' && /No se pudo comprobar/.test(mensaje(v).texto), mensaje(v)?.texto);
  si(guardado().entradas['101|1|p1'], 'borrador intacto');
  servidor.red = true;
  await pulsarAviso(v, 'Recuperar borrador');
  igual(celdaPeriodo(v, 101, 1, 'p').props.value, 88, 'al reintentar, se recupera');
});

await prueba('Guardar sin conexión: no se envía nada; lo escrito sigue en pantalla y en el borrador', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 88);
  servidor.red = false;
  await guardar(v);
  igual(servidor.posts.length, 0, 'no se intentó publicar sin contrastar');
  si(/no se envió nada/.test(mensaje(v).texto), mensaje(v)?.texto);
  igual(guardado().entradas['101|1|p1'].valor, 88, 'borrador intacto');
  igual(editadasEnPantalla(v), 1, 'sigue pendiente en pantalla');
});

await prueba('la conexión cae a mitad del guardado: se quitan solo las confirmadas', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 88);
  escribirPeriodo(v, 102, 1, 'p', 72);
  const postOriginal = servidor.post;
  let n = 0;
  // La 2.ª petición no llega al servidor (sin respuesta).
  servidor.post = (b) => { if (++n === 2) throw Object.assign(new Error('Network Error'), { isAxiosError: true }); return postOriginal(b); };
  await guardar(v);
  servidor.post = postOriginal;
  igual([notas.get('101|1|p1'), notas.get('102|1|p1')], [88, 65], 'servidor: una sí, otra no');
  const g = guardado();
  igual(Object.keys(g.entradas), ['102|1|p1'], 'queda solo la no confirmada');
  igual(editadasEnPantalla(v), 1, 'una pendiente en pantalla');
});

await prueba('respuesta perdida (el servidor sí guardó): al reintentar se confirma sin volver a enviar', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 88);
  guardarYPerderRespuesta = true;
  await guardar(v);
  guardarYPerderRespuesta = false;
  si(guardado().entradas['101|1|p1'], 'sin confirmación: se conserva');
  const posts = servidor.posts.length;
  await guardar(v);
  igual(servidor.posts.length, posts, 'no se reenvía: el servidor ya lo tiene');
  igual(guardado(), null, 'confirmado: fuera del borrador');
  si(/ya estaban guardadas/.test(mensaje(v).texto), mensaje(v)?.texto);
});

console.log('\n6. Guardado parcial');
await prueba('por período: guardada sale; rechazada e ignorada (período cerrado) se quedan', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 88);      // se guarda
  escribirPeriodo(v, 102, 1, 'p', 72);      // rechazada
  irAPeriodo(v, 2);
  escribirPeriodo(v, 103, 1, 'p', 66);      // período 2 se cierra antes de guardar → ignorada
  rechazar = new Set([102]); cerrados = new Set([2]);
  await guardar(v);
  igual(Object.keys(guardado().entradas).sort(), ['102|1|p1', '103|1|p2'], 'quedan rechazada e ignorada');
  igual(notas.get('101|1|p1'), 88, 'la guardada está');
  si(mensaje(v).tipo === 'error', 'mensaje de error por la rechazada');
});

await prueba('por competencia: misma regla, casilla a casilla dentro de una misma competencia', async () => {
  reiniciar();
  const v = await montarVista(COMP, crearVentana('A'));
  escribirCompetencia(v, 101, 1, 'p1', 88);
  escribirCompetencia(v, 101, 1, 'p2', 77);   // período 2 cerrado → ignorada
  escribirCompetencia(v, 102, 1, 'p1', 72);   // rechazada
  rechazar = new Set([102]); cerrados = new Set([2]);
  await guardar(v);
  igual(Object.keys(guardado().entradas).sort(), ['101|1|p2', '102|1|p1'], 'quedan las no confirmadas');
  igual(notas.get('101|1|p1'), 88, 'p1 guardada');
  igual(notas.has('101|1|p2'), false, 'p2 no');
});

for (const repintar of [false, true]) await prueba(`lo escrito DESPUÉS de enviar (durante el guardado) no se borra del borrador${repintar ? ' (con repintado intermedio)' : ''}`, async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 88);
  const input = celdaPeriodo(v, 101, 1, 'p');
  usar(v.ventana);
  const b = nodos(pintar(v)).find(n => typeof n.type === 'function' && n.props?.onClick && texto(n.props.children).startsWith('Guardar ('));
  const p = b.props.onClick();
  // Mientras se espera al servidor llega otro valor a la casilla (la pantalla
  // la deshabilita; se usa el manejador capturado antes para forzar el caso).
  input.props.onChange({ target: { value: '89' } });
  if (repintar) pintar(v);
  await p; await esperar(); pintar(v);
  igual(notas.get('101|1|p1'), 88, 'se publicó lo enviado');
  igual([guardado().entradas['101|1|p1'].valor, guardado().entradas['101|1|p1'].base], [89, 88], 'lo posterior sigue, con base = lo guardado');
  await guardar(v);
  igual(notas.get('101|1|p1'), 89, 'el siguiente guardado no lo toma por conflicto');
  igual(guardado(), null, 'confirmado: fuera');
});

console.log('\n7. Almacenamiento lleno o bloqueado');
await prueba('lleno al escribir: aviso claro; el padre ya no promete borrador; lo escrito sigue en pantalla', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 88);
  mundo.lleno = true;
  escribirPeriodo(v, 102, 1, 'p', 72);
  const b = borradorDe(v);
  igual(b.almacen, 'lleno', 'estado lleno');
  si(v.edicion.borrador === false, 'el padre debe avisar que se perderá');
  const a = avisos(v);
  si(texto(a.arbol).includes('no tiene espacio para guardar el borrador'), 'texto lleno');
  si(texto(a.arbol).includes('se perderá'), 'advierte la pérdida');
  si(!texto(a.arbol).includes('se conserva como borrador'), 'no promete conservar');
  igual(editadasEnPantalla(v), 2, 'en pantalla');
  mundo.lleno = false;
  escribirPeriodo(v, 103, 1, 'p', 60);
  igual(borradorDe(v).almacen, 'ok', 'al haber espacio se vuelve a guardar');
  igual(Object.keys(guardado().entradas).length, 3, 'las tres');
});

await prueba('lleno al entrar: avisa; el borrador anterior aún se ofrece', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  v.inst.desmontar();
  mundo.lleno = true;
  v = await montarVista(PER, w);
  const b = borradorDe(v);
  igual(b.almacen, 'lleno', 'estado');
  si(b.pendiente, 'se ofrece el anterior');
});

await prueba('almacenamiento bloqueado (modo privado/política): avisa; nada se rompe', async () => {
  reiniciar();
  mundo.bloqueado = true;
  const v = await montarVista(PER, crearVentana('A'));
  igual(borradorDe(v).almacen, 'no_disponible', 'estado');
  escribirPeriodo(v, 101, 1, 'p', 88);
  si(v.edicion.borrador === false, 'sin promesa de borrador');
  si(texto(avisos(v).arbol).includes('no permite guardar el borrador'), 'texto');
  await guardar(v);
  igual(notas.get('101|1|p1'), 88, 'guardar sigue funcionando');
});

console.log('\n8. Conflicto con una nota modificada desde otra sesión');
await prueba('al guardar: la casilla cambiada en el servidor NO se envía; se muestra el conflicto; el resto sí', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 90);      // base 80
  escribirPeriodo(v, 103, 1, 'p', 70);
  otraSesion(101, 1, 'p1', 85);              // otra sesión
  await guardar(v);
  igual(servidor.posts.map(p => p.estudiante_id), [103], 'solo se envió la casilla sin conflicto');
  igual(notas.get('101|1|p1'), 85, 'no se sobrescribió');
  const b = borradorDe(v);
  igual(b.conflictos.map(c => [c.entrada.valor, c.actual, c.entrada.base, c.enPantalla]), [[90, 85, 80, true]], 'conflicto');
  igual(Object.keys(guardado().entradas), ['101|1|p1'], 'el conflicto se conserva en el borrador');
  si(mensaje(v).tipo === 'warning' && /cambiaron en el servidor/.test(mensaje(v).texto), mensaje(v)?.texto);
  const a = avisos(v);
  si(texto(a.arbol).includes('Conflictos') && texto(a.arbol).includes('Ana Sintética'), 'tabla de conflictos');
});

await prueba('«Mantener el mío»: el siguiente Guardar lo envía (con la nueva base)', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 90);
  otraSesion(101, 1, 'p1', 85);
  await guardar(v);
  await pulsarAviso(v, 'Mantener el mío');
  igual(borradorDe(v).conflictos.length, 0, 'resuelto');
  igual(guardado().entradas['101|1|p1'].base, 85, 'nueva base');
  await guardar(v);
  igual(notas.get('101|1|p1'), 90, 'ahora sí');
  igual(guardado(), null, 'fuera del borrador');
});

await prueba('«Mantener el mío» y OTRA sesión vuelve a cambiarla: nuevo conflicto, sin sobrescribir', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 90);
  otraSesion(101, 1, 'p1', 85);
  await guardar(v);
  await pulsarAviso(v, 'Mantener el mío');
  otraSesion(101, 1, 'p1', 86);
  await guardar(v);
  igual(notas.get('101|1|p1'), 86, 'no se sobrescribió');
  igual(borradorDe(v).conflictos.map(c => c.actual), [86], 'nuevo conflicto');
});

await prueba('«Usar el del servidor»: se quita de pantalla y del borrador; el servidor queda igual', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 90);
  otraSesion(101, 1, 'p1', 85);
  await guardar(v);
  await pulsarAviso(v, 'Usar el del servidor');
  igual(guardado(), null, 'borrador vacío');
  igual(editadasEnPantalla(v), 0, 'nada pendiente');
  igual(notas.get('101|1|p1'), 85, 'servidor igual');
});

await prueba('al recuperar: la cambiada en otra sesión queda como conflicto (fuera de pantalla); las demás se aplican', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 90);
  escribirPeriodo(v, 102, 1, 'p', 75);
  v.inst.desmontar();
  otraSesion(101, 1, 'p1', 85);
  v = await montarVista(PER, w);
  await pulsarAviso(v, 'Recuperar borrador');
  const b = borradorDe(v);
  igual(b.conflictos.map(c => [c.entrada.est, c.entrada.valor, c.actual, c.enPantalla]), [[101, 90, 85, false]], 'conflicto');
  igual(celdaPeriodo(v, 101, 1, 'p').props.value, 85, 'en pantalla: lo del servidor');
  igual(celdaPeriodo(v, 102, 1, 'p').props.value, 75, 'la otra sí');
  igual(Object.keys(guardado().entradas).sort(), ['101|1|p1', '102|1|p1'], 'el conflicto sigue en el borrador');
  await guardar(v);
  igual(notas.get('101|1|p1'), 85, 'guardar no toca la casilla en conflicto');
  igual(Object.keys(guardado().entradas), ['101|1|p1'], 'solo queda el conflicto');
  await pulsarAviso(v, 'Mantener el mío');
  igual(celdaPeriodo(v, 101, 1, 'p').props.value, 90, 'vuelve a pantalla');
  await guardar(v);
  igual(notas.get('101|1|p1'), 90, 'publicada por decisión del maestro');
});

await prueba('al recuperar: casilla que ya tiene ese valor en el servidor no se ofrece', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 90);
  v.inst.desmontar();
  otraSesion(101, 1, 'p1', 90);
  v = await montarVista(PER, w);
  await pulsarAviso(v, 'Recuperar borrador');
  igual(editadasEnPantalla(v), 0, 'nada pendiente');
  igual(guardado(), null, 'borrador vacío');
});

await prueba('estudiante que ya no está en la lista: se conserva aparte y se puede descartar', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 103, 1, 'p', 70);
  v.inst.desmontar();
  alumnos = ALUMNOS.filter(a => a.id !== 103);
  v = await montarVista(PER, w);
  await pulsarAviso(v, 'Recuperar borrador');
  igual(borradorDe(v).desaparecidas.map(e => e.est), [103], 'aparte');
  si(guardado().entradas['103|1|p1'], 'se conserva');
  await pulsarAviso(v, 'Descartar');
  igual(guardado(), null, 'descartada');
});

await prueba('cambió el año escolar activo en el servidor: no se recupera ni se guarda con ese borrador', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 90);
  servidor.ano = 'S-2027';
  await guardar(v);
  igual(servidor.posts.length, 0, 'no se envió');
  si(guardado(), 'se conserva');
});

console.log('\n9. Avisos (texto)');
await prueba('nota de alcance: «solo en este navegador»; nunca promete recuperar si se borran los datos', async () => {
  reiniciar();
  const v = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(v, 101, 1, 'p', 90);
  const t = texto(avisos(v).arbol);
  si(/solo en este navegador/.test(t) && /Si se borran los datos del navegador, se pierde/.test(t), t);
});


// ═════════════════ Auditoría PR #83 ═════════════════
/** Pulsa un botón de los avisos SIN esperar a que termine (la respuesta queda retenida). */
const iniciarAviso = (v, contiene) => {
  const a = avisos(v);
  const b = nodos(a.arbol).find(n => n.type === 'button' && texto(n).includes(contiene));
  si(b, `no está el botón «${contiene}»`);
  usar(v.ventana);
  return b.props.onClick();
};
const soltarGet = async (i = 0) => { const [g] = servidor.colaGet.splice(i, 1); si(g, 'no hay GET retenido'); g.soltar(); await esperar(); };
/** Foto exacta de los borradores en el almacenamiento. */
const foto = () => JSON.stringify([...mundo.datos.entries()].filter(([k]) => k.startsWith('educaone:borrador-notas')).sort());
/** Recarga: desmonta y vuelve a montar la vista en la misma pestaña. */
const recargar = async (v, Comp = PER, op = {}) => { v.inst.desmontar(); return montarVista(Comp, v.ventana, op); };
const prepararBorrador = async () => {
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  escribirPeriodo(v, 102, 1, 'p', 72);
  return recargar(v);
};

console.log('\n10. Respuestas antiguas: nunca modifican pantalla ni almacenamiento');
await prueba('Recuperar en vuelo y se DESMONTA la vista: la respuesta vieja no toca nada; tras recargar sigue recuperable', async () => {
  reiniciar();
  let v = await prepararBorrador();
  const antes = foto();
  servidor.retenerGet = true;
  const p = iniciarAviso(v, 'Recuperar borrador');
  await esperar();
  igual(servidor.colaGet.length, 1, 'GET retenido');
  v.inst.desmontar();
  await soltarGet();
  await p;
  igual(foto(), antes, 'almacenamiento idéntico');
  servidor.retenerGet = false;
  v = await montarVista(PER, v.ventana);
  igual(borradorDe(v).pendiente.casillas, ['101|1|p1', '102|1|p1'], 'se vuelve a ofrecer');
  await pulsarAviso(v, 'Recuperar borrador');
  igual([celdaPeriodo(v, 101, 1, 'p').props.value, celdaPeriodo(v, 102, 1, 'p').props.value], [88, 72], 'recuperadas');
});

await prueba('Recuperar en vuelo y CAMBIA el contexto (otro curso): nada se aplica al curso nuevo; al volver, recuperable', async () => {
  reiniciar();
  const v = await prepararBorrador();
  const antes = foto();
  servidor.retenerGet = true;
  const p = iniciarAviso(v, 'Recuperar borrador');
  await esperar();
  usar(v.ventana); v.inst.actualizar({ contextoBorrador: { ...CTX, cursoId: 32 } });
  await soltarGet();
  await p; await esperar(); pintar(v);
  igual(editadasEnPantalla(v), 0, 'nada en pantalla en el curso nuevo');
  igual(celdaPeriodo(v, 101, 1, 'p').props.value, 80, 'la casilla muestra el servidor');
  igual(foto(), antes, 'almacenamiento idéntico');
  igual(clavesDe({ ...CTX, cursoId: 32 }).length, 0, 'nada escrito en el otro curso');
  servidor.retenerGet = false;
  usar(v.ventana); v.inst.actualizar({ contextoBorrador: CTX });
  igual(borradorDe(v).pendiente.casillas, ['101|1|p1', '102|1|p1'], 'se ofrece al volver');
  const v2 = await recargar(v);
  await pulsarAviso(v2, 'Recuperar borrador');
  igual(celdaPeriodo(v2, 101, 1, 'p').props.value, 88, 'recuperable tras recargar');
});

await prueba('dos Recuperar seguidos: gana el último; el primero (respuesta vieja) no pisa lo escrito después', async () => {
  reiniciar();
  const v = await prepararBorrador();
  servidor.retenerGet = true;
  const p1 = iniciarAviso(v, 'Recuperar borrador');
  const p2 = iniciarAviso(v, 'Recuperar borrador');
  await esperar();
  igual(servidor.colaGet.length, 2, 'dos GET retenidos');
  await soltarGet(1);                       // responde primero la 2.ª
  await p2; pintar(v);
  igual(celdaPeriodo(v, 101, 1, 'p').props.value, 88, 'aplicada la 2.ª');
  escribirPeriodo(v, 101, 1, 'p', 70);     // el maestro sigue escribiendo
  const antes = foto();
  await soltarGet(0);                       // llega la 1.ª (vieja)
  await p1; pintar(v);
  igual(celdaPeriodo(v, 101, 1, 'p').props.value, 70, 'la vieja no devolvió el 88');
  igual(foto(), antes, 'la vieja no escribió');
  servidor.retenerGet = false;
  const v2 = await recargar(v);
  await pulsarAviso(v2, 'Recuperar borrador');
  igual([celdaPeriodo(v2, 101, 1, 'p').props.value, celdaPeriodo(v2, 102, 1, 'p').props.value], [70, 72], 'tras recargar: lo último');
});

await prueba('Recuperar en vuelo y se pulsa Descartar: la respuesta vieja no resucita el borrador', async () => {
  reiniciar();
  const v = await prepararBorrador();
  servidor.retenerGet = true;
  const p = iniciarAviso(v, 'Recuperar borrador');
  await esperar();
  usar(v.ventana); borradorDe(v).descartar(); pintar(v);
  await soltarGet();
  await p; pintar(v);
  igual(editadasEnPantalla(v), 0, 'nada en pantalla');
  igual(guardado(), null, 'descartado');
  const v2 = await recargar(v);
  si(!borradorDe(v2).pendiente, 'no reaparece tras recargar');
});

await prueba('otra pestaña cambia el borrador mientras se recupera: se cancela y al reintentar entra lo último', async () => {
  reiniciar();
  const A = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(A, 101, 1, 'p', 88);
  const Bv = await montarVista(PER, crearVentana('B'));
  servidor.retenerGet = true;
  const p = iniciarAviso(Bv, 'Recuperar borrador');
  await esperar();
  escribirPeriodo(A, 102, 1, 'p', 72);
  await esperar();                          // B recibe el evento: invalida la recuperación
  const antes = foto();
  await soltarGet();
  await p; pintar(Bv);
  igual(editadasEnPantalla(Bv), 0, 'B no aplicó la respuesta vieja');
  igual(foto(), antes, 'B no escribió ni borró');
  si(/cancel/i.test(mensaje(Bv)?.texto || ''), mensaje(Bv)?.texto);
  servidor.retenerGet = false;
  await pulsarAviso(Bv, 'Recuperar borrador');
  igual([celdaPeriodo(Bv, 101, 1, 'p').props.value, celdaPeriodo(Bv, 102, 1, 'p').props.value], [88, 72], 'con lo último de A');
});

await prueba('Guardar en vuelo (contraste) y se desmonta: no se envía nada ni se toca el borrador; tras recargar se recupera y guarda', async () => {
  reiniciar();
  const w = crearVentana('A');
  const v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  servidor.retenerGet = true;
  usar(w);
  const b = nodos(pintar(v)).find(n => typeof n.type === 'function' && n.props?.onClick && texto(n.props.children).startsWith('Guardar ('));
  const p = b.props.onClick();
  await esperar();
  const antes = foto();
  v.inst.desmontar();
  await soltarGet();
  await p;
  igual(servidor.posts.length, 0, 'sin POST');
  igual(foto(), antes, 'borrador intacto');
  servidor.retenerGet = false;
  const v2 = await montarVista(PER, w);
  await pulsarAviso(v2, 'Recuperar borrador');
  await guardar(v2);
  igual(notas.get('101|1|p1'), 88, 'publicada al final');
  igual(guardado(), null, 'borrador vacío');
});

console.log('\n11. Dos pestañas escriben ANTES de recibir el evento storage');
await prueba('casillas distintas a la vez: ninguna pisa a la otra; tras recargar se recupera todo', async () => {
  reiniciar();
  const A = await montarVista(PER, crearVentana('A'));
  const Bv = await montarVista(PER, crearVentana('B'));
  // Sin entregar eventos entre medias: es la carrera.
  escribirPeriodo(A, 101, 1, 'p', 88);
  escribirPeriodo(Bv, 102, 1, 'p', 72);
  escribirPeriodo(A, 103, 1, 'p', 64);
  igual(mundo.eventos.length > 0, true, 'eventos aún sin entregar');
  igual(Object.keys(guardado().entradas).sort(), ['101|1|p1', '102|1|p1', '103|1|p1'], 'las tres, antes de los eventos');
  await esperar();
  igual(Object.keys(guardado().entradas).sort(), ['101|1|p1', '102|1|p1', '103|1|p1'], 'las tres, después');
  si(borradorDe(A).otraPestana && borradorDe(Bv).otraPestana, 'ambas avisan');
  // Recarga (se cierran las dos y se abre una nueva).
  A.inst.desmontar(); Bv.inst.desmontar();
  const C = await montarVista(PER, crearVentana('C'));
  igual(borradorDe(C).pendiente.casillas, ['101|1|p1', '102|1|p1', '103|1|p1'], 'se ofrece todo');
  igual(borradorDe(C).pendiente.pestanas, 2, 'de dos pestañas');
  await pulsarAviso(C, 'Recuperar borrador');
  igual([101, 102, 103].map(e => celdaPeriodo(C, e, 1, 'p').props.value), [88, 72, 64], 'todo en pantalla');
  igual(clavesDe().length, 1, 'absorbidas en la copia propia');
  const D = await recargar(C);
  igual(borradorDe(D).pendiente.casillas, ['101|1|p1', '102|1|p1', '103|1|p1'], 'tras otra recarga, sigue todo');
});

await prueba('la MISMA casilla con valores distintos a la vez: se conservan ambos; tras recargar se elige', async () => {
  reiniciar();
  const A = await montarVista(PER, crearVentana('A'));
  const Bv = await montarVista(PER, crearVentana('B'));
  escribirPeriodo(A, 101, 1, 'p', 88);
  escribirPeriodo(Bv, 101, 1, 'p', 91);
  await esperar();
  igual(Object.values(guardado().divergentes).map(v => [...v].sort()), [[88, 91]], 'ambos valores guardados');
  A.inst.desmontar(); Bv.inst.desmontar();
  let C = await montarVista(PER, crearVentana('C'));
  await pulsarAviso(C, 'Recuperar borrador');
  igual(editadasEnPantalla(C), 0, 'no se pone ninguno en pantalla sin elegir');
  igual(borradorDe(C).divergentes.map(d => d.opciones.map(o => o.valor).sort()), [[88, 91]], 'se muestran ambos');
  si(/valores distintos/.test(mensaje(C).texto), mensaje(C)?.texto);
  si(texto(avisos(C).arbol).includes('Usar 91') && texto(avisos(C).arbol).includes('Usar 88'), 'botones de elección');
  // Recarga sin elegir: siguen ambos.
  C = await recargar(C);
  await pulsarAviso(C, 'Recuperar borrador');
  const d = borradorDe(C).divergentes[0];
  igual(d.opciones.map(o => o.valor).sort(), [88, 91], 'siguen ambos tras recargar');
  usar(C.ventana); borradorDe(C).elegirDivergente(d.clave, d.opciones.findIndex(o => o.valor === 91)); pintar(C);
  igual(celdaPeriodo(C, 101, 1, 'p').props.value, 91, 'el elegido, en pantalla sin guardar');
  igual(guardado().entradas['101|1|p1'].valor, 91, 'el borrador ya no diverge');
  igual(Object.keys(guardado().divergentes).length, 0, 'sin divergencias');
  await guardar(C);
  igual(notas.get('101|1|p1'), 91, 'publicada por decisión del maestro');
});

await prueba('una pestaña abierta cuyo borrador absorbe/descarta otra lo vuelve a escribir: nada se pierde al recargar', async () => {
  reiniciar();
  const A = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(A, 101, 1, 'p', 88);
  const Bv = await montarVista(PER, crearVentana('B'));
  await pulsarAviso(Bv, 'Descartarlo');    // B descarta; A sigue abierta con lo suyo
  await esperar();
  igual(guardado()?.entradas['101|1|p1']?.valor, 88, 'A volvió a escribir su borrador');
  si(!borradorDe(Bv).pendiente, 'B no se bloquea tras decidir');
  A.inst.desmontar(); Bv.inst.desmontar();
  const C = await montarVista(PER, crearVentana('C'));
  await pulsarAviso(C, 'Recuperar borrador');
  igual(celdaPeriodo(C, 101, 1, 'p').props.value, 88, 'recuperable');
});

await prueba('al recuperar sin espacio para la copia combinada, NO se borran los borradores de origen', async () => {
  reiniciar();
  const A = await montarVista(PER, crearVentana('A'));
  const Bv = await montarVista(PER, crearVentana('B'));
  escribirPeriodo(A, 101, 1, 'p', 88);
  escribirPeriodo(Bv, 102, 1, 'p', 72);
  await esperar();
  A.inst.desmontar(); Bv.inst.desmontar();
  const C = await montarVista(PER, crearVentana('C'));
  mundo.lleno = true;
  await pulsarAviso(C, 'Recuperar borrador');
  igual(borradorDe(C).almacen, 'lleno', 'avisa');
  igual(clavesDe().length, 2, 'los dos borradores de origen siguen');
  mundo.lleno = false;
  const D = await recargar(C);
  await pulsarAviso(D, 'Recuperar borrador');
  igual([celdaPeriodo(D, 101, 1, 'p').props.value, celdaPeriodo(D, 102, 1, 'p').props.value], [88, 72], 'recuperable tras recargar');
});


console.log('\n12. Limpieza sin carreras: nunca se borra una edición posterior de otra pestaña');
/** Escenario pedido: B recupera 88 de A; A escribe 95 justo entre la comprobación y
 *  el borrado; A se cierra (sin llegar a procesar eventos); B recarga → 95 recuperable. */
const carreraLimpieza = async (accion) => {
  reiniciar();
  const A = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(A, 101, 1, 'p', 88);
  await esperar();                                     // A ya tiene su candado y su clave
  const claveA = clavesDe()[0];
  const Bv = await montarVista(PER, crearVentana('B'));
  await esperar();
  igual(borradorDe(Bv).pendiente.casillas, ['101|1|p1'], 'B ofrece el 88');
  let inyectado = false;
  mundo.antesDeBorrar = (k) => {                        // entre la comprobación y el borrado
    if (k !== claveA || inyectado) return;
    inyectado = true;
    escribirPeriodo(A, 101, 1, 'p', 95);
  };
  // B actúa SIN que se entreguen eventos storage: A no llega a enterarse ni a reescribir.
  await iniciarAviso(Bv, accion);
  for (let i = 0; i < 30; i++) await null;              // termina la limpieza (candados: microtareas)
  if (!inyectado) { inyectado = true; escribirPeriodo(A, 101, 1, 'p', 95); }   // aquí no se intentó borrar la de A
  mundo.antesDeBorrar = null;
  A.inst.desmontar();                                   // se cierra A SIN entregarle eventos
  mundo.eventos = mundo.eventos.filter(x => x.w !== A.ventana);
  await esperar();
  const B2 = await recargar(Bv);
  await esperar();
  si(borradorDe(B2).pendiente, 'tras recargar se ofrece borrador');
  await pulsarAviso(B2, 'Recuperar borrador');
  const b = borradorDe(B2);
  const valores = [celdaPeriodo(B2, 101, 1, 'p').props.value, ...b.divergentes.flatMap(d => d.opciones.map(o => o.valor))];
  si(valores.includes(95), `el 95 debe seguir recuperable; hay: ${JSON.stringify(valores)}`);
  return { B2, b };
};

await prueba('Recuperar: 95 escrito por otra pestaña entre comprobación y borrado, pestaña cerrada, recarga → 95 recuperable', async () => {
  const { B2, b } = await carreraLimpieza('Recuperar borrador');
  // B tenía 88 (recuperado) y A dejó 95: se conservan ambos y el maestro elige.
  igual(b.divergentes.map(d => d.opciones.map(o => o.valor).sort()), [[88, 95]], 'ambos valores');
  usar(B2.ventana); b.elegirDivergente(b.divergentes[0].clave, b.divergentes[0].opciones.findIndex(o => o.valor === 95)); pintar(B2);
  igual(celdaPeriodo(B2, 101, 1, 'p').props.value, 95, 'el 95 en pantalla, sin guardar');
});

await prueba('Descartar: 95 escrito por otra pestaña entre comprobación y borrado, pestaña cerrada, recarga → 95 recuperable', async () => {
  const { B2 } = await carreraLimpieza('Descartarlo');
  // Lo descartado (88) no vuelve; la edición posterior (95) sí.
  igual(celdaPeriodo(B2, 101, 1, 'p').props.value, 95, 'el 95 en pantalla, sin guardar');
  igual(borradorDe(B2).divergentes.length, 0, 'sin divergencias: el 88 se descartó');
});

await prueba('pestaña CERRADA: su borrador absorbido sí se borra físicamente (candado libre)', async () => {
  reiniciar();
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  await esperar();
  const vieja = clavesDe()[0];
  v = await recargar(v);
  await esperar();
  await pulsarAviso(v, 'Recuperar borrador');
  si(!mundo.datos.has(vieja), 'la clave de la visita anterior se borró');
  igual(clavesDe().length, 1, 'solo la propia');
  igual(guardado().entradas['101|1|p1'].valor, 88, 'el contenido sigue en la propia');
});

await prueba('pestaña ABIERTA: su clave nunca se borra (ni se intenta) al descartar desde otra', async () => {
  reiniciar();
  const A = await montarVista(PER, crearVentana('A'));
  escribirPeriodo(A, 101, 1, 'p', 88);
  await esperar();
  const claveA = clavesDe()[0];
  const Bv = await montarVista(PER, crearVentana('B'));
  await esperar();
  let borradoA = false;
  mundo.antesDeBorrar = (k) => { if (k === claveA) borradoA = true; };
  await pulsarAviso(Bv, 'Descartarlo');
  mundo.antesDeBorrar = null;
  si(!borradoA, 'nunca se intentó borrar la clave de A');
  si(mundo.datos.has(claveA), 'la clave de A sigue');
});

await prueba('sin Web Locks: nunca se borra una clave ajena; lo absorbido no se ofrece dos veces y lo posterior sí', async () => {
  reiniciar();
  mundo.sinCandados = true;
  const w = crearVentana('A');
  let v = await montarVista(PER, w);
  escribirPeriodo(v, 101, 1, 'p', 88);
  v = await recargar(v);
  await pulsarAviso(v, 'Recuperar borrador');
  igual(clavesDe().length, 2, 'no se borró la de la visita anterior');
  v = await recargar(v);
  igual(borradorDe(v).pendiente.casillas, ['101|1|p1'], 'se ofrece una vez');
  igual(borradorDe(v).pendiente.pestanas, 1, 'la absorbida no cuenta');
  await pulsarAviso(v, 'Recuperar borrador');
  igual(borradorDe(v).divergentes.length, 0, 'sin duplicados');
  igual(celdaPeriodo(v, 101, 1, 'p').props.value, 88, 'recuperado');
});

console.log(`\n${ok} pasan, ${fallos.length} fallan`);
if (fallos.length) process.exit(1);
