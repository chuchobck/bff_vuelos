import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { Configuracion, CONFIGURACION } from '../config/entorno';
import { LimitadorPeticiones } from '../limites/limitador';
import { LimitesModule } from '../limites/limites.module';
import { NucleoModule } from '../nucleo/nucleo.module';
import { NUCLEO_VUELOS, NucleoVuelos } from '../nucleo/nucleo-vuelos';
import { NUCLEO_VIAJES, NucleoViajes } from '../nucleo/viajes';
import { Observabilidad, OBSERVABILIDAD } from '../telemetria/observabilidad';
import { EscalarFecha, EscalarInstante } from './escalares';
import { opcionesApollo } from './opciones-apollo';
import { ConsultasResolver } from './resolvers/consultas.resolver';
import { SegmentoResolver } from './resolvers/segmento.resolver';

/**
 * Superficie web (marketplace): POST /graphql con `schema.graphql`. Apollo Server 4 sobre Express,
 * schema-first; las protecciones son las de todas las superficies (`opciones-apollo.ts`).
 */
@Module({
  imports: [
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      imports: [NucleoModule, LimitesModule],
      inject: [CONFIGURACION, NUCLEO_VUELOS, NUCLEO_VIAJES, LimitadorPeticiones, OBSERVABILIDAD],
      useFactory: (
        configuracion: Configuracion,
        nucleo: NucleoVuelos,
        viajes: NucleoViajes | null,
        limitador: LimitadorPeticiones,
        observabilidad: Observabilidad,
      ): ApolloDriverConfig =>
        opcionesApollo(
          { superficie: 'web', esquema: 'schema.graphql', modulo: GraphqlWebModule },
          { configuracion, nucleo, viajes, limitador, observabilidad },
        ),
    }),
  ],
  providers: [EscalarFecha, EscalarInstante, ConsultasResolver, SegmentoResolver],
})
export class GraphqlWebModule {}
