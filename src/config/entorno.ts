import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { plainToInstance } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  validateSync,
} from 'class-validator';
import { esOrigenValido, listarOrigenes } from './origenes-cors';
import { parsearTrustProxy, ValorTrustProxy } from './proxy';

export const ENTORNOS = ['development', 'production', 'test'] as const;
export const TRANSPORTES = ['grpc', 'rest'] as const;
export type Entorno = (typeof ENTORNOS)[number];
export type TransporteNucleo = (typeof TRANSPORTES)[number];
/** Las superficies GraphQL que puede servir el proceso: web (POST /graphql) y mobile (POST /graphql/mobile). */
export const SUPERFICIES = ['web', 'mobile'] as const;
export type Superficie = (typeof SUPERFICIES)[number];

export const PUERTO_POR_DEFECTO = 4000;
export const GRPC_URL_POR_DEFECTO = 'localhost:50051';
export const TIMEOUT_POR_DEFECTO_MS = 8000;
export const MAX_LLAMADAS_POR_DEFECTO = 10;
export const VENTANA_LIMITE_POR_DEFECTO_SEGUNDOS = 60;
export const LIMITE_GLOBAL_POR_DEFECTO = 100;
// Los mismos topes por IP que el core aplica en REST a cada operación.
export const LIMITE_BUSQUEDA_POR_DEFECTO = 20;
export const LIMITE_MAPA_ASIENTOS_POR_DEFECTO = 60;
export const LIMITE_ESTADO_VUELO_POR_DEFECTO = 60;
// Cada lectura autenticada de la móvil (myTrips, trip, boardingPasses), con su propio contador
export const LIMITE_VIAJES_POR_DEFECTO = 60;
// Observabilidad (docs/OBSERVABILIDAD.md del gateway): identidad y puertos del estándar
export const SERVICIO_POR_DEFECTO = 'quinde-bff';
export const PUERTO_METRICAS_POR_DEFECTO = 9464;
export const MUESTREO_DESARROLLO = 1;
export const MUESTREO_PRODUCCION = 0.1;
// Ventana de check-in: los mismos nombres y valores por defecto que el core (CheckinService)
export const CHECKIN_APERTURA_POR_DEFECTO_HORAS = 48;
export const CHECKIN_CIERRE_POR_DEFECTO_MINUTOS = 60;

/** Los mensajes de validación nombran la variable, nunca su valor (puede ser una URL con clave). */
@ValidatorConstraint({ name: 'listaDeOrigenes' })
class ListaDeOrigenes implements ValidatorConstraintInterface {
  validate(valor: unknown): boolean {
    return typeof valor === 'string' && listarOrigenes(valor).every(esOrigenValido);
  }

  defaultMessage(): string {
    return (
      'CORS_ORIGINS debe ser una lista de orígenes separados por coma, como ' +
      'https://app.example.com (sin ruta, sin barra final y sin "*")'
    );
  }
}

@ValidatorConstraint({ name: 'trustProxyValido' })
class TrustProxyValido implements ValidatorConstraintInterface {
  validate(valor: unknown): boolean {
    return typeof valor === 'string' && parsearTrustProxy(valor) !== undefined;
  }

  defaultMessage(): string {
    return (
      'TRUST_PROXY debe ser false, un número de proxies (1, 2...) o una lista separada por coma ' +
      'de IP, CIDR, loopback, linklocal o uniquelocal; "true" no se acepta porque deja falsear la IP'
    );
  }
}

/** `web,mobile`: una lista separada por coma, sin elementos vacíos ni desconocidos. */
export function parsearSuperficies(valor: unknown): Superficie[] | undefined {
  if (typeof valor !== 'string') return undefined;
  const elementos = valor.split(',').map((e) => e.trim());
  if (!elementos.every((e) => (SUPERFICIES as readonly string[]).includes(e))) return undefined;
  // Siempre en el mismo orden y sin repetir, se escriban como se escriban
  return SUPERFICIES.filter((s) => elementos.includes(s));
}

