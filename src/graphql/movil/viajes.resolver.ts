import { Inject } from '@nestjs/common';
import { Args, Context, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import { Reloj } from '../../common/reloj';
import { Configuracion, CONFIGURACION } from '../../config/entorno';
import { OpcionItinerario, SegmentoVuelo } from '../../nucleo/modelo';
import { PasajeroReserva } from '../../nucleo/viajes';
import { ContextoGraphQL } from '../contexto';
import { CheckinViaje } from './ventana-checkin';
import {
  checkinDe,
  itinerariosDe,
  misViajes,
  PaginaViajes,
  pasajeroDelPase,
  pasajerosDe,
  PaseGraphQL,
  pasesDeAbordar,
  resumenDe,
  segmentoDelPase,
  viaje,
  ViajeGraphQL,
  detalleDe,
} from './viajes';

/** Las tres lecturas autenticadas de la superficie móvil (schema.movil.graphql). */
@Resolver('Query')
export class ViajesResolver {
  @Query('myTrips')
  misViajes(
    @Args('first') primeros: number | null,
    @Args('after') despues: string | null,
    @Context() contexto: ContextoGraphQL,
  ): Promise<PaginaViajes> {
    return misViajes(primeros, despues, contexto);
  }

  @Query('trip')
  viaje(
    @Args('bookingId') bookingId: string,
    @Context() contexto: ContextoGraphQL,
  ): Promise<ViajeGraphQL> {
    return viaje(bookingId, contexto);
  }

  @Query('boardingPasses')
  pases(
    @Args('bookingId') bookingId: string,
    @Context() contexto: ContextoGraphQL,
  ): Promise<PaseGraphQL[]> {
    return pasesDeAbordar(bookingId, contexto);
  }
}

/**
 * Los campos de Trip que la lista no trae. GraphQL solo los resuelve si la consulta los pide, y el
 * DataLoader de la petición junta los de un mismo viaje en una llamada (myTrips sin estos campos
 * es UNA llamada al core).
 */
@Resolver('Trip')
export class ViajeResolver {
  constructor(
    private readonly reloj: Reloj,
    @Inject(CONFIGURACION) private readonly configuracion: Configuracion,
  ) {}

  @ResolveField('origin')
  async origen(@Parent() v: ViajeGraphQL, @Context() c: ContextoGraphQL): Promise<string> {
    return (await resumenDe(v, c)).origin;
  }

  @ResolveField('destination')
  async destino(@Parent() v: ViajeGraphQL, @Context() c: ContextoGraphQL): Promise<string> {
    return (await resumenDe(v, c)).destination;
  }

  @ResolveField('departureDate')
  async fechaSalida(@Parent() v: ViajeGraphQL, @Context() c: ContextoGraphQL): Promise<string> {
    return (await resumenDe(v, c)).departureDate;
  }

  @ResolveField('createdAt')
  async creado(@Parent() v: ViajeGraphQL, @Context() c: ContextoGraphQL): Promise<string> {
    return (await detalleDe(v, c)).createdAt;
  }

  @ResolveField('updatedAt')
  async actualizado(
    @Parent() v: ViajeGraphQL,
    @Context() c: ContextoGraphQL,
  ): Promise<string | null> {
    return (await detalleDe(v, c)).updatedAt;
  }

  @ResolveField('itineraries')
  itinerarios(
    @Parent() v: ViajeGraphQL,
    @Context() c: ContextoGraphQL,
  ): Promise<OpcionItinerario[]> {
    return itinerariosDe(v, c);
  }

  @ResolveField('passengers')
  pasajeros(@Parent() v: ViajeGraphQL, @Context() c: ContextoGraphQL): Promise<PasajeroReserva[]> {
    return pasajerosDe(v, c);
  }

  @ResolveField('checkIn')
  checkin(@Parent() v: ViajeGraphQL, @Context() c: ContextoGraphQL): Promise<CheckinViaje | null> {
    return checkinDe(v, c, this.configuracion.checkin, () => this.reloj.ahora());
  }
}

/** Los campos de BoardingPass que salen del detalle del viaje (el pase no trae nombre ni horario). */
@Resolver('BoardingPass')
export class PaseResolver {
  @ResolveField('passenger')
  pasajero(
    @Parent() pase: PaseGraphQL,
    @Context() c: ContextoGraphQL,
  ): Promise<PasajeroReserva | null> {
    return pasajeroDelPase(pase, c);
  }

  @ResolveField('segment')
  segmento(
    @Parent() pase: PaseGraphQL,
    @Context() c: ContextoGraphQL,
  ): Promise<SegmentoVuelo | null> {
    return segmentoDelPase(pase, c);
  }
}
