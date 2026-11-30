import {
  EntradaBusqueda,
  EstadoVueloDetalle,
  MapaAsientos,
  ResultadoBusqueda,
} from '../../nucleo/modelo';
import { ContextoGraphQL } from '../contexto';
import { errorHuella } from '../errores';

/**
 * Lo que hace cada lectura pública, una sola vez para todas las superficies: los resolvers de la
 * web y de la app móvil son delgados y llaman aquí (y de aquí, al `ClienteNucleo` de la petición).
 */

/** La entrada de graphql-js trae objetos sin prototipo: se copia a objetos planos. */
function aEntradaBusqueda(input: EntradaBusqueda): EntradaBusqueda {
  return {
    itineraries: input.itineraries.map((tramo) => ({
      origin: tramo.origin,
      destination: tramo.destination,
      departureDate: tramo.departureDate,
    })),
    passengers: {
      adults: input.passengers.adults,
      youths: input.passengers.youths,
      children: input.passengers.children,
      infants: input.passengers.infants,
    },
  };
}

export function buscarVuelos(
  input: EntradaBusqueda,
  contexto: ContextoGraphQL,
): Promise<ResultadoBusqueda> {
  // La huella es obligatoria solo aquí; sin ella no se llama al core
  if (typeof contexto.huella !== 'string') {
    return Promise.reject(errorHuella(contexto.huella === undefined));
  }
  return contexto.nucleo.buscarVuelos(aEntradaBusqueda(input));
}

export function mapaAsientos(
  offerId: string,
  segmentId: string,
  contexto: ContextoGraphQL,
): Promise<MapaAsientos> {
  return contexto.nucleo.mapaAsientos(offerId, segmentId);
}

export function estadoVuelo(
  flightNumber: string,
  date: string,
  contexto: ContextoGraphQL,
): Promise<EstadoVueloDetalle> {
  return contexto.nucleo.estadoVuelo(flightNumber, date);
}
