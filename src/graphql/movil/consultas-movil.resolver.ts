import { Args, Context, Query, Resolver } from '@nestjs/graphql';
import { EntradaBusqueda, EstadoVueloDetalle, ResultadoBusqueda } from '../../nucleo/modelo';
import { ContextoGraphQL } from '../contexto';
import { buscarVuelos, estadoVuelo } from '../resolvers/consultas';

/**
 * Las consultas de la superficie móvil (`schema.movil.graphql`). Delgadas: la lógica es la misma de
 * la web (`resolvers/consultas.ts`). Sin seatMap: ni la raíz ni `FlightSegment.seatMap` existen en
 * este esquema, así que los segmentos no necesitan recordar su oferta.
 */
@Resolver('Query')
export class ConsultasMovilResolver {
  @Query('searchFlights')
  buscarVuelos(
    @Args('input') input: EntradaBusqueda,
    @Context() contexto: ContextoGraphQL,
  ): Promise<ResultadoBusqueda> {
    return buscarVuelos(input, contexto);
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
