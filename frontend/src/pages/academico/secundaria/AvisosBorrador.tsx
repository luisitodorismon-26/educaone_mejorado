import { useState } from 'react';
import { claveCasilla, nombreCasilla } from '../../../utils/borradorNotas';
import type { BorradorNotas } from './useBorradorNotas';

// ════════════════════════════════════════════════════════════════════
// NOTAS-BORRADOR · Avisos del borrador local (vistas por período y por competencia).
// ════════════════════════════════════════════════════════════════════

interface Props {
  borrador: BorradorNotas;
  nombreDe: (estudianteId: number) => string;
  /** Lo recuperado ya está en pantalla: se informa el resultado. */
  onResultado: (r: { tipo: 'success' | 'warning' | 'error'; texto: string }) => void;
}

const fecha = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('es-DO', { dateStyle: 'short', timeStyle: 'short' });
};
const txt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : String(v));

export const AvisosBorrador: React.FC<Props> = ({ borrador, nombreDe, onResultado }) => {
  const [trabajando, setTrabajando] = useState(false);
  if (!borrador.activo) return null;
  const { pendiente, almacen, otraPestana, conflictos, desaparecidas, divergentes } = borrador;

  const recuperar = async () => {
    setTrabajando(true);
    try {
      const r = await borrador.recuperar();
      if (!r.ok) { onResultado({ tipo: r.cancelada ? 'warning' : 'error', texto: r.error }); return; }
      const partes = [`Borrador recuperado: ${r.recuperadas} casilla(s) en pantalla, SIN guardar. Revíselas y pulse «Guardar» para publicarlas.`];
      if (r.yaEnServidor) partes.push(`${r.yaEnServidor} ya estaban guardadas en el servidor con ese valor.`);
      if (r.conflictos) partes.push(`${r.conflictos} cambiaron en el servidor desde que las escribió: vea «Conflictos».`);
      if (r.desaparecidas) partes.push(`${r.desaparecidas} son de estudiantes que ya no están en esta lista.`);
      if (r.divergentes) partes.push(`${r.divergentes} tienen valores distintos en borradores de dos pestañas: elija cuál usar.`);
      onResultado({ tipo: r.conflictos || r.desaparecidas || r.divergentes ? 'warning' : 'success', texto: partes.join(' ') });
    } finally {
      setTrabajando(false);
    }
  };

  return (
    <div className="space-y-2" data-avisos-borrador>
      {pendiente && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="alert" data-borrador-pendiente>
          <p className="font-semibold">Hay un borrador de notas sin guardar en este navegador</p>
          <p className="mt-0.5">
            {pendiente.casillas.length} casilla(s) escritas{pendiente.actualizado ? ` (última vez: ${fecha(pendiente.actualizado)})` : ''}
            {pendiente.pestanas > 1 ? `, en ${pendiente.pestanas} borradores de distintas pestañas o visitas` : ''}.
            No se han publicado. Al recuperarlo se comparan con el servidor y se ponen en pantalla para que usted decida si las guarda.
          </p>
          <p className="mt-0.5 text-xs">Mientras no decida, las casillas quedan bloqueadas para no mezclar lo nuevo con el borrador.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={recuperar} disabled={trabajando} data-recuperar-borrador
              className="rounded-md bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
              {trabajando ? 'Comprobando con el servidor…' : 'Recuperar borrador'}
            </button>
            <button type="button" disabled={trabajando} data-descartar-borrador
              onClick={() => {
                if (window.confirm('¿Descartar el borrador? Lo escrito y no guardado se borrará de este navegador. No se puede deshacer.')) {
                  borrador.descartar();
                  onResultado({ tipo: 'success', texto: 'Borrador descartado. Las notas del servidor no cambiaron.' });
                }
              }}
              className="rounded-md border border-amber-400 bg-white px-3 py-1.5 font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50">
              Descartarlo
            </button>
          </div>
        </div>
      )}

      {almacen !== 'ok' && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900" role="alert" data-borrador-sin-almacen>
          <p className="font-semibold">
            {almacen === 'lleno'
              ? 'Este navegador no tiene espacio para guardar el borrador de notas.'
              : 'Este navegador no permite guardar el borrador de notas (almacenamiento bloqueado o en modo privado).'}
          </p>
          <p className="mt-0.5">Lo que escriba solo está en esta pantalla: si recarga, cierra o sale sin pulsar «Guardar», se perderá.</p>
        </div>
      )}

      {otraPestana && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900" role="alert" data-borrador-otra-pestana>
          <p className="font-semibold">Estas mismas notas se están editando en otra pestaña o ventana.</p>
          <p className="mt-0.5">
            Cada pestaña conserva su propio borrador (ninguna borra lo de la otra); al volver se ofrecerán juntos y, si una
            casilla tiene valores distintos, podrá elegir. Para evitar confusiones, trabaje en una sola pestaña.
            Al guardar se vuelve a comparar con el servidor.
          </p>
        </div>
      )}

      {conflictos.length > 0 && (
        <div className="rounded-lg border border-orange-300 bg-orange-50 px-4 py-3 text-sm text-orange-950" data-borrador-conflictos>
          <p className="font-semibold">Conflictos: estas notas cambiaron en el servidor después de que usted empezara a escribirlas</p>
          <p className="mt-0.5 text-xs">No se enviaron ni se sobrescribió nada. Su valor sigue en el borrador hasta que elija: «Mantener el mío» lo deja en pantalla sin guardar (se enviará al pulsar «Guardar»); «Usar el del servidor» descarta su valor de esa casilla.</p>
          <div className="mt-2 overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="text-left text-orange-900">
                  <th className="py-1 pr-3">Estudiante</th><th className="py-1 pr-3">Casilla</th>
                  <th className="py-1 pr-3">Su borrador</th><th className="py-1 pr-3">Servidor ahora</th>
                  <th className="py-1 pr-3">Cuando empezó</th><th className="py-1">Elegir</th>
                </tr>
              </thead>
              <tbody>
                {conflictos.map(c => {
                  const k = claveCasilla(c.entrada.est, c.entrada.comp, c.entrada.campo);
                  return (
                    <tr key={k} className="border-t border-orange-200" data-conflicto={k}>
                      <td className="py-1 pr-3">{nombreDe(c.entrada.est)}</td>
                      <td className="py-1 pr-3">{nombreCasilla(c.entrada.comp, c.entrada.campo)}</td>
                      <td className="py-1 pr-3 font-semibold">{txt(c.entrada.valor)}</td>
                      <td className="py-1 pr-3 font-semibold">{txt(c.actual)}</td>
                      <td className="py-1 pr-3">{txt(c.entrada.base)}</td>
                      <td className="py-1">
                        <div className="flex flex-wrap gap-1">
                          <button type="button" data-conflicto-mio className="rounded border border-orange-400 bg-white px-2 py-0.5 hover:bg-orange-100"
                            onClick={() => borrador.resolver(k, 'mio')}>
                            Mantener el mío
                          </button>
                          <button type="button" data-conflicto-servidor className="rounded border border-orange-400 bg-white px-2 py-0.5 hover:bg-orange-100"
                            onClick={() => borrador.resolver(k, 'servidor')}>
                            Usar el del servidor
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {divergentes.length > 0 && (
        <div className="rounded-lg border border-orange-300 bg-orange-50 px-4 py-3 text-sm text-orange-950" data-borrador-divergentes>
          <p className="font-semibold">Casillas con valores distintos en borradores de dos pestañas</p>
          <p className="mt-0.5 text-xs">Se conservan todos hasta que elija. El elegido se compara con el servidor y queda en pantalla SIN guardar.</p>
          <ul className="mt-1 space-y-1">
            {divergentes.map(d => {
              const o0 = d.opciones[0];
              return (
                <li key={d.clave} className="flex flex-wrap items-center gap-2" data-divergente={d.clave}>
                  <span>{nombreDe(o0.est)} · {nombreCasilla(o0.comp, o0.campo)}:</span>
                  {d.opciones.map((o, i) => (
                    <button key={i} type="button" data-divergente-opcion={i}
                      className="rounded border border-orange-400 bg-white px-2 py-0.5 text-xs hover:bg-orange-100"
                      onClick={() => borrador.elegirDivergente(d.clave, i)}>
                      Usar {txt(o.valor)}{o.editado ? ` (${fecha(o.editado)})` : ''}
                    </button>
                  ))}
                  <button type="button" data-divergente-ninguno className="rounded border border-gray-400 bg-white px-2 py-0.5 text-xs hover:bg-gray-100"
                    onClick={() => borrador.elegirDivergente(d.clave, null)}>Ninguno</button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {desaparecidas.length > 0 && (
        <div className="rounded-lg border border-gray-300 bg-gray-50 px-4 py-3 text-sm text-gray-800" data-borrador-desaparecidas>
          <p className="font-semibold">Casillas del borrador de estudiantes que ya no están en esta lista</p>
          <ul className="mt-1 space-y-1">
            {desaparecidas.map(e => {
              const k = claveCasilla(e.est, e.comp, e.campo);
              return (
                <li key={k} className="flex flex-wrap items-center gap-2">
                  <span>Estudiante #{e.est} · {nombreCasilla(e.comp, e.campo)} · {txt(e.valor)}</span>
                  <button type="button" className="rounded border border-gray-400 bg-white px-2 py-0.5 text-xs hover:bg-gray-100"
                    onClick={() => borrador.descartarDesaparecida(k)}>Descartar</button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {borrador.persistible && (
        <p className="text-[11px] text-gray-500" data-borrador-nota>
          Lo que escriba y aún no guarde se conserva como borrador solo en este navegador. Si se borran los datos del navegador, se pierde.
        </p>
      )}
    </div>
  );
};
