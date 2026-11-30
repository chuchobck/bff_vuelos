import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { Configuracion, CONFIGURACION } from '../../config/entorno';
import { LimitadorPeticiones } from '../../limites/limitador';
import { LimitesModule } from '../../limites/limites.module';
import { NucleoModule } from '../../nucleo/nucleo.module';
import { NUCLEO_VUELOS, NucleoVuelos } from '../../nucleo/nucleo-vuelos';
import { NUCLEO_VIAJES, NucleoViajes } from '../../nucleo/viajes';
import { Observabilidad, OBSERVABILIDAD } from '../../telemetria/observabilidad';
import { EscalarFecha, EscalarInstante } from '../escalares';
import { opcionesApollo } from '../opciones-apollo';
import { ConsultasMovilResolver } from './consultas-movil.resolver';
import { PaseResolver, ViajeResolver, ViajesResolver } from './viajes.resolver';

/**
 * Superficie móvil (app React Native): POST /graphql/mobile con `schema.movil.graphql`. Mismo
 * proceso, mismo puerto `NucleoVuelos` y mismas protecciones que la web (`opciones-apollo.ts`); su
 * propio esquema, sus resolvers y sus contadores de límites.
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
          { superficie: 'mobile', esquema: 'schema.movil.graphql', modulo: GraphqlMovilModule },
          { configuracion, nucleo, viajes, limitador, observabilidad },
        ),
    }),
    // El Reloj, con el que se calcula la ventana de check-in (las pruebas lo reemplazan)
    LimitesModule,
  ],
  // Los mismos escalares de la web (las mismas clases): cada servidor Apollo tiene su instancia
  providers: [
    EscalarFecha,
    EscalarInstante,
    ConsultasMovilResolver,
    ViajesResolver,
    ViajeResolver,
    PaseResolver,
  ],
})
export class GraphqlMovilModule {}
