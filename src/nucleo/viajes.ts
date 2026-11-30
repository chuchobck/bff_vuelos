import { Monto, OpcionItinerario, TipoPasajero } from './modelo';
import { ContextoLlamada } from './nucleo-vuelos';

/**
 * Las lecturas AUTENTICADAS de la superficie móvil: las reservas del usuario del token, el detalle
 * de una y sus pases de abordar. Es un puerto aparte de `NucleoVuelos` porque solo existe por REST
 * (el gRPC del core no las cubre): no hay paridad grpc/rest que mantener aquí.
 *
 * El BFF no verifica ni guarda el token: lo reenvía tal cual (Authorization) y el core lo verifica
 * y aplica la propiedad de la reserva (una ajena es 404, igual que una inexistente).
 *
 * El tipo de dominio tiene la forma del contrato del core (BookingListResponse, BookingDetail,
 * BoardingPassListResponse) pero SOLO con lo que la app muestra: de un pasajero, su id, tipo y
 * nombre; nunca documento, fecha de nacimiento, contacto ni género (el normalizador los descarta).
 */

export const ESTADOS_RESERVA = [
  'PENDING',
  'PENDING_PAYMENT',
  'TICKET_ISSUING',
  'CONFIRMED',
  'FAILED',
  'CHANGE_PENDING',
  'CANCELLATION_PENDING',
  'CANCELLED',
] as const;
export const TIPOS_CODIGO_BARRAS = ['AZTEC', 'PDF417', 'QR'] as const;

export type EstadoReserva = (typeof ESTADOS_RESERVA)[number];
export type TipoCodigoBarras = (typeof TIPOS_CODIGO_BARRAS)[number];

/** Un elemento de BookingListResponse.items. */
export interface ResumenReserva {
  bookingId: string;
  pnr: string;
  status: EstadoReserva;
  /** Origen y destino del primer itinerario. */
  origin: string;
  destination: string;
  /** Fecha LOCAL de la primera salida, "YYYY-MM-DD" (el core la calcula con la zona del aeropuerto). */
  departureDate: string;
  grandTotal: Monto;
}

/** Una página de GET /bookings: sin `nextCursor`, no hay más. */
export interface PaginaReservas {
  items: ResumenReserva[];
  nextCursor: string | null;
}

/** Lo que se muestra de un pasajero (PassengerItem recortado). */
export interface PasajeroReserva {
  passengerId: string;
  passengerType: TipoPasajero;
  firstName: string;
  lastName: string;
}

/** BookingDetail sin boletos, historial ni datos personales de más. */
export interface DetalleReserva {
  bookingId: string;
  pnr: string;
  status: EstadoReserva;
  grandTotal: Monto;
  createdAt: string;
  updatedAt: string | null;
  /** ItineraryOption, como en la búsqueda (pricingOptions trae solo la familia vendida). */
  itineraries: OpcionItinerario[];
  passengers: PasajeroReserva[];
}

/** components.schemas.BoardingPass. El barcode no lleva datos personales, pero no se registra. */
export interface PaseAbordar {
  passengerId: string;
  segmentId: string;
  seat: string;
  boardingGroup: string | null;
  boardingPosition: string | null;
  barcode: string;
  barcodeType: TipoCodigoBarras;
}

export interface PasesAbordar {
  bookingId: string;
  boardingPasses: PaseAbordar[];
}

/** Lo que acompaña a cada lectura autenticada: los ids de siempre más el Authorization del usuario. */
export interface ContextoLlamadaAutenticada extends ContextoLlamada {
  /** El header Authorization tal como llegó. Nunca se registra ni sale en un error. */
  autorizacion: string;
}

export interface ConsultaReservas {
  /** De 1 a 50 (el `limit` del core). */
  limite: number;
  /** El `nextCursor` de la página anterior. */
  cursor?: string;
  /** Filtro por PNR (lo usa Trip para completar origen, destino y fecha de una reserva). */
  pnr?: string;
}

export interface NucleoViajes {
  listarReservas(
    consulta: ConsultaReservas,
    contexto: ContextoLlamadaAutenticada,
  ): Promise<PaginaReservas>;
  detalleReserva(bookingId: string, contexto: ContextoLlamadaAutenticada): Promise<DetalleReserva>;
  pasesAbordar(bookingId: string, contexto: ContextoLlamadaAutenticada): Promise<PasesAbordar>;
}

export const NUCLEO_VIAJES = Symbol('NUCLEO_VIAJES');
