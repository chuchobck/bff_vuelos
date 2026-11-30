import { Inject, Injectable, Optional } from '@nestjs/common';
import { Configuracion, CONFIGURACION } from '../../config/entorno';
import { RpcDelCore } from '../../telemetria/llamada-core';
import { Observabilidad, OBSERVABILIDAD } from '../../telemetria/observabilidad';
import { CategoriaError, ErrorNucleo } from '../error-nucleo';
import { NORMALIZADOR_REST } from '../normalizacion';
import {
  ConsultaReservas,
  ContextoLlamadaAutenticada,
  DetalleReserva,
  NucleoViajes,
  PaginaReservas,
  PasesAbordar,
} from '../viajes';
import {
  categoriaDeStatus,
  cabecerasRest,
  DestinoRest,
  pedirRest,
  PREFIJO_REST,
} from './peticion-rest';

/** El único mensaje de una reserva que no se puede leer: exista o no, sea o no del usuario. */
export const MENSAJE_VIAJE_NO_ENCONTRADO = 'Trip not found';

/**
 * Las lecturas autenticadas de la app por REST (GET /bookings, /bookings/{id} y
 * /bookings/{id}/boarding-passes), con CORE_REST_URL, sea cual sea CORE_TRANSPORT.
 *
 * - Reenvía el header Authorization TAL CUAL; no lo mira, no lo guarda, no lo registra.
 * - Un 401 es UNAUTHENTICATED y un 403, PERMISSION_DENIED (en las públicas son INTERNAL).
 * - Un 404 sale SIEMPRE igual (mensaje y código fijos), sin el detail del core: una reserva ajena y
 *   una inexistente no se distinguen ni por el texto.
 */
@Injectable()
export class ViajesRest implements NucleoViajes {
  private readonly destino: DestinoRest;

  constructor(
    @Inject(CONFIGURACION) configuracion: Configuracion,
    @Optional() @Inject(OBSERVABILIDAD) observabilidad?: Observabilidad,
  ) {
    if (!configuracion.restUrl) {
      throw new Error(
        'CORE_REST_URL es obligatoria con la superficie mobile: myTrips, trip y boardingPasses van por REST',
      );
    }
    this.destino = {
      base: `${configuracion.restUrl}${PREFIJO_REST}`,
      timeoutMs: configuracion.timeoutMs,
      observabilidad,
    };
  }

  async listarReservas(
    consulta: ConsultaReservas,
    contexto: ContextoLlamadaAutenticada,
  ): Promise<PaginaReservas> {
    const query = new URLSearchParams({ limit: String(consulta.limite) });
    if (consulta.cursor !== undefined) query.set('cursor', consulta.cursor);
    if (consulta.pnr !== undefined) query.set('pnr', consulta.pnr);
    const crudo = await this.pedir('ListBookings', contexto, `/bookings?${query.toString()}`);
    return NORMALIZADOR_REST.listaReservas(crudo);
  }

  async detalleReserva(
    bookingId: string,
    contexto: ContextoLlamadaAutenticada,
  ): Promise<DetalleReserva> {
    const crudo = await this.pedir(
      'GetBooking',
      contexto,
      `/bookings/${encodeURIComponent(bookingId)}`,
    );
    return NORMALIZADOR_REST.detalleReserva(crudo);
  }

  async pasesAbordar(
    bookingId: string,
    contexto: ContextoLlamadaAutenticada,
  ): Promise<PasesAbordar> {
    const crudo = await this.pedir(
      'GetBoardingPasses',
      contexto,
      `/bookings/${encodeURIComponent(bookingId)}/boarding-passes`,
    );
    return NORMALIZADOR_REST.pasesAbordar(crudo);
  }

  private async pedir(
    rpc: RpcDelCore,
    contexto: ContextoLlamadaAutenticada,
    ruta: string,
  ): Promise<unknown> {
    const cabeceras = { ...cabecerasRest(contexto), Authorization: contexto.autorizacion };
    try {
      return await pedirRest(
        this.destino,
        rpc,
        contexto,
        ruta,
        { method: 'GET', headers: cabeceras },
        categoriaAutenticada,
      );
    } catch (error) {
      throw error instanceof ErrorNucleo && error.categoria === 'NOT_FOUND'
        ? viajeNoEncontrado()
        : error;
    }
  }
}

/** En una lectura autenticada, 401 y 403 son del usuario; lo demás, como en las públicas. */
export function categoriaAutenticada(status: number): CategoriaError {
  if (status === 401) return 'UNAUTHENTICATED';
  if (status === 403) return 'PERMISSION_DENIED';
  return categoriaDeStatus(status);
}

/** El 404 único: ni el `code` ni el `detail` del core (podrían distinguir "ajena" de "no existe"). */
export function viajeNoEncontrado(): ErrorNucleo {
  return new ErrorNucleo({
    categoria: 'NOT_FOUND',
    problemCode: 'BOOKING_NOT_FOUND',
    status: 404,
    detalle: MENSAJE_VIAJE_NO_ENCONTRADO,
  });
}