@ValidatorConstraint({ name: 'listaDeSuperficies' })
class ListaDeSuperficies implements ValidatorConstraintInterface {
  validate(valor: unknown): boolean {
    return parsearSuperficies(valor) !== undefined;
  }

  defaultMessage(): string {
    return (
      `BFF_SURFACES debe ser una lista separada por coma de: ${SUPERFICIES.join(', ')} ` +
      '(sin elementos vacíos; sin la variable, valen las dos)'
    );
  }
}

/** Origen del core por REST: http(s) sin usuario, ruta, query ni fragmento. */
export function esUrlRestValida(valor: unknown): boolean {
  if (typeof valor !== 'string') return false;
  try {
    const url = new URL(valor);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.username === '' &&
      url.password === '' &&
      (url.pathname === '/' || url.pathname === '') &&
      url.search === '' &&
      url.hash === ''
    );
  } catch {
    return false;
  }
}

@ValidatorConstraint({ name: 'urlRestValida' })
class UrlRestValida implements ValidatorConstraintInterface {
  validate(valor: unknown): boolean {
    return esUrlRestValida(valor);
  }

  defaultMessage(): string {
    return (
      'CORE_REST_URL debe ser el origen del core, como https://quinde-vuelos-api.onrender.com ' +
      '(http o https, sin usuario, ruta ni query)'
    );
  }
}

/** Base OTLP/HTTP: http(s) sin usuario, query ni fragmento (la ruta /v1/traces la agrega el exportador). */
export function esEndpointOtlpValido(valor: unknown): boolean {
  if (typeof valor !== 'string') return false;
  try {
    const url = new URL(valor);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.username === '' &&
      url.password === '' &&
      url.search === '' &&
      url.hash === ''
    );
  } catch {
    return false;
  }
}

@ValidatorConstraint({ name: 'endpointOtlpValido' })
class EndpointOtlpValido implements ValidatorConstraintInterface {
  validate(valor: unknown): boolean {
    return esEndpointOtlpValido(valor);
  }

  defaultMessage(): string {
    return (
      'OTEL_EXPORTER_OTLP_ENDPOINT debe ser la base OTLP/HTTP, como http://jaeger:4318 ' +
      '(http o https, sin usuario ni query)'
    );
  }
}

/**
 * Variables de entorno del BFF. Las obligatorias no tienen valor por defecto: si falta una o
 * es inválida, el BFF no arranca y el error nombra la variable (nunca su valor). Las opcionales
 * (`@IsOptional`) llevan su valor por defecto documentado en `.env.example`.
 */
export class VariablesEntorno {
  // class-validator evalúa de abajo hacia arriba: lo obligatorio va pegado a la propiedad.
  @Min(1, { message: 'PORT debe estar entre 1 y 65535' })
  @Max(65535, { message: 'PORT debe estar entre 1 y 65535' })
  @IsInt({ message: 'PORT debe ser un número entero' })
  @IsOptional()
  PORT?: number;

  @IsIn(ENTORNOS, { message: `NODE_ENV es obligatorio y debe ser uno de: ${ENTORNOS.join(', ')}` })
  NODE_ENV: Entorno;

  /** Cómo habla el BFF con el core: `grpc` (interno) o `rest` (respaldo, p. ej. Render). */
  @IsIn(TRANSPORTES, {
    message: `CORE_TRANSPORT es obligatoria y debe ser uno de: ${TRANSPORTES.join(', ')}`,
  })
  CORE_TRANSPORT: TransporteNucleo;

