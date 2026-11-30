import DataLoader from 'dataloader';
import {
  ContextoLlamadaAutenticada,
  DetalleReserva,
  NucleoViajes,
  PaginaReservas,
  PasesAbordar,
  ResumenReserva,
} from '../nucleo/viajes';
import { TrazaDeLlamada } from '../telemetria/llamada-core';
import { ClienteNucleo } from './cliente-nucleo';
import { errorSinAutorizacion } from './errores';

/**
 * Cuántos detalles de reserva se piden al core a la vez cuando una consulta los necesita para
 * varios viajes (myTrips { nodes { checkIn } }). El resto espera su turno.
 */
export const CONCURRENCIA_DETALLES = 4;

/** Lo de la petición que acompaña cada lectura autenticada. */
export interface IdentidadPeticion {
  requestId: string;
  correlationId: string;
  /** El header Authorization tal cual llegó, o undefined. Nunca se registra. */
  autorizacion: string | undefined;
  traza: () => TrazaDeLlamada | undefined;
}

/**
 * Las lecturas autenticadas vistas desde UNA petición GraphQL. Se crea una por petición y no se
 * comparte nunca: sus DataLoader (detalle y resumen por PNR) son caché de esta petición y de este
 * token, y mueren con la respuesta. No hay ninguna otra caché: dos usuarios no pueden cruzarse.
 *
 * - Sin Authorization, toda lectura es UNAUTHENTICATED sin llamar al core.
 * - Cada llamada cuenta contra el mismo tope por consulta que las públicas (`ClienteNucleo.contar`).
 * - El detalle de varias reservas sale por lotes con a lo sumo CONCURRENCIA_DETALLES a la vez.
 */
export class ClienteViajes {
  private readonly detalles: DataLoader<string, DetalleReserva>;
  private readonly resumenes: DataLoader<string, ResumenReserva | null>;

  constructor(
    private readonly puerto: NucleoViajes | null,
    private readonly cliente: ClienteNucleo,
    private readonly identidad: IdentidadPeticion,
  ) {
    this.detalles = new DataLoader((ids) =>
      conTope(ids, CONCURRENCIA_DETALLES, (id) =>
        this.llamar((p, ctx) => p.detalleReserva(id, ctx)),
      ),
    );
    this.resumenes = new DataLoader((pnrs) =>
      conTope(pnrs, CONCURRENCIA_DETALLES, async (pnr) => {
        const pagina = await this.llamar((p, ctx) => p.listarReservas({ limite: 1, pnr }, ctx));
        return pagina.items[0] ?? null;
      }),
    );
  }

  listar(limite: number, cursor: string | undefined): Promise<PaginaReservas> {
    return this.llamar((p, ctx) => p.listarReservas({ limite, cursor }, ctx));
  }

  detalle(bookingId: string): Promise<DetalleReserva> {
    return this.detalles.load(bookingId);
  }

  /** El resumen (origen, destino y fecha local) de una reserva que se pidió por su id. */
  resumenPorPnr(pnr: string): Promise<ResumenReserva | null> {
    return this.resumenes.load(pnr);
  }

  pases(bookingId: string): Promise<PasesAbordar> {
    return this.llamar((p, ctx) => p.pasesAbordar(bookingId, ctx));
  }

  private llamar<T>(
    hacer: (puerto: NucleoViajes, contexto: ContextoLlamadaAutenticada) => Promise<T>,
  ): Promise<T> {
    const { autorizacion, requestId, correlationId, traza } = this.identidad;
    // Sin token no hay nada que pedir: ni siquiera cuenta como llamada
    if (!autorizacion) return Promise.reject(errorSinAutorizacion());
    // Sin puerto (superficie móvil apagada) estas consultas no existen en ningún esquema
    const puerto = this.puerto;
    if (!puerto) return Promise.reject(new Error('NucleoViajes no está configurado'));
    return this.cliente.contar(() =>
      hacer(puerto, { requestId, correlationId, autorizacion, traza: traza() }),
    );
  }
}

/**
 * Resuelve cada clave con a lo sumo `tope` promesas en vuelo. Cada una se resuelve (o falla) sola:
 * un viaje que falla no tumba a los demás. Devuelve en el orden de las claves.
 */
async function conTope<K, V>(
  claves: readonly K[],
  tope: number,
  resolver: (clave: K) => Promise<V>,
): Promise<(V | Error)[]> {
  const resultados: (V | Error)[] = new Array(claves.length);
  let siguiente = 0;
  const trabajador = async () => {
    while (siguiente < claves.length) {
      const i = siguiente++;
      try {
        resultados[i] = await resolver(claves[i]!);
      } catch (error) {
        resultados[i] = error instanceof Error ? error : new Error('Unknown error');
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(tope, claves.length) }, trabajador));
  return resultados;
}
