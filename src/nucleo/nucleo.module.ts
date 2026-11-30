import { Module } from '@nestjs/common';
import { Configuracion, CONFIGURACION } from '../config/entorno';
import { Observabilidad, OBSERVABILIDAD } from '../telemetria/observabilidad';
import { NucleoGrpc } from './grpc/nucleo-grpc';
import { NUCLEO_VUELOS, SONDA_NUCLEO } from './nucleo-vuelos';
import { NucleoRest } from './rest/nucleo-rest';
import { ViajesRest } from './rest/viajes-rest';
import { NUCLEO_VIAJES } from './viajes';

/**
 * Elige el adaptador con CORE_TRANSPORT. Solo se crea el elegido: con REST no se carga el proto
 * ni se abre ningún canal. El mismo objeto es el puerto y la sonda de /health/ready. Aparte, el
 * puerto de las lecturas autenticadas (`NUCLEO_VIAJES`), que siempre va por REST.
 */
@Module({
  providers: [
    {
      provide: NUCLEO_VUELOS,
      inject: [CONFIGURACION, OBSERVABILIDAD],
      useFactory: (configuracion: Configuracion, observabilidad: Observabilidad) =>
        configuracion.transporte === 'grpc'
          ? new NucleoGrpc(configuracion, observabilidad)
          : new NucleoRest(configuracion, observabilidad),
    },
    { provide: SONDA_NUCLEO, useExisting: NUCLEO_VUELOS },
    // Las lecturas autenticadas de la móvil: siempre por REST, y solo si la móvil está encendida
    // (sin ella CORE_REST_URL puede faltar con grpc)
    {
      provide: NUCLEO_VIAJES,
      inject: [CONFIGURACION, OBSERVABILIDAD],
      useFactory: (configuracion: Configuracion, observabilidad: Observabilidad) =>
        configuracion.superficies.includes('mobile')
          ? new ViajesRest(configuracion, observabilidad)
          : null,
    },
  ],
  exports: [NUCLEO_VUELOS, SONDA_NUCLEO, NUCLEO_VIAJES],
})
export class NucleoModule {}