  /** host:puerto del servidor gRPC del core. Sin valor: localhost:50051. */
  @Matches(/^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9._-]+):\d{1,5}$/, {
    message: 'CORE_GRPC_URL debe tener la forma host:puerto (por ejemplo localhost:50051)',
  })
  @IsOptional()
  CORE_GRPC_URL?: string;

  /**
   * Origen REST del core. Obligatoria con CORE_TRANSPORT=rest y también con grpc si la superficie
   * móvil está encendida: sus lecturas autenticadas (myTrips, trip, boardingPasses) solo existen
   * por REST en el core.
   */
  @Validate(UrlRestValida)
  @IsString({
    message:
      'CORE_REST_URL es obligatoria con CORE_TRANSPORT=rest, y con grpc si BFF_SURFACES incluye ' +
      'mobile (las lecturas autenticadas de la app van al core por REST)',
  })
  @ValidateIf(
    (o: VariablesEntorno) =>
      o.CORE_TRANSPORT === 'rest' ||
      o.CORE_REST_URL !== undefined ||
      (parsearSuperficies(o.BFF_SURFACES) ?? SUPERFICIES).includes('mobile'),
  )
  CORE_REST_URL?: string;

  /** Plazo de cada llamada al core, en milisegundos. Sin valor: 8000. */
  @Max(60_000, { message: 'CORE_TIMEOUT_MS debe estar entre 500 y 60000' })
  @Min(500, { message: 'CORE_TIMEOUT_MS debe estar entre 500 y 60000' })
  @IsInt({ message: 'CORE_TIMEOUT_MS debe ser un número entero' })
  @IsOptional()
  CORE_TIMEOUT_MS?: number;

  /** Llamadas al core que puede costar una consulta GraphQL. Sin valor: 10. */
  @Max(1000, { message: 'CORE_MAX_LLAMADAS_POR_CONSULTA debe estar entre 1 y 1000' })
  @Min(1, { message: 'CORE_MAX_LLAMADAS_POR_CONSULTA debe estar entre 1 y 1000' })
  @IsInt({ message: 'CORE_MAX_LLAMADAS_POR_CONSULTA debe ser un número entero' })
  @IsOptional()
  CORE_MAX_LLAMADAS_POR_CONSULTA?: number;

  /** Orígenes que pueden llamar desde un navegador. Sin valor: ninguno. */
  @Validate(ListaDeOrigenes)
  @IsOptional()
  CORS_ORIGINS?: string;

  /** Proxies delante del BFF (Render: 1). Sin valor: ninguno. Ver src/config/proxy.ts. */
  @Validate(TrustProxyValido)
  @IsOptional()
  TRUST_PROXY?: string;

  /**
   * Introspección del esquema y landing del sandbox. Sin valor: encendidas fuera de production
   * y apagadas en production.
   */
  @IsIn(['true', 'false'], { message: 'GRAPHQL_INTROSPECTION debe ser true o false' })
  @IsOptional()
  GRAPHQL_INTROSPECTION?: string;

  /**
   * Superficies GraphQL que sirve el proceso: `web` (POST /graphql) y `mobile` (POST
   * /graphql/mobile). Sin valor: las dos. Vacía o con un valor desconocido, no arranca.
   */
  @Validate(ListaDeSuperficies)
  @IsOptional()
  BFF_SURFACES?: string;

  /** Duración de la ventana de todos los límites, en segundos. Sin valor: 60. */
  @Max(86_400, { message: 'RATE_LIMIT_WINDOW_SECONDS debe estar entre 1 y 86400' })
  @Min(1, { message: 'RATE_LIMIT_WINDOW_SECONDS debe estar entre 1 y 86400' })
  @IsInt({ message: 'RATE_LIMIT_WINDOW_SECONDS debe ser un número entero' })
  @IsOptional()
  RATE_LIMIT_WINDOW_SECONDS?: number;

  /** Peticiones por IP y ventana a /graphql, sea cual sea la operación. Sin valor: 100. */
  @Max(100_000, { message: 'RATE_LIMIT_MAX debe estar entre 1 y 100000' })
  @Min(1, { message: 'RATE_LIMIT_MAX debe estar entre 1 y 100000' })
  @IsInt({ message: 'RATE_LIMIT_MAX debe ser un número entero' })
  @IsOptional()
  RATE_LIMIT_MAX?: number;

  /** searchFlights por IP y ventana. Sin valor: 20. */
  @Max(100_000, { message: 'RATE_LIMIT_SEARCH_MAX debe estar entre 1 y 100000' })
  @Min(1, { message: 'RATE_LIMIT_SEARCH_MAX debe estar entre 1 y 100000' })
  @IsInt({ message: 'RATE_LIMIT_SEARCH_MAX debe ser un número entero' })
  @IsOptional()
  RATE_LIMIT_SEARCH_MAX?: number;

  /** seatMap por IP y ventana. Sin valor: 60. */
  @Max(100_000, { message: 'RATE_LIMIT_SEATMAP_MAX debe estar entre 1 y 100000' })
  @Min(1, { message: 'RATE_LIMIT_SEATMAP_MAX debe estar entre 1 y 100000' })
  @IsInt({ message: 'RATE_LIMIT_SEATMAP_MAX debe ser un número entero' })
  @IsOptional()
  RATE_LIMIT_SEATMAP_MAX?: number;

  /** flightStatus por IP y ventana. Sin valor: 60. */
  @Max(100_000, { message: 'RATE_LIMIT_FLIGHT_STATUS_MAX debe estar entre 1 y 100000' })
  @Min(1, { message: 'RATE_LIMIT_FLIGHT_STATUS_MAX debe estar entre 1 y 100000' })
  @IsInt({ message: 'RATE_LIMIT_FLIGHT_STATUS_MAX debe ser un número entero' })
  @IsOptional()
  RATE_LIMIT_FLIGHT_STATUS_MAX?: number;

  /** Cada lectura autenticada de la móvil (myTrips, trip, boardingPasses) por IP y ventana. Sin valor: 60. */
  @Max(100_000, { message: 'RATE_LIMIT_TRIPS_MAX debe estar entre 1 y 100000' })
  @Min(1, { message: 'RATE_LIMIT_TRIPS_MAX debe estar entre 1 y 100000' })
  @IsInt({ message: 'RATE_LIMIT_TRIPS_MAX debe ser un número entero' })
  @IsOptional()
  RATE_LIMIT_TRIPS_MAX?: number;

  /**
   * Horas antes de la salida de cada vuelo en que abre su check-in. Sin valor: 48. Mismo nombre y
   * rango que en el core (de 2 a 168): el BFF solo lo usa para MOSTRAR la ventana; quien decide es
   * el core, así que los dos deben valer lo mismo.
   */
  @Max(168, { message: 'CHECKIN_OPENS_HOURS_BEFORE debe estar entre 2 y 168' })
  @Min(2, { message: 'CHECKIN_OPENS_HOURS_BEFORE debe estar entre 2 y 168' })
  @IsInt({ message: 'CHECKIN_OPENS_HOURS_BEFORE debe ser un número entero' })
  @IsOptional()
  CHECKIN_OPENS_HOURS_BEFORE?: number;

  /** Minutos antes de la salida en que cierra el check-in. Sin valor: 60. Como en el core: de 15 a 90. */
  @Max(90, { message: 'CHECKIN_CLOSES_MINUTES_BEFORE debe estar entre 15 y 90' })
  @Min(15, { message: 'CHECKIN_CLOSES_MINUTES_BEFORE debe estar entre 15 y 90' })
  @IsInt({ message: 'CHECKIN_CLOSES_MINUTES_BEFORE debe ser un número entero' })
  @IsOptional()
  CHECKIN_CLOSES_MINUTES_BEFORE?: number;

  /** `service.name` de las trazas y las métricas. Sin valor: quinde-bff. */
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, {
    message: 'OTEL_SERVICE_NAME debe tener de 1 a 64 letras, dígitos, punto, guion o guion bajo',
  })
  @IsOptional()
  OTEL_SERVICE_NAME?: string;

  /** Base OTLP/HTTP del recolector (http://jaeger:4318). Sin valor, las trazas no se exportan. */
  @Validate(EndpointOtlpValido)
  @IsOptional()
  OTEL_EXPORTER_OTLP_ENDPOINT?: string;

  /** Fracción de trazas raíz que se registran, de 0 a 1. Sin valor: 1 en desarrollo, 0.1 en production. */
  @Max(1, { message: 'OTEL_TRACES_SAMPLER_ARG debe estar entre 0 y 1' })
  @Min(0, { message: 'OTEL_TRACES_SAMPLER_ARG debe estar entre 0 y 1' })
  @IsNumber({}, { message: 'OTEL_TRACES_SAMPLER_ARG debe ser un número entre 0 y 1' })
  @IsOptional()
  OTEL_TRACES_SAMPLER_ARG?: number;

  /** Continuar el `traceparent` entrante: al BFF solo lo llama el gateway. Sin valor: true. */
  @IsIn(['true', 'false'], { message: 'TRACE_TRUST_INCOMING debe ser true o false' })
  @IsOptional()
  TRACE_TRUST_INCOMING?: string;

  /** Puerto aparte de `/metrics`; 0 lo apaga. Sin valor: 9464 (9465 para correr los cinco en una máquina). */
  @Max(65535, { message: 'METRICS_PORT debe estar entre 0 y 65535 (0 lo apaga)' })
  @Min(0, { message: 'METRICS_PORT debe estar entre 0 y 65535 (0 lo apaga)' })
  @IsInt({ message: 'METRICS_PORT debe ser un número entero' })
  @IsOptional()
  METRICS_PORT?: number;
}

