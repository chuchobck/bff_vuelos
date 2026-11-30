import { Inject, Injectable, Optional } from '@nestjs/common';
import { Configuracion, CONFIGURACION } from '../../config/entorno';
import { EntradaBusqueda, EstadoVueloDetalle, MapaAsientos, ResultadoBusqueda } from '../modelo';
import { RpcDelCore } from '../../telemetria/llamada-core';
import { Observabilidad, OBSERVABILIDAD } from '../../telemetria/observabilidad';
import { NORMALIZADOR_REST } from '../normalizacion';
import { ContextoLlamada, NucleoVuelos, SondaNucleo } from '../nucleo-vuelos';
import { aErrorNucleo, cabecerasRest, pedirRest, PREFIJO_REST } from './peticion-rest';

export { PREFIJO_REST };

/** Cuánto espera /health/ready a que el core conteste su /health. */
const ESPERA_SALUD_MAXIMA_MS = 3000;

/**
 * El core por REST (respaldo): las mismas tres operaciones contra CORE_REST_URL/flights/v1 con
 * el fetch nativo de Node. Misma salida y mismos errores que NucleoGrpc: el ProblemDetails del
 * core se lee como lo que en gRPC viaja por la metadata, y Retry-After como retry-after.
 */
@Injectable()
export class NucleoRest implements NucleoVuelos, SondaNucleo {
  private readonly base: string;

  constructor(
    @Inject(CONFIGURACION) private readonly configuracion: Configuracion,
    @Optional() @Inject(OBSERVABILIDAD) private readonly observabilidad?: Observabilidad,
  ) {
    if (!configuracion.restUrl)
      throw new Error('CORE_REST_URL es obligatoria con CORE_TRANSPORT=rest');
    this.base = `${configuracion.restUrl}${PREFIJO_REST}`;
  }

  async buscarVuelos(
    entrada: EntradaBusqueda,
    contexto: ContextoLlamada,
  ): Promise<ResultadoBusqueda> {
    const cabeceras = this.cabeceras(contexto);
    if (contexto.huella !== undefined) cabeceras['X-Device-Fingerprint'] = contexto.huella;
    cabeceras['Content-Type'] = 'application/json';
    const crudo = await this.pedir('SearchFlights', contexto, '/search', {
      method: 'POST',
      headers: cabeceras,
      body: JSON.stringify({
        itineraries: entrada.itineraries,
        passengers: sinNulos(entrada.passengers),
      }),
    });
    return NORMALIZADOR_REST.busqueda(crudo);
  }

  async mapaAsientos(
    offerId: string,
    segmentId: string,
    contexto: ContextoLlamada,
  ): Promise<MapaAsientos> {
    const crudo = await this.pedir(
      'GetSeatMap',
      contexto,
      `/offers/${encodeURIComponent(offerId)}/seatmap?segmentId=${encodeURIComponent(segmentId)}`,
      { method: 'GET', headers: this.cabeceras(contexto) },
    );
    return NORMALIZADOR_REST.mapaAsientos(crudo);
  }

  async estadoVuelo(
    flightNumber: string,
    date: string,
    contexto: ContextoLlamada,
  ): Promise<EstadoVueloDetalle> {
    const crudo = await this.pedir(
      'GetFlightStatus',
      contexto,
      `/flights/${encodeURIComponent(flightNumber)}/status?date=${encodeURIComponent(date)}`,
      { method: 'GET', headers: this.cabeceras(contexto) },
    );
    return NORMALIZADOR_REST.estadoVuelo(crudo);
  }

  /** GET {CORE_REST_URL}/flights/v1/health: 200 si el core y su base responden. */
  async estaDisponible(): Promise<boolean> {
    try {
      const respuesta = await fetch(`${this.base}/health`, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(Math.min(this.configuracion.timeoutMs, ESPERA_SALUD_MAXIMA_MS)),
      });
      await respuesta.arrayBuffer();
      return respuesta.ok;
    } catch {
      return false;
    }
  }

  private cabeceras(contexto: ContextoLlamada): Record<string, string> {
    return cabecerasRest(contexto);
  }

  private pedir(
    rpc: RpcDelCore,
    contexto: ContextoLlamada,
    ruta: string,
    opciones: RequestInit,
  ): Promise<unknown> {
    return pedirRest(
      {
        base: this.base,
        timeoutMs: this.configuracion.timeoutMs,
        observabilidad: this.observabilidad,
      },
      rpc,
      contexto,
      ruta,
      opciones,
    );
  }
}

function sinNulos(objeto: object): object {
  return Object.fromEntries(
    Object.entries(objeto).filter(([, valor]) => valor !== null && valor !== undefined),
  );
}

export { aErrorNucleo };
