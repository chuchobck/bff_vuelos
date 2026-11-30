import {
  CABECERA_CORRELATION_ID,
  correlacionDe,
  FORMATO_CORRELATION_ID,
} from '../src/common/correlation-id';

const GENERADO = /^corr-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('correlacionDe (X-Correlation-Id, reglas del gateway)', () => {
  it('la cabecera y el formato son los del gateway', () => {
    expect(CABECERA_CORRELATION_ID).toBe('x-correlation-id');
    expect(FORMATO_CORRELATION_ID.source).toBe('^[A-Za-z0-9._:-]{1,100}$');
  });

  it.each(['a', 'corr-123', 'ABC.def_ghi:jkl-0', 'x'.repeat(100), 'corr-5f1d0c7e-uuid', '1'])(
    '"%s" es válido y pasa tal cual',
    (valor) => {
      expect(correlacionDe(valor)).toBe(valor);
    },
  );

  it.each([
    ['vacío', ''],
    ['de 101 caracteres', 'x'.repeat(101)],
    ['con espacios', 'corr 123'],
    ['con un espacio al final', 'corr-123 '],
    ['con salto de línea', 'corr-1\nnivel=error'],
    ['con barra', 'a/b'],
    ['con coma (dos valores juntados)', 'uno,dos'],
    ['con comillas', 'corr-"x"'],
    ['con letras no ASCII', 'correlación'],
  ])('%s → un corr-<uuid> nuevo', (_caso, valor) => {
    const id = correlacionDe(valor);
    expect(id).toMatch(GENERADO);
    if (valor !== '') expect(id).not.toContain(valor);
  });

  it.each([undefined, null, 42, {}, true])(
    '%p (sin cabecera o de otro tipo) → corr-<uuid>',
    (v) => {
      expect(correlacionDe(v)).toMatch(GENERADO);
    },
  );

  it('cabecera repetida: vale el primer valor', () => {
    expect(correlacionDe(['primero-1', 'segundo-2'])).toBe('primero-1');
  });

  it('cabecera repetida con el primero inválido: uno nuevo, nunca el segundo', () => {
    const id = correlacionDe(['mal valor', 'segundo-2']);
    expect(id).toMatch(GENERADO);
    expect(id).not.toBe('segundo-2');
    expect(correlacionDe([])).toMatch(GENERADO);
  });

  it('cada id generado es distinto', () => {
    expect(new Set(Array.from({ length: 50 }, () => correlacionDe(undefined))).size).toBe(50);
  });

  it('nunca lanza, con nada', () => {
    const raros: unknown[] = [Symbol('x'), () => 1, [undefined], [42], new Date(), NaN];
    for (const valor of raros) expect(() => correlacionDe(valor)).not.toThrow();
  });
});