/** Límites de peticiones por IP y ventana: uno global y uno por operación raíz. */
export interface LimitesConfiguracion {
  ventanaSegundos: number;
  global: number;
  searchFlights: number;
  seatMap: number;
  flightStatus: number;
  /** El tope de cada una de las tres lecturas autenticadas de la móvil. */
  viajes: number;
}

/** El entorno ya validado y con los valores por defecto aplicados; es lo que inyecta Nest. */
export interface Configuracion {
  puerto: number;
  entorno: Entorno;
  transporte: TransporteNucleo;
  grpcUrl: string;
  /**
   * Origen del core por REST, sin barra final. Con transporte `rest` es el de todo; con `grpc`, el
   * de las lecturas autenticadas de la superficie móvil (obligatorio si la móvil está encendida).
   */
  restUrl?: string;
  timeoutMs: number;
  maxLlamadasPorConsulta: number;
  corsOrigenes: string[];
  trustProxy: ValorTrustProxy;
  /** Introspección del esquema y landing del sandbox. */
  introspeccion: boolean;
  /** Las superficies GraphQL encendidas, en el orden de `SUPERFICIES` y sin repetir. */
  superficies: Superficie[];
  limites: LimitesConfiguracion;
  /** La ventana de check-in que muestra la superficie móvil (la del core: 48 h y 60 min). */
  checkin: { aperturaHoras: number; cierreMinutos: number };
  observabilidad: ObservabilidadConfiguracion;
}

