import { DynamicModule, Injectable, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { Configuracion, CONFIGURACION } from './config/entorno';
import { GraphqlWebModule } from './graphql/graphql-web.module';
import { GraphqlMovilModule } from './graphql/movil/graphql-movil.module';
import { LimitesModule } from './limites/limites.module';
import { NucleoModule } from './nucleo/nucleo.module';
import { SaludModule } from './salud/salud.module';
import { Observabilidad, OBSERVABILIDAD } from './telemetria/observabilidad';

/** Cierra las trazas (envía lo que quede en la cola) y el puerto de métricas con la app. */
@Injectable()
export class CicloObservabilidad implements OnApplicationShutdown {
  constructor(@Inject(OBSERVABILIDAD) private readonly observabilidad: Observabilidad) {}

  async onApplicationShutdown(): Promise<void> {
    await this.observabilidad.cerrar();
  }
}

/**
 * Lo que todos los módulos ven sin importarlo: la configuración ya validada y la observabilidad.
 * Es global y NO importa nada: `include` de cada superficie GraphQL recorre los imports de los
 * módulos que incluye (y los globales están en los imports de todos), así que un módulo global que
 * importara una superficie metería sus resolvers en el esquema de la otra.
 */
@Module({})
export class GlobalesModule {
  static registrar(configuracion: Configuracion, observabilidad: Observabilidad): DynamicModule {
    return {
      module: GlobalesModule,
      global: true,
      providers: [
        { provide: CONFIGURACION, useValue: configuracion },
        { provide: OBSERVABILIDAD, useValue: observabilidad },
        CicloObservabilidad,
      ],
      exports: [CONFIGURACION, OBSERVABILIDAD],
    };
  }
}

/**
 * Raíz de la aplicación. Recibe la configuración ya validada (en `main.ts` sale de
 * `process.env`; las pruebas pasan la suya), así que ningún módulo lee `process.env`.
 */
@Module({})
export class AppModule {
  static registrar(configuracion: Configuracion, observabilidad: Observabilidad): DynamicModule {
    return {
      module: AppModule,
      imports: [
        GlobalesModule.registrar(configuracion, observabilidad),
        LimitesModule,
        NucleoModule,
        // BFF_SURFACES: una superficie apagada no tiene módulo, así que su ruta responde 404.
        // La móvil va ANTES que la web: Apollo monta su ruta por prefijo y el de /graphql también
        // atendería /graphql/mobile si se registrara primero (test/superficies.spec.ts lo vigila)
        ...(configuracion.superficies.includes('mobile') ? [GraphqlMovilModule] : []),
        ...(configuracion.superficies.includes('web') ? [GraphqlWebModule] : []),
        SaludModule,
      ],
    };
  }
}
