import { segmento } from './core';

/**
 * Reservas de ejemplo con la forma del contrato REST del core (BookingListResponse, BookingDetail y
 * BoardingPassListResponse, leídos en backend_vuelos 942b619). Dos usuarios: A con tres reservas y
 * B con una. Los pasajeros traen TODO lo que manda el core (documento, nacimiento, contacto...) para
 * comprobar que el BFF no deja pasar nada de eso.
 */

export const TOKEN_A = 'Bearer token-usuario-a.firma-secreta-a';
export const TOKEN_B = 'Bearer token-usuario-b.firma-secreta-b';
/** Un token válido sin el scope flights:read: el core responde 403. */
export const TOKEN_SIN_ALCANCE = 'Bearer token-sin-alcance.firma-secreta-c';

export const RESERVA_A1 = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a51';
export const RESERVA_A2 = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a52';
export const RESERVA_A3 = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a53';
export const RESERVA_B1 = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c01';
/** Un uuid que no es de nadie. */
export const RESERVA_INEXISTENTE = '00000000-0000-4000-8000-000000000000';

export const SEG_A1_IDA = '9d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e1';
export const SEG_A1_VUELTA = '9d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e2';
export const SEG_B1 = '9d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5f1';

/** Datos personales que el BFF nunca debe devolver ni registrar. */
export const DOCUMENTO_A = 'DOC-1710034065';
export const NACIMIENTO_A = '1990-04-15';
export const CORREO_A = 'ana.perez@example.com';
export const BARCODE_A1 = 'BP1|K7M2QX|0451331201527|AV1500|20261022|UIOGYE|10A|001|9f2c41b7a0d3';

const monto = (total: string) => ({ currency: 'USD', baseFare: null, taxes: null, total });

function pasajero(passengerId: string, nombre: string, apellido: string, tipo = 'ADULT') {
  return {
    passengerId,
    passengerType: tipo,
    firstName: nombre,
    lastName: apellido,
    documentType: 'NATIONAL_ID',
    documentNumber: passengerId === 'PAX1' ? DOCUMENTO_A : `DOC-${passengerId}-9988`,
    nationality: 'EC',
    birthDate: passengerId === 'PAX1' ? NACIMIENTO_A : '2019-02-11',
    gender: 'F',
    contact: { email: CORREO_A, phone: '+593991234567' },
    assignedSeats: [],
    extraBaggage: [],
  };
}

function itinerario(itineraryId: string, segmentos: unknown[]) {
  return {
    itineraryId,
    totalDurationMinutes: 55,
    stopsCount: segmentos.length - 1,
    segments: segmentos,
    pricingOptions: [
      {
        cabinClass: 'ECONOMY',
        fareBrand: 'BASIC',
        availableSeats: 9,
        fareRules: { isRefundable: false, isChangeable: false },
        baggageAllowance: {
          personalItemIncluded: true,
          carryOnIncluded: 1,
          checkedBaggageIncluded: 0,
        },
        extraCheckedBaggagePrice: monto('20.00'),
        pricePerPassengerType: [],
      },
    ],
  };
}

export interface ReservaFalsa {
  propietario: 'A' | 'B';
  resumen: Record<string, unknown>;
  detalle: Record<string, unknown>;
  pases: Record<string, unknown>[];
}