/** Lo que fijan las variables OTEL_*, TRACE_TRUST_INCOMING y METRICS_PORT. */
export interface ObservabilidadConfiguracion {
  /** `service.name`. */
  servicio: string;
  /** `service.version`: la de package.json. */
  version: string;
  /** Base OTLP/HTTP, sin barra final. Sin ella no se exporta nada (igual hay trace-id y propagación). */
  endpointOtlp?: string;
  muestreo: number;
  confiarEntrante: boolean;
  /** Puerto aparte de `/metrics`; 0 lo apaga. */
  puertoMetricas: number;
}

export const CONFIGURACION = Symbol('CONFIGURACION');

/** Una variable vacía (`OTEL_EXPORTER_OTLP_ENDPOINT=`) es una variable sin definir. */
const VARIABLES_QUE_VACIAS_SE_IGNORAN = [
  'OTEL_SERVICE_NAME',
  'OTEL_EXPORTER_OTLP_ENDPOINT',
  'OTEL_TRACES_SAMPLER_ARG',
  'TRACE_TRUST_INCOMING',
  'METRICS_PORT',
];

/** `service.version`: la de package.json, que está dos niveles arriba tanto en src/ como en dist/. */
function versionDelPaquete(): string {
  try {
    const paquete = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8'));
    return typeof paquete.version === 'string' ? paquete.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** Valida `process.env` (o el objeto que se pase); si algo falta o es inválido, lanza. */
export function validarEntorno(entornoCrudo: Record<string, unknown>): Configuracion {
  const entorno = { ...entornoCrudo };
  for (const nombre of VARIABLES_QUE_VACIAS_SE_IGNORAN) {
    if (entorno[nombre] === '') delete entorno[nombre];
  }
  const variables = plainToInstance(VariablesEntorno, entorno, { enableImplicitConversion: true });
  const errores = validateSync(variables, { stopAtFirstError: true });

  if (errores.length > 0) {
    // Solo propiedad y mensaje: el valor recibido no se imprime nunca
    const detalle = errores
      .map((e) => `  - ${e.property}: ${Object.values(e.constraints ?? {}).join('; ')}`)
      .join('\n');
    throw new Error(`Variables de entorno inválidas o faltantes:\n${detalle}`);
  }
  const puerto = variables.PORT ?? PUERTO_POR_DEFECTO;
  const puertoMetricas = variables.METRICS_PORT ?? PUERTO_METRICAS_POR_DEFECTO;
  if (puertoMetricas !== 0 && puertoMetricas === puerto) {
    throw new Error(
      'Variables de entorno inválidas o faltantes:\n  - METRICS_PORT: METRICS_PORT debe ser distinto de PORT',
    );
  }

  const enProduccion = variables.NODE_ENV === 'production';
  return {
    puerto,
    entorno: variables.NODE_ENV,
    transporte: variables.CORE_TRANSPORT,
    grpcUrl: variables.CORE_GRPC_URL ?? GRPC_URL_POR_DEFECTO,
    restUrl: variables.CORE_REST_URL ? new URL(variables.CORE_REST_URL).origin : undefined,
    timeoutMs: variables.CORE_TIMEOUT_MS ?? TIMEOUT_POR_DEFECTO_MS,
    maxLlamadasPorConsulta: variables.CORE_MAX_LLAMADAS_POR_CONSULTA ?? MAX_LLAMADAS_POR_DEFECTO,
    corsOrigenes: listarOrigenes(variables.CORS_ORIGINS),
    trustProxy: parsearTrustProxy(variables.TRUST_PROXY) ?? false,
    introspeccion: variables.GRAPHQL_INTROSPECTION
      ? variables.GRAPHQL_INTROSPECTION === 'true'
      : !enProduccion,
    superficies: parsearSuperficies(variables.BFF_SURFACES) ?? [...SUPERFICIES],
    limites: {
      ventanaSegundos: variables.RATE_LIMIT_WINDOW_SECONDS ?? VENTANA_LIMITE_POR_DEFECTO_SEGUNDOS,
      global: variables.RATE_LIMIT_MAX ?? LIMITE_GLOBAL_POR_DEFECTO,
      searchFlights: variables.RATE_LIMIT_SEARCH_MAX ?? LIMITE_BUSQUEDA_POR_DEFECTO,
      seatMap: variables.RATE_LIMIT_SEATMAP_MAX ?? LIMITE_MAPA_ASIENTOS_POR_DEFECTO,
      flightStatus: variables.RATE_LIMIT_FLIGHT_STATUS_MAX ?? LIMITE_ESTADO_VUELO_POR_DEFECTO,
      viajes: variables.RATE_LIMIT_TRIPS_MAX ?? LIMITE_VIAJES_POR_DEFECTO,
    },
    checkin: {
      aperturaHoras: variables.CHECKIN_OPENS_HOURS_BEFORE ?? CHECKIN_APERTURA_POR_DEFECTO_HORAS,
      cierreMinutos: variables.CHECKIN_CLOSES_MINUTES_BEFORE ?? CHECKIN_CIERRE_POR_DEFECTO_MINUTOS,
    },
    observabilidad: {
      servicio: variables.OTEL_SERVICE_NAME ?? SERVICIO_POR_DEFECTO,
      version: versionDelPaquete(),
      endpointOtlp: variables.OTEL_EXPORTER_OTLP_ENDPOINT?.replace(/\/+$/, ''),
      muestreo:
        variables.OTEL_TRACES_SAMPLER_ARG ??
        (enProduccion ? MUESTREO_PRODUCCION : MUESTREO_DESARROLLO),
      confiarEntrante: variables.TRACE_TRUST_INCOMING !== 'false',
      puertoMetricas,
    },
  };
}
