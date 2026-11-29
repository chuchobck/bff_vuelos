import { Args, Context, Query, Resolver } from '@nestjs/graphql';
import {
  EntradaBusqueda,
  EstadoVueloDetalle,
  MapaAsientos,
  ResultadoBusqueda,
} from '../../nucleo/modelo';
import { ContextoGraphQL } from '../contexto';
import { buscarVuelos, estadoVuelo, mapaAsientos } from './consultas';
import { OFERTA_DEL_SEGMENTO } from './segmento.resolver';

/** Las consultas de la superficie web (`schema.graphql`). */
@Resolver('Query')
export class ConsultasResolver {
  @Query('searchFlights')
  async buscarVuelos(
    @Args('input') input: EntradaBusqueda,
    @Context() contexto: ContextoGraphQL,
  ): Promise<ResultadoBusqueda> {
    const resultado = await buscarVuelos(input, contexto);
    // Cada segmento recuerda de qué oferta es, para pedir su mapa solo si la consulta lo pide
    for (const oferta of resultado.offers) {
      for (const itinerario of oferta.itineraries) {
        for (const segmento of itinerario.segments) {
          (segmento as unknown as Record<symbol, string>)[OFERTA_DEL_SEGMENTO] = oferta.offerId;
        }
      }
    }
    return resultado;
  }

  @Query('seatMap')
  mapaAsientos(
    @Args('offerId') offerId: string,
    @Args('segmentId') segmentId: string,
    @Context() contexto: ContextoGraphQL,
  ): Promise<MapaAsientos> {
    return mapaAsientos(offerId, segmentId, contexto);
  }

  @Query('flightStatus')
  estadoVuelo(
    @Args('flightNumber') flightNumber: string,
    @Args('date') date: string,
    @Context() contexto: ContextoGraphQL,
  ): Promise<EstadoVueloDetalle> {
    return estadoVuelo(flightNumber, date, contexto);
  }
}