/** A1: ida y vuelta UIO-GYE, ida 2026-10-22 12:30 UTC (la ventana abre el 20 a las 12:30). */
export function reservas(): ReservaFalsa[] {
  return [
    {
      propietario: 'A',
      resumen: {
        bookingId: RESERVA_A1,
        pnr: 'K7M2QX',
        status: 'CONFIRMED',
        origin: 'UIO',
        destination: 'GYE',
        departureDate: '2026-10-22',
        grandTotal: monto('147.84'),
      },
      detalle: {
        bookingId: RESERVA_A1,
        pnr: 'K7M2QX',
        status: 'CONFIRMED',
        grandTotal: monto('147.84'),
        createdAt: '2026-10-05T15:02:11.000Z',
        updatedAt: '2026-10-05T15:04:00.000Z',
        itineraries: [
          itinerario('it-a1-ida', [segmento(SEG_A1_IDA)]),
          itinerario('it-a1-vuelta', [
            segmento(SEG_A1_VUELTA, {
              flightNumber: 'AV1501',
              departure: { iataCode: 'GYE', at: '2026-10-25T18:00:00.000Z', terminal: 'B' },
              arrival: { iataCode: 'UIO', at: '2026-10-25T18:55:00.000Z', terminal: null },
            }),
          ]),
        ],
        passengers: [pasajero('PAX1', 'Ana', 'Pérez'), pasajero('PAX2', 'Lía', 'Pérez', 'CHILD')],
        tickets: [{ ticketNumber: '0451331201527', status: 'ISSUED' }],
        changes: [
          { changedAt: '2026-10-05T15:02:11.000Z', description: 'Booking created from hold' },
        ],
      },
      pases: [
        {
          passengerId: 'PAX1',
          segmentId: SEG_A1_IDA,
          seat: '10A',
          boardingGroup: '3',
          boardingPosition: '010',
          barcode: BARCODE_A1,
          barcodeType: 'PDF417',
        },
        {
          passengerId: 'PAX2',
          segmentId: SEG_A1_IDA,
          seat: '10B',
          boardingGroup: null,
          boardingPosition: null,
          barcode: 'BP1|K7M2QX|0451331201528|AV1500|20261022|UIOGYE|10B|002|1b2c3d4e5f60',
          barcodeType: 'PDF417',
        },
      ],
    },
    ...['A2', 'A3'].map((n, i): ReservaFalsa => ({
      propietario: 'A',
      resumen: {
        bookingId: n === 'A2' ? RESERVA_A2 : RESERVA_A3,
        pnr: n === 'A2' ? 'P2QRST' : 'P3UVWX',
        status: n === 'A2' ? 'CANCELLED' : 'PENDING_PAYMENT',
        origin: 'UIO',
        destination: 'CUE',
        departureDate: `2026-11-0${i + 1}`,
        grandTotal: monto('80.00'),
      },
      detalle: {
        bookingId: n === 'A2' ? RESERVA_A2 : RESERVA_A3,
        pnr: n === 'A2' ? 'P2QRST' : 'P3UVWX',
        status: n === 'A2' ? 'CANCELLED' : 'PENDING_PAYMENT',
        grandTotal: monto('80.00'),
        createdAt: '2026-10-06T10:00:00.000Z',
        itineraries: [
          itinerario(`it-${n}`, [
            segmento(`9d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5${i}a`, {
              departure: { iataCode: 'UIO', at: `2026-11-0${i + 1}T14:00:00.000Z`, terminal: null },
            }),
          ]),
        ],
        passengers: [pasajero('PAX1', 'Ana', 'Pérez')],
        tickets: [],
        changes: [],
      },
      pases: [],
    })),
    {
      propietario: 'B',
      resumen: {
        bookingId: RESERVA_B1,
        pnr: 'BBB222',
        status: 'CONFIRMED',
        origin: 'GYE',
        destination: 'UIO',
        departureDate: '2026-10-21',
        grandTotal: monto('99.00'),
      },
      detalle: {
        bookingId: RESERVA_B1,
        pnr: 'BBB222',
        status: 'CONFIRMED',
        grandTotal: monto('99.00'),
        createdAt: '2026-10-07T09:00:00.000Z',
        itineraries: [
          itinerario('it-b1', [
            segmento(SEG_B1, {
              flightNumber: 'AV1600',
              departure: { iataCode: 'GYE', at: '2026-10-21T09:00:00.000Z', terminal: 'C' },
            }),
          ]),
        ],
        passengers: [pasajero('PAXB', 'Bruno', 'Díaz')],
        tickets: [],
        changes: [],
      },
      pases: [
        {
          passengerId: 'PAXB',
          segmentId: SEG_B1,
          seat: '2C',
          boardingGroup: '1',
          boardingPosition: '002',
          barcode: 'BP1|BBB222|0451331209999|AV1600|20261021|GYEUIO|2C|001|aaaabbbbcccc',
          barcodeType: 'QR',
        },
      ],
    },
  ];
}
