import { OpcionItinerario, SegmentoVuelo } from '../../nucleo/modelo';
import { DetalleReserva, PasajeroReserva, PaseAbordar, ResumenReserva } from '../../nucleo/viajes';
import { ContextoGraphQL } from '../contexto';
import { errorArgumento } from '../errores';
import { CheckinViaje, checkinDeViaje, ReglasCheckin } from './ventana-checkin';

/**
 * La lógica de las tres lecturas autenticadas de la móvil; los resolvers (viajes.resolver.ts) son
 * delgados y llaman aquí. Todo pasa por `contexto.viajes`, el cliente de ESTA petición.
 */

export const PRIMEROS_POR_DEFECTO = 10;
export const PRIMEROS_MAXIMO = 50;
/** El mismo formato de cursor que acepta el core (`ConsultaReservasDto.cursor`). */
const CURSOR = /^[A-Za-z0-9_-]{1,200}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Un Trip tal como lo ve GraphQL: lo que ya se sabe (de la lista, del detalle o de los dos) y la
 * forma de completar lo que falta. bookingId, pnr, status y grandTotal están siempre.
 */
export interface ViajeGraphQL {
  bookingId: string;
  pnr: string;
  status: DetalleReserva['status'];
  grandTotal: DetalleReserva['grandTotal'];
  resumen?: ResumenReserva;
  detalle?: DetalleReserva;
}

export interface PaseGraphQL extends PaseAbordar {
  bookingId: string;
}

export interface PaginaViajes {
  nodes: ViajeGraphQL[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

export async function misViajes(
  primeros: number | null | undefined,
  despues: string | null | undefined,
  contexto: ContextoGraphQL,
): Promise<PaginaViajes> {
  const limite = primeros ?? PRIMEROS_POR_DEFECTO;
  if (!Number.isInteger(limite) || limite < 1 || limite > PRIMEROS_MAXIMO) {
    throw errorArgumento('first', `must be between 1 and ${PRIMEROS_MAXIMO}`);
  }
  if (despues !== null && despues !== undefined && !CURSOR.test(despues)) {
    throw errorArgumento('after', 'must be the endCursor of a previous page');
  }
  const pagina = await contexto.viajes.listar(limite, despues ?? undefined);
  return {
    nodes: pagina.items.map((resumen) => ({
      bookingId: resumen.bookingId,
      pnr: resumen.pnr,
      status: resumen.status,
      grandTotal: resumen.grandTotal,
      resumen,
    })),
    pageInfo: { hasNextPage: pagina.nextCursor !== null, endCursor: pagina.nextCursor },
  };
}

export async function viaje(bookingId: string, contexto: ContextoGraphQL): Promise<ViajeGraphQL> {
  exigirUuid(bookingId);
  const detalle = await contexto.viajes.detalle(bookingId);
  return {
    bookingId: detalle.bookingId,
    pnr: detalle.pnr,
    status: detalle.status,
    grandTotal: detalle.grandTotal,
    detalle,
  };
}

export async function pasesDeAbordar(
  bookingId: string,
  contexto: ContextoGraphQL,
): Promise<PaseGraphQL[]> {
  exigirUuid(bookingId);
  const pases = await contexto.viajes.pases(bookingId);
  return pases.boardingPasses.map((p) => ({ ...p, bookingId }));
}

// --- Campos de Trip que la lista no trae: cuestan una llamada y solo si se piden ---------------

export function detalleDe(v: ViajeGraphQL, contexto: ContextoGraphQL): Promise<DetalleReserva> {
  return v.detalle ? Promise.resolve(v.detalle) : contexto.viajes.detalle(v.bookingId);
}

/** Origen, destino y fecha LOCAL de salida: los da la lista (el BFF no sabe la zona del aeropuerto). */
export async function resumenDe(
  v: ViajeGraphQL,
  contexto: ContextoGraphQL,
): Promise<ResumenReserva> {
  if (v.resumen) return v.resumen;
  const resumen = await contexto.viajes.resumenPorPnr(v.pnr);
  if (!resumen || resumen.bookingId !== v.bookingId) {
    throw new Error('The trip summary is not available');
  }
  return resumen;
}

export async function itinerariosDe(
  v: ViajeGraphQL,
  contexto: ContextoGraphQL,
): Promise<OpcionItinerario[]> {
  return (await detalleDe(v, contexto)).itineraries;
}

export async function pasajerosDe(
  v: ViajeGraphQL,
  contexto: ContextoGraphQL,
): Promise<PasajeroReserva[]> {
  return (await detalleDe(v, contexto)).passengers;
}

export async function checkinDe(
  v: ViajeGraphQL,
  contexto: ContextoGraphQL,
  reglas: ReglasCheckin,
  ahora: () => Date,
): Promise<CheckinViaje | null> {
  const detalle = await detalleDe(v, contexto);
  // La hora se toma después de tener el detalle: es la que vale para la respuesta
  return checkinDeViaje(detalle, reglas, ahora());
}

// --- Campos de BoardingPass que cruzan con el detalle del viaje (una sola llamada por viaje) -----

export async function pasajeroDelPase(
  pase: PaseGraphQL,
  contexto: ContextoGraphQL,
): Promise<PasajeroReserva | null> {
  const detalle = await contexto.viajes.detalle(pase.bookingId);
  return detalle.passengers.find((p) => p.passengerId === pase.passengerId) ?? null;
}

export async function segmentoDelPase(
  pase: PaseGraphQL,
  contexto: ContextoGraphQL,
): Promise<SegmentoVuelo | null> {
  const detalle = await contexto.viajes.detalle(pase.bookingId);
  return (
    detalle.itineraries.flatMap((it) => it.segments).find((s) => s.segmentId === pase.segmentId) ??
    null
  );
}

/** El core responde 400 a un bookingId que no es uuid: el BFF lo dice antes, sin llamarlo. */
function exigirUuid(bookingId: string): void {
  if (!UUID.test(bookingId)) throw errorArgumento('bookingId', 'must be a uuid');
}
