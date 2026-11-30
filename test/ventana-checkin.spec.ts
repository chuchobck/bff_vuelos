import { SegmentoVuelo } from '../src/nucleo/modelo';
import { DetalleReserva } from '../src/nucleo/viajes';
import { checkinDeViaje, ventanaDeSegmento } from '../src/graphql/movil/ventana-checkin';

const REGLAS = { aperturaHoras: 48, cierreMinutos: 60 };
const SALIDA = Date.parse('2026-10-22T12:30:00.000Z');
const ABRE = SALIDA - 48 * 3_600_000;
const CIERRA = SALIDA - 60 * 60_000;

function segmento(overrides: Partial<SegmentoVuelo> = {}): SegmentoVuelo {
  return {
    segmentId: 'seg-1',
    flightNumber: 'AV1500',
    departure: { iataCode: 'UIO', at: new Date(SALIDA).toISOString(), terminal: 'A' },
    arrival: { iataCode: 'GYE', at: '2026-10-22T13:25:00.000Z', terminal: null },
    layoverMinutes: null,
    marketingCarrier: 'AV',
    operatingCarrier: 'AV',
    aircraft: 'A320',
    durationMinutes: 55,
    status: 'SCHEDULED',
    ...overrides,
  };
}

const en = (ms: number) => new Date(ms);
const estado = (ms: number, s = segmento(), reserva: DetalleReserva['status'] = 'CONFIRMED') =>
  ventanaDeSegmento(s, reserva, REGLAS, en(ms)).state;

describe('ventana de check-in (la regla del core, en el BFF)', () => {
  it('abre 48 h antes y cierra 60 min antes de la salida programada', () => {
    const v = ventanaDeSegmento(segmento(), 'CONFIRMED', REGLAS, en(ABRE));
    expect(v).toEqual({
      segmentId: 'seg-1',
      flightNumber: 'AV1500',
      state: 'OPEN',
      opensAt: '2026-10-20T12:30:00.000Z',
      closesAt: '2026-10-22T11:30:00.000Z',
    });
  });

  it.each([
    ['1 ms antes de abrir', ABRE - 1, 'NOT_YET_OPEN'],
    ['justo al abrir (48 h)', ABRE, 'OPEN'],
    ['1 ms antes de cerrar', CIERRA - 1, 'OPEN'],
    ['justo al cerrar (60 min)', CIERRA, 'CLOSED'],
    ['después de la salida', SALIDA + 1, 'CLOSED'],
    ['una semana antes', ABRE - 7 * 86_400_000, 'NOT_YET_OPEN'],
  ])('%s: %s', (_caso, ms, esperado) => {
    expect(estado(ms)).toBe(esperado);
  });

  it.each(['CANCELLED', 'DEPARTED', 'BOARDING', 'ARRIVED', 'DIVERTED'] as const)(
    'un vuelo %s está CLOSED aunque la hora esté en la ventana',
    (status) => {
      expect(estado(ABRE + 1, segmento({ status }))).toBe('CLOSED');
    },
  );

  it('un vuelo DELAYED sigue la hora como uno SCHEDULED', () => {
    expect(estado(ABRE, segmento({ status: 'DELAYED' }))).toBe('OPEN');
    expect(estado(ABRE - 1, segmento({ status: 'DELAYED' }))).toBe('NOT_YET_OPEN');
  });

  it('sin estado del vuelo (null), solo cuenta la hora', () => {
    expect(estado(ABRE, segmento({ status: null }))).toBe('OPEN');
    expect(estado(CIERRA, segmento({ status: null }))).toBe('CLOSED');
  });

  it.each(['CANCELLED', 'CANCELLATION_PENDING', 'FAILED'] as const)(
    'una reserva %s tiene el check-in CLOSED',
    (reserva) => {
      expect(estado(ABRE + 1, segmento(), reserva)).toBe('CLOSED');
    },
  );

  it('con otras reglas (CHECKIN_OPENS_HOURS_BEFORE=24, CHECKIN_CLOSES_MINUTES_BEFORE=45)', () => {
    const reglas = { aperturaHoras: 24, cierreMinutos: 45 };
    const v = (ms: number) => ventanaDeSegmento(segmento(), 'CONFIRMED', reglas, en(ms));
    expect(v(SALIDA - 24 * 3_600_000 - 1).state).toBe('NOT_YET_OPEN');
    expect(v(SALIDA - 24 * 3_600_000).state).toBe('OPEN');
    expect(v(SALIDA - 45 * 60_000).state).toBe('CLOSED');
    expect(v(0).closesAt).toBe('2026-10-22T11:45:00.000Z');
  });

  describe('resumen del viaje', () => {
    const vuelta = segmento({
      segmentId: 'seg-2',
      flightNumber: 'AV1501',
      departure: { iataCode: 'GYE', at: '2026-10-25T18:00:00.000Z', terminal: 'B' },
    });
    const detalle = (status: DetalleReserva['status'] = 'CONFIRMED'): DetalleReserva => ({
      bookingId: 'b',
      pnr: 'K7M2QX',
      status,
      grandTotal: { currency: 'USD', baseFare: null, taxes: null, total: '1.00' },
      createdAt: '2026-10-05T15:02:11.000Z',
      updatedAt: null,
      itineraries: [
        {
          itineraryId: 'i1',
          totalDurationMinutes: 55,
          stopsCount: 0,
          segments: [segmento()],
          pricingOptions: [],
        },
        {
          itineraryId: 'i2',
          totalDurationMinutes: 55,
          stopsCount: 0,
          segments: [vuelta],
          pricingOptions: [],
        },
      ],
      passengers: [],
    });

    it('es el primer vuelo cuyo check-in no cerró', () => {
      const ida = checkinDeViaje(detalle(), REGLAS, en(ABRE))!;
      expect(ida.state).toBe('OPEN');
      expect(ida.opensAt).toBe('2026-10-20T12:30:00.000Z');
      expect(ida.segments.map((s) => [s.flightNumber, s.state])).toEqual([
        ['AV1500', 'OPEN'],
        ['AV1501', 'NOT_YET_OPEN'],
      ]);

      // Cerrada la ida, el resumen es la vuelta (todavía no abre)
      const despues = checkinDeViaje(detalle(), REGLAS, en(CIERRA))!;
      expect(despues.state).toBe('NOT_YET_OPEN');
      expect(despues.opensAt).toBe('2026-10-23T18:00:00.000Z');
    });

    it('si todos cerraron, CLOSED con la ventana del último vuelo', () => {
      const r = checkinDeViaje(detalle(), REGLAS, en(Date.parse('2026-10-26T00:00:00.000Z')))!;
      expect(r.state).toBe('CLOSED');
      expect(r.closesAt).toBe('2026-10-25T17:00:00.000Z');
    });

    it('una reserva cancelada: todo CLOSED', () => {
      const r = checkinDeViaje(detalle('CANCELLED'), REGLAS, en(ABRE))!;
      expect(r.state).toBe('CLOSED');
      expect(r.segments.every((s) => s.state === 'CLOSED')).toBe(true);
    });

    it('sin vuelos, null', () => {
      expect(checkinDeViaje({ ...detalle(), itineraries: [] }, REGLAS, en(ABRE))).toBeNull();
    });
  });
});
