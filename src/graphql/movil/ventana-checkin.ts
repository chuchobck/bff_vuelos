import { EstadoVuelo, SegmentoVuelo } from '../../nucleo/modelo';
import { DetalleReserva, EstadoReserva } from '../../nucleo/viajes';

export type EstadoCheckin = 'OPEN' | 'NOT_YET_OPEN' | 'CLOSED';

export interface VentanaCheckin {
  state: EstadoCheckin;
  /** ISO 8601 UTC. */
  opensAt: string;
  closesAt: string;
}

export interface CheckinSegmento extends VentanaCheckin {
  segmentId: string;
  flightNumber: string;
}

export interface CheckinViaje extends VentanaCheckin {
  segments: CheckinSegmento[];
}

export interface ReglasCheckin {
  aperturaHoras: number;
  cierreMinutos: number;
}

const MINUTO = 60_000;
const HORA = 60 * MINUTO;

/** Estados de vuelo que todavía admiten check-in (los del core: PROGRAMADO y DEMORADO). */
const VUELOS_ABIERTOS: ReadonlySet<EstadoVuelo> = new Set(['SCHEDULED', 'DELAYED']);
/** Reservas que ya no admiten check-in, se acerque o no el vuelo. */
const RESERVAS_TERMINADAS: ReadonlySet<EstadoReserva> = new Set([
  'CANCELLED',
  'CANCELLATION_PENDING',
  'FAILED',
]);

/**
 * La ventana de check-in de un vuelo, con la MISMA regla que el core (CheckinService.ventana):
 *
 * - abre `aperturaHoras` antes de la salida programada (inclusive) y cierra `cierreMinutos` antes
 *   (en ese instante ya está cerrada): OPEN en [salida - apertura, salida - cierre);
 * - un vuelo que ya no es SCHEDULED ni DELAYED (salió, se canceló, se desvió...) está CLOSED. Si el
 *   core no dio el estado (null), solo cuenta la hora: el BFF no inventa un estado;
 * - una reserva cancelada o fallida tiene todo CLOSED.
 *
 * Es solo para mostrar: el core vuelve a decidir al hacer el check-in. Si CHECKIN_* difieren entre
 * el core y el BFF, la app anunciará una ventana que el core no respeta (docs/PLAN.md, riesgos).
 */
export function ventanaDeSegmento(
  segmento: SegmentoVuelo,
  estadoReserva: EstadoReserva,
  reglas: ReglasCheckin,
  ahora: Date,
): CheckinSegmento {
  const salida = new Date(segmento.departure.at).getTime();
  const abre = salida - reglas.aperturaHoras * HORA;
  const cierra = salida - reglas.cierreMinutos * MINUTO;
  const t = ahora.getTime();
  let state: EstadoCheckin;
  if (
    RESERVAS_TERMINADAS.has(estadoReserva) ||
    (segmento.status !== null && !VUELOS_ABIERTOS.has(segmento.status)) ||
    t >= cierra
  ) {
    state = 'CLOSED';
  } else if (t < abre) {
    state = 'NOT_YET_OPEN';
  } else {
    state = 'OPEN';
  }
  return {
    segmentId: segmento.segmentId,
    flightNumber: segmento.flightNumber,
    state,
    opensAt: new Date(abre).toISOString(),
    closesAt: new Date(cierra).toISOString(),
  };
}

/**
 * El check-in del viaje: cada vuelo en el orden de los itinerarios, y el resumen del primero cuyo
 * check-in no cerró (OPEN, o el próximo en abrir); si todos cerraron, CLOSED con la ventana del
 * último. Sin vuelos (una reserva sin itinerarios), null.
 */
export function checkinDeViaje(
  detalle: DetalleReserva,
  reglas: ReglasCheckin,
  ahora: Date,
): CheckinViaje | null {
  const segmentos = detalle.itineraries
    .flatMap((it) => it.segments)
    .map((s) => ventanaDeSegmento(s, detalle.status, reglas, ahora));
  if (segmentos.length === 0) return null;
  const vigente = segmentos.find((s) => s.state !== 'CLOSED') ?? segmentos[segmentos.length - 1]!;
  return {
    state: vigente.state,
    opensAt: vigente.opensAt,
    closesAt: vigente.closesAt,
    segments: segmentos,
  };
}
